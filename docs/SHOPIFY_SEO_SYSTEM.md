# StatBid Meta Manager - how the system works

> **Code-derived.** Every claim was traced to source in both repos. Reflects the
> state as of **2026-08-07**.
>
> **No line-number citations.** The previous revision of this doc cited line
> numbers and rotted within weeks. Files and function names only - those you can
> grep.
>
> **This is not a rules file.** Two `CLAUDE.md` files own the "what you may
> edit" side and are not restated here:
> - `apps/server/src/modules/dev-tools/test-api-calls/shopify-api/CLAUDE.md` - backend module rules and traps
> - `<frontend>/CLAUDE.md` - frontend rules and patterns
>
> This document is the other half: **how it behaves at runtime.**

---

## Conventions

Two roots, sharing no code. Everything between them crosses HTTP.

| Prefix | Root | Owns |
|---|---|---|
| `BE:` | `D:\argos_v2` -> `apps/server/src/modules/dev-tools/test-api-calls/shopify-api/` | MySQL, all Shopify Admin API traffic, all OpenAI traffic, the scan cache |
| `FE:` | `D:\argos-switchblade\switchblade\switchblade` -> `app/` | The embedded Shopify admin app. React Router v7 + Polaris web components. **No database.** |

A third consumer exists: `apps/client/src/modules/dev-tools/test-api-calls/tabs/ShopifyApiTab.tsx`,
the Argos internal admin UI. It hits `/api/dev-tools/shopify/*` only and is the
sole caller of the legacy write paths in section 5.

Two naming traps:

1. **`BE: service.ts` no longer exists.** It was one 5,300-line class; it is now
   20 modules of plain exported functions under `service/`, with `service/index.ts`
   as a facade re-exporting the same `shopifyApiService` object the routes import.
2. **The backend module lives under `dev-tools/test-api-calls/` but is
   production code.** Some sibling file headers still say `.../dev-tools/shopify-api/...`
   from an earlier move.

---

# 1. What this is

A merchant installs a Shopify app. It scans their catalog - products,
collections, pages, blog articles - finds pages with missing, too-short,
too-long or duplicated SEO meta titles and descriptions, generates replacements
(deterministic template, LLM, or LLM-on-template), lets the merchant review and
edit, then writes the approved ones back to Shopify.

The structural fact that shapes everything: **the Shopify app has no database.**
It is UI + auth + proxy. Every read and write is an HTTP call to the Argos
backend.

```
 +---------------------------- Shopify -----------------------------+
 |  Admin iframe        Admin GraphQL/REST        Webhooks          |
 +----+--------------------------^------------------+--------------+
      | session token            |                  | HMAC POST
      v                          |                  v
 +-----------------------------------------------------------------+
 |  FE: statbid-meta-manager (App Engine, nodejs22, F1)            |
 |      React Router v7 SSR, Polaris web components, NO DATABASE   |
 |                                                                 |
 |   routes/app._index.tsx         dashboard                       |
 |   routes/app.review-drafts.tsx  review + publish                |
 |   routes/app.published-view.tsx read-only "what shipped"        |
 |   routes/api.stream.*.tsx       3 SSE proxies (outside /app)    |
 |   routes/webhooks.*.tsx         7 webhook handlers              |
 |   services/backend-fetch.ts     the ONE outbound HTTP wrapper   |
 +----------------------------+------------------------------------+
                              |  HTTP, x-request-id correlated
                              v
 +-----------------------------------------------------------------+
 |  BE: shopify-api module inside the Argos Express monorepo       |
 |                                                                 |
 |   publicRoutes.ts  -> /api/shopify/*            (the contract)  |
 |   routes.ts        -> /api/dev-tools/shopify/*  (internal)      |
 |   controller.ts    -> one controller, BOTH mounts               |
 |   service/         -> 20 modules, imports point downwards only  |
 +-------+---------------------------+---------------+-------------+
         |                           |               |
         v                           v               v
   MySQL (argosPool)          Shopify Admin API    OpenAI
                              GraphQL + REST       chat/completions
                              Bulk Operations
```

