# Argos AI Issue Analysis — Status and Handoff

**Branch:** `feature/ai-issue-analysis-research` (everything for this research stays on this one branch). **Nothing is committed** — Ruben reviews, stages and commits.
**Last updated:** 2026-09-30.

Read this first in a new session. It covers what exists, what the results showed, what's pending and the gotchas that cost time.

---

## 1. Goal

Find out what AI can do with the issues the checks platform stores: **explain the cause of one issue** and **spot issues that share a cause**, comparing models side by side in Dev Tools before deciding on agents, a harness or production use.

## 2. Decisions (from Ruben)

| Area | Decision |
| --- | --- |
| First tasks | `explain_cause` (built), `group_issues` (not built) |
| Audience | Dev Tools only |
| Privacy | Client/website names, domains, account ids and people are aliased (stable HMAC aliases) before leaving the server and decoded on the way back. Product data is sent as-is. |
| Models | Claude + Gemini (company access) + DeepSeek hosted API. Jev later. Only `GEMINI_API_KEY` is in Secret Manager so far. |
| Harness | Our own thin harness: one adapter per provider (Anthropic SDK, Google GenAI SDK, DeepSeek over HTTP). No subscriptions. |
| Ground truth | Analysts write the real cause in a textbox (`issue_causes`); saved causes become prompt examples for other issues of the same check. |
| Grading | Manual: cause correct / partly / wrong, grounded yes / no, useful 1–5, notes. |
| Branching | One branch for all of this research (overrides "one feature per branch" for this work). |

## 3. What's built

### 3.1 Tables (created 2026-09-29, approved; DDL in `docs/checks-platform-schema.sql`)
- `issue_causes` — one analyst cause per issue (fingerprint PK).
- `issue_ai_analyses` — one row per model run: task, provider, model, `prompt_version`, aliased context sent, decoded answer, tokens, cost, latency, rating fields.
- Both use `utf8mb4_unicode_ci` to match the issue tables (fingerprint joins).

### 3.2 Issue Analysis (Dev Tools → Issue Analysis)
Server: `apps/server/src/modules/dev-tools/issue-analysis/` · Client: `apps/client/src/modules/dev-tools/issue-analysis/` · Types: `packages/types/src/issue-analysis/` · Mounted at `/api/issue-analysis` (dev-tools permission).

- **Issue list** grouped by check (expand a check into its issues), filters for website / status / search.
- **Context builder** (`context.ts`) — per issue: issue + measures + payload, observations, related issues on the website, Google Ads change history (filtered per check), analyst causes of other issues as examples, plus enrichment:
  - `enrichment/products.ts` — Merchant Center products from the BigQuery export (`feed-storage.google_merchant_center.Products_<merchantId>`): disapproved (or listed-in-payload) products, per-product **disapproved since** and **what changed the day before**, changes anytime in 30 days, counts by issue code, onset histogram.
  - `enrichment/landing-pages.ts` — for up to 6 example products: markup price (plain GET) and **rendered visible price** (headless Chrome via `puppeteer`) vs feed price. Only the issue's own product links are fetched; private hosts refused.
  - `enrichment/feed.ts` — Feed Data Tool pipeline into the website's Merchant Center accounts (linked via `feed_export.destination_config.merchantId`): exports, export runs per day, notable events, transformer changes per day (bulk-import counts parsed from descriptions), edited transformers with their rules.
  - `definitions.ts` — per-check profile: payload notes, relevant change-history types, which products to load.
- **Aliasing** (`aliases.ts`) — stable, derived from ids + `ISSUE_ANALYSIS_ALIAS_SECRET`; verified no leaks and exact round trip on real issues.
- **Providers** (`providers/`) — Anthropic (adaptive thinking, effort high, JSON schema output, no refusal fallback so runs stay attributable), Gemini (JSON schema; model list filtered to current text models — 2.x is unavailable to new accounts), DeepSeek (JSON mode). Prices table for cost (Claude, Gemini 3.1 Pro Preview $2/$12 per M tokens ≤200k prompt).
- **Prompt** (`prompt.ts`) — `explain_cause.v3`: diagnosis not definition, layer, timeline, ruled-out, fixed cause categories, confidence tied to evidence.
- **UI** — context panel (real / as-sent toggle, scrollable sections), **Affected products modal** (every disapproved product: image, offer id, feed price, **Check site** price, issues, disapproved since, changes), real-cause textbox, run panel (models per provider, **runs per model 1 or 3**), **consistency panel** (do repeated runs agree on category/layer), collapsible run cards with rating.

