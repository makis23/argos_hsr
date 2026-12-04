# Argos V2 App Engine Deployment Guide

**Using Cloud Shell on GCP (No SDK Required)**

---

## 🚀 Deployment Steps

### 🔧 Initial Setup

```bash
# Access Cloud Shell
# No need to install gcloud SDK as it's pre-installed in Cloud Shell

git clone https://github.com/statbid/argos_v2.git
cd argos_v2
npm install -g pnpm
```

### 📦 Required Global Dependencies

```bash
# Install required global packages
npm install -g typescript vite
```

---

## ⚙️ Build Process

```bash
# Install dependencies
pnpm install

# Build packages in order
# Always remove tsconfig.tsbuildinfo first — composite builds survive `rimraf dist`,
# so tsc re-emits only changed files and you get a partial dist (missing bootstrap.js etc.)
cd packages/types
rm -f tsconfig.tsbuildinfo
pnpm build

# Build server
cd ../../apps/server
rm -f tsconfig.tsbuildinfo
pnpm build

# Build client with production URL
cd ../client
VITE_API_URL=https://app.statbid.com pnpm build

# VERIFY the client build — must print CLEAN. Vite bakes VITE_API_URL in at
# build time; if it wasn't set, every API call and the Google login redirect
# point at http://localhost:5000 (2026-07-25 incident, version 20260724t231147).
grep -l "localhost:5000" dist/assets/*.js && echo "BROKEN — rebuild with VITE_API_URL set" || echo CLEAN
```

---

## 📁 Deployment Directory Setup

```bash
cd ~/argos_v2

# FIRST: salvage the production app.yaml. The repo-root app.yaml is a STALE
# TEMPLATE (nodejs20, empty env values — and empty values block the bootstrap's
# Secret Manager injection). The real, fully-filled app.yaml exists ONLY here
# in deploy/ — wiping the folder without saving it loses it.
test -f deploy/app.yaml && cp deploy/app.yaml /tmp/app.yaml.prod

# THEN start from a fresh deploy folder. `cp -r` over a stale one overwrites
# files but never REMOVES outputs of source files that were deleted or renamed —
# e.g. the pre-refactor service.js survived next to the new service/ package and
# Node resolved require('./service') to the stale monolith in prod
# (2026-07-24 incident, versions sbmm-performance-fixes-03 / 20260724t215358).
rm -rf deploy   # use `sudo rm -rf deploy` if old root-owned files remain

# Create deployment directories
mkdir -p deploy/static
mkdir -p deploy/certs

# Copy SSL certificates into deploy/certs/
#the needed certificates are server-ca.pem, client-key.pem and client-cert.pem


# Copy server files
cp -r apps/server/dist/* deploy/
cp apps/server/package.json deploy/


# Create server entry point
echo "require('./bootstrap.js');" > deploy/server.js

# Copy client build
cp -r apps/client/dist/* deploy/static/


## Restore the salvaged production app.yaml (saved at the top of this section).
## Do NOT use the repo-root app.yaml — it is a stale unfilled template.
cp /tmp/app.yaml.prod deploy/app.yaml

## If /tmp/app.yaml.prod does not exist (fresh Cloud Shell, deploy/ was already
## gone), reconstruct it from the last working deployed version:
##   gcloud app versions describe <GOOD_VERSION> --service=default --format=yaml
## and rebuild the file from its runtime/envVariables/handlers/scaling sections
## (see the "Secrets & app.yaml" section below).

# Copy the privacy policy 
cp apps/client/privacy-policy.html deploy/static/


# Copy the .cloudignore file
cp ~/argos_v2/.gcloudignore ~/argos_v2/deploy/




# Copy the dictionaries
# Do NOT use sudo here — it creates root-owned files that later need `sudo rm -rf deploy`
mkdir -p deploy/modules/sem/feed-quality-check/dictionaries
cp -r apps/server/src/modules/sem/feed-quality-check/dictionaries/* deploy/modules/sem/feed-quality-check/dictionaries/



```

---

## 🔐 Secrets & app.yaml

How configuration actually reaches the server in production — there are TWO layers:

1. **`deploy/app.yaml` `env_variables`** — the primary source today. The production
   app.yaml carries the full set of filled values (DB, OAuth, API tokens). It is
   NOT in git; it lives only in the Cloud Shell `deploy/` folder — which is why the
   setup section salvages it before `rm -rf deploy`.
2. **Secret Manager fallback** — at startup, `bootstrap.js` (from
   `apps/server/src/bootstrap.ts`) fetches the `argosCredentials` secret (a JSON
   object) from this project's Secret Manager and merges each key into
   `process.env` — but **only for keys that are `undefined`**. An empty-string
   value in app.yaml therefore BLOCKS injection for that key: the stale repo-root
   app.yaml template with its empty values must never be deployed.

