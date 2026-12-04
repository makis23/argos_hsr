#!/usr/bin/env bash
# apps/server/scripts/hosted-sftp/setup.sh
#
# StatBid-hosted SFTP infrastructure setup. Provisions the Cloud Storage
# bucket, service accounts, secrets, static IP, VM and firewall rules that
# back the "Use StatBid SFTP" file export destination.
#
# Run ONE STEP AT A TIME, from the repo root, with project-owner approval
# before each step. Re-running a completed step is a no-op — every step
# checks with `describe`/`list` before creating anything.
#
# Usage:
#   ./apps/server/scripts/hosted-sftp/setup.sh <step>
#
# Steps (run in this order):
#   bucket    Create the dedicated Cloud Storage bucket.
#   iam       Create the VM service account and grant bucket IAM roles.
#   iam-imports  Let the VM write to imports/ only (StatBid SFTP imports).
#             Run after `iam`.
#   secrets   Generate the hook secret and host key, store them, print the
#             three keys to add to the Argos credential bundles.
#   ip        Reserve the static external IP for the VM.
#   firewall  Allow SFTP (22) from anywhere and admin SSH (2222) via IAP.
#             Run before `vm` so the VM never boots without its firewall
#             rules in place.
#   vm        Create the SFTPGo Compute Engine VM.
#   dns       Print the A record to add at the DNS registrar.
#   verify    Print commands to confirm the host key and a manual login.
#
# Required environment variables:
#   ARGOS_BASE_URL  Base URL of the Argos App Engine service, e.g.
#                   https://app.statbid.com — used to build the
#                   external auth hook URL and to scope the hook-secret
#                   header so it is never sent anywhere else.
#   WORKER_SA       Email of the feed-data-tool worker's service account —
#                   granted storage.objectAdmin on the bucket so it can
#                   upload exports.
#
# Optional environment variables:
#   REGION / ZONE   Default us-west1 / us-west1-a, beside the feed-data-tool
#                   worker that uploads to the bucket.
set -euo pipefail

PROJECT="argos-31415"
REGION="${REGION:-us-west1}"   # next to the feed-data-tool worker (us-west1)
ZONE="${ZONE:-us-west1-a}"
BUCKET="argos-hosted-sftp"
VM="hosted-sftp"
SA="hosted-sftp-vm"
SA_EMAIL="${SA}@${PROJECT}.iam.gserviceaccount.com"
IP_NAME="hosted-sftp-ip"
HOSTED_SFTP_HOST="sftp.statbid.com"
FIREWALL_TAG="hosted-sftp"
IAP_RANGE="35.235.240.0/20"
HOOK_SECRET_NAME="hostedSftpHookSecret"
HOST_KEY_SECRET_NAME="hostedSftpHostKey"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

info()  { echo ">> $1"; }
ok()    { echo "OK  $1"; }
skip()  { echo "--  $1 (already done, skipping)"; }
fail()  { echo "FAIL $1" >&2; exit 1; }

usage() {
  cat <<EOF
Usage: $(basename "$0") <step>

Steps: bucket iam iam-imports secrets ip firewall vm dns verify

Run one step at a time with project-owner approval. See the file header for
what each step does and what environment variables are required.
EOF
}

# On Windows (Git Bash) gcloud is a native program and cannot open MSYS paths
# like /tmp/...; hand it a Windows-style path. No-op everywhere else.
native_path() {
  if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else echo "$1"; fi
}

require_env() {
  local name="$1"
  if [[ -z "${!name:-}" ]]; then
    fail "\$${name} is required. Export it before running this step."
  fi
}

# ── bucket ───────────────────────────────────────────────────────────────

step_bucket() {
  info "Checking for gs://${BUCKET}..."
  if gcloud storage buckets describe "gs://${BUCKET}" --project="${PROJECT}" >/dev/null 2>&1; then
    skip "bucket gs://${BUCKET}"
    return 0
  fi

  info "Creating gs://${BUCKET} in ${REGION} (uniform access, public access prevention enforced)..."
  gcloud storage buckets create "gs://${BUCKET}" \
    --project="${PROJECT}" \
    --location="${REGION}" \
    --uniform-bucket-level-access \
    --pap
  ok "bucket gs://${BUCKET} created"
}

