# Conflicting Negative Keywords Report — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a new SEM module feature that lets users select a site and view its full flat list of conflicting negative keywords, powered by the same Google Ads API logic used by the existing alert.

**Architecture:** A new SEM backend route (`GET /api/sem/conflicting-negatives?websiteId=X`) looks up the site's Google Ads customer ID, delegates to the existing alert's `googleAdsConflictingNegativesService`, and returns a flat `KeywordConflict[]`. The frontend is a standard SEM feature: `BaseFiltersProvider` + a `useReducer` context + a table component, all registered in the SEM `module.tsx`.

**Tech Stack:** Express (backend), React + TypeScript + Tailwind + shadcn (frontend), `google-ads-api` via re-used alert service, `mysql2/promise` for the customer ID lookup, `@argos/types` for the `KeywordConflict` type.

---

## File Map

| Action | Path |
|--------|------|
| Modify | `apps/server/src/modules/jobs/alerts/conflicting-negative-keywords-google/services/google-ads.ts` |
| Create | `apps/server/src/modules/sem/conflicting-negative-keywords/service.ts` |
| Create | `apps/server/src/modules/sem/conflicting-negative-keywords/routes.ts` |
| Modify | `apps/server/src/modules/sem/routes.ts` |
| Create | `apps/client/src/modules/sem/conflicting-negative-keywords/contexts/ConflictingNegativeKeywordsContext.tsx` |
| Create | `apps/client/src/modules/sem/conflicting-negative-keywords/components/ConflictingNegativeKeywordsTable.tsx` |
| Create | `apps/client/src/modules/sem/conflicting-negative-keywords/ConflictingNegativeKeywords.tsx` |
| Modify | `apps/client/src/modules/sem/module.tsx` |

---

## Task 1: Add a cross-reference comment to the alert service

**Files:**
- Modify: `apps/server/src/modules/jobs/alerts/conflicting-negative-keywords-google/services/google-ads.ts`

- [ ] **Step 1: Open the file and add the comment above `checkConflictingNegativeKeywords`**

Find the line:
```typescript
  async checkConflictingNegativeKeywords(customerId: string): Promise<ConflictCheckResult> {
```

Add this comment directly above it:
```typescript
  // NOTE: The SEM "Conflicting Negative Keywords" report imports this method via
  // apps/server/src/modules/sem/conflicting-negative-keywords/service.ts.
  // If you change this method's signature or detection logic, update that service too.
  async checkConflictingNegativeKeywords(customerId: string): Promise<ConflictCheckResult> {
```

- [ ] **Step 2: Commit**

```bash
git add apps/server/src/modules/jobs/alerts/conflicting-negative-keywords-google/services/google-ads.ts
git commit -m "chore: note SEM report dependency on conflicting negatives alert service"
```

---

## Task 2: Create the backend service

**Files:**
- Create: `apps/server/src/modules/sem/conflicting-negative-keywords/service.ts`

- [ ] **Step 1: Create the file with this exact content**

```typescript
// apps/server/src/modules/sem/conflicting-negative-keywords/service.ts
import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2';
import { KeywordConflict } from '@argos/types';
import { googleAdsConflictingNegativesService } from '../../jobs/alerts/conflicting-negative-keywords-google/services/google-ads';

export async function getConflictingNegativeKeywords(websiteId: string): Promise<KeywordConflict[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT ga.id AS google_account_id
     FROM google_accounts ga
     WHERE ga.site_id = ?
       AND ga.start_date IS NOT NULL
       AND ga.end_date IS NULL
     LIMIT 1`,
    [websiteId]
  );

  if (rows.length === 0) {
    throw new Error(`No active Google Ads account found for website ${websiteId}`);
  }

  const customerId = rows[0].google_account_id.toString();
  const result = await googleAdsConflictingNegativesService.checkConflictingNegativeKeywords(customerId);

  if (result.skipped) {
    return [];
  }

  return result.conflicts;
}
```

- [ ] **Step 2: Commit**

```bash
git add apps/server/src/modules/sem/conflicting-negative-keywords/service.ts
git commit -m "feat(conflicting-negatives): add backend service"
```

---

## Task 3: Create the backend route

**Files:**
- Create: `apps/server/src/modules/sem/conflicting-negative-keywords/routes.ts`

- [ ] **Step 1: Create the file with this exact content**

```typescript
// apps/server/src/modules/sem/conflicting-negative-keywords/routes.ts
import express, { Router, Request, Response } from 'express';
import { checkModulePermission } from '../../admin/modulePermissions/middleware';
import { getConflictingNegativeKeywords } from './service';

const router: Router = express.Router();

router.use(checkModulePermission('sem', 'access'));

router.get('/conflicting-negatives', async (req: Request, res: Response) => {
  const { websiteId } = req.query;

  if (!websiteId || typeof websiteId !== 'string') {
    return res.status(400).json({ success: false, error: 'websiteId is required' });
  }

  try {
    const data = await getConflictingNegativeKeywords(websiteId);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'An error occurred',
    });
  }
});

