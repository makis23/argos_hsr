# Daily COS v3 

**Purpose**

This job runs daily to monitor Cost-of-Sale (COS) across client advertising accounts (Google Ads and Bing Ads), compare actual performance against configured COS targets, and post human-readable alerts to Slack when something requires attention.

This document explains what the job does, the business logic it follows, what configuration it needs, and what the Slack reports mean — written for non-engineers and product/ops teams.

---

## Where this code lives

Primary files:

* `apps/server/src/jobs/handlers/daily_cos_v3.ts` — the main job handler and orchestration
* `apps/server/src/jobs/utils/dailyCosV3Utils.ts` — helper functions and the core per-account processing logic

---

## High-level behavior

1. The job is scheduled and called with a configured date range (start and end dates).
2. It reads account configuration and reporting targets from the database (master configuration + reporting targets table).
3. For each configured account, the job:

   * Discovers *labels* used in the account (both `reporting_...` labels and other labels) in Google Ads and Bing Ads.
   * For each discovered label, it gathers spend and revenue for the date range.
   * Adjusts revenue by a time-lag coefficient (to account for conversion reporting lag).
   * Compares actual COS (spend / adjusted revenue) to the configured target for that label.
   * Builds a compact, readable Slack report showing label-level COS, spend, revenue and an account-level blended COS/ROAS summary.
   * Sends a single consolidated Slack message per account (Google + Bing sections combined).
4. If campaigns appear to be misnamed or missing expected tier names, the job also posts a separate “misfit campaigns” alert listing those campaigns.

---

## Business logic — the important rules

* **Labels are the primary reporting unit.** Teams tag campaigns with labels like `reporting_Nonbrand_TierB` to tell the job where to match them to COS targets.

* **All discovered labels are processed.** The job does not only process labels that exist in the database — it collects everything found in the ads accounts so you can see untracked or new labels.

* **Target matching.** The database contains `reporting_targets` per site (example: `reporting_Nonbrand_TierB` => target 0.20). When a discovered label matches one of those targets, that label's COS is compared against the configured target.

* **Time lag adjustment.** Reported revenue is multiplied by a **time-lag coefficient** (from `conversion_lag_automation` table). This corrects for late-arriving conversions so COS comparisons are fair.

* **Account totals and target comparison are reported separately.** Two blocks appear at
  the bottom of each platform section:

  * *Account Summary* — total spend, total revenue, blended COS and ROAS across **every**
    segment, including segments with no COS target and unlabeled campaigns. Non-StatBid
    campaigns stay on their own line and are excluded.
  * *Target Comparison* — blended current COS versus blended target COS, calculated only
    over segments that have a COS target and recorded revenue. For each included segment,
    `adjustedRevenue * targetCOS` is added to the target spend, and
    Blended Target COS = `totalTargetSpend / blendedRevenue`.

  They are shown as two blocks because they cover different revenue. Placing an
  account-wide COS beside a targeted-only target COS would read as being over target when
  it is not. When some segments have no target, the Target Comparison block notes what
  share of revenue it covers.

* **Segments with no COS target (exCOS).** A reporting label whose COS target is left blank
  in the Client Management module is reported normally — spend, revenue and current COS all
  appear — and it counts toward the Account Summary totals. It is simply excluded from the
  Target Comparison, and its line reads "❌ No Target COS defined". A blank target is
  stored as `NULL`; older rows storing `0` are treated identically.

* **Reporting labels with no saved COS target.** A `reporting_` label found on campaigns in
  the ads account that matches no row in `reporting_targets` is listed in a notice at the end
  of that platform's section, with the spend and lag-adjusted revenue being missed. Campaigns
  under such a label are excluded from their own segment (no target row) and from
  Uncategorized (they do carry a reporting label), so without the notice their spend
  disappears from the report entirely. This spend is deliberately excluded from Account
  Summary; the notice says so. If an account has no reportable data at all but does have
  unmatched labels, the notice is still sent — an account whose labels have all drifted would
  otherwise go completely silent. The same drift is shown from the other direction in Client
  Management → Budgets & Targets, which flags saved targets matching no live label.

* **Thresholds and colors.** COS is compared to thresholds (in the CONFIG):

  * `lowLimit` (0.9): green when current COS ≤ 90% of target
  * `highLimit` (1.0): yellow when current COS ≤ 100% of target
  * `redLimit` (1.2): orange when current COS ≤ 120% of target
  * above `redLimit`: red
    These are used to add emoji badges in Slack to quickly indicate severity.