# ── iam ──────────────────────────────────────────────────────────────────

iam_binding_exists() {
  # iam_binding_exists <bucket|secret> <resource> <member> <role>
  # Member-aware: queries the live policy for this exact (member, role) pair
  # instead of just grepping for the role name, so it can't false-positive
  # on the role being bound to someone else.
  local kind="$1" resource="$2" member="$3" role="$4"
  local out=""
  case "${kind}" in
    bucket)
      out="$(gcloud storage buckets get-iam-policy "${resource}" \
        --project="${PROJECT}" \
        --flatten='bindings[].members' \
        --filter="bindings.role=${role} AND bindings.members=${member}" \
        --format='value(bindings.role)' 2>/dev/null)"
      ;;
    secret)
      out="$(gcloud secrets get-iam-policy "${resource}" \
        --project="${PROJECT}" \
        --flatten='bindings[].members' \
        --filter="bindings.role=${role} AND bindings.members=${member}" \
        --format='value(bindings.role)' 2>/dev/null)"
      ;;
    *)
      fail "iam_binding_exists: unknown kind ${kind}"
      ;;
  esac
  [[ -n "${out}" ]]
}

step_iam() {
  require_env WORKER_SA

  info "Checking for service account ${SA_EMAIL}..."
  if gcloud iam service-accounts describe "${SA_EMAIL}" --project="${PROJECT}" >/dev/null 2>&1; then
    skip "service account ${SA_EMAIL}"
  else
    info "Creating service account ${SA_EMAIL}..."
    gcloud iam service-accounts create "${SA}" \
      --project="${PROJECT}" \
      --display-name="StatBid-hosted SFTP VM"
    ok "service account ${SA_EMAIL} created"
  fi

  if iam_binding_exists bucket "gs://${BUCKET}" "serviceAccount:${SA_EMAIL}" "roles/storage.objectViewer"; then
    skip "roles/storage.objectViewer for ${SA_EMAIL}"
  else
    info "Granting roles/storage.objectViewer on gs://${BUCKET} to ${SA_EMAIL}..."
    gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" \
      --project="${PROJECT}" \
      --member="serviceAccount:${SA_EMAIL}" \
      --role="roles/storage.objectViewer"
    ok "roles/storage.objectViewer granted to ${SA_EMAIL}"
  fi

  if iam_binding_exists bucket "gs://${BUCKET}" "serviceAccount:${WORKER_SA}" "roles/storage.objectAdmin"; then
    skip "roles/storage.objectAdmin for ${WORKER_SA}"
  else
    info "Granting roles/storage.objectAdmin on gs://${BUCKET} to ${WORKER_SA}..."
    gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" \
      --project="${PROJECT}" \
      --member="serviceAccount:${WORKER_SA}" \
      --role="roles/storage.objectAdmin"
    ok "roles/storage.objectAdmin granted to ${WORKER_SA}"
  fi
}

# ── iam-imports ──────────────────────────────────────────────────────────

# Import logins (sbi_) upload into imports/<username>/. The VM's service
# account only has objectViewer, so give it objectAdmin conditioned on the
# imports/ prefix: even a bug in the auth hook can't make it write elsewhere
# (exports/ stays read-only). objectAdmin, not objectCreator, because
# overwrite/rename/delete need storage.objects.delete. Listing a prefix needs
# storage.objects.list, a bucket-level permission the unconditional
# objectViewer from `iam` already provides. Conditional bindings need uniform
# bucket-level access, which `bucket` turns on.
IMPORTS_CONDITION_TITLE="hosted-sftp-imports-write"

