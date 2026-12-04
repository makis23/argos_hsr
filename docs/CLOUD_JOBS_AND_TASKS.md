# Cloud Run Jobs & Cloud Tasks Setup

How the scheduled background jobs and the feed-data-tool pipeline are built,
deployed, and wired together in GCP. Written up 2026-08-08 after redeploying
the fix that removed Slack notifications from every Cloud Run Job.

---

## Two different kinds of deployable

| | Cloud Run **Jobs** | Cloud Run **Service** |
|---|---|---|
| Examples | `feed-data-tool-dispatcher`, `feed-data-tool-janitor`, `change-history-sync-job`, etc. | `feed-data-tool-worker` |
| Purpose | Short scheduled tasks, triggered by Cloud Scheduler | Long-lived HTTP server, triggered by Cloud Tasks push requests |
| Dockerfile | [Dockerfile.cloud-run-job](../Dockerfile.cloud-run-job) (repo root) | [apps/server/src/services/feed-data-tool-worker/Dockerfile](../apps/server/src/services/feed-data-tool-worker/Dockerfile) |
| Entrypoint | `apps/server/dist/cloud-run-jobs/run-job.js` | `apps/server/dist/services/feed-data-tool-worker/bootstrap.js` |
| Deploy verb | `gcloud run jobs update` | `gcloud run services update` (image bump) / `gcloud run deploy` (spec change) |
| Image tag (current) | `us-west1-docker.pkg.dev/argos-31415/argos-jobs/cloud-run-jobs:latest` | `us-west1-docker.pkg.dev/argos-31415/argos-jobs/feed-data-tool-worker:latest` |

---

## Cloud Run Jobs — the shared `run-job.js` wrapper

Every scheduled job (dispatcher, janitor, change-history-sync, etc.) is built
into **one shared image**. [run-job.ts](../apps/server/src/cloud-run-jobs/run-job.ts)
is the actual container entrypoint: it reads `JOB_NAME` from the environment,
auto-discovers the matching `.js` file in the same directory (any file
exporting a `run()` function), loads Secret Manager credentials, runs it, and
exits. Adding a new scheduled job means adding a new file to
`apps/server/src/cloud-run-jobs/` that exports `run(): Promise<string>` —
no wrapper/deploy-script changes needed, since discovery is automatic.

### Live jobs (confirmed against Cloud Scheduler, 2026-08-08)

| Cloud Run Job | Scheduler trigger | Cadence (UTC) |
|---|---|---|
| `feed-data-tool-dispatcher` | `feed-data-tool-dispatcher-schedule` | every 5 min |
| `feed-data-tool-janitor` | `feed-data-tool-janitor-schedule` | every 15 min |
| `reports-cache-sync` | `reports-cache-sync-schedule` | daily 10:30 |
| `confluence-gcs-sync-job` | `confluence-gcs-sync-schedule` | daily 02:00 |
| `change-history-sync-job` | `change-history-sync-schedule` | daily 01:00 |
| `conversion-lag-sync-job` | `conversion-lag-sync-schedule` | daily 03:00 |
| `search-term-grader-daily-sync-job` | `search-term-grader-daily-sync-schedule` | daily 04:00 |

All 7 run off the same `cloud-run-jobs:latest` image — rebuilding it and
running `gcloud run jobs update` affects every job in this table at once,
even though you only pass one job name per update command.

`test-alert-job` is separate — its own image (`argos-jobs/test-alert:latest`),
built by [deploy-cloud-run-job.sh](../apps/server/scripts/deploy-cloud-run-job.sh).
It's the dedicated sandbox for testing alert-posting code per the Slack rules
in the root `CLAUDE.md` — never repurpose it as a template for a real job.

### Rebuilding & redeploying the shared image

The build context must be the repo root, and `gcloud builds submit` only
picks up a file literally named `Dockerfile` — there is no `--dockerfile`
flag for it (that error surfaces immediately: "unrecognized arguments").
So `Dockerfile.cloud-run-job` has to be copied to `Dockerfile` temporarily:

```bash
cd ~/argos_v2
git pull origin main

cp Dockerfile.cloud-run-job Dockerfile
gcloud builds submit \
  --tag us-west1-docker.pkg.dev/argos-31415/argos-jobs/cloud-run-jobs:latest \
  --project=argos-31415 \
  .
rm Dockerfile
```

Watch for `Successfully tagged ...` and a `STATUS: SUCCESS` build summary.
The Dockerfile has a built-in gate (`RUN test -f apps/server/dist/cloud-run-jobs/run-job.js || exit 1`)
that fails the build if esbuild didn't emit the entrypoint.