There is no per-deploy Secret Manager setup — the secret and the App Engine service
account's `roles/secretmanager.secretAccessor` grant are one-time project setup that
already exists. Operations you may actually need:

```bash
# Inspect which keys the secret currently carries (values redacted by jq keys)
gcloud secrets versions access latest --secret=argosCredentials | jq 'keys'

# Update the secret (new JSON file becomes the new latest version)
gcloud secrets versions add argosCredentials --data-file=creds.json
```

Entrypoint note: the deployed versions define NO custom entrypoint — App Engine runs
`npm start` → `node server.js` → `require('./bootstrap.js')`, which does the secret
merge and then starts the server. `deploy/bootstrap.js` missing from the bundle =
crash-looping version (2026-06-11 incident).

---

## 📥 Install Production Dependencies

```bash
cd deploy


sudo apt install jq
```


```bash
# Create a minimal package.json for production

jq '{
  name: "argos-deploy",
  version: "1.0.0",
  engines: { node: ">=20.0.0" },
  scripts: { start: "node server.js" },
  dependencies: .dependencies
}' package.json > package.tmp.json && mv package.tmp.json package.json


```

### ⛔ Vendor `@argos/types` — REQUIRED, do not skip

The step above copies the dependency list from `apps/server/package.json`, which declares
`"@argos/types": "file:../../packages/types"`. That path is relative to the monorepo and
**does not exist on App Engine**, where the app root is `/workspace`. If you deploy as-is,
`@argos/types` never gets installed and the server crashes on startup with
`Cannot find module '@argos/types'` — every instance fails, warmup returns 500/503.

Copy the built types package into the bundle and repoint the dependency at it:

```bash
# from inside deploy/
mkdir -p vendor/argos-types
cp -r ../packages/types/dist ../packages/types/package.json vendor/argos-types/

jq '.dependencies["@argos/types"] = "file:./vendor/argos-types"' package.json > package.tmp.json && mv package.tmp.json package.json
```

Verify both before deploying — if either line is missing, **stop**:

```bash
grep '"@argos/types"' package.json          # must show file:./vendor/argos-types
ls vendor/argos-types/dist/cjs/index.js     # must exist
```

## Important, do NOT run npm install or pnpm install in deploy folder as 'package-lock.json' should NOT exist in deploy folder 


---

## 🚀 Deploy to Google Cloud App Engine

```bash
# Deploy to App Engine 

# VERIFY the bundle first — must print CLEAN. A stale pre-refactor service.js
# shadows the whole service/ package at require() time (2026-07-24 incident).
test ! -f modules/dev-tools/test-api-calls/shopify-api/service.js && echo CLEAN || echo "STALE service.js — rebuild the deploy folder from scratch"

#The version names can be based on features or conventions
# Use --no-promote flag to test deployments without redirecting traffic
gcloud app deploy app.yaml --version=version-name --no-promote


# Use this to deploy redirecting traffic
gcloud app deploy app.yaml --version=version-name


```

---

## 📜 Verify Deployment

Deploy with `--no-promote` first, then verify the version actually boots **before** sending
traffic to it. A version that crash-loops will hang traffic migration forever (warmup plus
`min_idle_instances` waits for a healthy instance that never arrives).

```bash
# 1. Did the process fail to load a module? Empty output = good.
gcloud logging read 'resource.type="gae_app" AND resource.labels.version_id="VERSION_ID" AND "Cannot find module"' \
  --limit=5 --freshness=15m

# 2. Did any instance fail to start? Empty output = good.
gcloud logging read 'resource.type="gae_app" AND resource.labels.version_id="VERSION_ID" AND severity>=ERROR' \
  --limit=10 --freshness=15m

# 3. Health check against the version URL (returns DB status)
curl -s https://VERSION_ID-dot-argos-31415.wl.r.appspot.com/health

# 4. Live logs
gcloud app logs tail -s default
```

Note: OAuth login cannot be tested on a `--no-promote` version URL — the Google OAuth client
only authorizes `app.statbid.com` callbacks. Verify with `/health` instead, then promote.

Once verified, send traffic to it:

```bash
gcloud app services set-traffic default --splits=VERSION_ID=1 --quiet
```

### ↩️ Rollback

If a promoted version misbehaves, point traffic back at the last known-good version:

```bash
gcloud app versions list --sort-by=~version.createTime --limit=10   # find the good one
gcloud app services set-traffic default --splits=GOOD_VERSION_ID=1 --quiet
```