step_iam_imports() {
  info "Checking for conditional roles/storage.objectAdmin on gs://${BUCKET} for ${SA_EMAIL}..."
  if [[ -n "$(gcloud storage buckets get-iam-policy "gs://${BUCKET}" \
      --project="${PROJECT}" \
      --flatten='bindings[].members' \
      --filter="bindings.role=roles/storage.objectAdmin AND bindings.members=serviceAccount:${SA_EMAIL} AND bindings.condition.title=${IMPORTS_CONDITION_TITLE}" \
      --format='value(bindings.role)' 2>/dev/null)" ]]; then
    skip "conditional roles/storage.objectAdmin (imports/) for ${SA_EMAIL}"
    return 0
  fi

  info "Granting roles/storage.objectAdmin on gs://${BUCKET}/imports/ only to ${SA_EMAIL}..."
  gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" \
    --project="${PROJECT}" \
    --member="serviceAccount:${SA_EMAIL}" \
    --role="roles/storage.objectAdmin" \
    --condition='expression=resource.name.startsWith("projects/_/buckets/'"${BUCKET}"'/objects/imports/"),title='"${IMPORTS_CONDITION_TITLE}"',description=Hosted SFTP import uploads only'
  ok "conditional roles/storage.objectAdmin (imports/) granted to ${SA_EMAIL}"
}

# ── secrets ──────────────────────────────────────────────────────────────

grant_secret_access() {
  local secret="$1"
  if iam_binding_exists secret "${secret}" "serviceAccount:${SA_EMAIL}" "roles/secretmanager.secretAccessor"; then
    skip "roles/secretmanager.secretAccessor on ${secret} for ${SA_EMAIL}"
  else
    info "Granting roles/secretmanager.secretAccessor on ${secret} to ${SA_EMAIL}..."
    gcloud secrets add-iam-policy-binding "${secret}" \
      --project="${PROJECT}" \
      --member="serviceAccount:${SA_EMAIL}" \
      --role="roles/secretmanager.secretAccessor"
    ok "roles/secretmanager.secretAccessor granted on ${secret}"
  fi
}

step_secrets() {
  local old_umask
  old_umask="$(umask)"
  umask 077

  # secret_file / key_dir / key_file are declared before anything is
  # written to disk, and the cleanup trap is registered before either is
  # populated — so a failed `gcloud secrets create` (network error, quota,
  # etc.) can never leave key material behind: the trap fires on any exit,
  # not just a clean return.
  local secret_file="" key_dir="" key_file=""
  cleanup_secrets_tmp() {
    if [[ -n "${secret_file}" && -e "${secret_file}" ]]; then
      shred -u "${secret_file}" 2>/dev/null || rm -f "${secret_file}"
    fi
    if [[ -n "${key_file}" && -e "${key_file}" ]]; then
      shred -u "${key_file}" 2>/dev/null || rm -f "${key_file}"
    fi
    if [[ -n "${key_file}" && -e "${key_file}.pub" ]]; then
      shred -u "${key_file}.pub" 2>/dev/null || rm -f "${key_file}.pub"
    fi
    if [[ -n "${key_dir}" && -d "${key_dir}" ]]; then
      rmdir "${key_dir}" 2>/dev/null || true
    fi
    umask "${old_umask}"
  }
  trap cleanup_secrets_tmp EXIT

  if gcloud secrets describe "${HOOK_SECRET_NAME}" --project="${PROJECT}" >/dev/null 2>&1; then
    skip "secret ${HOOK_SECRET_NAME}"
  else
    info "Generating hook secret and creating ${HOOK_SECRET_NAME}..."
    secret_file="$(mktemp)"
    # No trailing newline: Windows openssl ends the line with CRLF, and a
    # stray \r would end up inside SFTPGo's JSON config.
    openssl rand -base64 32 | tr -d '\r\n' > "${secret_file}"
    gcloud secrets create "${HOOK_SECRET_NAME}" \
      --project="${PROJECT}" \
      --data-file="${secret_file}" \
      --replication-policy=automatic
    shred -u "${secret_file}" 2>/dev/null || rm -f "${secret_file}"
    secret_file=""
    ok "secret ${HOOK_SECRET_NAME} created"
  fi

  if gcloud secrets describe "${HOST_KEY_SECRET_NAME}" --project="${PROJECT}" >/dev/null 2>&1; then
    skip "secret ${HOST_KEY_SECRET_NAME}"
  else
    info "Generating ed25519 host key and creating ${HOST_KEY_SECRET_NAME}..."
    key_dir="$(mktemp -d)"
    key_file="${key_dir}/id_ed25519"
    ssh-keygen -t ed25519 -N '' -f "${key_file}" -C "hosted-sftp" >/dev/null
    gcloud secrets create "${HOST_KEY_SECRET_NAME}" \
      --project="${PROJECT}" \
      --data-file="${key_file}" \
      --replication-policy=automatic
    shred -u "${key_file}" "${key_file}.pub" 2>/dev/null || rm -f "${key_file}" "${key_file}.pub"
    rmdir "${key_dir}" 2>/dev/null || true
    key_file=""
    key_dir=""
    ok "secret ${HOST_KEY_SECRET_NAME} created"
  fi

  trap - EXIT
  umask "${old_umask}"

  grant_secret_access "${HOOK_SECRET_NAME}"
  grant_secret_access "${HOST_KEY_SECRET_NAME}"

  cat <<EOF

Add these three keys to the Argos Secret Manager credential bundles
(argosCredentials and ArgosCredentialsDevelopment) — this script does NOT
edit those bundles for you:

{
  "HOSTED_SFTP_HOST": "${HOSTED_SFTP_HOST}",
  "HOSTED_SFTP_BUCKET": "${BUCKET}",
  "HOSTED_SFTP_HOOK_SECRET": "<read with: gcloud secrets versions access latest --secret=${HOOK_SECRET_NAME} --project=${PROJECT}>"
}
EOF
}

# ── ip ───────────────────────────────────────────────────────────────────

step_ip() {
  info "Checking for static IP ${IP_NAME}..."
  if gcloud compute addresses describe "${IP_NAME}" --project="${PROJECT}" --region="${REGION}" >/dev/null 2>&1; then
    skip "static IP ${IP_NAME}"
  else
    info "Reserving static external IP ${IP_NAME} in ${REGION}..."
    gcloud compute addresses create "${IP_NAME}" \
      --project="${PROJECT}" \
      --region="${REGION}"
    ok "static IP ${IP_NAME} reserved"
  fi

  local addr
  addr="$(gcloud compute addresses describe "${IP_NAME}" \
    --project="${PROJECT}" --region="${REGION}" --format="value(address)")"
  echo "Static IP: ${addr}"
}

# ── firewall ─────────────────────────────────────────────────────────────
# Run before `vm` so the VM is tagged into its firewall rules from the
# moment it boots — it never has a window where it's reachable without them.

step_firewall() {
  local sftp_rule="${FIREWALL_TAG}-allow-sftp"
  local admin_rule="${FIREWALL_TAG}-allow-iap-ssh"

  if gcloud compute firewall-rules describe "${sftp_rule}" --project="${PROJECT}" >/dev/null 2>&1; then
    skip "firewall rule ${sftp_rule}"
  else
    info "Creating firewall rule ${sftp_rule} (tcp:22 from anywhere)..."
    gcloud compute firewall-rules create "${sftp_rule}" \
      --project="${PROJECT}" \
      --direction=INGRESS \
      --action=ALLOW \
      --rules=tcp:22 \
      --source-ranges="0.0.0.0/0" \
      --target-tags="${FIREWALL_TAG}"
    ok "firewall rule ${sftp_rule} created"
  fi

  if gcloud compute firewall-rules describe "${admin_rule}" --project="${PROJECT}" >/dev/null 2>&1; then
    skip "firewall rule ${admin_rule}"
  else
    info "Creating firewall rule ${admin_rule} (tcp:2222 from IAP range ${IAP_RANGE})..."
    gcloud compute firewall-rules create "${admin_rule}" \
      --project="${PROJECT}" \
      --direction=INGRESS \
      --action=ALLOW \
      --rules=tcp:2222 \
      --source-ranges="${IAP_RANGE}" \
      --target-tags="${FIREWALL_TAG}"
    ok "firewall rule ${admin_rule} created"
  fi
}

# ── vm ───────────────────────────────────────────────────────────────────

step_vm() {
  require_env ARGOS_BASE_URL

  info "Checking for VM ${VM}..."
  if gcloud compute instances describe "${VM}" --project="${PROJECT}" --zone="${ZONE}" >/dev/null 2>&1; then
    skip "VM ${VM}"
    return 0
  fi

  local addr
  addr="$(gcloud compute addresses describe "${IP_NAME}" \
    --project="${PROJECT}" --region="${REGION}" --format="value(address)" 2>/dev/null)" \
    || fail "static IP ${IP_NAME} not found — run './setup.sh ip' first"

  local auth_url="${ARGOS_BASE_URL%/}/api/dev-tools/feed-data-tool/hosted-sftp/auth"
  local rendered_template
  rendered_template="$(mktemp)"
  sed \
    -e "s|__ARGOS_AUTH_URL__|${auth_url}|g" \
    -e "s|__ARGOS_BASE_URL__|${ARGOS_BASE_URL%/}|g" \
    "${SCRIPT_DIR}/sftpgo.json.tmpl" > "${rendered_template}"
  # __HOOK_SECRET__ is intentionally left in place — startup.sh fills it in
  # at boot time from Secret Manager, so the real value never touches
  # instance metadata or this machine's disk.

  info "Creating VM ${VM} (e2-small, Debian 12) with IP ${addr}..."
  gcloud compute instances create "${VM}" \
    --project="${PROJECT}" \
    --zone="${ZONE}" \
    --machine-type="e2-small" \
    --image-family="debian-12" \
    --image-project="debian-cloud" \
    --address="${addr}" \
    --service-account="${SA_EMAIL}" \
    --scopes="cloud-platform" \
    --tags="${FIREWALL_TAG}" \
    --metadata-from-file="startup-script=$(native_path "${SCRIPT_DIR}/startup.sh"),sftpgo-config-template=$(native_path "${rendered_template}")"
  ok "VM ${VM} created"

  rm -f "${rendered_template}"
}

# ── dns ──────────────────────────────────────────────────────────────────

step_dns() {
  local addr
  addr="$(gcloud compute addresses describe "${IP_NAME}" \
    --project="${PROJECT}" --region="${REGION}" --format="value(address)" 2>/dev/null)" \
    || fail "static IP ${IP_NAME} not found — run './setup.sh ip' first"

  cat <<EOF
Add this DNS record at the registrar/DNS provider for statbid.com:

  Host / Name : sftp
  Type        : A
  Value       : ${addr}
  TTL         : 300

After saving, verify propagation with:

  nslookup ${HOSTED_SFTP_HOST}

It should resolve to ${addr}. Propagation can take a few minutes up to a
couple of hours depending on the previous TTL.
EOF
}

# ── verify ───────────────────────────────────────────────────────────────

step_verify() {
  local addr
  addr="$(gcloud compute addresses describe "${IP_NAME}" \
    --project="${PROJECT}" --region="${REGION}" --format="value(address)" 2>/dev/null)" \
    || fail "static IP ${IP_NAME} not found — run './setup.sh ip' first"

  cat <<EOF
1. Confirm the host key fingerprint matches the one stored in
   ${HOST_KEY_SECRET_NAME}:

     ssh-keyscan -p 22 ${addr} | ssh-keygen -lf -

2. Log in manually with a hosted export's generated credentials
   (from the file export form's "Use StatBid SFTP" option):

     sftp -P 22 <username>@${HOSTED_SFTP_HOST}
     sftp> ls
     sftp> get <filePath>

   Confirm: only that export's file(s) are visible, upload/rename/delete
   are refused, and disabling the export in Argos immediately breaks the
   login.
EOF
}

# ── main ─────────────────────────────────────────────────────────────────

case "${1:-}" in
  bucket)   step_bucket ;;
  iam)      step_iam ;;
  iam-imports) step_iam_imports ;;
  secrets)  step_secrets ;;
  ip)       step_ip ;;
  firewall) step_firewall ;;
  vm)       step_vm ;;
  dns)      step_dns ;;
  verify)   step_verify ;;
  *)        usage; exit 1 ;;
esac