## 1.1 App identity

One Shopify app. An earlier revision of this doc described two parallel
deployments ("StatBid Meta SEO" and "StatBid Meta Manager") of identical source;
that split is gone - the SEO app's `shopify.app.toml`, `app.yaml` and deploy
script have been removed from the repo.

| | Value |
|---|---|
| App name | **StatBid Meta Manager** (`FE: shopify.app.toml`) |
| Client id | `dab7d03bc97530409f1f1bf7b01ea06f` |
| App Engine service | `statbid-meta-manager` (`FE: app-meta-manager.yaml`) |
| URL | `https://statbid-meta-manager-dot-argos-31415.wl.r.appspot.com` |
| Scopes | `read_content, read_products, write_content, write_products` |
| Distribution | `AppDistribution.AppStore`, embedded, managed install |
| Deploy | `npm run deploy:backend` (GCP) / `npm run deploy:shopify` (Shopify config) |

⚠️ The npm package is still named `statbid-meta-seo` in `FE: package.json` - a
legacy string, not a second app.

**Three Shopify API versions are in play and nothing reconciles them:** the app
pins `ApiVersion.October25` (`FE: shopify.server.ts`), the TOML declares
`webhooks.api_version = "2026-04"`, and the backend uses `env.SHOPIFY_API_VERSION`
(Zod default `2024-01`).

## 1.2 Webhooks

Live: `app/uninstalled`, `app/scopes_update`, `shop/update`, plus the three
mandatory compliance topics (`customers/data_request`, `customers/redact`,
`shop/redact`).

**Catalog webhooks are deliberately disabled** (commented out in the TOML since
2026-06-11): bulk edits, CSV imports and the app's own bulk publishes produced
webhook storms, each costing a session load plus a refresh-item call. The handler
`FE: routes/webhooks.resource.changed.tsx` still exists and still works - only the
subscription is off. Out-of-app edits now surface via cache TTL expiry (<= 30 min)
or a manual Rescan; in-app publishes patch the cache directly.

---

# 2. Data model

## 2.1 MySQL (`argosPool` only)

| Table | Holds |
|---|---|
| `shopify_store` | One row per shop: `shop`, `access_token`, `client_id`, `shop_name`, `shop_domain`, `uninstalledAt`. Uninstall **soft-deletes** (stamps `uninstalledAt`); reinstall resets it. |
| `shopify_sessions` | Shopify session storage, driven by `CustomApiSessionStorage` in the frontend. Offline session id is `offline_<shop>`. Uninstall hard-deletes these rows. |
| `shopify_seo_scan_cache` | The scan snapshot. `data` is a **gzipped JSON LONGBLOB** (raw JSON blew `max_allowed_packet` on large stores). Keyed `(store_id, mode)`. |
| `shopify_activity_log` | One row per generate run: the drafts JSON, `drafts_count`, `published_count`, `status`, and the run's settings (tone, keywords, page types, issue types). |
| `shopify_store_prompt` | **Dead.** See 3.4.1. |

`shopify_store.shop_name` / `shop_domain` are the cached copies of Shopify's
`shop.name` and `shop.primaryDomain.url`. `getShopMeta` reads these first and
only calls Shopify on a miss, so brand/domain resolution costs zero Shopify
traffic in steady state.

## 2.2 In-memory state

Per-process, therefore unreliable across App Engine instances - all of it is an
optimisation, none of it is correctness-bearing:

- `corpusMemo` (`BE: scan-query.ts`) - classified corpus, keyed `storeId:scannedAt`, 3-entry global cap.
- `scanWarmInFlight` (`BE: scan.ts`) - dedupes background SWR warms.
- Bulk-operation lock (`BE: bulk-scan.ts`) - serialises Bulk Operations per store.
- L1 scan map (`FE: services/seo-scan.service.ts`) and `loadSessionInFlight` (`FE: sessions.server.ts`).

---

# 3. The workflows

## 3.1 Install and auth