## 📂 Directory Structure After Deployment

```
deploy/
├── certs/
│   ├── server-ca.pem
│   ├── client-key.pem
│   └── client-cert.pem
├── static/          # Client build
├── server.js        # Entry point
├── package.json
└── app.yaml
```

---

## ⚠️ Common Issues

### 1. **Build Failures**
   - Ensure all needed dependencies are installed


### 2. **Deployment Failures**
   - Verify app.yaml configuration
   - Check SSL certificate paths
   - Ensure all environment variables are set

### 3. **Index.js Not Found or dist Not Created**
   If the error states that `index.js` is missing or the `dist` folder is not created when building the server, run:
   
   ```bash
   cd ../apps/server
   rm -rf node_modules pnpm-lock.yaml
   rm tsconfig.tsbuildinfo
   pnpm install
   pnpm add -D @types/node @types/passport @types/passport-google-oauth20
   pnpm build
   ```

   ### 4. ** Cannot find file at @/file in imports**
   Change imports with this problem to use the path like ../../../file instead of @/file

### 5. **`Cannot find module '@argos/types'` — instances fail to start**

   Symptom: warmup requests return 500 (`The request failed because the instance could not
   start successfully`) then 503, and stderr shows the container exiting 1 with a require
   stack ending at `PmaxChannelPerformanceService.js`.

   Cause: the vendor step was skipped, so `deploy/package.json` still points at
   `file:../../packages/types`. See the "Vendor `@argos/types`" section above.

   Why one package takes down the whole server: exactly one server file imports **runtime
   values** (not just types) from `@argos/types` —
   `apps/server/src/modules/sem/pmax-channel-performance/services/PmaxChannelPerformanceService.ts`
   imports the constants `PMAX_CHANNEL_DATA_START` and `PMAX_NO_LABEL_SENTINEL`. Every other
   `@argos/types` import in the server is type-only and gets erased at compile time, but this
   one survives as a real `require()` and sits on the router import chain loaded at boot.

   To confirm a bundle is correct before deploying, check the deployed manifest:

   ```bash
   gcloud app versions describe VERSION_ID --service=default --format=json \
     | jq '[.deployment.files | keys[] | select(startswith("vendor/"))] | length'
   ```

   A healthy bundle reports ~352 vendor files. `0` means the deploy will crash.

### 6. **Stale files in the deploy folder**

   `~/argos_v2/deploy` persists between Cloud Shell sessions and accumulates files from
   modules that have since been deleted from the source tree. Mostly these are inert bloat —
   but when a source refactor turns a FILE into a FOLDER (e.g. `service.ts` → `service/`),
   the stale `service.js` output SHADOWS the new package: Node resolves `require('./service')`
   to `service.js` first, so the new code deploys but never loads (2026-07-24 incident).
   Always rebuild the folder from scratch (`rm -rf deploy`) — the Part A block does this.

### 7. **`google-auth-library` type errors — 16 errors in 5 files (GMC/GA4/AB-testing)**

   Symptom: a full clean build fails with `TS2322/TS2769 ... Types have separate declarations
   of a private property` naming TWO paths like `.pnpm/google-auth-library@10.9.1/...` vs
   `.pnpm/google-auth-library@10.5.0/...`.

   Cause: two copies of `google-auth-library` in `node_modules` — the server's direct
   dependency resolved to a newer version than the copy pinned inside the `googleapis` /
   `@google-analytics/data` subtree. TypeScript treats classes with `#private` fields as
   incompatible across copies. Incremental builds (stale `tsconfig.tsbuildinfo`) can hide
   this for weeks; the first truly clean build surfaces it.

   Fix (verified 2026-07-25): pin the direct dependency in `apps/server/package.json` to the
   SAME version the Google SDK subtree uses, then reinstall:

   ```bash
   ls node_modules/.pnpm | grep ^google-auth-library@   # find the SDK subtree's version
   jq '.dependencies["google-auth-library"] = "10.5.0"' apps/server/package.json > /tmp/p.json && mv /tmp/p.json apps/server/package.json
   pnpm install
   ```

   Commit the resulting `apps/server/package.json` + `pnpm-lock.yaml` changes, and don't
   bump `google-auth-library` without re-checking the duplicate listing above.
   (`pnpm dedupe google-auth-library` was tried first and did NOT collapse the duplicate —
   the lockfile keeps the SDK subtree pinned.)

---

## 🛠️ Managing Deployments

