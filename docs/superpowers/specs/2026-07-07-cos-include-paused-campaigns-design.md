# Design: Include Paused Campaigns in Daily COS Slack Posts

**Date:** 2026-07-07
**Branch:** feature/cos-include-paused-campaigns

## Goal

Include paused campaign spend and revenue in the daily COS Slack alert tier totals, so the COS calculation reflects the full account picture rather than only enabled campaigns.

## Background

The daily COS alert (`apps/server/src/jobs/utils/dailyCosV3Utils.ts`) currently filters to `campaign.status = ENABLED` on Google and to active/enabled/running status on Bing. This means campaigns paused mid-period are invisible to the report, causing spend and revenue to be understated.

## Decision

**Option A — Remove status filter.** Drop the `ENABLED` filter from both Google GAQL queries and remove the Bing active-status filter. Paused campaigns with spend in the rolling window flow through aggregation, COS math, and Slack formatting unchanged. No annotation in the message — the numbers are the numbers.

Alternatives considered: fetching paused campaigns in a separate query and merging (Option B), and fetching all statuses with a status tag for future filtering (Option C). Both rejected as over-engineered for this need.

## Changes

All changes are in `apps/server/src/jobs/utils/dailyCosV3Utils.ts`. No other files are modified.

### 1. Google Ads — labeled campaign query (line ~353)

Remove `AND campaign.status = 'ENABLED'` from the GAQL query inside `getGoogleAdsCampaignsForLabel`.

**Before:**
```gaql
FROM campaign
WHERE metrics.impressions > 0
  AND segments.date BETWEEN '${startDate}' AND '${endDate}'
  AND campaign.status = 'ENABLED'
  AND campaign.labels CONTAINS ANY (${labelResourceName})
```

**After:**
```gaql
FROM campaign
WHERE metrics.impressions > 0
  AND segments.date BETWEEN '${startDate}' AND '${endDate}'
  AND campaign.labels CONTAINS ANY (${labelResourceName})
```

### 2. Google Ads — uncategorized campaign query (line ~431)

Remove `AND campaign.status = 'ENABLED'` from the uncategorized-check GAQL query. This ensures paused campaigns without a reporting label also appear in the uncategorized section.

**Before:**
```gaql
FROM campaign
WHERE metrics.impressions > 0
  AND segments.date BETWEEN '${startDate}' AND '${endDate}'
  AND campaign.status = 'ENABLED'
```

**After:**
```gaql
FROM campaign
WHERE metrics.impressions > 0
  AND segments.date BETWEEN '${startDate}' AND '${endDate}'
```

### 3. Bing Ads — `isBingCampaignActive` filter (lines ~70–84)

The function currently returns `true` only for `active | enabled | running` status, silently dropping paused rows. Update it to return `true` unconditionally so all Bing campaigns with spend in the period are included.

**Before:**
```ts
return statusRaw === 'active' || statusRaw === 'enabled' || statusRaw === 'running';
```

**After:**
```ts
return true;
```

## What Does Not Change

- `metrics.impressions > 0` filter on both Google queries — campaigns paused for the entire window have zero impressions and zero spend; they produce no data and contribute nothing.
- Aggregation logic (`aggregatePerformance`)
- COS calculation and time-lag adjustment (`buildReport`)
- Tier/target lookup
- Slack Block Kit message format — no annotation of paused data

## Verification

Run `pnpm dev` from the monorepo root. The local cron scheduler fires the demo handler ~1 minute after startup. Confirm in server logs that accounts with paused-but-spending campaigns show higher (or newly present) tier totals compared to before.
