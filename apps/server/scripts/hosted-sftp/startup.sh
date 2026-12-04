#!/usr/bin/env bash
# apps/server/scripts/hosted-sftp/startup.sh
#
# VM startup script for the StatBid-hosted SFTP server. Installed as
# `startup-script` metadata by setup.sh's `vm` step. Runs on every boot
# (including reboots and rebuilds), so every step below checks current
# state before changing anything.
#
# Never echoes a secret value — reads go straight into files with tight
# permissions or into an environment variable consumed by awk's ENVIRON
# (never shell argv, which `ps` can show to other users on the box), and
# only file paths / status text are logged (visible in
# `journalctl -u google-startup-scripts` and the serial console).
set -euo pipefail

SFTPGO_CONFIG_DIR="/etc/sftpgo"
SFTPGO_CONFIG_FILE="${SFTPGO_CONFIG_DIR}/sftpgo.json"
HOST_KEY_DIR="${SFTPGO_CONFIG_DIR}/host_keys"
HOST_KEY_FILE="${HOST_KEY_DIR}/id_ed25519"
SSHD_DROPIN="/etc/ssh/sshd_config.d/10-admin-port.conf"
ADMIN_SSH_PORT="2222"
SFTPGO_APT_REPO="https://oss.sftpgo.com/apt"
SFTPGO_APT_KEY_URL="https://oss.sftpgo.com/apt/gpg.key"
SFTPGO_APT_KEYRING="/usr/share/keyrings/sftpgo-archive-keyring.gpg"

log() { echo "[hosted-sftp startup] $1"; }

# ── Cleanup: registered before any secret material touches disk ────────
# Any temp file path assigned to these variables is removed/shredded when
# the script exits, success or failure, so a mid-script error never leaves
# key material lying around.

TMP_HOST_KEY=""
TMP_TEMPLATE=""
TMP_RENDERED=""

cleanup_tmp() {
  if [[ -n "${TMP_HOST_KEY}" && -e "${TMP_HOST_KEY}" ]]; then
    shred -u "${TMP_HOST_KEY}" 2>/dev/null || rm -f "${TMP_HOST_KEY}"
  fi
  [[ -n "${TMP_TEMPLATE}" && -e "${TMP_TEMPLATE}" ]] && rm -f "${TMP_TEMPLATE}"
  if [[ -n "${TMP_RENDERED}" && -e "${TMP_RENDERED}" ]]; then
    shred -u "${TMP_RENDERED}" 2>/dev/null || rm -f "${TMP_RENDERED}"
  fi
}
trap cleanup_tmp EXIT

metadata() {
  # metadata <path-under-computeMetadata/v1/>
  curl -sf -H "Metadata-Flavor: Google" \
    "http://metadata.google.internal/computeMetadata/v1/$1"
}

secret() {
  # secret <secret-name> — never logged, only ever written to a file or an
  # environment variable, never to argv.
  gcloud secrets versions access latest --secret="$1"
}

# ── 1. Move the admin sshd off port 22 ──────────────────────────────────
# Port 22 is reserved for SFTPGo's client-facing SFTP. Admin SSH moves to
# 2222, reachable only via IAP per the firewall rules in setup.sh. Debian's
# systemd unit for OpenSSH server is `ssh`, not `sshd`.

move_admin_sshd_port() {
  local desired="Port ${ADMIN_SSH_PORT}"

  if [[ -f "${SSHD_DROPIN}" ]] && [[ "$(cat "${SSHD_DROPIN}")" == "${desired}" ]]; then
    log "admin sshd already on port ${ADMIN_SSH_PORT}, skipping"
    return 0
  fi

  log "moving admin sshd to port ${ADMIN_SSH_PORT} via ${SSHD_DROPIN}"
  mkdir -p "$(dirname "${SSHD_DROPIN}")"
  echo "${desired}" > "${SSHD_DROPIN}"

  /usr/sbin/sshd -t
  systemctl restart ssh
}

# ── 2. Install SFTPGo from the official APT repo, if missing ───────────
# Repo confirmed live 2026-09-23 against https://oss.sftpgo.com/apt —
# dists/bookworm/Release exists and serves Debian 12 packages. Codename is
# read from the VM's own /etc/os-release rather than hardcoded, so this
# keeps working if the VM image is ever rebuilt on a newer Debian release.