```bash
# List all versions of your app
gcloud app versions list

# Stop older versions to avoid billing
gcloud app versions stop VERSION_ID

# Delete old versions when no longer needed
gcloud app versions delete VERSION_ID

# Clean up multiple versions (example)
gcloud app versions stop 20250216t224607 20250226t210645 20250226t211155 20250226t211643
gcloud app versions delete 20250216t224607 20250226t210645 20250226t211155 20250226t211643
```

By using the `--version` flag during deployment, you can update the same version instead of creating new ones each time.

---

## 🧹 Cleanup

**Do NOT casually delete `deploy/` after a deploy** — `deploy/app.yaml` is the only copy
of the filled production config (see Secrets & app.yaml), and the quick-redeploy flow
salvages it from there. If you must reclaim space, save the config first:

```bash
cd ~/argos_v2
cp deploy/app.yaml ~/app.yaml.prod.backup
rm -rf deploy
```




## Quick Redeploy (verified 2026-07-25, version clean-rebuild-01)

The whole flow as **three separate pastes**. Run them one at a time and check for the
OK marker at the end of each — Cloud Shell silently truncates very large pastes (a
dropped `gcloud app deploy` line looks like success), which is why this is split.

Every part is wrapped in `bash -e`, so the first failing command aborts the rest
instead of deploying a broken bundle.

**Part A — build, bundle, gates.** Must end with `PART A OK`:

```bash
bash -e <<'PART_A'
cd ~/argos_v2
test -f deploy/app.yaml || { echo "FATAL: deploy/app.yaml missing — see Secrets & app.yaml section"; exit 1; }
cp deploy/app.yaml /tmp/app.yaml.prod
pnpm install
cd packages/types   && rm -f tsconfig.tsbuildinfo && rm -rf dist && pnpm build
cd ../../apps/server && rm -f tsconfig.tsbuildinfo && rm -rf dist && pnpm build
cd ../client        && rm -rf dist && VITE_API_URL=https://app.statbid.com pnpm build
ls dist/assets/*.js >/dev/null
! grep -q "localhost:5000" dist/assets/*.js
cd ~/argos_v2
rm -rf deploy
mkdir -p deploy/static
cp -r apps/server/dist/* deploy/
cp apps/server/package.json deploy/
echo "require('./bootstrap.js');" > deploy/server.js
cp -r apps/client/dist/* deploy/static/
cp apps/client/privacy-policy.html deploy/static/
cp .gcloudignore deploy/
cp /tmp/app.yaml.prod deploy/app.yaml
mkdir -p deploy/modules/sem/feed-quality-check/dictionaries
cp -r apps/server/src/modules/sem/feed-quality-check/dictionaries/* deploy/modules/sem/feed-quality-check/dictionaries/
cd deploy
jq '{name:"argos-deploy",version:"1.0.0",engines:{node:">=20.0.0"},scripts:{start:"node server.js"},dependencies:.dependencies}' package.json > package.tmp.json && mv package.tmp.json package.json
mkdir -p vendor/argos-types
cp -r ../packages/types/dist ../packages/types/package.json vendor/argos-types/
jq '.dependencies["@argos/types"] = "file:./vendor/argos-types"' package.json > package.tmp.json && mv package.tmp.json package.json
grep -q 'file:./vendor/argos-types' package.json
ls vendor/argos-types/dist/cjs/index.js >/dev/null
test -f bootstrap.js
test ! -f modules/dev-tools/test-api-calls/shopify-api/service.js
ls static/assets/*.js >/dev/null
! grep -q "localhost:5000" static/assets/*.js
echo "PART A OK — bundle clean, ready to deploy"
PART_A
```

**Part B — deploy with NO traffic, verify it boots.** Set `V` to your version name.
Must end with `PART B OK`:

```bash
bash -e <<'PART_B'
V=my-version-name
cd ~/argos_v2/deploy
gcloud app deploy app.yaml --version=$V --no-promote --quiet --project=argos-31415
echo "Waiting for the version to boot..."
ok=""
for i in $(seq 1 12); do
  if curl -sf "https://$V-dot-argos-31415.wl.r.appspot.com/health" -o /tmp/health.out; then ok=1; break; fi
  sleep 15
done
test -n "$ok" || { echo "HEALTH FAILED — do NOT promote; run: gcloud app logs tail -s default"; exit 1; }
echo "health:"; cat /tmp/health.out; echo
echo "PART B OK — safe to promote"
PART_B
```

**Promote** (only after `PART B OK`; remember OAuth can't be tested on the version URL):

```bash
gcloud app services set-traffic default --splits=my-version-name=1 --quiet --project=argos-31415
```

```bash
# Only when cron.yaml actually changed:
gcloud app deploy cron.yaml
```