There is **no OAuth redirect handler in this codebase**. Managed install means
Shopify completes OAuth itself; `authenticate.admin` in each loader/action
validates the App Bridge session token and returns a session.

- `CustomApiSessionStorage` (`FE:`) implements Shopify's session-storage
  interface over HTTP against `POST /sessions/store`, `GET /sessions/load/:id`,
  `DELETE /sessions/:id` - which is how a database-less frontend keeps sessions.
- `afterAuth` calls `ShopService.sync`, upserting `shopify_store` (and clearing
  `uninstalledAt`).
- Uninstall (`FE: routes/webhooks.app.uninstalled.tsx` -> `POST /uninstall`) stamps
  `uninstalledAt` and deletes the shop's session rows.

The three SSE proxy routes and the webhook routes sit **outside** `/app`, so they
are not covered by `authenticate.admin`; webhooks are HMAC-verified by
`authenticate.webhook`, the SSE proxies pass `shop` through to the backend.

## 3.2 The catalog scan

`scanAllAndCache` (`BE: scan.ts`) fans out to four scanners
(`BE: scanners.ts` / `scanners-full.ts`) and writes one cache row.

**Cache modes:**

| Mode | Contents |
|---|---|
| `all` | Light rows: id, name, handle, url, metaTitle, metaDescription, updatedAt, liveStatus |
| `full` | `all` plus `bodyHtml`, `vendor`, `productType` - what generation needs |
| `published` | Declared in types, **never written**. The published view is an in-memory filter over `all`. |

**Read semantics: stale-while-revalidate.** An expired row is served instantly
with `stale: true` while a background refresh runs (`warmAllScanInBackground` /
`warmFullScanInBackground`). Only the first-ever scan for a store is foreground -
that is what `FirstScanScreen` covers.

**TTL is 30 minutes**, one constant (`SCAN_CACHE_TTL_SECONDS` in `BE: cache.ts`).
Several stale comments elsewhere say 5 or 15 - trust the constant.

**Large catalogs** (> `BULK_SCAN_PRODUCT_THRESHOLD`, default 5000 products) scan
products through Shopify **Bulk Operations** - one async job plus a JSONL
download, serialised per store by `withBulkLock` (`BE: bulk-scan.ts`).
Collections, pages and articles stay on the paged GraphQL scans regardless.

**Rescan** is `rescanAllStreaming` over SSE: a forced full rebuild that also busts
the `full` blob.

## 3.3 Classification and the dashboard

`BE: seo-rules.ts` is the single source of truth, mirrored by the frontend's
`app/utils/seo-rules.ts`. Keep them in sync.

```
TITLE_MIN = 50    TITLE_MAX = 70
DESC_MIN  = 140   DESC_MAX  = 160
```

⚠️ `TITLE_MAX` is **70, not 60**, and that is deliberate: the generator keeps
`Product name | Brand` whole up to 70 and only then drops the brand
(`TITLE_HARD_MAX` in `BE: service/template.ts`). Classifying at 60 re-flagged the
app's own published output as `title_too_short_or_long`. The two constants must
move together.

Nine issue keys, in three severity buckets: `missing_title`, `missing_description`,
`missing_all` (critical); `title_too_short_or_long`,
`description_too_short_or_long`, `duplicate_title`, `duplicate_description`
(needs work); `good_title`, `good_description` (good).

The dashboard (`FE: routes/app._index.tsx` + `components/content-issues-table.tsx`)
runs two independent paths: a streamed summary for the severity cards, and
`/seo-scan/page` for the paginated table (`scanSeoDataPaginated` ->
`buildClassifiedCorpus` -> `paginateCorpus`, memoised by `corpusMemo`).

## 3.4 Generation

This is where the product behaviour lives. Two entry points converge on one
function.

### 3.4.1 Where the prompts actually are

**Hardcoded in `generateSEO` (`BE: service/generate.ts`)**: a `fallbacks` record
with one entry per resource type - `Product`, `Collection`, `Page`, `Article`,
plus a legacy `Image alt Text` - alongside the per-type `systemPrompt` and the
user-prompt assembly. **Edit generated copy there.**