export const conflictingNegativesRoutes = router;
```

- [ ] **Step 2: Commit**

```bash
git add apps/server/src/modules/sem/conflicting-negative-keywords/routes.ts
git commit -m "feat(conflicting-negatives): add backend route GET /api/sem/conflicting-negatives"
```

---

## Task 4: Mount the route in the SEM router

**Files:**
- Modify: `apps/server/src/modules/sem/routes.ts`

- [ ] **Step 1: Add the import at the top of the file, after the existing imports**

Find the last `import` line in the file (currently `import { semForecastRoutes } from "./forecast/routes";` or similar). Add after it:

```typescript
import { conflictingNegativesRoutes } from './conflicting-negative-keywords/routes';
```

- [ ] **Step 2: Mount the router inside the `router` block**

Find the last `router.use(...)` line before `export const semRoutes = router;`. Add after it:

```typescript
router.use(conflictingNegativesRoutes);
```

- [ ] **Step 3: Commit**

```bash
git add apps/server/src/modules/sem/routes.ts
git commit -m "feat(conflicting-negatives): mount route in SEM router"
```

---

## Task 5: Create the frontend context

**Files:**
- Create: `apps/client/src/modules/sem/conflicting-negative-keywords/contexts/ConflictingNegativeKeywordsContext.tsx`

- [ ] **Step 1: Create the file with this exact content**

```typescript
// apps/client/src/modules/sem/conflicting-negative-keywords/contexts/ConflictingNegativeKeywordsContext.tsx
import React, { createContext, useContext, useReducer, ReactNode } from 'react';
import { KeywordConflict } from '@argos/types';
import { env } from '@/config/env';

interface State {
  rows: KeywordConflict[];
  loading: boolean;
  error: string | null;
}

type Action =
  | { type: 'SET_ROWS'; payload: KeywordConflict[] }
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_ERROR'; payload: string | null };

const initialState: State = {
  rows: [],
  loading: false,
  error: null,
};

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'SET_ROWS':
      return { ...state, rows: action.payload, loading: false, error: null };
    case 'SET_LOADING':
      return { ...state, loading: action.payload, error: null };
    case 'SET_ERROR':
      return { ...state, loading: false, error: action.payload };
    default:
      return state;
  }
}

interface ContextType {
  state: State;
  fetchConflicts: (websiteId: string) => Promise<void>;
}

const ConflictingNegativeKeywordsContext = createContext<ContextType | undefined>(undefined);

export function ConflictingNegativeKeywordsProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState);

  const fetchConflicts = async (websiteId: string) => {
    dispatch({ type: 'SET_LOADING', payload: true });
    try {
      const res = await fetch(
        `${env.API_URL}/api/sem/conflicting-negatives?websiteId=${encodeURIComponent(websiteId)}`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to load data');
      dispatch({ type: 'SET_ROWS', payload: json.data });
    } catch (err) {
      dispatch({
        type: 'SET_ERROR',
        payload: err instanceof Error ? err.message : 'An error occurred',
      });
    }
  };

  return (
    <ConflictingNegativeKeywordsContext.Provider value={{ state, fetchConflicts }}>
      {children}
    </ConflictingNegativeKeywordsContext.Provider>
  );
}

export function useConflictingNegativeKeywords() {
  const ctx = useContext(ConflictingNegativeKeywordsContext);
  if (!ctx) throw new Error('useConflictingNegativeKeywords must be used within ConflictingNegativeKeywordsProvider');
  return ctx;
}
```

- [ ] **Step 2: Commit**

```bash
git add apps/client/src/modules/sem/conflicting-negative-keywords/contexts/ConflictingNegativeKeywordsContext.tsx
git commit -m "feat(conflicting-negatives): add frontend context"
```

---

## Task 6: Create the table component

**Files:**
- Create: `apps/client/src/modules/sem/conflicting-negative-keywords/components/ConflictingNegativeKeywordsTable.tsx`

- [ ] **Step 1: Create the file with this exact content**

```typescript
// apps/client/src/modules/sem/conflicting-negative-keywords/components/ConflictingNegativeKeywordsTable.tsx
import React from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useConflictingNegativeKeywords } from '../contexts/ConflictingNegativeKeywordsContext';
import { useBaseFilters } from '@/contexts/BaseFiltersContext';