**Cloud Run pins the image to a digest at update time, not at run time.**
Pushing a new image to the `:latest` tag does nothing to jobs already
pointing at it until you explicitly re-run the update — otherwise they keep
running whatever digest they were last pinned to, even though the tag now
points somewhere else. Update every job you want the new code in:

```bash
gcloud run jobs update feed-data-tool-dispatcher \
  --image us-west1-docker.pkg.dev/argos-31415/argos-jobs/cloud-run-jobs:latest \
  --region us-west1 --project=argos-31415

gcloud run jobs update feed-data-tool-janitor \
  --image us-west1-docker.pkg.dev/argos-31415/argos-jobs/cloud-run-jobs:latest \
  --region us-west1 --project=argos-31415

# repeat for any other job in the "Live jobs" table above that needs the update
```

To confirm what image a job is currently pinned to before/after:

```bash
gcloud run jobs describe JOB_NAME --region us-west1 --project=argos-31415 \
  --format="value(spec.template.spec.template.spec.containers[0].image)"
```

To run a job immediately instead of waiting for its next scheduled tick
(useful for verifying a deploy took effect):

```bash
gcloud run jobs execute JOB_NAME --region us-west1 --project=argos-31415
```

### History: Slack notifications

Every job run through `run-job.ts` used to post a "Cloud Run Job: X"
message to Slack channel `C081R7ZJ00Z` on completion (success with a
non-empty summary, or any failure). That `notifySlack()` helper was removed
entirely in commit `e318d138` ("removed slack spam from jobs", PR #769,
merged 2026-08-08) — no Cloud Run Job posts to Slack anymore. If any job
above is still on an old image digest, it will keep posting until its
`gcloud run jobs update` is re-run per the section above.

---

## Cloud Tasks — feed-data-tool pipeline

`feed-data-tool-dispatcher` doesn't do any import/export/materialize work
itself — it scans `feed_import` / `feed_export` for due rows every 5 minutes
and enqueues one Cloud Task per due row. The actual work happens in
`feed-data-tool-worker`, a Cloud Run **Service** that Cloud Tasks calls over
HTTP.

```
Cloud Scheduler (every 5 min)
        │
        ▼
feed-data-tool-dispatcher (Cloud Run Job)
        │  enqueues via cloud-tasks-client.ts
        ▼
Cloud Tasks queue (feed-import-queue / feed-export-queue)
        │  HTTP POST, OIDC-signed
        ▼
feed-data-tool-worker (Cloud Run Service)  →  POST /run/import or /run/export
```

### Queues (confirmed via `gcloud tasks queues list`, 2026-08-08)

| Queue | Max concurrent tasks | Max rate | Max attempts |
|---|---|---|---|
| `feed-import-queue` | 15 | 5/sec | 5 |
| `feed-export-queue` | 10 | 5/sec | 5 |

### Enqueue → auth → handle

- [cloud-tasks-client.ts](../apps/server/src/modules/dev-tools/feed-data-tool/pipelines/cloud-tasks-client.ts)
  is the only place tasks get created. It inserts the `feed_import_run` /
  `feed_export_run` row first (status `queued`), then calls
  `client.createTask()` with an OIDC token for `FEED_TASKS_SERVICE_ACCOUNT`,
  audience = `FEED_WORKER_URL`.
- Required env vars (validated in `apps/server/src/config/env.ts`):
  `FEED_TASKS_PROJECT`, `FEED_TASKS_LOCATION`, `FEED_IMPORT_QUEUE`,
  `FEED_EXPORT_QUEUE`, `FEED_WORKER_URL`, `FEED_TASKS_SERVICE_ACCOUNT`.
  Optional, supplied via the `argosCredentials` secret: `FEED_EGRESS_IP`,
  `FEED_WORKER_CALLER_SERVICE_ACCOUNTS` (see "Static egress IP" below).
- The worker verifies every incoming request's OIDC token in
  [cloud-tasks-auth.ts](../apps/server/src/services/feed-data-tool-worker/lib/cloud-tasks-auth.ts) —
  `/run/*` rejects anything not signed by `FEED_TASKS_SERVICE_ACCOUNT` for the
  worker's own URL as audience; `/fetch/url` additionally accepts the accounts
  listed in `FEED_WORKER_CALLER_SERVICE_ACCOUNTS` (App Engine). Skipped locally
  (`NODE_ENV !== 'production'`).
