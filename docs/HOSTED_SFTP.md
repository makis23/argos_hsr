# StatBid-Hosted SFTP — Runbook

What it is, how to provision it, and how to operate it. Scripts referenced
here live in [apps/server/scripts/hosted-sftp/](../apps/server/scripts/hosted-sftp/):
`setup.sh` (one-time infrastructure, step by step), `startup.sh` (VM boot
script), `sftpgo.json.tmpl` (SFTPGo config template). Design background is in
[docs/superpowers/specs/2026-09-23-fdt-hosted-sftp-design.md](superpowers/specs/2026-09-23-fdt-hosted-sftp-design.md).

## What it is

Argos can host an SFTP endpoint at `sftp.statbid.com` so a client — or a
program acting for them, e.g. Criteo — can log in with export-specific,
read-only credentials and pull a feed on its own schedule, without any
StatBid-managed FTP account. It's the hosted equivalent of "Use my
Feedonomics SFTP": a fourth protocol on the existing `file` export
destination, sharing columns, formats, scheduling and run history.

It also works in the other direction: a hosted **import** (`sbi_` logins) gives
a sender a login confined to their own folder (they can list, download, upload,
overwrite, rename and delete there) so they can upload a feed to
`imports/<username>/`, which Argos then reads on the import's schedule. Export
logins (`sb_`, `exports/<username>/`) stay read-only. Design background for
imports is in
[docs/superpowers/specs/2026-10-06-fdt-hosted-sftp-import-design.md](superpowers/specs/2026-10-06-fdt-hosted-sftp-import-design.md).