install_sftpgo_if_missing() {
  if command -v sftpgo >/dev/null 2>&1; then
    log "sftpgo already installed, skipping install"
    return 0
  fi

  local codename
  # shellcheck disable=SC1091
  codename="$(. /etc/os-release && echo "${VERSION_CODENAME}")"
  [[ -n "${codename}" ]] || { log "could not determine VERSION_CODENAME from /etc/os-release"; exit 1; }

  log "installing sftpgo from ${SFTPGO_APT_REPO} (${codename})"
  apt-get update -y
  apt-get install -y curl gnupg apt-transport-https

  curl -sf "${SFTPGO_APT_KEY_URL}" | gpg --batch --yes --dearmor -o "${SFTPGO_APT_KEYRING}"
  echo "deb [signed-by=${SFTPGO_APT_KEYRING}] ${SFTPGO_APT_REPO} ${codename} main" \
    > /etc/apt/sources.list.d/sftpgo.list

  apt-get update -y
  apt-get install -y sftpgo
  systemctl enable sftpgo

  # The freshly-installed package's default config binds the web admin UI
  # to all interfaces. Stop it immediately — it does not start again until
  # render_config below has written our own config (web admin disabled,
  # httpd bound to 127.0.0.1) and restart_sftpgo explicitly starts it.
  log "stopping sftpgo after first install until our own config is in place"
  systemctl stop sftpgo || true
}

# ── 3. Fetch the host key from Secret Manager ───────────────────────────
# Stored once (setup.sh's `secrets` step) so a VM rebuild keeps the same
# fingerprint instead of generating a new host key every boot.

install_host_key() {
  mkdir -p "${HOST_KEY_DIR}"
  chown sftpgo:sftpgo "${HOST_KEY_DIR}"
  chmod 700 "${HOST_KEY_DIR}"

  log "fetching host key from Secret Manager"
  TMP_HOST_KEY="$(mktemp)"
  ( umask 077 && secret "hostedSftpHostKey" > "${TMP_HOST_KEY}" )
  install -m 600 -o sftpgo -g sftpgo "${TMP_HOST_KEY}" "${HOST_KEY_FILE}"
  shred -u "${TMP_HOST_KEY}" 2>/dev/null || rm -f "${TMP_HOST_KEY}"
  TMP_HOST_KEY=""
  log "host key written to ${HOST_KEY_FILE}"
}

# ── 4. Render sftpgo.json from the metadata template ────────────────────
# The template (sftpgo.json.tmpl, rendered once for __ARGOS_AUTH_URL__ and
# __ARGOS_BASE_URL__ by setup.sh, pushed as instance metadata) still has
# __HOOK_SECRET__ in it — that placeholder is only ever filled in here, on
# the VM, from Secret Manager. The secret is passed to awk through the
# process environment (ENVIRON), never as a command-line argument, so it
# never shows up in `ps` output; base64 output has no `&` or `\`, so it is
# safe as an awk gsub replacement without further escaping.

render_config() {
  mkdir -p "${SFTPGO_CONFIG_DIR}"

  log "fetching config template from instance metadata"
  TMP_TEMPLATE="$(mktemp)"
  metadata "instance/attributes/sftpgo-config-template" > "${TMP_TEMPLATE}"

  log "fetching hook secret from Secret Manager"
  export HOOK_SECRET_VALUE
  # Strip any CR/LF so a secret stored with a line ending can't break the JSON.
  HOOK_SECRET_VALUE="$(secret "hostedSftpHookSecret" | tr -d '\r\n')"

  TMP_RENDERED="$(mktemp)"
  ( umask 077
    awk '{ gsub(/__HOOK_SECRET__/, ENVIRON["HOOK_SECRET_VALUE"]); print }' \
      "${TMP_TEMPLATE}" > "${TMP_RENDERED}" )
  unset HOOK_SECRET_VALUE

  install -m 640 -o sftpgo -g sftpgo "${TMP_RENDERED}" "${SFTPGO_CONFIG_FILE}"

  rm -f "${TMP_TEMPLATE}"
  shred -u "${TMP_RENDERED}" 2>/dev/null || rm -f "${TMP_RENDERED}"
  TMP_TEMPLATE=""
  TMP_RENDERED=""
  log "config written to ${SFTPGO_CONFIG_FILE}"
}

# ── 5. Restart sftpgo so it picks up the current config/host key ───────

restart_sftpgo() {
  log "restarting sftpgo"
  systemctl restart sftpgo
}

move_admin_sshd_port
install_sftpgo_if_missing
install_host_key
render_config
restart_sftpgo

log "done"