* **Uncategorized / Misfits.** Campaigns that are StatBid (`[SB]`) but lack reporting labels are treated as **Uncategorized** and listed so teams can decide where to tag them. Campaigns that appear to belong to a reporting label but don’t follow naming conventions are sent as **misfit** alerts.

* **Graceful skipping.** Accounts with no Slack webhook configured, or with both Google and Bing end-dates in the past, are skipped and reported as such so the job does not noise Slack.

---

## Configuration (what you can change)

Located in the top of `daily_cos_v3.ts` under `CONFIG`.

Key entries:

* `isLive` — when `true` the job behaves as production; when `false` it runs against test accounts.
* `testAccounts` — list of Google account IDs used for testing.
* `scriptName` — friendly name used in logs and Slack messages.
* `lowLimit`, `highLimit`, `redLimit` — COS threshold ratios for color/badging.
* `pretendToBeLive` — debug mode that keeps the script in test accounts while pretending to be live.
* `googleAds` — Google Ads API credentials (pulled from environment variables).
* `cpsSpreadsheetId`, `timeLagSpreadsheetId`, `bingDataSpreadsheetId`, `scheduleCheckerSpreadsheetId` — spreadsheet IDs used by related processes.
* `serviceAccountPath` — path to the Google service account key file.
* `slackTestUrl` — a Slack webhook used for testing; in production this should be replaced with per-client webhooks stored in the DB.

**Note**: Sensitive credentials (Google API tokens, refresh tokens) are read from environment variables and should be present in the environment where the service runs.

---

## Data sources and where targets come from

* Reporting targets are read from the `reporting_targets` table in the main database. Each row maps a `site_id` to a `tier_name` (the label name) and a numeric `target` (COS as a decimal, e.g., `0.2` for 20%). A separate cron job (`/sync-gad-labels`) runs daily to fetch reporting labels from Google Ads and store any new ones into the database.
* Time lag coefficients are read from `conversion_lag_automation` (most recent rows used to compute a coefficient).
* Ads data: Google Ads via the Google Ads API; Bing Ads via an internal `BingAdsApiService` that returns CSV-style campaign exports.

---

## Slack reports — what you will see

* A single consolidated Slack message per account, with one section for Google Ads and one for Bing Ads (if both have data).
* For each reporting label you’ll see:

  * Tier name (cleaned, without `reporting_` prefix)
  * An emoji status (green/yellow/orange/red) based on COS vs target
  * Current COS (if revenue exists) and Target COS (if configured)
  * Spend and (lag-adjusted) Revenue
* If there are uncategorized campaigns, there will be an `Unlabeled` section showing spend
  and revenue for those campaigns.
* At the bottom, *Account Summary* shows account-wide spend, revenue, blended COS and ROAS,
  followed by *Target Comparison* for the segments that have targets.

Example (human readable):

* 🟢 *Nonbrand\_TierB* — Current COS: 18.5% | Target: 20.0% — Spend: \$1,200 | Revenue: \$6,486
* *Owned\_Brands* — ❌ No Target COS defined — Current COS: 31.2% — Spend: \$900 | Revenue: \$2,885

---

* 📊 *Account Summary* — Total Spend: \$2,100 | Total Revenue: \$9,371 — Blended COS: 22.4% | ROAS: 4.5x
* 🎯 *Target Comparison* — Blended Current COS: 18.5% | Blended Target COS: 20.0% — covers 69% of revenue, 1 label segment has no COS target

There may be separate short alerts for misfit campaigns listing campaign names and spend.

---

## Failure modes & how we surface problems

* Missing Google Ads credentials or other critical config triggers a job failure and (when `isLive` is true) a Slack crash alert.
* If a specific account fails during processing we continue with other accounts and include the failure in the final job summary.
* If Slack fails to accept a message the job logs the error but continues processing other accounts.

---

## Operational notes (run / debug / test)

* The job reads the processing date window from the `jobs` table (`job id 7`) via `getJobs(7)` and decodes it with the rollback converter. Make sure that job row is populated before triggering the job.
* For local testing set `CONFIG.isLive = false` and `CONFIG.pretendToBeLive = true`, and add Google account IDs to `testAccounts`.
* Test Slack messages go to `CONFIG.slackTestUrl` (change that to a private testing webhook if needed).
* If campaigns aren’t showing up where you expect, check that campaigns are StatBid (`[SB]`) and that labels are applied exactly (labels are string matched).

---

## What this job *does not* do

* It does not automatically change budgets or edit campaigns. It only *reports* COS and misconfigurations.
* It does not try to infer missing targets or auto-assign labels — it simply reports what it finds so the growth/ops team can act.

---