Two prompt inputs live in `BE: service/prompts.ts`:
- `buildGenerationContext` - renders the merchant's run settings (tone, target
  audience, keywords, writing sample, extra info) into a `Generation context:` block.
- `ISSUE_RULES` -> a `Rules to follow:` block explaining the issues this run targets.

**The per-store DB prompt path is dead.** `getStorePrompt` selects from
`shopify_store_prompt` and returns `''` on a miss; `''` is falsy, so the ternary
in `generateSEO` always falls through to the hardcoded fallback. The write side
still works - a StatBid user can save a prompt in `ShopifyApiTab.tsx` and see a
success toast - and changes nothing. Do not point anyone at that editor.

**Model:** `env.OPENAI_MODEL` (Zod default `gpt-4o-mini`), Chat Completions,
`temperature 0.4`. No `response_format`, no `max_tokens`, no axios timeout.
Swapping models is an env change, no code edit.

### 3.4.2 What gets fed to the model

Per resource type. All of it comes from the cached `full` scan row unless noted.

| Type | Data block |
|---|---|
| Product | name, vendor, product type, body (stripped, **1500** chars) |
| Collection | name, current meta title, current meta description (live REST metafields call), description (stripped, **2000** chars), plus a **live GraphQL sample of 10 member products** as `Title (productType, vendor)` |
| Page / Article | name, current meta title, current meta description, body (stripped, **2000** chars) |

Interpolated into the prompt text itself, not the data block:

- **`storeBrand`** - `shop.name` via `getShopMeta`, then `cleanBrandName` (strips
  LLC / Inc. / Ltd / GmbH / Pty Ltd / PLC, because "PumpStop LLC" reads badly in a
  meta title). Falls back to the myshopify slug only when `shop.name` is empty.
- **`domainSuffix`** - `resolveDomainSuffix(brandSuffix, shopDomain, storeBrand)`
  in `BE: service/template.ts`: merchant-typed brand suffix wins, else the
  customer-facing domain via `displaySiteDomain` (`https://www.mybinding.com` ->
  `MyBinding.com`, casing borrowed from the brand; `*.myshopify.com` rejected),
  else the store brand. Used by collections and pages.

The collection product sample exists because the name alone misleads: a
"Chemical & Corrosives" collection is *pumps that handle chemicals*, not
chemicals. The store's own house brand is filtered out of the sample so it can't
surface as a third-party vendor in the generated copy.

### 3.4.3 The template layer and optional AI

`BE: service/template.ts` holds the deterministic shapes. Every run is one of:
**template only** (no LLM call at all), or **AI on top of the template base**
(the template is passed in as `templateBase` and re-enforced on the way out).

| Type | Title shape | Description | Enforced by |
|---|---|---|---|
| Product | `{name} \| {brand}` | `Save on {name} from {brand}. {value proposition}` | `enforceTemplateTitle` |
| Page | `{name} - {domain}` | no template - AI or unchanged | `enforcePageTemplateTitle` |
| Collection | AI, then suffix appended | AI | `finishCollectionTitle` |
| Article | AI | AI | `applyBrandSuffix` |

**Products** keep the full name and sacrifice the brand suffix past 70 chars.
**Pages** never drop the suffix - it *is* the merchant's house pattern - so
enrichment that would push past 70 loses to the plain template instead.

`enforceTemplateTitle` applies three improve-don't-invent guards; the template
title wins whenever the AI shortened the name, ballooned past the budget, or wove
the brand into the middle of the title (which would print it twice).

**Coverage of template-only mode**: products (title + description) and page
titles. Collections have no template. Pages drop out of a template-only run that
isn't targeting titles, since their description has no template. The
Generate-drafts modal greys out the same types client-side; `bulkGenerateDrafts`
enforces it server-side.

### 3.4.4 The prompt contracts per type

What each prompt demands, in one line each. Read the fallback string for detail.