- Row-level and collection-level locking (`lock.ts`) is what makes retried
  Cloud Tasks deliveries safe — claims are conditional `UPDATE`s, so only one
  concurrent attempt wins; TTLs (**15 min** row lock, **10 min** collection
  lock — `ROW_LOCK_TTL_MINUTES` / `COLLECTION_LOCK_TTL_MINUTES` in
  [lock.ts](../apps/server/src/services/feed-data-tool-worker/lib/lock.ts))
  self-release if a worker dies mid-run. A live run heartbeats every 2 min and
  extends its own lock indefinitely, so the TTL is the crash-recovery window,
  not a work-duration allowance. `feed-data-tool-janitor` is the periodic
  cleanup for locks/runs that TTL'd out without a heartbeat.

### Worker deploy (confirmed config, 2026-09-12)

Concurrency 1, timeout 1800s, cpu=2, **memory=4Gi**, and
`NODE_OPTIONS=--max-old-space-size=3584` — one request fully owns an instance,
matching the "one request = one work unit" design in
[index.ts](../apps/server/src/services/feed-data-tool-worker/index.ts). The
authoritative table is
[FEED_DATA_TOOL_WORKER_CONFIG.md §2.7](FEED_DATA_TOOL_WORKER_CONFIG.md); read
it before any deploy that is not a plain image bump.

**For an ordinary code deploy, bump the image and nothing else.**
`gcloud run services update` patches the existing revision spec rather than
rebuilding it, so every knob above survives without being re-specified:

```bash
PROJECT=argos-31415
REGION=us-west1
IMAGE=$REGION-docker.pkg.dev/$PROJECT/argos-jobs/feed-data-tool-worker

cd ~/argos_v2
git checkout main && git pull origin main
git status --short          # `COPY . .` bakes the working tree, not HEAD

cp apps/server/src/services/feed-data-tool-worker/Dockerfile Dockerfile
gcloud builds submit --tag $IMAGE:latest --project $PROJECT .
rm Dockerfile

DIGEST=$(gcloud artifacts docker images describe $IMAGE:latest \
  --project $PROJECT --format="value(image_summary.digest)")
echo "Deploying $DIGEST"    # must differ from the digest currently serving

gcloud run services update feed-data-tool-worker \
  --region $REGION --project $PROJECT --image $IMAGE@$DIGEST
```

Use `gcloud run deploy` **only when a knob is genuinely changing**, and re-pass
the whole spec when you do:

```bash
gcloud run deploy feed-data-tool-worker \
  --image $IMAGE:latest \
  --region us-west1 --project=argos-31415 \
  --concurrency 1 --timeout 1800s --cpu 2 --memory 4Gi \
  --max-instances 30 --min-instances 0 --cpu-boost \
  --service-account argos-31415@appspot.gserviceaccount.com \
  --network=default --subnet=default --vpc-egress=all-traffic \
  --set-cloudsql-instances=argos-31415:us-west2:argos-db \
  --set-env-vars NODE_OPTIONS=--max-old-space-size=3584
```

⚠️ **Every flag in that second form is load-bearing.** `gcloud run deploy`
builds a fresh revision spec, so anything omitted is silently dropped:
`--network`/`--subnet`/`--vpc-egress` takes the static egress IP with it and
allowlisted feed sites start returning 403; `--set-cloudsql-instances` breaks
the database attachment; and `--set-env-vars NODE_OPTIONS=...` reverts the
heap to Node's default, which is what caused the August 2026 OOM run
(FEED_DATA_TOOL_WORKER_CONFIG.md §5.2). Nothing in the deploy output says any
of this happened. There is **no VPC connector** on this service — egress is
Direct VPC, so `--vpc-connector` is not a valid flag here.

Re-read the spec after every deploy and diff it against §2.7.

⚠️ **Merging to `main` deploys nothing here.** There is no build trigger on
either image; both are built by hand. A feature can sit in `main` for weeks
while production runs an older binary, with no symptom other than the feature
not working. Before debugging feed-data-tool behaviour that contradicts the
code, run the staleness check in
[FEED_DATA_TOOL_WORKER_CONFIG.md §4.0](FEED_DATA_TOOL_WORKER_CONFIG.md), and
see §6.1 there for which paths require which of the three surfaces to be
redeployed.

Note this one doesn't need the `--dockerfile` workaround explanation above
because its Dockerfile already lives outside the repo root — the `cp`/`rm`
around the build is the same trick, just documented inline in the file's own
header comment.

### Static egress IP (why the worker fetches URLs on App Engine's behalf)

