# Budget Checker Configuration

**Purpose**
This job monitors Google Ads account pacing against monthly budgets and sends Slack alerts when accounts are off‑pace. It runs across all accounts configured in the system (pulled from the database/CPS configuration) and gives the business a simple, actionable view of whether each account is on track to spend its monthly budget.

---

## Quick summary

* The job checks how much each Google Ads account has spent so far this month (MTD spend).
* It calculates a short‑term pace (average daily spend based on the most recent three weekdays) and projects end‑of‑month (EoM) spend.
* If the projected EoM spend is materially different from the account's budget, the job posts a clear Slack alert that says whether the account is *on track*, *ahead (overspending)*, or *behind (underspending)*.
* For accounts without a budget defined, the job still reports actuals and the EoM forecast but calls out that no budget target exists.

---

## Business logic

This section explains the calculations and the decision rules used to create alerts.

### Data used

* **MTD Spend (Month‑to‑date cost)**: Total cost from the first of the current month up to yesterday.
* **3‑day Pace**: Average daily cost over the last **three weekdays** that have spend data. Weekends are skipped so the pace reflects working‑day behavior.
* **Days left in month**: Number of calendar days remaining after the reporting window.
* **Projected EoM Cost (expectedCost)**: `MTD Spend + (days left * 3-day Pace)` — this is the forecasted total spend at month end if recent pace continues.
* **Budget**: The monthly dollar target assigned to the account (from the database/CPS configuration).

### Decision thresholds

* The system considers an account *on target* if the projected EoM spend is within **±10%** of the budget (this +/- 10% threshold is configurable in the code).
* If projected EoM is **> +10%** of budget → account is **Ahead of budget (Overspending)**.

  * If projected EoM is **> +20%** of budget → marked **Significant overspend** (extra context in Slack alert).
* If projected EoM is **< −10%** of budget → account is **Behind budget (Underspending)**.

  * If projected EoM is **< −20%** of budget → marked **May risk underdelivery** (extra context in Slack alert).
* If there is **no spend yet (MTD = 0)** the alert will note “No spend activity yet” so AMs can check activation/pacing issues.

### What the Slack alerts include (business view)

Each alert contains:

* A short title that states whether the account is on track, ahead, behind, or has no spend.
* Targets section showing: Budget and calculated *Target Pace* (remaining budget divided by remaining days).
* Actuals section showing: MTD Spend and 3‑day Pace.
* Forecast section showing: Projected EoM Cost.
* A context note with the website name, short guidance, and definition of terms (what 3‑day pace and EoM mean).

This is intentionally written so AMs and Ops can decide quickly whether to pause, increase, or investigate campaigns.

---

## Where the job gets configuration

* **Database (primary)**: The job pulls account, site, slack webhook, slack tag, and budget data from the database by joining `google_accounts`, `gmc_accounts`, `cos_targets`, and `websites` tables.
* **Code config (static values)**: A small set of flags and defaults lives in the job file:

  * `isLive` — `true` in production, `false` for preview/test runs.
  * `testAccounts` — used when `isLive` is `false` to only process these accounts.
  * `threshold` — the % used for +/- "on target" logic (default `0.1` → 10%).
  * `slackSandboxUrl` — fallback Slack webhook for sandbox/preview runs.
* **Environment variables**: Google Ads API credentials (developer token, client id, secret, refresh token, login customer id) are expected from environment variables.

---

## How results are summarized (what you can expect in the job response)

At the end of the run, the handler returns a JSON summary including:

* `accounts_processed`: total attempted
* `accounts_success`: how many returned OK
* `accounts_failed`: how many failed
* `accounts_with_budgets` / `accounts_without_budgets`: counts that help monitor coverage
* `execution_time_ms` and `timestamp`
* `results`: an array of per‑account `accountId`/`status` pairs (and error text where applicable)

This allows an operations dashboard or an audit to show recent run health and which accounts require attention.

---

## Practical examples (business scenarios)

1. **Account A** has a \$10,000 budget. MTD spend is \$6,500. Recent 3‑day pace is \$800/day. There are 10 days left. Projected EoM = 6,500 + (10 \* 800) = \$14,500 → **Ahead of budget** and Slack shows a red alert.

2. **Account B** has a \$5,000 budget. MTD spend is \$2,300. 3‑day pace \$150/day. 20 days left. Projected EoM = 2,300 + (20 \* 150) = \$5,300 → **On target** (within ±10%). Slack shows a green/neutral alert.

3. **Account C** has **no budget configured**. MTD spend is \$1,200 and projected EoM is \$2,000. Slack will report actuals and forecast, plus a note that no budget exists for the account.

---

## Where to change common settings

* Edit `CONFIG` at the top of the file to:

  * Update the `threshold` value if business wants tighter or looser tolerance.
  * Point `slackSandboxUrl` at a different webhook for QA.
* Google Ads credentials live in environment variables referenced by the `CONFIG.googleAds` object.

---

## Troubleshooting & common checks

* **No accounts processed**: Verify the database query returns rows and `google_accounts` contains `site_id` values.
* **Slack messages not appearing**: Confirm the Slack webhook is configured for that account or that the sandbox webhook is valid.
* **MTD spend reads zero unexpectedly**: Check that the Google Ads refresh token / login customer id are valid and that the Google Ads API is returning data for the account.
* **Forecast looks unreasonable**: The job uses the last three weekdays for pace; if those days were unusual (campaigns paused/ramped), manually review recent campaign changes.

---

## Glossary

* **MTD Spend**: Month‑to‑date advertising spend (from day 1 to yesterday).
* **3‑day Pace**: Average spend per day calculated across the most recent three weekdays with data.
* **EoM Cost / Projected EoM**: How much we expect to have spent by the end of the month if the recent pace continues.
* **Target Pace**: If a budget exists, `Target Pace = (Remaining budget) / (Remaining days)` — how much we should spend per day to hit the budget.

---