- **Product** - lead with what the product is and its strongest benefit; reflect
  the real vendor and type; no invented stock/promotion/certification claims. With
  a `templateBase`, the baseline block additionally requires the complete product
  name intact and a description opening with the exact `Save on ... from ...` lead.
- **Collection** - the title starts with the collection's own name word-for-word
  (a catch-all name like "Supplies" must gain a category word), then at most ONE
  concrete differentiator built from nouns in the data; quality adjectives
  (Durable, Professional, Premium...) are explicitly barred as differentiators.
  The description opens `Save on <what it sells> at <domain>,` then covers
  materials/sizes, use case, and third-party vendors - the store's own brand is
  excluded from the vendor clause.
- **Page** - the title is the page name and nothing else (no taglines). The
  description is one 140-160 char sentence: action verb, then `{brand} {subject}`
  with the brand as a plain word, then the concrete topics the page covers, joined
  with a real connector rather than a bare comma-list.
- **Article** - reflect the topic and reader value; no invented claims.

**Merchant value proposition** (`valueProposition`, the modal's free-text field)
is additive wherever it applies: appended verbatim to product template
descriptions, and woven in as trusted facts for collections and pages, with an
explicit instruction never to drop a real specific to make room for it. Absent,
each prompt instead forbids introducing store-service claims ("free shipping")
that the source data doesn't already make.

⚠️ **Collection and page descriptions are not length-clamped in code.** Only
products are (`clamp(..., 160)`). A mid-sentence cut reads worse than a few chars
over budget, and the additive value proposition routinely runs past 160.

### 3.4.5 The single / inline path

`generateOne` (`BE: service/generate.ts`), behind `POST /generate-one`.

Resolves the store, tries the warm `full` cache, falls back to `fetchRowsByIds`
for the one resource plus a detached background warm, then either returns the
template directly (`useAi: false`) or calls `generateSEO`.

Returns the untargeted field as **`null`, not omitted** - the browser's apply
effect keys on `if (title != null)` and then auto-selects the row for publish.

The dashboard's inline Generate buttons send `useAi=0`, so products and page
titles are instant and free. A page needing a *description* still costs one LLM
call, because no template covers it - its title is template-shaped on that path
too.

⚠️ `generateDefaults` is an optional prop of `ContentIssuesTable` that **no caller
passes**, so an inline generate always runs bare: no tone, no brand suffix.

### 3.4.6 The bulk path

`bulkGenerateDrafts` (`BE: service/bulk-generate.ts`), SSE over
`GET /bulk-generate-drafts/stream`.

1. Creates the activity-log entry **before** any expensive work with
   `status: 'in_progress'`, so a mid-run crash leaves a recoverable row rather
   than orphaned LLM spend.
2. Emits a `start` frame with `total: 0` (sentinel: "scan in progress"), then a
   second `start` with the real total. **The frontend counts start frames and
   routes the first one to the scanning phase - add or remove a frame and the
   progress UI misroutes.**
3. Sources the working set three ways: cached `full` rows filtered to
   `resourceIds`; `fetchRowsByIds` when the cache is cold; or a foreground full
   scan when there is no explicit selection.
4. Fans out under `createLimit(OPENAI_BULK_CONCURRENCY ?? 8)`. Each task persists
   immediately via `appendActivityLogDraft` - a single atomic
   `JSON_ARRAY_APPEND` UPDATE, safe from 8 concurrent workers. A failed item
   never aborts the run.
5. `finalize()` flips the entry to `saved` if any draft landed, else deletes it -
   no zero-draft rows survive.

**Crash recovery**: `listActivityLogEntries` runs two repair queries before its
SELECT, promoting `in_progress` rows older than 2 minutes to `saved` (if they have
drafts) or deleting them (if they don't).

In the shipped UI the modal can only be opened from the table's row-selection
footer, so every bulk run is a `resourceIds` run with the full issue-label set.
The page-type filter still applies; the per-issue field scoping is correct code
that the UI never exercises narrowly.

## 3.5 Review and publish

`FE: routes/app.review-drafts.tsx` loads one activity-log entry, allows per-field
editing and per-field regeneration, and publishes via
`GET /activity-log/:id/publish/stream` (`publishActivityLogEntryStreaming`).

Each draft is pushed by `pushSeoForOne` (`BE: service/seo-update.ts`), which
writes the `global.title_tag` / `global.description_tag` metafields. The stream
emits per-item progress, then a `done` frame with counts, and finally patches the
scan cache in place via `applyMetaUpdatesToCache`.

`publishActivityLogEntry` (non-streaming) still exists for tiny batches.

## 3.6 Cache lifecycle

**Patch vs invalidate** is the invariant that matters:

- `patchCachedScanRows` edits rows inside the blob and **must not touch
  `expires_at`** - a patch keeps the natural refresh schedule. Used by in-app
  publishes and the webhook refresh path.
- `invalidateScanCacheForShop` deletes rows outright. Used by the explicit
  invalidate endpoint and the rescan's `full` bust.

`decodeScanCacheData` tolerates three historical encodings (gzip blob, raw JSON
buffer, already-parsed object) - don't "simplify" it.

---

# 4. Cross-cutting

## 4.1 SSE - three streams, one pattern

Rescan, bulk-generate, and publish all follow: backend emits `data:` frames
(`start` / `progress` / `done` / `error`), sends a periodic heartbeat, and guards
every write with a cancelled/ended/destroyed check. The frontend proxies each
through `FE: routes/api.stream.*.tsx` because `EventSource` can't send auth
headers to a cross-origin backend.

⚠️ **All three proxies emit their error frames as *named* events**, so the browser
delivers them to `onerror` and discards the payload - every proxy-level failure
surfaces as a generic "Lost connection" regardless of the message. The header
comments in all three files claim the opposite.

## 4.2 Retry wrappers

`BE: service/support.ts` has `withOpenAiRetry` (Retry-After aware, exponential
backoff + jitter, 5 attempts) and `withShopifyRetry` (THROTTLED / 5xx, 4
attempts).

⚠️ **`withOpenAiRetry` is decorative on the bulk path.** `generateSEO` catches
every error - including axios 429/5xx - and *returns* `{ success: false }` instead
of throwing. The wrapper only retries a **thrown** error, so a 429 marks the item
failed on the first attempt with zero backoff. The wrapper is correct; the
callee's error contract defeats it.

⚠️ **The light scanners have no Shopify retry at all.** `withShopifyRetry` is
applied in `fetchRowsByIds` and the publish fan-out only. A single THROTTLED
mid-scan throws and the whole cache write is skipped.

## 4.3 Auth surfaces

- `/api/shopify/*` - public mount, CORS-allowlisted via `SHOPIFY_ALLOWED_ORIGINS`
  (`BE: cors.ts`). This is the app's contract. **Do not change response shapes
  without coordinating the frontend repo.**
- `/api/dev-tools/shopify/*` - internal mount, no `checkModulePermission`. Hosts
  the prompt editor endpoints and the legacy write paths.
- Both mounts share one `controller.ts`, so a change to a shared handler affects
  both surfaces.

## 4.4 Error philosophy

Never go quiet. Long operations stream; failures degrade to a partial result plus
a visible count rather than a hard stop. The cost is that some failures are
counter-only - a merchant sees "3 drafts failed" with the reasons living in
`progress` frames the UI ignores and in the server log.

⚠️ `generateSEO`'s JSON-parse fallback returns **`success: true`** with the item's
own name as the title and the first 160 raw characters of the model's reply as the
description. Nothing downstream distinguishes that from a real draft.

---

# 5. Known gaps

Ordered by consequence. Each was verified against current source.

**Uninstall does not clear the scan cache or activity log.** `POST /uninstall`
stamps `uninstalledAt` and deletes sessions. `shopify_seo_scan_cache` (gzipped
snapshots of every title, handle, meta field, and in `full` mode body HTML) and
`shopify_activity_log` (every AI draft plus the copy it replaced) survive. A
reinstalling merchant on a reused `store_id` sees a pre-uninstall snapshot instead
of the first-scan screen. **`FE: routes/privacy/route.tsx` publicly commits to a
purge that the code does not perform** - either the policy text or a backend
redact endpoint needs to change. That is an owner decision, not a doc one.

**`webhooks.shop.update` sends an empty access token.** It calls
`ShopService.sync(shop, payload.accessToken || "")`, but a `shop/update` payload
has no `accessToken`. The backend's guard rejects the empty string, so every
`shop/update` webhook is a logged error and a no-op. It fails safe only by
accident - relax that guard and this call blanks the store's token.

**A cache patch is invisible to `corpusMemo`.** `patchCachedScanRowsInner` updates
`data` and deliberately leaves `scanned_at` alone, so the memo key
(`storeId:scannedAt`) doesn't change. An instance that already memoised that
generation keeps serving the pre-patch classification until the entry rotates or
the TTL expires. There is no memo invalidation hook anywhere. This is the specific
price of patching in place; a DELETE-based invalidate has no such problem.

**`POST /update-shopify-seo` is misnamed - it overwrites product content.** Its
`Product` branch PUTs the AI **meta** title into `product.title` and the **meta**
description into `product.body_html`. The `Collection` and `Image alt Text`
branches are correct; only `Product` is destructive. Its sole caller is the Argos
dev-tools tab, with no confirmation beyond a Save button.

**`GET /bulk-optimize/stream` publishes with no review step.** Generate -> PUT ->
next, at 800 ms intervals, no undo, in one unauthenticated GET. No close handler,
no cancellation flag, no heartbeat - the loop keeps calling OpenAI and writing to
Shopify after the client is gone.

**`GET /api/shopify/all` returns `SELECT *` from `shopify_store`, access tokens
included.** It is on the public mount and has zero callers.

**Concurrent publishes of one entry are unprotected.** Two streams would each read
`publishedCount` at start and add their own delta; no lock, no row-version check.
The `!x.published` guard protects within a run, not across two.

**`OPENAI_BULK_CONCURRENCY` and `BULK_SCAN_PRODUCT_THRESHOLD` bypass the Zod env
schema** - both read `process.env` directly, which the root `CLAUDE.md` forbids. A
typo silently falls back to the default.

**Three `buildGenerationContext` branches are unreachable from the Shopify app** -
`writingSample`, `targetAudience`, `extraInfo`. Only the internal
`POST /generate-seo` sends them, and that endpoint accepts no `brandSuffix`.

**Per-field Regenerate on the review page drops the run's settings.** It does not
carry `valueProposition` (nor `tone` / `brandSuffix`), because those live on the
modal run, not on the persisted activity-log entry.

**Six routes have no caller in any repo**: `/products`, `/inventory`,
`/product-feeds`, `/seo-scan/published` (the frontend uses `?publishedOnly=true`
on `/seo-scan`), `POST /bulk-generate-drafts` (SSE over POST, which `EventSource`
can't consume), and `POST /shopify-app/client` on the internal mount.

**`formatPageTypesLabel` cannot emit "Articles"** and returns `'All'` for an empty
set, so an articles-only run is stamped with the most misleading possible label.

---

# 6. Verifying this document

```bash
# backend: does the symbol still exist, and where?
rg -n "scanAllAndCache|rescanAllStreaming|patchCachedScanRowsInner|resolveDomainSuffix" \
   apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/

# frontend: same question, other repo
rg -n "useRescanStream|loadDashboardData|cacheStatus|valueProposition" \
   D:/argos-switchblade/switchblade/switchblade/app/
```

Prompt and template behaviour has dev harnesses under `one-off-scripts/dev/`:
`test_collection_prompt.ts`, `test_collection_desc_prompt.ts`,
`test_page_title_template.ts`. Each loads `.env` plus Secret Manager, runs real
generations against a store, and prints output beside the merchant's own values.
`model_comparison_collections.md` in the same folder holds a three-way model A/B
(gpt-4o-mini / gpt-4.1-mini / gpt-4o) for collections.