Customer feed URLs behind Cloudflare and similar CDNs block requests from
unrecognised IPs. Cloud Run's default egress uses a large shared pool, so there
is no stable address for a site owner to allowlist. The worker is therefore
pinned to one:

| Resource | Name / value |
|---|---|
| Static IP | `argos-feed-egress-ip` → **34.127.54.202** (`FEED_EGRESS_IP`) |
| Cloud Router | `argos-nat-router-usw1` (us-west1) |
| Cloud NAT | `argos-feed-nat` |
| Subnet | `default` (us-west1), Private Google Access **on** — required so the
  worker can still reach Secret Manager and Cloud SQL under `all-traffic` |

Verify the NAT is actually in use:

```bash
gcloud compute routers get-nat-mapping-info argos-nat-router-usw1 \
  --region=us-west1 --project=argos-31415
```

**App Engine has no equivalent static IP**, so the import wizard's URL check
(`POST /url/inspect`) and schema discovery proxy their fetches to the worker's
`/fetch/url` route rather than calling out directly — see
[sources/url-proxy.ts](../apps/server/src/modules/dev-tools/feed-data-tool/sources/url-proxy.ts).
This requires App Engine's service account to hold `roles/run.invoker` on the
worker, and to be listed in `FEED_WORKER_CALLER_SERVICE_ACCOUNTS`. There is no
direct-fetch fallback in production on purpose: a wizard check that quietly
succeeded from App Engine's rotating IP would green-light an import that then
fails on every scheduled run.

`FEED_EGRESS_IP` is also surfaced in 401/403 error text, so whoever configures
an import can tell the site owner exactly what to allowlist.

---

## Checks platform — dispatcher, queue and worker

Scheduled checks (the successor to the App Engine cron alerts) run outside App
Engine. Schedules live in `check_definitions` and are edited from Dev Tools →
Alerts Manager, so **adding, stopping or re-timing a check never touches
`cron.yaml`**. Adding a *new* check is still a code change, so it needs the two
image rebuilds below.

```
Cloud Scheduler (every 5 min)
        │
        ▼
checks-dispatcher (Cloud Run Job, shared cloud-run-jobs image)
        │  due rows in check_definitions → check_runs row + one Cloud Task each
        ▼
Cloud Tasks queue: checks-queue
        │  HTTP POST /run/check {runId}, OIDC-signed by checks-tasks-invoker
        ▼
checks-worker (Cloud Run Service) → runner → V2 Issue Writer → issues / issue_* tables
                                            → check_deliveries (Slack, keyed by fingerprint)
```

The checks platform owns scheduling, per-client config, mutes and delivery
(`check_definitions`, `check_client_config`, `check_runs`, `check_deliveries`).
Issues are stored only through the V2 Issue Writer
([jobs/services/issues](../apps/server/src/modules/jobs/services/issues/)):
one `issue_check_runs` row per target per batch, issues in `issues`, history
in `issue_observations` / `issue_measures`.

- Code: [modules/checks](../apps/server/src/modules/checks/) (core/ = shared
  runner, checks/ = one folder per check, checks/template/ = start here).
- Dispatcher entry: [checks-dispatcher.ts](../apps/server/src/cloud-run-jobs/checks-dispatcher.ts)
  — auto-discovered by `run-job.js`, no wrapper changes.
