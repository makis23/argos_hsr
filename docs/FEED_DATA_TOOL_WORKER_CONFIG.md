# Feed Data Tool — Worker & Dispatcher Configuration

Reference for tuning the feed-data-tool pipeline. Written 2026-09-07 from the
code in `main` plus measurements taken against production `argos` over the
Cloud SQL tunnel.

Companion to [CLOUD_JOBS_AND_TASKS.md](CLOUD_JOBS_AND_TASKS.md), which covers
how these things are built and deployed. This file covers **what the knobs are
currently set to, where each value lives, and what the measured load actually
is** — so a tuning decision can be made from numbers rather than guesses.

---

## 1. The moving parts

```
Cloud Scheduler (every 5 min)
        │
        ▼
feed-data-tool-dispatcher ......... Cloud Run Job. Scans due rows, enqueues, exits.
        │
        ▼
Cloud Tasks (feed-import-queue / feed-export-queue / feed-compare-queue)
        │  HTTP POST + OIDC
        ▼
feed-data-tool-worker ............. Cloud Run Service. 1 request = 1 work unit.
        │
        ├── Phase A: fetch → staging table (per import)
        └── Phase B: materialize → feed_materialized_row (per COLLECTION)

feed-data-tool-janitor ............ Cloud Run Job, every 15 min. Lock/run recovery.
```

---

## 2. Configuration inventory

Every tunable, grouped by where it lives. **Values marked GCP are not in the
repo** — they only exist on the deployed resource, so §4's commands are the
only way to confirm them.

### 2.1 In code — dispatcher

