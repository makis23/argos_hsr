# Metrics & Vitals — Conversion Lag Adjustment Toggle

**Date:** 2026-08-12
**Branch:** `feat/metrics-vitals-conversion-lag-toggle`

## Goal

Add an "Enable Conversion Lag Adjustment" switch to the Metrics & Vitals report, matching the
switch already present on SEM Summary. When enabled, every metric downstream of conversions is
lag-adjusted: conversions, conversion value, conv. rate, VPC, CPA, COS, ROAS, and AOV.

Metrics that carry no conversion component are never touched: impressions, clicks, cost, CTR,
CPC, CPM.

## Background

Conversion lag is the delay between an ad interaction and the conversion being reported. Recent
days therefore under-report. The `conversion_lag_automation` table stores, per Google account and
per lag-day bucket, a gross-up multiplier — separately for shopping and search campaigns.

SEM Summary applies this client-side: it fetches the lag map from `/api/shared/lag/google-accounts`
and `/api/shared/lag/microsoft-accounts`, computes `lagFactor = 1 / lagValue` for the row's
days-since-date bucket, then divides conversions and revenue by that factor.

Metrics & Vitals cannot reuse that approach as-is. Its API returns per-date totals — the server
aggregates campaign rows in `aggregateByDate`, discarding `accountId` and `adType`. Without those
fields the client cannot pick the right account's lag curve, nor distinguish shopping from search.

## Design

### 1. Placement: server-side, before aggregation

Both platform services follow the same pipeline:

```
fetch campaign rows -> applyFilters -> aggregateByDate -> fillMissingDates -> applyRollingAverage
```

Lag is applied between `applyFilters` and `aggregateByDate`, where rows still carry `accountId`,
`adType`, and `date`. It is applied to the current period and the comparison period alike.

This placement means no per-metric adjustment code is needed. `aggregateByDate` calls
`calculateDerivedMetrics`, and `applyRollingAverage` recalculates again, so conv. rate, VPC, CPA,
COS, ROAS, and AOV are all derived from the adjusted conversions and conversion value as a matter
of course.

Lag factors only exist for roughly the last 13 days; for older dates the lookup misses and the
factor is 1. Adjusting the comparison period is therefore a no-op for year-over-year comparisons,
but keeps "Previous Period" and "Week over Week" comparisons on the same footing as the current
line.

### 2. Math: delegate to `SharedLagService`

`SharedLagService.applyLagAdjustments(rows, lagMap, 'accountId', 'adType', 'date')` already
implements exactly the calculation SEM Summary performs client-side: `lagFactor = 1 / lagValue`,
then conversions and conversion value are divided by that factor, choosing `shopping_lag` or
`search_lag` from the campaign type. Delegating to it guarantees the two reports agree rather than
drifting apart over two implementations.

Campaign-type values line up with what the shared service expects: Google rows use
`adType: 'SHOPPING'`, Microsoft rows use `'Shopping'`; both are recognised. Microsoft rows carry
conversion value on `conversion_value`, which the shared service also divides.

`SharedLagService` is a shared service and is **not modified** — it is called, nothing more.

A new module-local service, `services/MetricsVitalsLagService.ts`, owns the wiring: collect the
distinct account IDs off the already-fetched rows, fetch the lag map
(`getGoogleLagAdjustments` / `getMicrosoftLagAdjustments`), and delegate the row adjustment. Taking
the account IDs off the rows avoids a second client/website lookup query.

### 3. Contract

`useLag?: boolean` is added to `AdPlatformFilters` in
`packages/types/src/sem/metrics-vitals/index.ts`. It travels in the existing
`POST /api/sem/metrics-vitals/data` body. No new route, no new table, no schema change.

### 4. Client

- **`contexts/MetricsVitalsContext.tsx`** — `useLag: boolean` in state, default `false`, with a
  `SET_USE_LAG` action.
- **`MetricsVitalsPage.tsx`** — `useLag` is added to `currentParams` and to the request body.
  Because the `lastFetchedParams` ref keys off `currentParams`, flipping the switch invalidates the
  duplicate-fetch guard on its own. An effect watching `useLag` re-runs `fetchData` when results
  are already on screen, so the switch takes effect immediately rather than waiting for a Run
  Analysis click. The effect reads `fetchData` through a ref to avoid re-firing on unrelated
  `metricsState` changes.
- **`MetricsVitalsPanel.tsx`** — the `Toggle` from `@/components/ui` plus an `Info` icon with a
  hover tooltip, on the right of the Run Analysis row. Same component and same tooltip copy as SEM
  Summary. Each chart card shows a small "Lag Adjusted" badge while the switch is on, mirroring the
  badge on the SEM Summary table. Both light and dark themes use existing design tokens.

### 5. Included fix: derived metrics in "Both platforms" mode

`combineMetricsByDate` in `apps/server/src/modules/sem/metrics-vitals/service.ts` merges the Google
and Microsoft series for the "both" platform option. It recomputes only CTR, CPC, CPM, conv. rate,
and ROAS. CPA, COS, VPC, and AOV are carried over from the Google row by the object spread and are
never recomputed, so in Both mode those four already display Google-only figures.

This is a pre-existing defect, but it lands on four of the metrics this feature is meant to adjust:
with lag enabled in Both mode, CPA, COS, VPC, and AOV would silently ignore the adjustment. The
fix — recomputing those four alongside the others — is in scope.

## Out of scope

- Any change to `SharedLagService`, the `/api/shared/lag/*` routes, or SEM Summary.
- Any change to how the lag multipliers themselves are computed or stored.
- Persisting the switch across sessions; it resets to off on load, as SEM Summary's does.

## Verification

Run `pnpm dev` from the monorepo root and exercise the report in the browser:

1. Google platform, recent date range, switch off then on — conversions and conv. value rise for
   the most recent ~13 days and are unchanged for older dates.
2. Conv. rate, VPC, CPA, COS, ROAS, and AOV all move consistently with the adjusted bases; CTR,
   CPC, CPM, clicks, cost, and impressions do not move at all.
3. Microsoft platform, then Both — the same behaviour; in Both mode CPA, COS, VPC, and AOV are now
   consistent with the combined totals rather than the Google-only figures.
4. A date range entirely older than the lag window shows no change when the switch is flipped.
5. Cross-check a recent single-day figure against SEM Summary with its lag switch on for the same
   client, label set, and date — the adjusted conversions should agree.