- Worker: [services/checks-worker](../apps/server/src/services/checks-worker/).
- Local dev: no queue. `pnpm dev` runs checks in-process on their schedule and
  never touches `next_run_at` (dev and prod share the argos DB). Set
  `CHECKS_DEV_RUN_ON_STARTUP=true` to also run every enabled check once, a
  minute after boot. Outside production Slack delivery never goes above
  `test` (#test-channel, no tags).
- A local run is a **dry run**: it evaluates and records its would-be
  deliveries (`environment = development`) but never calls the issue writer,
  so nothing local reaches the issue tables. Only production runs write issues.

### One-time provisioning

Run once, in order. Nothing here was created from a session — confirm each
resource doesn't already exist before creating it.

```bash
PROJECT=argos-31415
REGION=us-west1
AR=$REGION-docker.pkg.dev/$PROJECT/argos-jobs

# 1. Invoker identity Cloud Tasks signs its requests with
gcloud iam service-accounts create checks-tasks-invoker \
  --display-name="Checks Cloud Tasks invoker" --project=$PROJECT

# 2. Queue — one check run per task; retries cover worker crashes only
#    (a run that fails on its own logic answers 200 and is not retried).
gcloud tasks queues create checks-queue \
  --location=$REGION --project=$PROJECT \
  --max-concurrent-dispatches=5 --max-dispatches-per-second=1 \
  --max-attempts=3 --min-backoff=60s

# 3. Worker image + service
cp apps/server/src/services/checks-worker/Dockerfile Dockerfile
# tsc needs more than the default machine's RAM — see the Dockerfile header
gcloud builds submit --tag $AR/checks-worker:latest --project $PROJECT --machine-type=e2-highcpu-8 .
rm Dockerfile

gcloud run deploy checks-worker \
  --image $AR/checks-worker:latest \
  --region $REGION --project=$PROJECT \
  --no-allow-unauthenticated \
  --concurrency 1 --timeout 1800s --cpu 1 --memory 2Gi \
  --max-instances 5 --min-instances 0 \
  --service-account argos-31415@appspot.gserviceaccount.com \
  --set-cloudsql-instances=argos-31415:us-west2:argos-db

WORKER_URL=$(gcloud run services describe checks-worker \
  --region $REGION --project $PROJECT --format='value(status.url)')

# 4. Let the invoker call the worker, and let the dispatcher's identity
#    enqueue tasks that act as the invoker
gcloud run services add-iam-policy-binding checks-worker \
  --region $REGION --project $PROJECT \
  --member=serviceAccount:checks-tasks-invoker@$PROJECT.iam.gserviceaccount.com \
  --role=roles/run.invoker
gcloud iam service-accounts add-iam-policy-binding \
  checks-tasks-invoker@$PROJECT.iam.gserviceaccount.com --project $PROJECT \
  --member=serviceAccount:argos-31415@appspot.gserviceaccount.com \
  --role=roles/iam.serviceAccountUser
gcloud projects add-iam-policy-binding $PROJECT \
  --member=serviceAccount:argos-31415@appspot.gserviceaccount.com \
  --role=roles/cloudtasks.enqueuer
```

5. Add to the **argosCredentials** secret (read by the worker, the dispatcher
   and App Engine at boot — a secret edit stays dormant until each redeploys):

   ```
   CHECKS_WORKER_URL=<WORKER_URL from step 3>
   CHECKS_TASKS_SERVICE_ACCOUNT=checks-tasks-invoker@argos-31415.iam.gserviceaccount.com
   ```

   `CHECKS_TASKS_PROJECT`, `CHECKS_TASKS_LOCATION` and `CHECKS_QUEUE` default
   to `argos-31415` / `us-west1` / `checks-queue`. Redeploy `checks-worker`
   after the secret change so it picks the values up.

```bash
# 6. Dispatcher job on the shared image (rebuild it first per
#    "Rebuilding & redeploying the shared image" so checks-dispatcher.js exists)
gcloud run jobs create checks-dispatcher \
  --image $AR/cloud-run-jobs:latest \
  --region $REGION --project $PROJECT \
  --set-env-vars JOB_NAME=checks-dispatcher,NODE_ENV=production \
  --service-account argos-31415@appspot.gserviceaccount.com \
  --set-cloudsql-instances=argos-31415:us-west2:argos-db \
  --task-timeout 300s --max-retries 0

# 7. Trigger every 5 minutes
gcloud scheduler jobs create http checks-dispatcher-schedule \
  --location $REGION --project $PROJECT \
  --schedule="*/5 * * * *" --time-zone="UTC" \
  --uri="https://run.googleapis.com/v2/projects/$PROJECT/locations/$REGION/jobs/checks-dispatcher:run" \
  --http-method=POST \
  --oauth-service-account-email=argos-31415@appspot.gserviceaccount.com

# 8. Verify: run once, then look at check_runs
gcloud run jobs execute checks-dispatcher --region $REGION --project $PROJECT
```

Compare the flags on steps 3 and 6 with an existing job
(`gcloud run jobs describe change-history-sync-job …`) before running them —
if the live jobs use a different service account or VPC egress, match them.

The first dispatch only sets `next_run_at` for each check; the first real run
happens at the next scheduled slot (GMC product disapprovals: 20:00 UTC).

### Deploying check code changes

Like the feed worker, **merging to `main` deploys nothing**. A change under
`modules/checks/` needs both images rebuilt:

1. `checks-worker` — build + `gcloud run services update checks-worker --image …@<digest>`
   (same digest discipline as the feed worker above).
2. `cloud-run-jobs` shared image + `gcloud run jobs update checks-dispatcher`
   — only strictly needed when a check is added/renamed (the dispatcher
   creates its `check_definitions` row), but keep them in step.

Schema is in [checks-platform-schema.sql](checks-platform-schema.sql) (manual,
no migration runner).