The server is [SFTPGo](https://github.com/drakkan/sftpgo) running on a single
Compute Engine VM, storing files in a dedicated Cloud Storage bucket. SFTPGo
does cache each hook-authenticated user in its own local sqlite metadata
store, but that cache is not a source of truth — every login still re-checks
Argos via the external auth hook, so a client's access exists exactly as long
as their file export does (see the caveat about already-open sessions below).

## Architecture

```
                          ┌─────────────────────────────┐
   client / Criteo        │   sftp.statbid.com           │
   sftp login  ─────────► │   Compute Engine VM          │
   (port 22)              │   SFTPGo, sqlite metadata,   │
                          │   no local user store        │
                          └───────────────┬──────────────┘
                                          │ external_auth_hook
                                          │ X-Argos-Hook-Secret
                                          ▼
                          ┌─────────────────────────────┐
                          │ Argos (App Engine)           │
                          │ POST /api/dev-tools/         │
                          │   feed-data-tool/            │
                          │   hosted-sftp/auth           │
                          │                               │
                          │ looks up feed_export.         │
                          │ destination_config for a      │
                          │ statbid_sftp export with this │
                          │ username, checks password/key,│
                          │ checks is_enabled              │
                          └───────────────┬──────────────┘
                                          │ on success: GCS filesystem
                                          │ key_prefix exports/<username>/  (sb_,  read-only)
                                          │         or imports/<username>/  (sbi_, upload)
                                          ▼
                          ┌─────────────────────────────┐
                          │ gs://argos-hosted-sftp        │
                          │  exports/<username>/feed.csv  │
                          │  imports/<username>/feed.csv  │
                          └─────────────────────────────┘
                                ▲                   │
                                │ storage.          │ storage.objectAdmin
                                │ objectAdmin       ▼
                  feed-data-tool-worker      feed-data-tool-worker
                  (writes the export)        (reads the upload on a run)
```

The VM's own service account has `storage.objectViewer` on the whole bucket
— clients can list and download, and that is all an `sb_` export login can
do. For import logins it additionally has `storage.objectAdmin`
**conditioned on `imports/`** (step 2b, `iam-imports`), so an `sbi_` login can
upload, overwrite, rename and delete only inside the bucket's `imports/`
prefix. `sbi_` is confined twice: SFTPGo's `key_prefix` pins it to
`imports/<its own username>/`, and the IAM condition means even a bug in the
auth hook could not make the VM write anywhere else (notably `exports/`).
App Engine and the FDT worker run as `argos-31415@appspot.gserviceaccount.com`,
which already has `storage.objectAdmin` on the bucket (the `iam` step), so the
worker writes exports and reads import uploads with no extra grant; only the
VM's service account needed a new one. The VM never touches the Argos database or the Argos credential
bundles; it only knows the hook secret and the SFTP host key, both their own
Secret Manager secrets readable by nobody else.

Disabling or deleting a file export makes its login start failing on the
very next *new* login attempt — the auth hook re-checks Argos on every login,
there's no separate account to clean up. It does not cut an SFTP session
that's already connected: SFTPGo only re-authenticates at connect time, so a
client already logged in keeps whatever access it had until it disconnects.
To force an immediate cutoff, restart SFTPGo on the VM (see the log-checking
section below for the IAP SSH command) — that drops every open session and
the next connection attempt re-checks Argos.

## Prerequisites

- Run `setup.sh` from **Cloud Shell, or a Linux/macOS shell** — not Windows
  Git Bash. It uses `mktemp -d`, `shred`, POSIX `install`, and traps that
  are not reliably available under Git Bash on Windows; Cloud Shell already
  has `gcloud` authenticated and everything else this script needs.
- `gcloud auth login` (or `gcloud auth application-default login`) as an
  account with Owner/Editor on `argos-31415`, and `gcloud config set project
  argos-31415`.
- The default VPC network exists in `argos-31415` (the `vm` step doesn't
  pass `--network`, so it uses whatever network is default — confirm with
  `gcloud compute networks list --project=argos-31415` before running it if
  this project doesn't already have one).
- Anyone who needs `gcloud compute ssh --tunnel-through-iap` access to the
  VM (see step 5/6 and the log-checking section below) needs
  `roles/iap.tunnelResourceAccessor` on the project or the instance —
  separate from the Owner/Editor role used to run `setup.sh` itself.
- Project owner approval **before each step below** — these scripts create
  real, billed GCP resources. Run them one at a time, confirm the result,
  then move to the next.
- `ARGOS_BASE_URL` and `WORKER_SA` exported in your shell before running
  `vm` or `iam` (see the `setup.sh` header for what each one is).

## Steps

Run from the repo root:

```bash
export ARGOS_BASE_URL="https://argos-31415.uc.r.appspot.com"   # or whatever Argos's own base URL is
export WORKER_SA="<feed-data-tool worker service account email>"

./apps/server/scripts/hosted-sftp/setup.sh <step>
```

### 1. `bucket`

Creates `gs://argos-hosted-sftp` with uniform bucket-level access and public
access prevention enforced (no object or bucket can ever be made public,
even by mistake).

- **Creates:** the bucket.
- **Check:** `gcloud storage buckets describe gs://argos-hosted-sftp`.
- **Undo:** `gcloud storage buckets delete gs://argos-hosted-sftp` (only
  after confirming it's empty or that you're fine losing its contents).

### 2. `iam`

Creates the VM's service account (`hosted-sftp-vm@argos-31415.iam.gserviceaccount.com`)
and grants it `roles/storage.objectViewer` on the bucket only. Also grants
the FDT worker's service account (`$WORKER_SA`) `roles/storage.objectAdmin`
on the bucket so scheduled exports can write.

- **Creates:** the service account; two IAM bindings on the bucket.
- **Check:** `gcloud storage buckets get-iam-policy gs://argos-hosted-sftp`.
- **Undo:**
  ```bash
  gcloud storage buckets remove-iam-policy-binding gs://argos-hosted-sftp \
    --member="serviceAccount:hosted-sftp-vm@argos-31415.iam.gserviceaccount.com" \
    --role="roles/storage.objectViewer"
  gcloud storage buckets remove-iam-policy-binding gs://argos-hosted-sftp \
    --member="serviceAccount:<WORKER_SA>" \
    --role="roles/storage.objectAdmin"
  gcloud iam service-accounts delete \
    hosted-sftp-vm@argos-31415.iam.gserviceaccount.com --project=argos-31415
  ```

### 2b. `iam-imports` (hosted imports only)

Run after `iam`, and only with project-owner approval (it changes IAM). Grants
the VM's service account (`hosted-sftp-vm@…`) `roles/storage.objectAdmin` on
the bucket with an IAM condition — title `hosted-sftp-imports-write` — that
only matches objects under `imports/`. `objectAdmin` rather than
`objectCreator` because overwrite, rename and delete need
`storage.objects.delete`. Listing an `imports/<user>/` folder needs
`storage.objects.list`, a bucket-level permission the unconditional
`objectViewer` from step 2 already gives the VM. Conditional bindings need
uniform bucket-level access, which step 1 turns on. The FDT worker needs
nothing new (see the architecture section). Re-running is a no-op if the
conditional binding already exists.

- **Creates:** one conditional IAM binding on the bucket.
- **Check:** `gcloud storage buckets get-iam-policy gs://argos-hosted-sftp`
  — look for `roles/storage.objectAdmin` for the VM's service account with
  condition title `hosted-sftp-imports-write`.
- **Undo:**
  ```bash
  gcloud storage buckets remove-iam-policy-binding gs://argos-hosted-sftp \
    --member="serviceAccount:hosted-sftp-vm@argos-31415.iam.gserviceaccount.com" \
    --role="roles/storage.objectAdmin" \
    --condition='expression=resource.name.startsWith("projects/_/buckets/argos-hosted-sftp/objects/imports/"),title=hosted-sftp-imports-write,description=Hosted SFTP import uploads only'
  ```
  Existing `sbi_` logins then fail to upload (exports are unaffected).

### 3. `secrets`

Generates the SFTPGo↔Argos hook secret (`openssl rand -base64 32`) and a
dedicated ed25519 SSH host key, stores both in Secret Manager
(`hostedSftpHookSecret`, `hostedSftpHostKey`), shreds the local temp copies,
and grants the VM's service account `roles/secretmanager.secretAccessor` on
those two secrets only — nothing else. Prints the three keys to hand-add to
the Argos credential bundles.

- **Creates:** two secrets; two IAM bindings.
- **Check:** `gcloud secrets list --filter="name:hostedSftp"`.
- **Undo:** `gcloud secrets delete hostedSftpHookSecret`,
  `gcloud secrets delete hostedSftpHostKey` (deleting the host key means the
  next VM rebuild gets a new fingerprint — every client's "known hosts"
  entry breaks until they re-accept it), **and** remove
  `HOSTED_SFTP_HOST`, `HOSTED_SFTP_BUCKET`, `HOSTED_SFTP_HOOK_SECRET` from
  both Argos credential bundles (`argosCredentials`,
  `ArgosCredentialsDevelopment`) if this feature is being fully torn down —
  otherwise App Engine keeps advertising the hosted protocol as configured
  with nothing behind it.

After this step, **add the three printed keys** to the `argosCredentials`
and `ArgosCredentialsDevelopment` Secret Manager bundles by hand (this
script deliberately does not touch those bundles):

```json
{
  "HOSTED_SFTP_HOST": "sftp.statbid.com",
  "HOSTED_SFTP_BUCKET": "argos-hosted-sftp",
  "HOSTED_SFTP_HOOK_SECRET": "<value from: gcloud secrets versions access latest --secret=hostedSftpHookSecret>"
}
```

App Engine and the FDT worker both read the credential bundle only at boot
(`bootstrap.ts`), so adding these keys to the bundle has no effect until each
is redeployed — see
[docs/DEPLOYMENT.md](DEPLOYMENT.md) and
[docs/FEED_DATA_TOOL_WORKER_CONFIG.md](FEED_DATA_TOOL_WORKER_CONFIG.md) for
the redeploy steps for each.

### 4. `ip`

Reserves the static external IP `hosted-sftp-ip` in `us-west1`. Static so
the DNS `A` record in step 7 never has to change.

- **Creates:** the reserved IP.
- **Check:** `gcloud compute addresses describe hosted-sftp-ip --region=us-west1`.
- **Undo:** `gcloud compute addresses delete hosted-sftp-ip --region=us-west1`
  (only after the VM using it is gone — an in-use static IP can't be
  released).

### 5. `firewall`

Run **before** `vm`, so the VM's firewall rules exist before it ever boots
— it never has a window where it's reachable without them. Two rules, both
scoped to the `hosted-sftp` network tag:

- `hosted-sftp-allow-sftp` — allow `tcp:22` from `0.0.0.0/0` (clients need to
  reach the SFTP port from anywhere).
- `hosted-sftp-allow-iap-ssh` — allow `tcp:2222` from `35.235.240.0/20` only
  (Google's IAP TCP-forwarding range) — that's the *admin* sshd, moved off
  22 by `startup.sh`, reachable only through `gcloud compute ssh
  --tunnel-through-iap`, never directly from the internet.

- **Creates:** the two firewall rules.
- **Check:** `gcloud compute firewall-rules list --filter="targetTags:hosted-sftp"`.
- **Undo:** `gcloud compute firewall-rules delete hosted-sftp-allow-sftp hosted-sftp-allow-iap-ssh`.

### 6. `vm`

Creates the `e2-small` Debian 12 VM (`hosted-sftp`), attached to the
reserved IP and the `hosted-sftp-vm` service account, `cloud-platform`
scope, tagged `hosted-sftp` (matching the firewall rules from step 5).
Pushes `startup.sh` as the `startup-script` metadata key, and a copy of
`sftpgo.json.tmpl` — with `__ARGOS_AUTH_URL__`/`__ARGOS_BASE_URL__` already
filled in from `$ARGOS_BASE_URL`, `__HOOK_SECRET__` still a placeholder — as
the `sftpgo-config-template` metadata key. The real hook secret is filled in
by `startup.sh` at boot, straight from Secret Manager, so it never sits in
instance metadata.

- **Creates:** the VM.
- **Check:** `gcloud compute instances describe hosted-sftp --zone=us-west1-a`;
  `gcloud compute ssh hosted-sftp --zone=us-west1-a --tunnel-through-iap --ssh-flag='-p 2222'`
  then `systemctl status sftpgo`. If the IAP SSH command itself fails to
  connect, check the `roles/iap.tunnelResourceAccessor` prerequisite above
  before assuming the VM or firewall rule is broken. If `--ssh-flag='-p 2222'`
  doesn't actually tunnel to port 2222, fall back to a manual tunnel:
  `gcloud compute start-iap-tunnel hosted-sftp 2222 --local-host-port=localhost:2222 --zone=<zone>`,
  then in another shell `ssh -p 2222 localhost`.
- **Undo:** `gcloud compute instances delete hosted-sftp --zone=us-west1-a`.

### 7. `dns` — adding the record (step-by-step, no DNS experience needed)

This step only prints instructions; it makes no GCP change. Whoever manages
DNS for `statbid.com` needs to add one record:

1. Log in to wherever `statbid.com`'s DNS is managed (the domain registrar,
   or Cloudflare/similar if DNS was moved there — check the registrar
   account first if unsure).
2. Find the **DNS** or **DNS Management** section for the `statbid.com`
   zone.
3. Add a **new record** with exactly these values:

   | Field | Value |
   |---|---|
   | Host / Name | `sftp` |
   | Type | `A` |
   | Value / Points to | the static IP printed by `./setup.sh ip` (also shown again by `./setup.sh dns`) |
   | TTL | `300` |

   **If DNS for `statbid.com` is on Cloudflare:** after saving, make sure
   the new `sftp` record's proxy status is set to **"DNS only"** (grey
   cloud icon), not **"Proxied"** (orange cloud). A proxied record routes
   SFTP traffic through Cloudflare, which doesn't proxy raw TCP on port 22
   — clients would fail to connect even though the record looks correct.

4. Save. Most providers apply an `A` record within a few minutes; some take
   up to a couple of hours.
5. Verify from any machine:

   ```bash
   nslookup sftp.statbid.com
   ```

   It should return the static IP. If it doesn't yet, wait and retry — DNS
   propagation, not a config error, is the usual cause.

- **Undo:** delete the `A` record for `sftp` in the same DNS panel.

### 8. `verify`

Prints:

- The host-key fingerprint check: `ssh-keyscan -p 22 <ip> | ssh-keygen -lf -`
  — compare this against what a client's SFTP tool shows on first connect,
  so you can confirm you're telling them the right fingerprint.
- The manual login test: `sftp -P 22 <username>@sftp.statbid.com`, then `ls`
  and `get <filePath>`, using a real hosted export's generated credentials.
  Confirm list/download work, upload/rename/delete are refused, and
  disabling the export in Argos breaks the login immediately.

#### End-to-end check for hosted imports

After `iam-imports` is applied and the branch is deployed, create a hosted
import in Argos (it shows `sbi_…` credentials) and walk through:

1. `sftp -P 22 sbi_…@sftp.statbid.com` logs in; `ls` shows an empty folder.
   If listing an empty folder fails for a brand-new login, the fallback is a
   placeholder object written at import creation (not implemented).
2. `put feed.csv` succeeds. `put feed.csv.tmp` then
   `rename feed.csv.tmp feed.csv` succeeds.
3. The login cannot leave its folder: `cd ..` stays at `/`, and
   `put ../../exports/sb_x/feed.csv` is refused (including anything under `exports/`).
   `mkdir x` is refused.
4. An `sb_` export login still cannot `put`.
5. Before any upload, a scheduled run ends "skipped" ("Waiting for the first
   upload to imports/<user>/<file>") and the collection's row count is
   unchanged.
6. After an upload, "Run now" stages the rows. A following **scheduled** run
   with no new upload skips with "No new upload since the last run." (manual
   runs always re-read the file).
7. Disable the import: the next login is refused.
8. The `[hosted-sftp auth]` log lines show `import=<id>` on the allow and no
   password or key.

To confirm the fingerprint the *server* is actually presenting matches what
was **stored** in Secret Manager (rather than just what it's presenting
live), pipe the stored private key straight into `ssh-keygen -lf`:

```bash
gcloud secrets versions access latest --secret=hostedSftpHostKey \
  --project=argos-31415 | ssh-keygen -lf /dev/stdin
```

That prints the fingerprint of the *private* key, which is the same
fingerprint the *public* host key presents to clients — it's a fingerprint
of the key pair, not of one half. Note this command never echoes the key
material itself, only its fingerprint; don't redirect its stdin to a file
or otherwise capture it.

## Rotating the hook secret

1. Generate a new value and add it as a new version:
   ```bash
   openssl rand -base64 32 | gcloud secrets versions add hostedSftpHookSecret --project=argos-31415 --data-file=-
   ```
2. Update `HOSTED_SFTP_HOOK_SECRET` in both Argos credential bundles
   (`argosCredentials`, `ArgosCredentialsDevelopment`) to the same new value,
   then redeploy App Engine so it picks it up (`bootstrap.ts` reads the
   bundle at boot).
3. Reboot the VM (or just re-run `startup.sh` on it) so it re-renders
   `sftpgo.json` with the new secret:
   ```bash
   gcloud compute instances reset hosted-sftp --zone=us-west1-a
   ```
4. Confirm with `./setup.sh verify` that logins still work.

There's a brief window between step 2 and step 3 where the VM is still
sending the old secret and Argos expects the new one — every login attempt
in that window gets a 403 from the auth hook and the client's SFTP client
simply retries. Keep it short by doing steps 2 and 3 back to back.

## Rebuilding the VM

Because the host key lives in Secret Manager (not on the VM's disk) and the
config template is pushed fresh as instance metadata on every `vm` step, a
full rebuild keeps the same fingerprint and config:

```bash
gcloud compute instances delete hosted-sftp --zone=us-west1-a
export ARGOS_BASE_URL=... WORKER_SA=...
./apps/server/scripts/hosted-sftp/setup.sh vm
```

`startup.sh` runs on every boot of the new instance and re-fetches
everything it needs from Secret Manager and instance metadata — no manual
steps beyond re-running `vm`.

## How auth works, and what logs to check

Every SFTP login triggers SFTPGo's `external_auth_hook`, which calls Argos:
`POST /api/dev-tools/feed-data-tool/hosted-sftp/auth` with header
`X-Argos-Hook-Secret`. Argos looks up a `file` export whose
`destination_config` has `protocol: "statbid_sftp"` and a matching
`username`, checks the password or public key, and rejects unless the
export is enabled. A `sbi_` username is routed instead to the matching
enabled `feed_import` (source `sftp`) and gets an upload-capable user pinned
to `imports/<username>/`. See the design doc's "Auth endpoint" section for the
exact contract.

- **Argos side (App Engine logs):** every attempt is logged with the prefix
  `[hosted-sftp auth]` — username, IP, result, reason. Never the password or
  key. Allowed attempts end `export=<id>` or `import=<id>`; denied ones end
  `row=-`.
  ```bash
  gcloud logging read \
    'resource.type="gae_app" AND textPayload:"[hosted-sftp auth]"' \
    --project=argos-31415 --freshness=1d --limit=100 \
    --format="table(timestamp, textPayload)"
  ```
- **VM side:** SFTPGo's own log, via `journalctl`, reached through IAP (the
  admin sshd is on 2222, not 22):
  ```bash
  gcloud compute ssh hosted-sftp --zone=us-west1-a \
    --tunnel-through-iap --ssh-flag='-p 2222' \
    -- 'journalctl -u sftpgo -n 200 --no-pager'
  ```
- **Startup script output**, for boot/rebuild troubleshooting:
  ```bash
  gcloud compute ssh hosted-sftp --zone=us-west1-a \
    --tunnel-through-iap --ssh-flag='-p 2222' \
    -- 'journalctl -u google-startup-scripts -n 200 --no-pager'
  ```

## Cost note

One `e2-small` VM running continuously (~$13–14/month at current us-west1
pricing), one reserved static IP (free while attached to a running instance,
billed hourly if reserved but unattached), Cloud Storage at standard rates
for whatever clients actually store (feed exports are typically small and
short-lived — each scheduled run overwrites the previous file), and two
Secret Manager secrets (a few cents/month). No Cloud Run, Cloud Tasks or
Cloud SQL costs — this path doesn't touch any of those.

## Confirmed against upstream (no VERIFY needed)

- **SFTPGo APT repo.** `startup.sh` installs from `https://oss.sftpgo.com/apt`
  (key at `https://oss.sftpgo.com/apt/gpg.key`), with the codename read live
  from the VM's own `/etc/os-release` rather than hardcoded. Confirmed
  2026-09-23: `https://oss.sftpgo.com/apt/dists/bookworm/Release` resolves
  and lists Debian 12 packages for `amd64`/`arm64`; the key URL returns a
  valid PGP public key block. (An earlier draft of this runbook guessed
  `ftp.osuosl.org/pub/sftpgo/apt`, which 404s — that host doesn't serve
  SFTPGo's repo; don't use it.)
- **SFTPGo config fields** (`sftpgo.json.tmpl`): `filesystem.provider: 2`
  (Google Cloud Storage), `gcsconfig.automatic_credentials: 1` (Application
  Default Credentials), `gcsconfig.key_prefix`, `data_provider.driver:
  "sqlite"`, `external_auth_hook`/`external_auth_scope`, and every
  `common.defender` field — all confirmed against SFTPGo's own OpenAPI
  schema and its shipped default `sftpgo.json` on GitHub
  (`drakkan/sftpgo`, `main` branch, 2026-09-23).
- **The hook-secret header lives under `http.headers`, not `httpclient`.**
  SFTPGo's docs page calls the section "httpclient", but the config key is
  `http` (`mapstructure:"http"` in `internal/config/config.go`, v2.7.6). Under
  `httpclient` the header is silently ignored, SFTPGo loads `Headers:[]`, and
  every login fails with a 403 from Argos. To check a running server, look for
  `HTTPConfig:{... Headers:[...]}` in the `config loaded` line of
  `journalctl -u sftpgo` — it must not be `Headers:[]`.

If SFTPGo ever changes its packaging (a new host, a dropped Debian release),
`startup.sh`'s `install_sftpgo_if_missing` is the only place that needs to
change — everything else in this runbook is unaffected.