export function ConflictingNegativeKeywordsTable() {
  const { state } = useConflictingNegativeKeywords();
  const { state: baseState } = useBaseFilters();
  const { rows, loading, error } = state;

  const renderBody = () => {
    if (!baseState.websiteId) {
      return <p className="text-sm text-muted-foreground">Select a site to view results.</p>;
    }
    if (loading) {
      return <p className="text-sm text-muted-foreground">Loading…</p>;
    }
    if (error) {
      return <p className="text-sm text-destructive">{error}</p>;
    }
    if (rows.length === 0) {
      return (
        <p className="text-sm text-muted-foreground">
          No conflicting negative keywords found for this site.
        </p>
      );
    }
    return (
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b">
              <th className="text-left py-2 pr-4 font-medium">Campaign</th>
              <th className="text-left py-2 pr-4 font-medium">Ad Group</th>
              <th className="text-left py-2 pr-4 font-medium">Blocked Keyword</th>
              <th className="text-left py-2 pr-4 font-medium">Match Type</th>
              <th className="text-left py-2 pr-4 font-medium">Blocking Negative</th>
              <th className="text-left py-2 pr-4 font-medium">Neg. Match Type</th>
              <th className="text-left py-2 pr-4 font-medium">Source</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} className="border-b last:border-0 hover:bg-muted/50">
                <td className="py-2 pr-4">{row.campaignName}</td>
                <td className="py-2 pr-4">{row.adGroupName}</td>
                <td className="py-2 pr-4 font-mono">{row.blockedKeyword}</td>
                <td className="py-2 pr-4">{row.blockedMatchType}</td>
                <td className="py-2 pr-4 font-mono">{row.negativeKeyword}</td>
                <td className="py-2 pr-4">{row.negativeMatchType}</td>
                <td className="py-2 pr-4">{row.negativeSource}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Conflicting Negative Keywords</CardTitle>
      </CardHeader>
      <CardContent>{renderBody()}</CardContent>
    </Card>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add apps/client/src/modules/sem/conflicting-negative-keywords/components/ConflictingNegativeKeywordsTable.tsx
git commit -m "feat(conflicting-negatives): add table component"
```

---

## Task 7: Create the main entry component

**Files:**
- Create: `apps/client/src/modules/sem/conflicting-negative-keywords/ConflictingNegativeKeywords.tsx`

- [ ] **Step 1: Create the file with this exact content**

```typescript
// apps/client/src/modules/sem/conflicting-negative-keywords/ConflictingNegativeKeywords.tsx
import React, { useEffect } from 'react';
import { BaseFiltersProvider, useBaseFilters } from '@/contexts/BaseFiltersContext';
import FilterPanel from '../../shared/FilterPanel';
import {
  ConflictingNegativeKeywordsProvider,
  useConflictingNegativeKeywords,
} from './contexts/ConflictingNegativeKeywordsContext';
import { ConflictingNegativeKeywordsTable } from './components/ConflictingNegativeKeywordsTable';

function ConflictingNegativeKeywordsContent() {
  const { state: baseState } = useBaseFilters();
  const { fetchConflicts } = useConflictingNegativeKeywords();

  useEffect(() => {
    if (baseState.websiteId) {
      fetchConflicts(baseState.websiteId);
    }
  }, [baseState.websiteId]);

  return (
    <div className="flex flex-col gap-4 p-4">
      <FilterPanel />
      <ConflictingNegativeKeywordsTable />
    </div>
  );
}

export default function ConflictingNegativeKeywords() {
  return (
    <BaseFiltersProvider>
      <ConflictingNegativeKeywordsProvider>
        <ConflictingNegativeKeywordsContent />
      </ConflictingNegativeKeywordsProvider>
    </BaseFiltersProvider>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add apps/client/src/modules/sem/conflicting-negative-keywords/ConflictingNegativeKeywords.tsx
git commit -m "feat(conflicting-negatives): add main entry component"
```

---

## Task 8: Register the feature in the SEM module

**Files:**
- Modify: `apps/client/src/modules/sem/module.tsx`

- [ ] **Step 1: Add the import after the last existing feature import**

Find the last `import` statement in the file (currently something like `import SameDaySpendPage from './same-day-spend/SameDaySpendPage';`). Add after it:

```typescript
import ConflictingNegativeKeywords from './conflicting-negative-keywords/ConflictingNegativeKeywords';
```

- [ ] **Step 2: Add the feature entry to the `features` array**

Inside the `features: [...]` array, add as the last item (before the closing `]`):

```typescript
    {
      name: 'Conflicting Negatives',
      path: '/conflicting-negatives',
      component: ConflictingNegativeKeywords
    },
```

- [ ] **Step 3: Commit**

```bash
git add apps/client/src/modules/sem/module.tsx
git commit -m "feat(conflicting-negatives): register feature in SEM module"
```

---

## Task 9: End-to-end verification

- [ ] **Step 1: Start the dev server**

From the monorepo root:

```powershell
pnpm dev
```

Wait for both client and server to finish starting (no TypeScript errors should appear in the server output).

- [ ] **Step 2: Navigate to the new feature**

Open the app in a browser. Go to the SEM module. Confirm "Conflicting Negatives" appears in the sidebar navigation.

- [ ] **Step 3: Verify the empty state**

With no site selected, confirm the table area shows: **"Select a site to view results."**

- [ ] **Step 4: Verify data loads**

Select a client and a site that has Google Ads data. Confirm:
- A loading indicator appears while the request is in flight
- The table populates with rows (or shows "No conflicting negative keywords found for this site." if none exist)
- Each row has values in all 7 columns: Campaign, Ad Group, Blocked Keyword, Match Type, Blocking Negative, Neg. Match Type, Source

- [ ] **Step 5: Verify site switching**

Switch to a different site. Confirm the table reloads with data for the new site.

- [ ] **Step 6: Verify error state**

If you can test with an invalid `websiteId` (e.g. a site with no linked Google account), confirm an error message appears rather than a crash.