| Knob | Value | Location |
|---|---|---|
| Scan cadence | every 5 min | Cloud Scheduler (GCP) |
| Requeue guard | `REQUEUE_GUARD_MINUTES = 10` | [feed-data-tool-dispatcher.ts:17](../apps/server/src/cloud-run-jobs/feed-data-tool-dispatcher.ts#L17) |
| Due-row selection | `is_enabled AND is_schedule_enabled AND next_run_at <= NOW() AND lock free` | same file |
| Batching | none — one task per due row, unbounded per tick | same file |

The requeue guard is what stops a row whose task is still sitting in the queue
from being re-selected on the next 5-minute tick. If a task is lost entirely,
the row becomes due again after 10 minutes — self-healing.

### 2.2 In code — Cloud Tasks enqueue

| Knob | Value | Location |
|---|---|---|
| `dispatchDeadline` | `1800s` (Cloud Tasks maximum) | [cloud-tasks-client.ts:24](../apps/server/src/modules/dev-tools/feed-data-tool/pipelines/cloud-tasks-client.ts#L24) |

1800s is a hard ceiling, not a chosen value — it is the largest deadline Cloud
Tasks accepts. Nothing goes above it without moving off Cloud Tasks.

### 2.3 In code — worker request budget

| Knob | Value | Location |
|---|---|---|
| In-request budget | `REQUEST_BUDGET_MS = 28 min` | [import-pipeline.service.ts:42](../apps/server/src/modules/dev-tools/feed-data-tool/pipelines/import-pipeline.service.ts#L42) |
| Staging write batch | `STAGING_WRITE_BATCH = 500` | [import-pipeline.service.ts:43](../apps/server/src/modules/dev-tools/feed-data-tool/pipelines/import-pipeline.service.ts#L43) |
| Materialize read batch | `READ_BATCH_SIZE = 2000` | [materialize.service.ts:55](../apps/server/src/modules/dev-tools/feed-data-tool/pipelines/materialize.service.ts#L55) |
| Materialize write batch | `WRITE_BATCH_SIZE = 500` | [materialize.service.ts:56](../apps/server/src/modules/dev-tools/feed-data-tool/pipelines/materialize.service.ts#L56) |
| Unmatched-key report cap | `UNMATCHED_KEYS_CAP = 200` | [materialize.service.ts:57](../apps/server/src/modules/dev-tools/feed-data-tool/pipelines/materialize.service.ts#L57) |

**The 28-minute budget only governs the collection-lock wait.** Whatever Phase A
does not spend becomes lock-wait budget; when it runs out the run fails
`retryable` and Cloud Tasks re-attempts. Once the lock is held, materialize
itself runs unbudgeted — there is no check that stops it at 28 minutes.

### 2.4 In code — locks

| Knob | Value | Location |
|---|---|---|
| Row lock TTL | `ROW_LOCK_TTL_MINUTES = 15` | [lock.ts:16](../apps/server/src/services/feed-data-tool-worker/lib/lock.ts#L16) |
| Collection lock TTL | `COLLECTION_LOCK_TTL_MINUTES = 10` | [lock.ts:17](../apps/server/src/services/feed-data-tool-worker/lib/lock.ts#L17) |
| Heartbeat interval | `HEARTBEAT_INTERVAL_MS = 2 min` | [lock.ts:18](../apps/server/src/services/feed-data-tool-worker/lib/lock.ts#L18) |
| Lock-wait poll | 2s | `waitForCollectionLock` |

TTLs are the **crash-recovery window, not a work-duration allowance**: a live
run heartbeats and extends its own lock indefinitely, so only a dead holder
lets the lock lapse. Sizing them for the slowest imaginable materialize would
just mean a dead worker blocks its row for that entire window.

> [CLOUD_JOBS_AND_TASKS.md](CLOUD_JOBS_AND_TASKS.md) used to state "45 min row
> lock, 30 min collection lock"; corrected 2026-09-14 to match the code.

### 2.5 In code — janitor

| Knob | Value | Location |
|---|---|---|
| Grace past `lock_expires_at` | `GRACE_MINUTES = 5` | [feed-data-tool-janitor.ts:11](../apps/server/src/cloud-run-jobs/feed-data-tool-janitor.ts#L11) |
| Stale-`queued` threshold | `STALE_QUEUED_HOURS = 6` | [feed-data-tool-janitor.ts:12](../apps/server/src/cloud-run-jobs/feed-data-tool-janitor.ts#L12) |
| Cadence | every 15 min | Cloud Scheduler (GCP) |

### 2.6 In code — database pool

| Knob | Value | Location |
|---|---|---|
| `connectionLimit` (prod) | `10` | [database.ts:49](../apps/server/src/config/database.ts#L49) |
| `waitForConnections` | `true` | same |
| Cloud SQL `max_connections` | `4030` (measured) | server variable |

`database.ts` is a shared service — off-limits per the root `CLAUDE.md`. Noted
here only because the worker's own header comment does the connection math
against a pool size of 5 (see §5.5).

### 2.7 On GCP only — worker service

**Re-read from the live revision spec 2026-09-12** via §4.1, not from the other
doc. `gcloud run deploy` rebuilds the revision spec from scratch and silently
drops anything not passed again, so re-read it after every deploy.

| Knob | Live value | Notes |
|---|---|---|
| `--concurrency` | `1` | One request fully owns an instance. Load-bearing for the design. |
| `--timeout` | `1800s` | Matches `dispatchDeadline`. |
| `--cpu` | `2` | |
| `--memory` | **`4Gi`** | Raised from 2Gi. See §5.2 — still the binding constraint. |
| `NODE_OPTIONS` | **`--max-old-space-size=3584`** | Set on the service, not in the image. 3584 MB of 4096 MB. |
| `--min-instances` | `0` (no `minScale` annotation) | Cold start on every idle→busy transition. |
| `--max-instances` | `30` (`maxScale`) | Massively above measured peak of ~1.2 — see §5.3. |
| `--cpu-boost` | `true` (`startup-cpu-boost`) | Helps the cold start. |
| `--network` / `--subnet` | `default` / `default` | **Direct VPC egress**, via the `run.googleapis.com/network-interfaces` annotation. |
| `--vpc-egress` | `all-traffic` | Required for the static egress IP. |
| `--set-cloudsql-instances` | `argos-31415:us-west2:argos-db` | Dropped silently if omitted on redeploy. |
| `--service-account` | `argos-31415@appspot.gserviceaccount.com` | |

> ⚠️ There is **no VPC connector** on this service. Egress is Direct VPC
> (`network-interfaces: [{"network":"default","subnetwork":"default"}]`), so
> `--vpc-connector` is not a valid flag here — a deploy that passes it fails,
> and one that passes `--vpc-egress` without `--network`/`--subnet` is
> rejected too. An earlier revision of this table listed a connector; it was
> wrong. [CLOUD_JOBS_AND_TASKS.md](CLOUD_JOBS_AND_TASKS.md) has the correct
> `--network=default --subnet=default` form.

> ⚠️ Nothing in the repo sets the heap flag — `Dockerfile`'s `CMD` is a bare
> `node bootstrap.js` — so the only record that the worker runs with a 3584 MB
> heap is the service spec itself. A redeploy that forgets
> `--set-env-vars NODE_OPTIONS=...` silently reverts the heap to Node's
> default and reintroduces the §5.2 OOMs.

**Prefer `gcloud run services update` over `gcloud run deploy`.** When the only
thing changing is the image — which is the case for every ordinary code
deploy — `update` patches the existing revision spec instead of rebuilding it,
so every knob in the table above survives without being re-specified:

```bash
DIGEST=$(gcloud artifacts docker images describe \
  us-west1-docker.pkg.dev/argos-31415/argos-jobs/feed-data-tool-worker:latest \
  --project argos-31415 --format="value(image_summary.digest)")

gcloud run services update feed-data-tool-worker \
  --region us-west1 --project argos-31415 \
  --image us-west1-docker.pkg.dev/argos-31415/argos-jobs/feed-data-tool-worker@$DIGEST
```

Deploying by digest rather than by `:latest` makes the revision's pinned image
unambiguous in `gcloud run revisions list`, which is what §4.0 reads. Reserve
`gcloud run deploy` for when a knob in the table is genuinely changing, and
re-pass the whole table when you do.

### 2.8 On GCP only — Cloud Tasks queues

Per [CLOUD_JOBS_AND_TASKS.md](CLOUD_JOBS_AND_TASKS.md), confirmed 2026-08-08:

All three read from the live queues 2026-09-07 via §4.2:

| Queue | Max concurrent | Max rate | Burst | Max attempts | Min backoff | Max backoff | Max doublings |
|---|---|---|---|---|---|---|---|
| `feed-import-queue` | 15 | 5/sec | 10 | 5 | 30s | 3600s | 16 |
| `feed-export-queue` | 10 | 5/sec | 10 | 5 | 30s | 3600s | 16 |
| `feed-compare-queue` | 5 | 5/sec | 10 | 2 | 0.1s | 3600s | 16 |

All three `RUNNING`. With `maxAttempts 5` and `minBackoff 30s`, a failing
import retries at roughly 30s / 60s / 120s / 240s — about an 8-minute window,
comfortably inside the janitor's 15-minute row-lock TTL. That interaction
matters; see §5.2.

### 2.9 Environment variables

Validated in [env.ts](../apps/server/src/config/env.ts): `FEED_WORKER_URL`,
`FEED_TASKS_SERVICE_ACCOUNT`, `FEED_TASKS_PROJECT`, `FEED_TASKS_LOCATION`,
`FEED_IMPORT_QUEUE`, `FEED_EXPORT_QUEUE`, `FEED_COMPARE_QUEUE` (default
`feed-compare-queue`), `FEED_EGRESS_IP`, `FEED_WORKER_CALLER_SERVICE_ACCOUNTS`.

`STREAM_CHUNK_SIZE` (1000), `STREAM_MAX_MEMORY_MB` (512),
`STREAM_BUFFER_SIZE_MB` (50) are also declared but are **not read by the
materialize path** — they belong to the older stream service. Do not tune them
expecting a materialize effect.

---

## 3. Measured load (production, 14 days to 2026-09-07)

Local dev runs (`worker_instance_id LIKE 'local-manual%'`) are excluded
throughout — one of them shows a 47,321s materialize, which is a tunnel
disconnect on a laptop, not a production event.

### 3.1 Per-collection timings

| Coll | Name | Imports | Staging rows | Materialized rows | avg mat | max mat | max lock wait | max total |
|---|---|---|---|---|---|---|---|---|
| 81 | Mojo Motosport | 2 | 183,440 | 91,677 | 307s | **609s** | 191s | 1241s |
| 67 | MyBinding | 4 | 131,396 | 46,264 | 54s | **428s** | **521s** | 1622s |
| 73 | HockeyMonkey | 2 | 48,043 | 23,973 | 21s | 323s | 1s | **3262s** |
| 76 | Royal Swimming Pools | 3 | 44,426 | 15,309 | 26s | 134s | 73s | 148s |
| 68 | Outdoor Research | 3 | 46,436 | 13,181 | 43s | 91s | 0s | 197s |
| 72 | Simply Seattle | 3 | 68,624 | 8,802 | 12s | 74s | 0s | 229s |
| 64 | RSP | 1 | 26,648 | 26,648 | 9s | 55s | 0s | 134s |
| 75 | LI - 123InkJets | 4 | 20,964 | 14,652 | 13s | 51s | 6s | 79s |

### 3.2 Worker utilisation

| Date | Runs | Busy seconds | Average concurrency |
|---|---|---|---|
| 2026-09-07 | 204 | 52,875 | 0.61 |
| 2026-09-06 | 195 | 50,929 | 0.59 |
| 2026-09-05 | 195 | 56,883 | 0.66 |
| 2026-09-04 | 218 | 58,800 | 0.68 |
| 2026-09-03 | 225 | 57,643 | 0.67 |

Busiest single hour in 14 days consumed **1.17 worker-hours** — i.e. peak
concurrency ≈ 1.2 against a queue limit of 15 and `max-instances` 30.

### 3.3 Run outcomes (7 days)

| Status | Category | Count |
|---|---|---|
| success | — | 1361 |
| failed | permanent | 13 |
| failed | retryable | 1 |
| abandoned | — | 2 |
| running | — | 1 |

3 runs exceeded the 1800s dispatch deadline.

### 3.4 Schedule inventory

Only **12 imports are actually on a schedule**: 9 hourly, 3 daily. 22 enabled
imports have no schedule, and 5 hourly imports have `is_schedule_enabled = 0`.

### 3.5 Storage

| Table | Rows | Size |
|---|---|---|
| `feed_materialized_row` | 981,668 | **6,076 MB** |
| 39 active staging tables | ~600k | ~4,000 MB |
| 19 orphaned staging tables | ~161k | **~1,700 MB** |

Per-row payload sizes drive §5.2: MyBinding averages **16,716 bytes/row**
(738 MB per collection), Mojo **8,864 bytes/row** (775 MB per collection).

`feed_materialized_row` holds **~193,000 rows / ~712 MB for 9 collection IDs
that no longer exist** in `feed_data_collection` (57, 66, 59, 63, 53, 54, 60,
51). Deleting an import or collection leaves both its staging table and its
materialized rows behind.

---

## 4. Confirmation commands

Run these on GCP. Nothing here writes — all reads.

```bash
PROJECT=argos-31415
REGION=us-west1
```

### 4.0 Is the worker actually running current code?

**Run this before debugging any feed-data-tool behaviour that contradicts the
code in `main`.** The worker image is built by hand (§6) — merging to `main`
deploys nothing — so the running binary can be arbitrarily far behind the
repo, and nothing in the UI, the run history or the logs says so.

```bash
# When was the serving image built, and which revision is serving it?
gcloud run services describe feed-data-tool-worker --region $REGION --project $PROJECT \
  --format="value(status.latestReadyRevisionName, spec.template.spec.containers[0].image)"

gcloud builds list --project $PROJECT --limit 5 \
  --filter="images~feed-data-tool-worker" \
  --format="table(id, createTime, status)"
```

Compare that build time against the merge date of the feature you are
investigating:

```bash
git log -1 --format='%h %cd %s' --date=iso <commit-or-branch>
```

If the newest successful build predates the merge, the feature is simply not
in production and there is nothing to debug in the code.

The same question, answered from the database — `worker_instance_id` records
`${K_REVISION}:${pid}` for every run:

```sql
SELECT run_id, worker_instance_id, started_at,
       JSON_EXTRACT(metrics,'$.rowsStaged') AS staged
FROM feed_import_run
WHERE import_id = ?
ORDER BY started_at DESC LIMIT 10;
```

- `feed-data-tool-worker-000NN-xxx` — the deployed revision that ran it.
  Cross-check `000NN` against `gcloud run revisions list`.
- `local-manual:<pid>` — someone ran it from their own machine against the
  production database, on whatever branch they had checked out. Results from
  those runs say nothing about what production does.

That distinction is the whole diagnosis of the 2026-09-12 row-split incident
(§6.1): the only runs that ever split were `local-manual`, and every deployed
run had silently ignored the config for eight days.

### 4.1 Worker service — the real revision spec

```bash
# Everything at once, as YAML — the authoritative answer for §2.7.
gcloud run services describe feed-data-tool-worker \
  --region $REGION --project $PROJECT --format=yaml

# Just the knobs that matter, flattened:
gcloud run services describe feed-data-tool-worker \
  --region $REGION --project $PROJECT --format="yaml(
    spec.template.metadata.annotations,
    spec.template.spec.containerConcurrency,
    spec.template.spec.timeoutSeconds,
    spec.template.spec.containers[0].resources,
    spec.template.spec.containers[0].env)"

# Confirm min/max instances + CPU throttling explicitly:
gcloud run services describe feed-data-tool-worker \
  --region $REGION --project $PROJECT \
  --format="value(
    spec.template.metadata.annotations['autoscaling.knative.dev/minScale'],
    spec.template.metadata.annotations['autoscaling.knative.dev/maxScale'],
    spec.template.metadata.annotations['run.googleapis.com/cpu-throttling'],
    spec.template.metadata.annotations['run.googleapis.com/execution-environment'])"

# Is NODE_OPTIONS still set on the service?
# Expected: --max-old-space-size=3584. Empty means a `gcloud run deploy`
# dropped it and the §5.2 OOMs are back in play.
gcloud run services describe feed-data-tool-worker \
  --region $REGION --project $PROJECT \
  --format="value(spec.template.spec.containers[0].env)" | tr ';' '\n' | grep -i node

# Revision history — how many revisions, which is serving:
gcloud run revisions list --service feed-data-tool-worker \
  --region $REGION --project $PROJECT \
  --format="table(name, active, creationTimestamp, spec.containers[0].resources.limits.memory)"
```

### 4.2 Cloud Tasks queues — including the retry config we've never confirmed

```bash
gcloud tasks queues list --location $REGION --project $PROJECT

for Q in feed-import-queue feed-export-queue feed-compare-queue; do
  echo "=== $Q ==="
  gcloud tasks queues describe $Q --location $REGION --project $PROJECT \
    --format="yaml(rateLimits, retryConfig, state)"
done

# Anything backed up right now?
for Q in feed-import-queue feed-export-queue feed-compare-queue; do
  echo -n "$Q depth: "
  gcloud tasks list --queue $Q --location $REGION --project $PROJECT \
    --format="value(name)" 2>/dev/null | wc -l
done
```

### 4.3 Cloud Scheduler — confirm which jobs actually fire

```bash
gcloud scheduler jobs list --location $REGION --project $PROJECT \
  --format="table(name, schedule, timeZone, state, lastAttemptTime)"
```

Specifically confirm whether any entry still targets the three legacy
schedulers in §5.6:

```bash
gcloud scheduler jobs list --location $REGION --project $PROJECT \
  --format="value(name)" | grep -Ei 'materialize|import-scheduler|export-scheduler'

gcloud run jobs list --region $REGION --project $PROJECT \
  --format="table(name, JOB_NAME:label=NAME, lastModifier, creationTimestamp)"

# What JOB_NAME is each Cloud Run Job pinned to, and which image?
for J in feed-data-tool-dispatcher feed-data-tool-janitor; do
  echo "=== $J ==="
  gcloud run jobs describe $J --region $REGION --project $PROJECT \
    --format="yaml(spec.template.spec.template.spec.containers[0].image,
                   spec.template.spec.template.spec.containers[0].env,
                   spec.template.spec.template.spec.containers[0].resources,
                   spec.template.spec.taskCount,
                   spec.template.spec.template.spec.timeoutSeconds)"
done
```

### 4.4 Worker memory & CPU — the numbers that decide §5.2

This is the most important measurement to take before onboarding accounts
larger than Mojo. Container memory utilisation is a **fraction of the 4Gi
limit**, but the heap cap is 3584 MB — so **~0.87 is where the heap dies**,
not 1.0.

> `gcloud monitoring time-series list` does not exist (there is no
> `time-series` subcommand under `gcloud monitoring` — verified in Cloud Shell
> gcloud 582.0.0). Use the Monitoring REST API directly.

```bash
# Peak hourly p99 memory utilisation over 30 days.
curl -sG "https://monitoring.googleapis.com/v3/projects/$PROJECT/timeSeries" \
  -H "Authorization: Bearer $(gcloud auth print-access-token)" \
  --data-urlencode 'filter=metric.type="run.googleapis.com/container/memory/utilizations" AND resource.labels.service_name="feed-data-tool-worker"' \
  --data-urlencode "interval.startTime=$(date -u -d '30 days ago' +%Y-%m-%dT%H:%M:%SZ)" \
  --data-urlencode "interval.endTime=$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --data-urlencode 'aggregation.alignmentPeriod=3600s' \
  --data-urlencode 'aggregation.perSeriesAligner=ALIGN_PERCENTILE_99' \
| python3 -c "
import sys,json
d=json.load(sys.stdin)
if 'error' in d: print(d['error']); raise SystemExit
p=[(x['interval']['endTime'], x['value'].get('doubleValue'))
   for ts in d.get('timeSeries',[]) for x in ts.get('points',[])]
p=[(t,v) for t,v in p if v is not None]
p.sort(key=lambda x:-x[1])
for t,v in p[:15]: print(f'  {t}  {v:.3f}  ~{v*4096:.0f} MB')
"
```

Swap the metric type for `container/cpu/utilizations` or
`container/instance_count` (the latter with `ALIGN_MAX`) to reuse the same
call. `instance_count` is the **only** way to see real concurrency — see
§5.5 item 3.

Easier alternative: the same three metrics are on the Cloud Run service's
**Metrics** tab — set the range to 30 days and read the peaks off "Container
memory utilization", "Container CPU utilization" and "Container instance
count".

### 4.5 Logs — OOM kills, timeouts, and 429s

```bash
# OOM kills. 20 hits between 2026-08-09 and 2026-08-17; clean since. See §5.2.
gcloud logging read \
  'resource.type="cloud_run_revision"
   AND resource.labels.service_name="feed-data-tool-worker"
   AND (textPayload:"Memory limit" OR textPayload:"exceeded memory"
        OR textPayload="OOMKilled" OR textPayload:"heap out of memory")' \
  --project $PROJECT --freshness=30d --limit=50 \
  --format="table(timestamp, textPayload)"

# Requests cut off at the 1800s deadline (504) or shed under load (429/503):
gcloud logging read \
  'resource.type="cloud_run_revision"
   AND resource.labels.service_name="feed-data-tool-worker"
   AND httpRequest.status>=429' \
  --project $PROJECT --freshness=14d --limit=100 \
  --format="table(timestamp, httpRequest.status, httpRequest.requestUrl, httpRequest.latency)"

# The slowest requests actually served, with real latency:
gcloud logging read \
  'resource.type="cloud_run_revision"
   AND resource.labels.service_name="feed-data-tool-worker"
   AND httpRequest.requestUrl:"/run/"' \
  --project $PROJECT --freshness=7d --limit=200 \
  --format="table(timestamp, httpRequest.requestUrl, httpRequest.status, httpRequest.latency)"

# Cold starts — matters because min-instances is 0:
gcloud logging read \
  'resource.type="cloud_run_revision"
   AND resource.labels.service_name="feed-data-tool-worker"
   AND textPayload:"listening on"' \
  --project $PROJECT --freshness=7d --limit=100 \
  --format="table(timestamp, textPayload)"

# Cloud Tasks giving up / retrying:
gcloud logging read \
  'resource.type="cloud_tasks_queue"
   AND resource.labels.queue_id=("feed-import-queue" OR "feed-export-queue")' \
  --project $PROJECT --freshness=7d --limit=100 \
  --format="table(timestamp, resource.labels.queue_id, jsonPayload.status, jsonPayload.attemptCount)"

# Dispatcher + janitor output (janitor counts are the crash-rate signal):
gcloud logging read \
  'resource.type="cloud_run_job"
   AND labels."run.googleapis.com/execution_name":"feed-data-tool-janitor"' \
  --project $PROJECT --freshness=7d --limit=50 --format="value(timestamp, textPayload)"
```

### 4.6 Cloud SQL — connection headroom

```bash
gcloud sql instances describe argos-db --project $PROJECT \
  --format="yaml(settings.tier, settings.dataDiskSizeGb, settings.databaseFlags,
                 settings.ipConfiguration.requireSsl)"

# Peak connection count — reuse the §4.4 curl form with this metric type:
#   cloudsql.googleapis.com/database/network/connections
# and resource.labels.database_id:"argos-db", aligner ALIGN_MAX.
```

### 4.7 Database-side checks (over the tunnel, read-only)

```sql
-- Per-collection materialize cost + payload bytes. This is the memory forecast:
-- payload_mb is what has to fit in the worker's JS heap simultaneously.
SELECT m.data_collection_id AS coll, c.name,
       COUNT(*)                                   AS rows_,
       ROUND(SUM(LENGTH(m.mapped_payload))/1048576) AS payload_mb,
       ROUND(AVG(LENGTH(m.mapped_payload)))         AS avg_bytes
FROM feed_materialized_row m
LEFT JOIN feed_data_collection c ON c.id = m.data_collection_id
GROUP BY m.data_collection_id
ORDER BY payload_mb DESC;

-- Phase-level timing, production runs only.
SELECT r.data_collection_id AS coll, COUNT(*) AS runs,
       ROUND(AVG(TIMESTAMPDIFF(SECOND, r.import_started_at, r.import_finished_at)))          AS avg_fetch_s,
       ROUND(MAX(TIMESTAMPDIFF(SECOND, r.import_started_at, r.import_finished_at)))          AS max_fetch_s,
       ROUND(AVG(TIMESTAMPDIFF(SECOND, r.materialize_started_at, r.materialize_finished_at))) AS avg_mat_s,
       ROUND(MAX(TIMESTAMPDIFF(SECOND, r.materialize_started_at, r.materialize_finished_at))) AS max_mat_s,
       ROUND(MAX(r.materialize_wait_ms)/1000)                                                 AS max_lock_wait_s,
       ROUND(MAX(r.total_duration_ms)/1000)                                                   AS max_total_s
FROM feed_import_run r
WHERE r.created_at > NOW() - INTERVAL 14 DAY
  AND r.worker_instance_id LIKE 'feed-data-tool-worker%'
GROUP BY coll
ORDER BY max_mat_s DESC;

-- Worker duty cycle: busy-seconds/86400 = average concurrency actually used.
SELECT DATE(started_at) AS d, COUNT(*) AS runs,
       ROUND(SUM(total_duration_ms)/1000)             AS busy_s,
       ROUND(SUM(total_duration_ms)/1000/86400, 2)    AS avg_concurrency
FROM feed_import_run
WHERE started_at > NOW() - INTERVAL 14 DAY
  AND worker_instance_id LIKE 'feed-data-tool-worker%'
GROUP BY d ORDER BY d DESC;

-- Runs that blew the 1800s dispatch deadline.
SELECT r.run_id, i.name, r.total_duration_ms, r.status, r.worker_instance_id, r.started_at
FROM feed_import_run r JOIN feed_import i ON i.id = r.import_id
WHERE r.total_duration_ms > 1800000 AND r.created_at > NOW() - INTERVAL 30 DAY
ORDER BY r.total_duration_ms DESC;

-- Materialize amplification: how many scheduled imports share one collection.
-- Each one triggers a FULL re-materialize of the whole collection.
SELECT c.id AS coll, c.name, COUNT(i.id) AS enabled_imports,
       SUM(i.is_schedule_enabled = 1 AND i.frequency_hours IS NOT NULL) AS scheduled_imports,
       MIN(i.frequency_hours) AS min_freq_h,
       SUM(i.item_count)      AS staging_rows_total
FROM feed_data_collection c
JOIN feed_import i ON i.data_collection_id = c.id AND i.is_enabled = 1
GROUP BY c.id
ORDER BY scheduled_imports DESC, staging_rows_total DESC;

-- Orphaned staging tables (import row deleted, table left behind).
SELECT t.table_name, t.table_rows,
       ROUND((t.data_length + t.index_length)/1048576) AS mb
FROM information_schema.tables t
LEFT JOIN feed_import i ON i.id = CAST(SUBSTRING(t.table_name, 21) AS UNSIGNED)
WHERE t.table_schema = 'argos'
  AND t.table_name LIKE 'feed_import_staging_%'
  AND i.id IS NULL
ORDER BY (t.data_length + t.index_length) DESC;

-- Orphaned materialized rows (collection deleted).
SELECT m.data_collection_id, COUNT(*) AS rows_,
       ROUND(SUM(LENGTH(m.mapped_payload))/1048576) AS payload_mb
FROM feed_materialized_row m
LEFT JOIN feed_data_collection c ON c.id = m.data_collection_id
WHERE c.id IS NULL
GROUP BY m.data_collection_id
ORDER BY payload_mb DESC;
```

---

## 5. Observations

Findings only — no changes made, and each needs a decision before anything is
touched.

### 5.1 Materialize is whole-collection, and it re-runs per import

`materializeCollection` rebuilds the **entire** collection: it re-reads every
staging table in the view, re-merges every join, re-hashes every unified row.
Phase B fires after **every** import run on that collection
([import-pipeline.service.ts §7](../apps/server/src/modules/dev-tools/feed-data-tool/pipelines/import-pipeline.service.ts)).

MyBinding (coll 67) has 3 hourly imports over 131,396 staging rows. That is
**3 full rebuilds of the same 46,264-row view every hour**, serialized behind
the collection lock — which is exactly where the 521s lock waits and the 428s
materialize spikes in §3.1 come from. The work is largely redundant: the
second and third rebuilds of the hour differ only in one staging table.

This, not raw row count, is what the durations in the original report are
measuring. Coalescing to one materialize per collection per window would cut
coll 67's materialize load by roughly two thirds without touching any
infrastructure knob.

### 5.2 Memory is the wall, not time — and it has already been hit once

The merge holds the whole collection in a single JS `Map` (`unified`) in
`materializeCollection`. There is no spill to disk and no streaming — every
unified row's payload is resident simultaneously. So peak heap scales with
**collection size**, not with batch size, and none of the `READ_BATCH_SIZE` /
`WRITE_BATCH_SIZE` knobs in §2.3 bound it.

Measured serialized payload per collection (§3.5):

- MyBinding: 46,264 rows × 16,716 bytes = **738 MB**
- Mojo Motosport: 91,677 rows × 8,864 bytes = **775 MB**

Parsed into JS objects, JSON typically costs **2–3× its serialized size**, so
Mojo's merge plausibly wants 1.5–2.3 GB of live heap against the 3584 MB cap
in §2.7 — roughly 50–65% utilised at peak.

**This ceiling has already been hit in production.** Cloud Run logs carry 20
`FATAL ERROR: ... JavaScript heap out of memory` events, all between
2026-08-09 and 2026-08-17 — 16 of them on Aug 10 alone at roughly 55-minute
intervals, i.e. an hourly import OOM-ing on every tick. Nothing since Aug 17,
which lines up with the raise to 4Gi / 3584 MB. So the current headroom is not
a design margin; it is the result of one reactive bump after a sustained
outage.

Two consequences for capacity planning:

1. **Mojo fits with room; ~2× Mojo does not.** A collection at 1.5 GB
   serialized wants 3–4.5 GB parsed and OOMs again. That is precisely the
   post-expansion Link Imaging population.
2. **An OOM is close to silent.** The kill returns 5xx to Cloud Tasks, but the
   dead worker never releases its row lock, whose TTL is 15 minutes (§2.4)
   while the retry sequence spans only ~8 minutes (§2.8). Every retry
   therefore fails `claimRowLock` and records `abandoned` rather than
   re-OOM-ing. That is why §3.3 shows only 2 abandoned runs in 7 days despite
   this history — the lock absorbs the retry storm. The run reports as a
   single lost run, not as five loud failures, and duration graphs show
   nothing at all.

Because the heap flag lives **only on the service spec** and not in the image
(§2.7), the highest-value protection here is making that value survive a
redeploy — today a `gcloud run deploy` that omits `--set-env-vars` reverts it.

§4.4 is the measurement that quantifies the remaining headroom.

### 5.3 Throughput knobs are over-provisioned; latency knobs are not

Measured average concurrency is **0.6–0.7**, peak hour **1.17** (§3.2), against
a queue limit of 15 and `max-instances` 30. There is no throughput shortage —
raising either changes nothing, because the real serializer is the
per-collection lock, and that lock is a correctness requirement that should
stay.

Which means: the useful direction for tuning is **per-run cost** (memory,
redundant rebuilds, fetch time), not parallelism. The one exception is
`min-instances 0` — with runs this infrequent, nearly every run pays a cold
start that includes a Secret Manager round-trip in `bootstrap.ts`.

### 5.4 The 1800s ceiling is already being hit — by fetch, not materialize

HockeyMonkey's `SFTP HM Import` (import 186, coll 73) runs **hourly** with a
fetch phase averaging **1224s** and peaking at **3246s**. Materialize for that
collection averages 21s — the time is essentially all in the SFTP transfer.

Two consequences worth naming: an import whose fetch averages 1224s on an
hourly schedule occupies a worker **~34% of the time, permanently**; and a
3246s run exceeds `dispatchDeadline`, so Cloud Tasks abandons the HTTP call at
1800s and retries while the original worker keeps running to completion. The
retry then hits the row lock and records `abandoned`. The run reports
`success` (§3.3 shows only 2 abandoned in 7 days), so this is currently
self-correcting — but it is invisible in the run history and it is wasted
worker time.

This one is a source/transfer problem, and it will not be improved by any
materialize tuning.

### 5.5 Documentation and observability drift

Four things that will mislead the next tuning pass. The first one already did
— the initial draft of this file reported the worker as 2Gi with no heap flag,
because that is what the other doc and the image say. It is 4Gi / 3584 MB.

0. **Worker memory and heap.** [CLOUD_JOBS_AND_TASKS.md](CLOUD_JOBS_AND_TASKS.md)
   records `2Gi` and no `NODE_OPTIONS`; the live service is `4Gi` with
   `--max-old-space-size=3584`. Nothing in the repo records the real values,
   so the service spec is the only source of truth — always read §4.1 first.
1. **Lock TTLs.** [CLOUD_JOBS_AND_TASKS.md](CLOUD_JOBS_AND_TASKS.md) says
   "45 min row lock, 30 min collection lock". Code says **15 and 10**.
2. **Connection math.** [index.ts](../apps/server/src/services/feed-data-tool-worker/index.ts)
   header reasons from "per-instance argosPool size 5 → peak 150 DB
   connections". [database.ts:49](../apps/server/src/config/database.ts#L49)
   sets `connectionLimit: 10`, and the server builds more than one pool — so
   at `max-instances` 30 the real ceiling is several hundred, not 150. Cloud
   SQL `max_connections` is 4030, so there is no live risk; the documented
   reasoning is simply wrong and would misinform a decision to raise
   `max-instances`.
3. **`worker_instance_id` does not identify an instance.** It is
   `` `${process.env.K_REVISION}:${process.pid}` `` ([run-import.ts:17](../apps/server/src/services/feed-data-tool-worker/routes/run-import.ts#L17)),
   and `process.pid` is `1` in every Cloud Run container. So every instance of
   a revision reports the same id — the column identifies the **revision**.
   Real concurrency cannot be derived from the database at all; §4.4's
   `instance_count` metric is the only source. Its one accidental virtue is
   that it does cleanly separate production from `local-manual` runs, which is
   what §3 relies on.

### 5.6 Three legacy scheduler jobs are dead code — safe to delete

`apps/server/src/cloud-run-jobs/` contains `feed-data-tool-import-scheduler.ts`,
`feed-data-tool-materialize-scheduler.ts` and
`feed-data-tool-export-scheduler.ts`. All three predate the Cloud Tasks
design: they loop over collections **sequentially, in-process**, and the
materialize one calls `feedScheduleService.runMaterializePipeline` directly —
**bypassing the collection lock entirely**.

All three query `feed_schedule`, and **that table does not exist in `argos`**
(verified), so any invocation fails on its first query.

**Confirmed 2026-09-07 via §4.3: nothing fires them.** Cloud Scheduler holds
exactly 7 enabled entries — `feed-data-tool-dispatcher-schedule` (*/5),
`feed-data-tool-janitor-schedule` (*/15), and five daily syncs unrelated to
this pipeline. No entry targets any of the three.

They remain live entrypoints in the shared `cloud-run-jobs:latest` image
though, because `run-job.ts` auto-discovers any file exporting `run()` by
`JOB_NAME`. Deleting the three files is the cheap way to stop anyone wiring up
a lock-bypassing materialize path by mistake.

### 5.7 Deletes leave data behind

19 staging tables (**~1.7 GB**) belong to imports that no longer exist, and
`feed_materialized_row` holds **~193,000 rows / ~712 MB** for 9 deleted
collections. Nothing reclaims either.

Not a performance issue today — `feed_materialized_row` queries are all keyed
on `data_collection_id` via `uq_materialized_collection_key`, so dead rows are
not scanned. But it is unbounded growth on a 6 GB table, and it inflates every
size estimate used for capacity planning. Cleanup is `DROP TABLE` / `DELETE
FROM`, both of which need project-owner approval per the root `CLAUDE.md`.

---

## 6. Deploying a code change

`gcloud app deploy` does **not** deploy the worker, and it does not deploy the
Cloud Run Jobs. There are three independently deployed surfaces built from
this one repo, each from its own image, each requiring its own explicit
rebuild. Nothing is automatic — there are no build triggers.

| Surface | Built from | Deployed by |
|---|---|---|
| App Engine `default` | `apps/client` + `apps/server` | `gcloud app deploy` ([DEPLOYMENT.md](DEPLOYMENT.md)) |
| `feed-data-tool-worker` (Cloud Run **Service**) | `feed-data-tool-worker:latest` | `gcloud builds submit` + `gcloud run services update` (§2.7) |
| 7 Cloud Run **Jobs** | `cloud-run-jobs:latest` | `gcloud builds submit` + `gcloud run jobs update` per job ([CLOUD_JOBS_AND_TASKS.md](CLOUD_JOBS_AND_TASKS.md)) |

### 6.1 Which surface does my change touch?

| Path | Runs on |
|---|---|
| `apps/client/**` | App Engine only |
| `modules/dev-tools/feed-data-tool/controller.ts`, `routes.ts` | App Engine (the API the wizard calls) |
| `modules/jobs/**`, anything in `cron.yaml` (`/api/jobs/*`) | App Engine |
| `modules/dev-tools/feed-data-tool/pipelines/**` | **Worker** — import, export, materialize, finalize |
| `modules/dev-tools/feed-data-tool/sources/**` | **Worker** — every source adapter and the row split |
| `modules/dev-tools/feed-data-tool/comparison/**`, `transformer-executor*`, `destinations/**`, `test-run/**` | **Worker** |
| `services/feed-data-tool-worker/**` | **Worker** |
| `cloud-run-jobs/**` | **Cloud Run Jobs** — dispatcher and janitor included |
| `packages/types/**`, `config/**` | **All three** — each image compiles them separately |

The boundary inside `feed-data-tool/` is not clean: `exports.service.ts` runs
in the worker via `export-pipeline`, `imports.service.ts` serves the API, and
`pipelines/cloud-tasks-client.ts` is used by App Engine, the worker *and* the
dispatcher job. Rather than trace reachability per change, use the blunt rule:

> Touched anything under `modules/dev-tools/feed-data-tool/`,
> `cloud-run-jobs/`, `services/`, `config/`, or `packages/types/`?
> **Rebuild and redeploy all three surfaces.**

A needless worker rebuild costs about six minutes. Skipping a needed one cost
eight days of silently-ignored row-split configs in September 2026 — the
wizard saved the config, imports reported success, and the deployed image
simply had no `applyRowSplit` call in it. See §4.0 for how that was found.

### 6.2 Worker rebuild, start to finish

```bash
PROJECT=argos-31415
REGION=us-west1
IMAGE=$REGION-docker.pkg.dev/$PROJECT/argos-jobs/feed-data-tool-worker

cd ~/argos_v2
git checkout main && git pull origin main
git status --short          # uncommitted changes go into the image — check them

cp apps/server/src/services/feed-data-tool-worker/Dockerfile Dockerfile
gcloud builds submit --tag $IMAGE:latest --project $PROJECT
rm Dockerfile

DIGEST=$(gcloud artifacts docker images describe $IMAGE:latest \
  --project $PROJECT --format="value(image_summary.digest)")
echo "Deploying $DIGEST"    # must differ from the digest currently serving

gcloud run services update feed-data-tool-worker \
  --region $REGION --project $PROJECT --image $IMAGE@$DIGEST
```

Then re-read §4.1 and diff it against §2.7 — `services update` should leave
every knob untouched, but the cost of it having silently done otherwise is
§5.2.

Notes on the build itself:

- The build context is the **repo root**, and `gcloud builds submit` only
  accepts a file literally named `Dockerfile` — hence the `cp`/`rm`. Build
  time is ~5–6 minutes; `COPY . .` is the first layer, so nothing caches.
- The build stage sets `NODE_OPTIONS=--max-old-space-size=6144` before
  `tsc --build`, without which the full-repo typecheck OOMs. That `ENV` is
  scoped to the build stage and does **not** leak into the runtime stage, so
  it cannot override the service's own 3584 MB setting (§2.7).
- `git status --short` matters because `COPY . .` takes the working tree, not
  `HEAD`. Uncommitted local edits are baked into the image, and so is any
  credential-bearing file not covered by `.gcloudignore`.