### 3.3 Checks platform additions (`apps/server/src/modules/checks/`)
- **Test runs** — Alerts Manager → check → **Test run** (all clients or selected). Runner "test mode": evaluates, stores per-target results + Slack previews in `check_runs.summary_json` (`mode: 'test'`), **never writes issues, never posts**. Works on stopped checks. Excluded from "last run". Routes: `POST /api/alerts-management/checks/:id/test`, `GET /checks/:id/test-runs`, `GET /test-runs/:runId`. Verified end to end (run #8).
- **Feed quality checks** — `checks/feed-quality/`: `create-check.ts` factory (targets = active clients' Merchant Center accounts; data = latest BigQuery snapshot; one issue per account; Slack format) that reuses the Feed Quality Check rule functions (`sem/feed-quality-check/checkers`, imported not copied).
  - First port: **`feed_product_type_delimiters`** (`product-type-delimiters/check.ts`) — product_type starting/ending with ">" (empty tier). Registered. Verified on all 33 targets: 4 findings (QuickShipToner 34,066 products = 36.8% high; LDProducts, InkCartridges, 123Inkjets ~1.2k low), 20 clean, 9 skipped (no BigQuery export).
  - Porting another rule = one config file + one registry line. Next good one: `product-type-repeated-tiers` (8 accounts, 31.9k products).

## 4. Results so far

**Royal Swimming Pools — GMC disapprovals (399–464 products, `price_mismatch`)**, Gemini 3.1 Pro Preview:
| Prompt | Answer | Verdict |
| --- | --- | --- |
| v1 | "feed price differs from site" | Restated the error definition — no diagnosis |
| v2 (2 runs) | feed-pipeline transformers vs site price change — **contradictory, both "high"** | Data couldn't separate the theories |
| v3 (3 runs) | **3/3 agree**: site's JavaScript shows a kit price different from markup and feed (`website`) | Correct core finding, backed by landing checks (4/4 kits: markup = feed, visible kit price ≠ feed). One run over-claimed a trigger story. |

Lessons:
1. **Missing data, not the model, caused generic answers.** Each enrichment (products, feed pipeline, rendered landing pages) moved the answer closer to a real diagnosis.
2. **Self-reported confidence is unreliable** — use consistency across runs/models instead.
3. Field names matter: the model misread a "day before" count as "30 days" until it was renamed.
4. **Cost:** a v3 Gemini run ≈ $0.10–0.23 (thinking tokens dominate; output varies 3× between identical runs). Latency 40–110 s.

## 5. Gotchas

- `@argos/types` is consumed from `dist` by the client — run `pnpm --filter @argos/types build` (or `pnpm dev`, which watches) after type changes.
- The server reads secrets from Secret Manager (`bootstrap.ts`), **not** `apps/server/.env`. Local scripts must load `ArgosCredentialsDevelopment` the same way; the DB is reached through the local SQL tunnel (dev secret host = localhost).
- **BigQuery export normalizes fields:** GTIN is always zero-padded to 14 digits and `google_product_category` is Google's own. Rules on those can't run on it (that's why GTIN length was dropped). 9 of 33 accounts have no export table.
- `feed_data_collection.client_id` is always 1 — link feeds to websites through `feed_export.destination_config.merchantId`.
- Issue tables store UTC; read datetimes as strings (`DATE_FORMAT`). Some legacy columns are account-local.
- Headless Chrome works locally; **not confirmed on App Engine / checks-worker** — landing checks fall back to markup-only with a data note if Chrome can't start.
- An orphan `check_definitions` row `feed_gtin_length` exists (created by `pnpm dev` before the GTIN check was replaced). Harmless ("No code on this server"); deleting needs Ruben's approval.

## 6. Incident 2026-09-30 (context for the DB)

`argos-db` auto-stopped at 16:26 UTC (disk protection): 158 GB of on-disk binary logs + 37 GB data on a 200 GB capped disk. PITR logs were already in Cloud Storage; the on-disk copy followed MySQL's 30-day default. Fix applied: `binlog_expire_logs_seconds=86400`, bin-log off/on to clear, instance restarted (no resize). **Root cause:** from 15 Sep, large Feed Data Tool imports (`LI - …` collections: LDProducts 142k, 4InkJets 115k, InkCartridges 109k, QuickShipToner 112k, 123InkJets 115k products) re-import the full catalog **every hour** (import runs 220/day → 674/day), and every rewritten row lands in the binary logs. Their schedule shows "Manual" while running hourly. Not yet changed — Feed Data Tool owner's call. Suggested: a disk-usage alert at 80%.

## 7. Deploy (when ready)

1. App Engine (server + client).
2. `checks-worker` image (runner test mode, feed quality check).
3. `cloud-run-jobs` image + `gcloud run jobs update checks-dispatcher` (so it schedules `feed_product_type_delimiters`).
4. Secret Manager: `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY` (optional), `ISSUE_ANALYSIS_ALIAS_SECRET` (same value everywhere, never change).

After deploy, `feed_product_type_delimiters` runs daily and writes issues (Slack off). Use Test run first if it should be reviewed before that.

## 8. Next steps (suggested order)

1. **Record real causes** for the Royal issue and a few others (textbox) — first examples per check; rate the stored runs.
2. **Claude + DeepSeek keys** → same issues, compare models with the consistency panel (and Opus at lower effort for cost).
3. **Prompt v4**: dates on "changed anytime" (per attribute per day), mark timeline entries observed vs inferred, separate confidence for finding vs trigger.
4. **Phase 4 — `group_issues`**: candidate set by code (open issues per website + windowed changes); Royal's 4 empty-product-grouping issues likely share the kit-price cause — first test case.
5. **Port more feed rules** (`product-type-repeated-tiers`, then others that work on text fields) and add their Issue Analysis profiles.
6. **Phase 5 — read-only tools (L1)** only if fixed enrichment stops being enough.
7. Confirm headless Chrome in production (or keep markup-only there).
8. Out of scope for this branch but flagged: Feed Data Tool hourly full re-imports; FDT "Manual" schedule label mismatch; DB disk alert.

## 9. Files touched outside the new folders

`apps/server/src/config/env.ts` (4 optional vars), `apps/server/src/routes/index.ts` (mount), `apps/server/package.json` + lockfile (`@anthropic-ai/sdk`, `@google/genai`), `apps/client/src/modules/dev-tools/module.tsx` (menu), `packages/types/src/index.ts`, `packages/types/src/checks/index.ts` (test-run types, `isTest`), `apps/server/src/modules/checks/core/{registry,repository,runner,dispatcher}.ts`, `apps/server/src/modules/checks/manager/{service,routes}.ts`, `apps/client/src/modules/dev-tools/alerts-manager/{api.ts,screens/AlertsDetail.tsx,components/TestRunModal.tsx}`, `docs/checks-platform-schema.sql`.
