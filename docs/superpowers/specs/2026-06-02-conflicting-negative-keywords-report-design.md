# Conflicting Negative Keywords Report — Design Spec

**Date:** 2026-06-02  
**Status:** Approved

---

## Overview

A new feature in the SEM module that lets users view the full list of conflicting negative keywords for a selected site. It surfaces the same data as the existing Conflicting Negative Keywords alert, but as an on-demand, interactive report rather than a Slack preview capped at 10 items.

---

## Architecture

### New Files

```
apps/client/src/modules/sem/conflicting-negative-keywords/
  ConflictingNegativeKeywords.tsx
  contexts/ConflictingNegativeKeywordsContext.tsx
  components/ConflictingNegativeKeywordsTable.tsx

apps/server/src/modules/sem/
  routes/conflictingNegativeKeywordsRouter.ts
  services/conflictingNegativeKeywordsService.ts
```

### Modified Files

```
apps/client/src/modules/sem/module.tsx
apps/server/src/modules/sem/semRouter.ts
apps/server/src/modules/jobs/alerts/conflicting-negative-keywords-google/services/[detection service]
```

---

## Backend

### Route

`GET /api/sem/conflicting-negative-keywords?websiteId=X`

- Returns `400` if `websiteId` is missing
- Returns `{ success: true, data: ConflictRow[] }` on success
- Returns `{ success: false, error: string }` on failure

### Service

`conflictingNegativeKeywordsService.ts` imports the alert's existing detection functions:
- Google Ads query functions (positive keywords, ad group negatives, campaign negatives, shared list negatives)
- `isBlocked()` match-type logic

It runs the same detection the alert runs, scoped to one site, and returns a flat array.

### Return Type

```ts
interface ConflictRow {
  campaignName: string
  adGroupName: string
  blockedKeyword: string
  blockedMatchType: string
  blockingNegative: string
  negativeMatchType: string
  source: string  // e.g. "Ad Group: [name]" | "Campaign: [name]" | "[shared list name]"
}
```

### Comment Added to Alert Service

A comment is added to the alert's detection service noting that `conflictingNegativeKeywordsService` imports from it, so any future changes to the alert logic should also be reflected in the SEM report endpoint.

---

## Frontend

### Access

Available to all SEM module users (no `requiresAdmin` flag).

### Components

**`ConflictingNegativeKeywords.tsx`**  
Entry point. Wraps `BaseFiltersProvider` (client/site picker) and `ConflictingNegativeKeywordsProvider`. Triggers `fetchConflicts(websiteId)` whenever the selected website changes.

**`ConflictingNegativeKeywordsContext.tsx`**  
`useReducer`-based context managing: `rows: ConflictRow[]`, `loading: boolean`, `error: string | null`. Actions: `SET_ROWS`, `SET_LOADING`, `SET_ERROR`. Exports `fetchConflicts(websiteId)`.

**`ConflictingNegativeKeywordsTable.tsx`**  
Flat results table styled to match existing SEM module tables. States:
- Loading: spinner overlay
- Empty: "No conflicting negative keywords found for this site."
- Error: error message display
- Results: table with columns below

### Table Columns

| Campaign | Ad Group | Blocked Keyword | Match Type | Blocking Negative | Neg. Match Type | Source |

No pagination in the initial implementation. Can be added later if result sets prove large.

### Module Registration

Added to `apps/client/src/modules/sem/module.tsx` features array:

```ts
{ name: 'Conflicting Negatives', path: '/conflicting-negatives', component: ConflictingNegativeKeywords }
```

---

## Data Flow

1. User selects a website from the client/site picker
2. Frontend calls `GET /api/sem/conflicting-negative-keywords?websiteId=X`
3. Backend service queries Google Ads API live using alert's detection logic for that single site
4. Returns flat `ConflictRow[]`
5. Table renders one row per conflict

---

## Out of Scope

- Pagination (can be added post-launch if needed)
- Export to CSV
- Filtering within the table
- Caching / snapshot storage
