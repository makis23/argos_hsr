# Argos Time Tracking — Phase 0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and prove every piece of time-tracking logic that does not touch the database, including a Harvest classification engine verified against the real 17,542-row export.

**Architecture:** Pure functions with no I/O, living under `apps/server/src/modules/time/`, with shared types in `packages/types/src/time/`. Nothing in this phase reads or writes `argosPool`. Every function takes plain data in and returns plain data out, so each is unit-testable in isolation and none of it changes if the proposed schema is revised during review.

**Tech Stack:** TypeScript, Node 22, Vitest (introduced by this plan), `csv-parse` (already a dependency of `apps/server`), `node:crypto` for hashing, and the built-in `Intl` API for IANA timezone handling. No other new dependencies.

**Spec:** [`docs/superpowers/specs/2026-08-16-argos-time-tracking-design.md`](../specs/2026-08-16-argos-time-tracking-design.md)

## Global Constraints

- **Package manager is `pnpm`.** Never `npm` or `yarn`. Install with an explicit filter: `pnpm --filter @argos/server add -D <pkg>`.
- **No database access in this phase.** No `argosPool`, no `mysql2`, no SQL. If a function seems to need a query, it needs a parameter instead.
- **No DDL, ever.** No `CREATE TABLE`, `ALTER TABLE`, `DROP TABLE`, or `DELETE FROM`. The schema is an unapproved proposal.
- **All types live in `packages/types/src/time/`.** Never define an interface or type alias inside a service or component file.
- **Every file starts with a path comment.** Example: `// apps/server/src/modules/time/services/weeks.ts`
- **Never create mock or sample data.** Test inputs in this plan are either literal values that exercise a rule, or real rows from the Harvest export. Do not invent representative-looking business data.
- **Never modify shared services** — `database.ts`, `authService.ts`, `sessionService.ts`, `passport.ts`, `apps/client/src/shared/`, or `BaseFiltersContext.tsx`.
- **Duration is always integer minutes.** Decimal hours are derived at the edge, never stored or passed around.
- **Dates are `'YYYY-MM-DD'` strings, not `Date` objects.** A local work date has no time and no zone; representing it as a `Date` invites the exact bugs this module must not have.
- **Work on a feature branch off `main`.** Task 1 creates it. Never commit to `main`.

---

## File Structure

| File | Responsibility |
| --- | --- |
| `packages/types/src/time/index.ts` | Every type used by the module. No logic. |
| `apps/server/vitest.config.ts` | Test runner config. |
| `apps/server/src/modules/time/services/weeks.ts` | Local-week derivation and outstanding-week generation. |
| `apps/server/src/modules/time/services/timer.ts` | Splitting a timer span into per-local-date minutes. |
| `apps/server/src/modules/time/services/rates.ts` | Resolving the effective rate row for a work date. |
| `apps/server/src/modules/time/services/billability.ts` | Derived and effective billability. |
| `apps/server/src/modules/time/services/utilization.ts` | The utilization formula. |
| `apps/server/src/modules/time/services/capabilities.ts` | Permission resolution and per-view export column sets. |
| `apps/server/src/modules/time/services/import/fingerprint.ts` | Deterministic row hashing. |
| `apps/server/src/modules/time/services/import/parseHarvest.ts` | Harvest CSV → typed rows. |
| `apps/server/src/modules/time/services/import/classify.ts` | Rule matching and classification status. |
| `apps/server/scripts/reconcile-harvest.ts` | One-off: run the classifier over the real export and report coverage. |

Each `*.ts` above has a sibling `*.test.ts`.

---

### Task 1: Test infrastructure

Sets up Vitest so every later task has somewhere to put a failing test. Scaffolding is folded in here rather than split out, because none of it has independent value.

**Files:**
- Create: `apps/server/vitest.config.ts`
- Create: `apps/server/src/modules/time/services/weeks.test.ts` (placeholder, replaced in Task 3)
- Modify: `apps/server/package.json` (add `test` script + devDependency)
- Modify: `apps/server/tsconfig.json` (exclude test files from the build)
- Modify: `turbo.json` (add a `test` pipeline entry)

**Interfaces:**
- Consumes: nothing.
- Produces: a working `pnpm --filter @argos/server test` command. Every later task depends on this.

- [ ] **Step 1: Create the feature branch**

```bash
git checkout main
git pull
git checkout -b feature/time-tracking-phase-0
git branch --show-current
```

Expected output: `feature/time-tracking-phase-0`

- [ ] **Step 2: Install Vitest into apps/server only**

```bash
pnpm --filter @argos/server add -D vitest
```

- [ ] **Step 3: Create the Vitest config**

Create `apps/server/vitest.config.ts`:

```ts
// apps/server/vitest.config.ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
```

There is deliberately no `globals: true`. Test files import `describe`/`it`/`expect` explicitly, which keeps `apps/server/tsconfig.json`'s `"types": ["node"]` untouched.

- [ ] **Step 4: Add the test script**

In `apps/server/package.json`, add to `"scripts"`:

```json
"test": "vitest run",
"test:watch": "vitest"
```

- [ ] **Step 5: Keep test files out of the production build**

`apps/server/tsconfig.json` currently has `"include": ["./src/**/*", ...]`, which would compile `*.test.ts` into `dist/`. Change the `exclude` array from:

```json
"exclude": ["node_modules", "dist"]
```

to:

```json
"exclude": ["node_modules", "dist", "src/**/*.test.ts", "vitest.config.ts"]
```

- [ ] **Step 6: Register the test task with Turbo**

In `turbo.json`, add a `test` entry inside `"pipeline"`, alongside the existing `build`/`start`/`dev`/`clean` entries:

```json
"test": {
  "dependsOn": ["^build"],
  "outputs": []
}
```

- [ ] **Step 7: Write a placeholder failing test**

Create `apps/server/src/modules/time/services/weeks.test.ts`:

```ts
// apps/server/src/modules/time/services/weeks.test.ts
import { describe, it, expect } from 'vitest';

describe('test harness', () => {
  it('runs', () => {
    expect(1 + 1).toBe(3);
  });
});
```

- [ ] **Step 8: Run it and confirm the harness reports a failure**

```bash
pnpm --filter @argos/server test
```

Expected: FAIL — `expected 2 to be 3`. A failure here proves the runner works. A "no test files found" message means `include` is wrong.

- [ ] **Step 9: Correct the assertion and confirm it passes**

Change `toBe(3)` to `toBe(2)`, then:

```bash
pnpm --filter @argos/server test
```

Expected: PASS, 1 test.

- [ ] **Step 10: Confirm the production build still works**

```bash
pnpm --filter @argos/server build
```

Expected: succeeds, and `apps/server/dist` contains no `.test.js` files. Verify:

```bash
find apps/server/dist -name "*.test.js"
```

Expected: no output.

- [ ] **Step 11: Commit**

```bash
git add apps/server/vitest.config.ts apps/server/package.json apps/server/tsconfig.json turbo.json apps/server/src/modules/time/services/weeks.test.ts pnpm-lock.yaml
git commit -m "chore: add vitest to apps/server for time tracking phase 0"
```

---

### Task 2: Shared types

**Files:**
- Create: `packages/types/src/time/index.ts`
- Modify: `packages/types/src/index.ts` (re-export)

**Interfaces:**
- Consumes: nothing.
- Produces: every type below. Tasks 3–11 import from `@argos/types`.

- [ ] **Step 1: Create the time types**

Create `packages/types/src/time/index.ts`:

```ts
// packages/types/src/time/index.ts

/** A local calendar date with no time and no zone, formatted 'YYYY-MM-DD'. */
export type LocalDate = string;

/** An IANA timezone identifier, e.g. 'America/Los_Angeles'. */
export type IanaTimezone = string;

export type TimeCategoryType = 'module' | 'leave' | 'legacy';

export interface TimeCategory {
  id: number;
  code: string;
  displayName: string;
  categoryType: TimeCategoryType;
  systemArea: string | null;
  isSelectable: boolean;
  displayOrder: number;
}

export type EntityType = 'external' | 'internal' | 'lab';

export interface TimeEntityConfig {
  clientId: number;
  defaultBillable: boolean;
}

export interface TimeProfile {
  id: number;
  userId: number | null;
  displayName: string;
  timezone: IanaTimezone;
  isPaidHourly: boolean;
  isActive: boolean;
  trackingStartDate: LocalDate | null;
}

export interface TimeProfileRate {
  id: number;
  profileId: number;
  effectiveFrom: LocalDate;
  roleName: string;
  expectedWeeklyHours: number;
  costRate: number;
  billableRate: number;
}

export type EntryMethod = 'manual' | 'timer' | 'import';

/** One local date's worth of minutes produced by splitting a timer span. */
export interface TimerSegment {
  localDate: LocalDate;
  minutes: number;
}

export interface TimeCapabilities {
  /** Baseline module access: may log own time and view team time. */
  canViewTime: boolean;
  canViewCost: boolean;
  canViewSubmissions: boolean;
  canLockPayment: boolean;
  canEditOthersTime: boolean;
  canOverrideBillability: boolean;
  canManageProfiles: boolean;
}

export type ReportView =
  | 'team-time'
  | 'utilization'
  | 'client-labor'
  | 'payment-prep'
  | 'paid-leave'
  | 'submission-status';

// ---- Harvest migration ----

export type ImportScope =
  | 'external_client'
  | 'statbid_internal'
  | 'poolaroo'
  | 'any';

export type RuleConfidence = 'high' | 'medium' | 'low';

export type ClassificationStatus = 'auto' | 'review' | 'unmapped' | 'resolved';

/** One row of the Harvest CSV, parsed but not interpreted. */
export interface HarvestRow {
  date: LocalDate;
  client: string;
  project: string;
  task: string;
  notes: string;
  hours: number;
  billable: boolean;
  firstName: string;
  lastName: string;
  roles: string;
  billableRate: number | null;
  costRate: number | null;
}

export interface ImportRule {
  id: number;
  scope: ImportScope;
  legacyProject: string;
  legacyTask: string;
  /** null means "a rule exists, but it always needs human judgment". */
  categoryCode: string | null;
  confidence: RuleConfidence;
  ruleSummary: string | null;
  isActive: boolean;
}

export interface ClassificationResult {
  status: ClassificationStatus;
  categoryCode: string | null;
  matchedRuleId: number | null;
}
```

- [ ] **Step 2: Re-export from the package index**

Append to `packages/types/src/index.ts`:

```ts
export * from './time';
```

- [ ] **Step 3: Build the types package to verify it compiles**

```bash
pnpm build:types
```

Expected: succeeds with no errors.

- [ ] **Step 4: Commit**

```bash
git add packages/types/src/time/index.ts packages/types/src/index.ts
git commit -m "feat(types): add time tracking types"
```

---

### Task 3: Week derivation

Implements spec §5.1. The Monday of a local work date is plain date arithmetic — `local_work_date` is already a local calendar date, so no timezone is involved.

**Files:**
- Create: `apps/server/src/modules/time/services/weeks.ts`
- Modify: `apps/server/src/modules/time/services/weeks.test.ts` (replace the Task 1 placeholder)

**Interfaces:**
- Consumes: `LocalDate` from `@argos/types`.
- Produces:
  - `weekStartFor(localWorkDate: LocalDate): LocalDate`
  - `weekEndFor(localWorkDate: LocalDate): LocalDate`
  - `expectedWeekStarts(from: LocalDate, to: LocalDate): LocalDate[]`

- [ ] **Step 1: Write the failing tests**

Replace the contents of `apps/server/src/modules/time/services/weeks.test.ts`:

```ts
// apps/server/src/modules/time/services/weeks.test.ts
import { describe, it, expect } from 'vitest';
import { weekStartFor, weekEndFor, expectedWeekStarts } from './weeks';

describe('weekStartFor', () => {
  it('returns the same date when given a Monday', () => {
    expect(weekStartFor('2026-08-10')).toBe('2026-08-10');
  });

  it('returns the preceding Monday for a midweek date', () => {
    expect(weekStartFor('2026-08-12')).toBe('2026-08-10');
  });

  it('treats Sunday as the end of the week, not the start', () => {
    expect(weekStartFor('2026-08-16')).toBe('2026-08-10');
  });

  it('crosses a month boundary', () => {
    expect(weekStartFor('2026-11-01')).toBe('2026-10-26');
  });

  it('crosses a year boundary', () => {
    expect(weekStartFor('2026-01-01')).toBe('2025-12-29');
  });
});

describe('weekEndFor', () => {
  it('returns the Sunday of the same week', () => {
    expect(weekEndFor('2026-08-12')).toBe('2026-08-16');
  });
});

describe('expectedWeekStarts', () => {
  it('lists every Monday in the range inclusive', () => {
    expect(expectedWeekStarts('2026-08-10', '2026-08-24')).toEqual([
      '2026-08-10',
      '2026-08-17',
      '2026-08-24',
    ]);
  });

  it('anchors to the Monday of the start date, not the start date itself', () => {
    expect(expectedWeekStarts('2026-08-12', '2026-08-18')).toEqual([
      '2026-08-10',
      '2026-08-17',
    ]);
  });

  it('returns a single week when the range sits inside one week', () => {
    expect(expectedWeekStarts('2026-08-11', '2026-08-13')).toEqual(['2026-08-10']);
  });

  it('returns an empty array when the range is inverted', () => {
    expect(expectedWeekStarts('2026-08-24', '2026-08-10')).toEqual([]);
  });
});
```

- [ ] **Step 2: Run the tests and verify they fail**

```bash
pnpm --filter @argos/server test
```

Expected: FAIL — `Failed to resolve import "./weeks"`.

- [ ] **Step 3: Write the implementation**

Create `apps/server/src/modules/time/services/weeks.ts`:

```ts
// apps/server/src/modules/time/services/weeks.ts
import type { LocalDate } from '@argos/types';

const MS_PER_DAY = 86_400_000;

/**
 * Parse 'YYYY-MM-DD' into a UTC-midnight Date.
 *
 * UTC is used purely as a calendar substrate here — a LocalDate carries no
 * zone, and anchoring to UTC keeps the arithmetic free of DST entirely.
 */
function toUtcDate(localDate: LocalDate): Date {
  const [year, month, day] = localDate.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function toLocalDate(date: Date): LocalDate {
  return date.toISOString().slice(0, 10);
}

/** Monday of the week containing `localWorkDate`. Weeks run Monday–Sunday (TS-01). */
export function weekStartFor(localWorkDate: LocalDate): LocalDate {
  const date = toUtcDate(localWorkDate);
  // getUTCDay: 0 = Sunday. Shift so 0 = Monday.
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return toLocalDate(new Date(date.getTime() - daysSinceMonday * MS_PER_DAY));
}

/** Sunday of the week containing `localWorkDate`. */
export function weekEndFor(localWorkDate: LocalDate): LocalDate {
  const monday = toUtcDate(weekStartFor(localWorkDate));
  return toLocalDate(new Date(monday.getTime() + 6 * MS_PER_DAY));
}

/**
 * Every Monday from the week containing `from` through the week containing `to`.
 *
 * This is what the submission dashboard iterates over: `timesheet_week` has no
 * row for an unsubmitted week, so the expected set has to be generated rather
 * than queried (spec §5.1).
 */
export function expectedWeekStarts(from: LocalDate, to: LocalDate): LocalDate[] {
  if (toUtcDate(to).getTime() < toUtcDate(from).getTime()) return [];

  const last = toUtcDate(weekStartFor(to)).getTime();
  const weeks: LocalDate[] = [];

  for (let t = toUtcDate(weekStartFor(from)).getTime(); t <= last; t += 7 * MS_PER_DAY) {
    weeks.push(toLocalDate(new Date(t)));
  }
  return weeks;
}
```

- [ ] **Step 4: Run the tests and verify they pass**

```bash
pnpm --filter @argos/server test
```

Expected: PASS, 10 tests.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/modules/time/services/weeks.ts apps/server/src/modules/time/services/weeks.test.ts
git commit -m "feat(time): derive Monday-Sunday local weeks"
```

---

### Task 4: Timer midnight split

Implements TM-06 and spec §4.5. This is the one place a real IANA timezone is needed.

**Files:**
- Create: `apps/server/src/modules/time/services/timer.ts`
- Create: `apps/server/src/modules/time/services/timer.test.ts`

**Interfaces:**
- Consumes: `IanaTimezone`, `LocalDate`, `TimerSegment` from `@argos/types`.
- Produces:
  - `localDateIn(instant: Date, timezone: IanaTimezone): LocalDate`
  - `splitTimerSpan(startUtc: Date, endUtc: Date, timezone: IanaTimezone): TimerSegment[]`

- [ ] **Step 1: Write the failing tests**

Create `apps/server/src/modules/time/services/timer.test.ts`:

```ts
// apps/server/src/modules/time/services/timer.test.ts
import { describe, it, expect } from 'vitest';
import { localDateIn, splitTimerSpan } from './timer';

const LA = 'America/Los_Angeles';
const NY = 'America/New_York';

describe('localDateIn', () => {
  it('reports the local date, which can differ from the UTC date', () => {
    // 06:00Z on Mar 11 is 23:00 on Mar 10 in Los Angeles.
    expect(localDateIn(new Date('2026-03-11T06:00:00Z'), LA)).toBe('2026-03-10');
  });

  it('gives a different local date west of UTC at the same instant', () => {
    // DST began 2026-03-08 nationwide, so NY is EDT (UTC-4) and LA is PDT (UTC-7).
    // At this instant LA is still on the 10th while NY and UTC have reached the 11th.
    const instant = new Date('2026-03-11T04:00:00Z');
    expect(localDateIn(instant, LA)).toBe('2026-03-10');
    expect(localDateIn(instant, NY)).toBe('2026-03-11');
    expect(localDateIn(instant, 'UTC')).toBe('2026-03-11');
  });
});

describe('splitTimerSpan', () => {
  it('produces one segment when the span stays inside one local day', () => {
    expect(
      splitTimerSpan(
        new Date('2026-08-12T17:00:00Z'),
        new Date('2026-08-12T19:00:00Z'),
        LA,
      ),
    ).toEqual([{ localDate: '2026-08-12', minutes: 120 }]);
  });

  it('splits across local midnight into two segments', () => {
    // 23:00 Mar 10 -> 01:00 Mar 11, Los Angeles.
    expect(
      splitTimerSpan(
        new Date('2026-03-11T06:00:00Z'),
        new Date('2026-03-11T08:00:00Z'),
        LA,
      ),
    ).toEqual([
      { localDate: '2026-03-10', minutes: 60 },
      { localDate: '2026-03-11', minutes: 60 },
    ]);
  });

  it('counts real elapsed time across a DST spring-forward, not clock time', () => {
    // 2026-03-08 is the US DST transition. 09:00Z is 01:00 PST and 11:00Z is
    // 04:00 PDT: the wall clock advances 3 hours but only 2 hours elapse.
    expect(
      splitTimerSpan(
        new Date('2026-03-08T09:00:00Z'),
        new Date('2026-03-08T11:00:00Z'),
        LA,
      ),
    ).toEqual([{ localDate: '2026-03-08', minutes: 120 }]);
  });

  it('splits a forgotten multi-day timer across every local date it covers', () => {
    const segments = splitTimerSpan(
      new Date('2026-08-10T18:00:00Z'), // 11:00 Aug 10 LA
      new Date('2026-08-13T18:00:00Z'), // 11:00 Aug 13 LA
      LA,
    );
    expect(segments.map((s) => s.localDate)).toEqual([
      '2026-08-10',
      '2026-08-11',
      '2026-08-12',
      '2026-08-13',
    ]);
    expect(segments.reduce((sum, s) => sum + s.minutes, 0)).toBe(3 * 24 * 60);
  });

  it('rounds a sub-minute span up to one minute rather than losing it', () => {
    expect(
      splitTimerSpan(
        new Date('2026-08-12T17:00:00Z'),
        new Date('2026-08-12T17:00:40Z'),
        LA,
      ),
    ).toEqual([{ localDate: '2026-08-12', minutes: 1 }]);
  });

  it('returns an empty array when the timer stops at the instant it started', () => {
    const t = new Date('2026-08-12T17:00:00Z');
    expect(splitTimerSpan(t, t, LA)).toEqual([]);
  });

  it('throws when the end precedes the start', () => {
    expect(() =>
      splitTimerSpan(
        new Date('2026-08-12T19:00:00Z'),
        new Date('2026-08-12T17:00:00Z'),
        LA,
      ),
    ).toThrow('Timer end precedes start');
  });
});
```

- [ ] **Step 2: Run the tests and verify they fail**

```bash
pnpm --filter @argos/server test
```

Expected: FAIL — `Failed to resolve import "./timer"`.

- [ ] **Step 3: Write the implementation**

Create `apps/server/src/modules/time/services/timer.ts`:

```ts
// apps/server/src/modules/time/services/timer.ts
import type { IanaTimezone, LocalDate, TimerSegment } from '@argos/types';

const MS_PER_MINUTE = 60_000;

const formatterCache = new Map<IanaTimezone, Intl.DateTimeFormat>();

function formatterFor(timezone: IanaTimezone): Intl.DateTimeFormat {
  let formatter = formatterCache.get(timezone);
  if (!formatter) {
    // 'en-CA' formats as YYYY-MM-DD, which is exactly the LocalDate shape.
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatterCache.set(timezone, formatter);
  }
  return formatter;
}

/** The local calendar date an instant falls on, in the given timezone. */
export function localDateIn(instant: Date, timezone: IanaTimezone): LocalDate {
  return formatterFor(timezone).format(instant);
}

/**
 * Split a timer span into one segment per local date (TM-06).
 *
 * Walks the span a minute at a time and attributes each minute to the local
 * date it begins in. This is deliberately the simple implementation rather
 * than computing zone-offset boundaries: it is obviously correct across DST
 * transitions in both directions, and even a timer left running for a month
 * is only ~43,000 iterations.
 */
export function splitTimerSpan(
  startUtc: Date,
  endUtc: Date,
  timezone: IanaTimezone,
): TimerSegment[] {
  const startMs = startUtc.getTime();
  const endMs = endUtc.getTime();

  if (endMs < startMs) {
    throw new Error('Timer end precedes start');
  }
  if (endMs === startMs) return [];

  // Round up, so a span shorter than a minute still records a minute of work
  // rather than vanishing.
  const totalMinutes = Math.max(1, Math.round((endMs - startMs) / MS_PER_MINUTE));

  const minutesByDate = new Map<LocalDate, number>();
  for (let minute = 0; minute < totalMinutes; minute += 1) {
    const localDate = localDateIn(new Date(startMs + minute * MS_PER_MINUTE), timezone);
    minutesByDate.set(localDate, (minutesByDate.get(localDate) ?? 0) + 1);
  }

  return [...minutesByDate.entries()]
    .map(([localDate, minutes]) => ({ localDate, minutes }))
    .sort((a, b) => a.localDate.localeCompare(b.localDate));
}
```

- [ ] **Step 4: Run the tests and verify they pass**

```bash
pnpm --filter @argos/server test
```

Expected: PASS, 19 tests total.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/modules/time/services/timer.ts apps/server/src/modules/time/services/timer.test.ts
git commit -m "feat(time): split timer spans across local midnight"
```

---

### Task 5: Rate resolution

Implements spec decision 5: snapshots resolve by `local_work_date`, not by "now".

**Files:**
- Create: `apps/server/src/modules/time/services/rates.ts`
- Create: `apps/server/src/modules/time/services/rates.test.ts`

**Interfaces:**
- Consumes: `LocalDate`, `TimeProfileRate` from `@argos/types`.
- Produces: `resolveRateFor(rates: TimeProfileRate[], localWorkDate: LocalDate): TimeProfileRate | null`

- [ ] **Step 1: Write the failing tests**

Create `apps/server/src/modules/time/services/rates.test.ts`:

```ts
// apps/server/src/modules/time/services/rates.test.ts
import { describe, it, expect } from 'vitest';
import type { TimeProfileRate } from '@argos/types';
import { resolveRateFor } from './rates';

function rate(id: number, effectiveFrom: string, costRate: number): TimeProfileRate {
  return {
    id,
    profileId: 1,
    effectiveFrom,
    roleName: `role-${id}`,
    expectedWeeklyHours: 40,
    costRate,
    billableRate: 0,
  };
}

const rates = [rate(1, '2026-01-01', 100), rate(3, '2026-07-01', 120), rate(2, '2026-04-01', 110)];

describe('resolveRateFor', () => {
  it('picks the row effective on the work date', () => {
    expect(resolveRateFor(rates, '2026-05-15')?.costRate).toBe(110);
  });

  it('picks the row whose effective_from equals the work date', () => {
    expect(resolveRateFor(rates, '2026-07-01')?.costRate).toBe(120);
  });

  it('uses the historical rate for a backdated entry, not the latest', () => {
    // The whole point of decision 5: entering March time in August must not
    // price it at August's rate.
    expect(resolveRateFor(rates, '2026-03-31')?.costRate).toBe(100);
  });

  it('uses the most recent rate for a date after every effective_from', () => {
    expect(resolveRateFor(rates, '2026-12-31')?.costRate).toBe(120);
  });

  it('returns null for a date before any rate exists', () => {
    expect(resolveRateFor(rates, '2025-12-31')).toBeNull();
  });

  it('returns null when there are no rates at all', () => {
    expect(resolveRateFor([], '2026-05-15')).toBeNull();
  });

  it('does not mutate the caller array', () => {
    const input = [rate(1, '2026-01-01', 100), rate(2, '2026-04-01', 110)];
    const before = input.map((r) => r.id);
    resolveRateFor(input, '2026-05-15');
    expect(input.map((r) => r.id)).toEqual(before);
  });
});
```

- [ ] **Step 2: Run the tests and verify they fail**

```bash
pnpm --filter @argos/server test
```

Expected: FAIL — `Failed to resolve import "./rates"`.

- [ ] **Step 3: Write the implementation**

Create `apps/server/src/modules/time/services/rates.ts`:

```ts
// apps/server/src/modules/time/services/rates.ts
import type { LocalDate, TimeProfileRate } from '@argos/types';

/**
 * The rate row in effect on `localWorkDate`: the one with the greatest
 * `effectiveFrom` less than or equal to it (spec §3.3, decision 5).
 *
 * Returns null when the date precedes every rate row. Callers must treat that
 * as a hard error rather than substituting a default — an entry with no
 * resolvable cost rate must not be created.
 *
 * `effectiveFrom` is 'YYYY-MM-DD', so lexical comparison is chronological.
 */
export function resolveRateFor(
  rates: TimeProfileRate[],
  localWorkDate: LocalDate,
): TimeProfileRate | null {
  let best: TimeProfileRate | null = null;

  for (const rate of rates) {
    if (rate.effectiveFrom > localWorkDate) continue;
    if (best === null || rate.effectiveFrom > best.effectiveFrom) {
      best = rate;
    }
  }
  return best;
}
```

- [ ] **Step 4: Run the tests and verify they pass**

```bash
pnpm --filter @argos/server test
```

Expected: PASS, 26 tests total.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/modules/time/services/rates.ts apps/server/src/modules/time/services/rates.test.ts
git commit -m "feat(time): resolve effective rate by local work date"
```

---

### Task 6: Billability derivation

Implements BL-02, BL-03, BL-05 and spec §4.4.

**Files:**
- Create: `apps/server/src/modules/time/services/billability.ts`
- Create: `apps/server/src/modules/time/services/billability.test.ts`

**Interfaces:**
- Consumes: `TimeCategoryType` from `@argos/types`.
- Produces:
  - `deriveBillable(categoryType: TimeCategoryType, entityDefaultBillable: boolean): boolean`
  - `effectiveBillable(derived: boolean, override: boolean | null): boolean`

- [ ] **Step 1: Write the failing tests**

Create `apps/server/src/modules/time/services/billability.test.ts`:

```ts
// apps/server/src/modules/time/services/billability.test.ts
import { describe, it, expect } from 'vitest';
import { deriveBillable, effectiveBillable } from './billability';

describe('deriveBillable', () => {
  it('follows the entity default for module work', () => {
    expect(deriveBillable('module', true)).toBe(true);
    expect(deriveBillable('module', false)).toBe(false);
  });

  it('is always false for paid leave, whatever the entity default says', () => {
    expect(deriveBillable('leave', true)).toBe(false);
    expect(deriveBillable('leave', false)).toBe(false);
  });

  it('follows the entity default for migration-only legacy entries', () => {
    // HM-10: imported history keeps Harvest's billability, so the legacy
    // category must not force a value of its own.
    expect(deriveBillable('legacy', true)).toBe(true);
  });
});

describe('effectiveBillable', () => {
  it('uses the derived value when there is no override', () => {
    expect(effectiveBillable(true, null)).toBe(true);
    expect(effectiveBillable(false, null)).toBe(false);
  });

  it('uses the override when one is present', () => {
    expect(effectiveBillable(false, true)).toBe(true);
    expect(effectiveBillable(true, false)).toBe(false);
  });

  it('honours an override that matches the derived value', () => {
    expect(effectiveBillable(true, true)).toBe(true);
  });
});
```

- [ ] **Step 2: Run the tests and verify they fail**

```bash
pnpm --filter @argos/server test
```

Expected: FAIL — `Failed to resolve import "./billability"`.

- [ ] **Step 3: Write the implementation**

Create `apps/server/src/modules/time/services/billability.ts`:

```ts
// apps/server/src/modules/time/services/billability.ts
import type { TimeCategoryType } from '@argos/types';

/**
 * Billability derived from the category and the entity's configured default
 * (BL-02, BL-03). Team members never choose this.
 *
 * Paid leave is always nonbillable. Everything else follows the entity.
 */
export function deriveBillable(
  categoryType: TimeCategoryType,
  entityDefaultBillable: boolean,
): boolean {
  if (categoryType === 'leave') return false;
  return entityDefaultBillable;
}

/**
 * The value stored on the entry: an authorised admin override when present,
 * otherwise the derived value (BL-04).
 *
 * Both are persisted so that a later change to the entity default cannot
 * rewrite history (BL-05), and so an import's disagreement with current
 * defaults stays visible as a diagnostic rather than being lost (BL-06).
 */
export function effectiveBillable(derived: boolean, override: boolean | null): boolean {
  return override ?? derived;
}
```

- [ ] **Step 4: Run the tests and verify they pass**

```bash
pnpm --filter @argos/server test
```

Expected: PASS, 32 tests total.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/modules/time/services/billability.ts apps/server/src/modules/time/services/billability.test.ts
git commit -m "feat(time): derive billability from category and entity default"
```

---

### Task 7: Utilization

Implements spec §6.2 / requirements §7.1.

**Files:**
- Create: `apps/server/src/modules/time/services/utilization.ts`
- Create: `apps/server/src/modules/time/services/utilization.test.ts`

**Interfaces:**
- Consumes: nothing from other tasks.
- Produces:
  - `adjustedExpectedHours(expectedWeeklyHours: number, paidLeaveHours: number): number`
  - `calculateUtilization(input: { billableHours: number; expectedWeeklyHours: number; paidLeaveHours: number }): number | null`

- [ ] **Step 1: Write the failing tests**

Create `apps/server/src/modules/time/services/utilization.test.ts`:

```ts
// apps/server/src/modules/time/services/utilization.test.ts
import { describe, it, expect } from 'vitest';
import { adjustedExpectedHours, calculateUtilization } from './utilization';

describe('adjustedExpectedHours', () => {
  it('subtracts paid leave from expected hours', () => {
    expect(adjustedExpectedHours(40, 8)).toBe(32);
  });

  it('floors at zero when leave exceeds expected hours', () => {
    expect(adjustedExpectedHours(40, 48)).toBe(0);
  });

  it('returns expected hours unchanged when there is no leave', () => {
    expect(adjustedExpectedHours(40, 0)).toBe(40);
  });
});

describe('calculateUtilization', () => {
  it('divides billable hours by the leave-adjusted denominator', () => {
    expect(
      calculateUtilization({ billableHours: 24, expectedWeeklyHours: 40, paidLeaveHours: 8 }),
    ).toBeCloseTo(0.75);
  });

  it('is not capped at 100 percent', () => {
    expect(
      calculateUtilization({ billableHours: 52, expectedWeeklyHours: 40, paidLeaveHours: 0 }),
    ).toBeCloseTo(1.3);
  });

  it('returns null when the denominator is zero, for display as N/A', () => {
    expect(
      calculateUtilization({ billableHours: 0, expectedWeeklyHours: 40, paidLeaveHours: 40 }),
    ).toBeNull();
  });

  it('returns null rather than infinity when billable time exists in a fully-leave week', () => {
    expect(
      calculateUtilization({ billableHours: 4, expectedWeeklyHours: 40, paidLeaveHours: 40 }),
    ).toBeNull();
  });

  it('returns zero for a week with no billable time', () => {
    expect(
      calculateUtilization({ billableHours: 0, expectedWeeklyHours: 40, paidLeaveHours: 0 }),
    ).toBe(0);
  });
});
```

- [ ] **Step 2: Run the tests and verify they fail**

```bash
pnpm --filter @argos/server test
```

Expected: FAIL — `Failed to resolve import "./utilization"`.

- [ ] **Step 3: Write the implementation**

Create `apps/server/src/modules/time/services/utilization.ts`:

```ts
// apps/server/src/modules/time/services/utilization.ts

/** adjusted expected = max(0, expected − paid leave). Requirements §7.1. */
export function adjustedExpectedHours(
  expectedWeeklyHours: number,
  paidLeaveHours: number,
): number {
  return Math.max(0, expectedWeeklyHours - paidLeaveHours);
}

/**
 * Utilization as a ratio, or null when it is undefined.
 *
 * Null means "N/A" — the denominator is zero, typically a week entirely
 * consumed by paid leave. Callers must render N/A rather than 0%, because a
 * fully-on-leave week is not an unproductive week.
 *
 * The result is deliberately uncapped: a week above 1.0 stays visible.
 */
export function calculateUtilization(input: {
  billableHours: number;
  expectedWeeklyHours: number;
  paidLeaveHours: number;
}): number | null {
  const denominator = adjustedExpectedHours(
    input.expectedWeeklyHours,
    input.paidLeaveHours,
  );
  if (denominator === 0) return null;
  return input.billableHours / denominator;
}
```

- [ ] **Step 4: Run the tests and verify they pass**

```bash
pnpm --filter @argos/server test
```

Expected: PASS, 40 tests total.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/modules/time/services/utilization.ts apps/server/src/modules/time/services/utilization.test.ts
git commit -m "feat(time): calculate leave-adjusted utilization"
```

---

### Task 8: Capabilities and export column sets

Implements spec §2.2 and §6.5. Cost restriction works by omitting columns before any row is read, not by filtering a result.

**Files:**
- Create: `apps/server/src/modules/time/services/capabilities.ts`
- Create: `apps/server/src/modules/time/services/capabilities.test.ts`

**Interfaces:**
- Consumes: `TimeCapabilities`, `ReportView` from `@argos/types`.
- Produces:
  - `resolveCapabilities(permission: { access: boolean; admin: boolean }): TimeCapabilities`
  - `COST_COLUMNS: readonly string[]`
  - `exportColumnsFor(view: ReportView, capabilities: TimeCapabilities): string[]`

- [ ] **Step 1: Write the failing tests**

Create `apps/server/src/modules/time/services/capabilities.test.ts`:

```ts
// apps/server/src/modules/time/services/capabilities.test.ts
import { describe, it, expect } from 'vitest';
import { resolveCapabilities, exportColumnsFor, COST_COLUMNS } from './capabilities';

const member = resolveCapabilities({ access: true, admin: false });
const admin = resolveCapabilities({ access: true, admin: true });
const outsider = resolveCapabilities({ access: false, admin: false });

describe('resolveCapabilities', () => {
  it('grants a plain team member baseline access and nothing restricted', () => {
    expect(member).toEqual({
      canViewTime: true,
      canViewCost: false,
      canViewSubmissions: false,
      canLockPayment: false,
      canEditOthersTime: false,
      canOverrideBillability: false,
      canManageProfiles: false,
    });
  });

  it('grants an admin every capability', () => {
    expect(Object.values(admin).every(Boolean)).toBe(true);
  });

  it('grants nothing without module access, even if the admin flag is set', () => {
    // A stale admin grant on a revoked module must not confer capabilities.
    expect(Object.values(resolveCapabilities({ access: false, admin: true })).some(Boolean)).toBe(
      false,
    );
    expect(Object.values(outsider).some(Boolean)).toBe(false);
  });
});

describe('exportColumnsFor', () => {
  it('gives a team member the general column set for team time', () => {
    const columns = exportColumnsFor('team-time', member);
    expect(columns).toContain('local_work_date');
    expect(columns).toContain('client_name');
    expect(columns).toContain('billable_status');
  });

  it('omits every cost column for a team member', () => {
    const columns = exportColumnsFor('client-labor', member);
    for (const column of COST_COLUMNS) {
      expect(columns).not.toContain(column);
    }
  });

  it('includes cost columns for an admin on a cost-restricted view', () => {
    const columns = exportColumnsFor('client-labor', admin);
    expect(columns).toContain('cost_rate_snapshot');
    expect(columns).toContain('labor_cost');
  });

  it('labels the derived revenue-ish column billable_amount, never revenue', () => {
    // Requirements §7.2: this is not recognised revenue and must not be named
    // as though it were.
    const columns = exportColumnsFor('client-labor', admin);
    expect(columns).toContain('billable_amount');
    expect(columns.some((c) => c.includes('revenue'))).toBe(false);
  });

  it('returns no columns at all for a caller without access', () => {
    expect(exportColumnsFor('team-time', outsider)).toEqual([]);
  });

  it('withholds the submission-status view from a team member', () => {
    expect(exportColumnsFor('submission-status', member)).toEqual([]);
    expect(exportColumnsFor('submission-status', admin).length).toBeGreaterThan(0);
  });

  it('withholds the payment-prep view from a team member', () => {
    expect(exportColumnsFor('payment-prep', member)).toEqual([]);
  });
});
```

- [ ] **Step 2: Run the tests and verify they fail**

```bash
pnpm --filter @argos/server test
```

Expected: FAIL — `Failed to resolve import "./capabilities"`.

- [ ] **Step 3: Write the implementation**

Create `apps/server/src/modules/time/services/capabilities.ts`:

```ts
// apps/server/src/modules/time/services/capabilities.ts
import type { ReportView, TimeCapabilities } from '@argos/types';

/**
 * Named capabilities for the time module (spec §2.2).
 *
 * Every capability currently resolves from the module admin flag. They are
 * named individually so that introducing a third tier later — someone who can
 * see the submission dashboard but not cost rates — is a change in this file
 * rather than across every report and export.
 *
 * Admin without access confers nothing: access is the floor.
 */
export function resolveCapabilities(permission: {
  access: boolean;
  admin: boolean;
}): TimeCapabilities {
  const isAdmin = permission.access && permission.admin;
  return {
    canViewTime: permission.access,
    canViewCost: isAdmin,
    canViewSubmissions: isAdmin,
    canLockPayment: isAdmin,
    canEditOthersTime: isAdmin,
    canOverrideBillability: isAdmin,
    canManageProfiles: isAdmin,
  };
}

/** EX-02: columns every authorised export carries. */
const GENERAL_COLUMNS = [
  'local_work_date',
  'week_start_date',
  'team_member',
  'role_snapshot',
  'client_name',
  'category_name',
  'category_type',
  'duration_hours',
  'billable_status',
  'note',
  'submission_status',
] as const;

/** EX-03: columns that require canViewCost. */
export const COST_COLUMNS = [
  'cost_rate_snapshot',
  'labor_cost',
  'billable_rate_snapshot',
  'billable_amount',
  'billability_override_reason',
  'payment_locked_at',
] as const;

const UTILIZATION_COLUMNS = [
  'team_member',
  'role_snapshot',
  'week_start_date',
  'billable_hours',
  'expected_weekly_hours',
  'paid_leave_hours',
  'adjusted_expected_hours',
  'utilization',
] as const;

const SUBMISSION_COLUMNS = [
  'team_member',
  'week_start_date',
  'status',
  'submission_version',
  'submitted_at_utc',
  'total_hours',
  'exception_flags',
] as const;

const COST_RESTRICTED_VIEWS: ReadonlySet<ReportView> = new Set([
  'client-labor',
  'payment-prep',
]);

const ADMIN_ONLY_VIEWS: ReadonlySet<ReportView> = new Set([
  'payment-prep',
  'submission-status',
]);

/**
 * The exact column set a caller may receive for a view.
 *
 * The set is decided before any row is read, so an unauthorised caller's cost
 * columns are never placed into the SELECT clause in the first place (spec
 * §2.2). An empty array means the caller may not run this view at all.
 */
export function exportColumnsFor(
  view: ReportView,
  capabilities: TimeCapabilities,
): string[] {
  // An empty array means "this caller may not run this view at all".
  if (!capabilities.canViewTime) return [];
  if (ADMIN_ONLY_VIEWS.has(view) && !capabilities.canViewSubmissions) return [];

  if (view === 'utilization') return [...UTILIZATION_COLUMNS];
  if (view === 'submission-status') return [...SUBMISSION_COLUMNS];

  const columns: string[] = [...GENERAL_COLUMNS];

  if (COST_RESTRICTED_VIEWS.has(view)) {
    if (!capabilities.canViewCost) return [];
    columns.push(...COST_COLUMNS);
  }

  return columns;
}
```

- [ ] **Step 4: Run the tests and verify they pass**

```bash
pnpm build:types
pnpm --filter @argos/server test
```

Expected: PASS, 50 tests total.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/modules/time/services/capabilities.ts apps/server/src/modules/time/services/capabilities.test.ts packages/types/src/time/index.ts
git commit -m "feat(time): resolve capabilities and permission-aware export columns"
```

---

### Task 9: Harvest parsing and fingerprinting

Implements HM-06 and HM-07, spec §8.2.

**Files:**
- Create: `apps/server/src/modules/time/services/import/parseHarvest.ts`
- Create: `apps/server/src/modules/time/services/import/parseHarvest.test.ts`
- Create: `apps/server/src/modules/time/services/import/fingerprint.ts`
- Create: `apps/server/src/modules/time/services/import/fingerprint.test.ts`

**Interfaces:**
- Consumes: `HarvestRow` from `@argos/types`.
- Produces:
  - `parseHarvestCsv(csv: string): HarvestRow[]`
  - `fingerprintRow(row: HarvestRow): string`

- [ ] **Step 1: Write the failing fingerprint tests**

Create `apps/server/src/modules/time/services/import/fingerprint.test.ts`:

```ts
// apps/server/src/modules/time/services/import/fingerprint.test.ts
import { describe, it, expect } from 'vitest';
import type { HarvestRow } from '@argos/types';
import { fingerprintRow } from './fingerprint';

const base: HarvestRow = {
  date: '2026-01-01',
  client: 'StatBid',
  project: 'Operations (team management, support, coordination)',
  task: 'Team Communication',
  notes: '',
  hours: 4,
  billable: false,
  firstName: 'Shilo',
  lastName: 'Jones',
  roles: 'Strategist',
  billableRate: 0,
  costRate: 100,
};

describe('fingerprintRow', () => {
  it('produces a 64-character hex digest', () => {
    expect(fingerprintRow(base)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is stable across calls, so re-running an import is a no-op', () => {
    expect(fingerprintRow(base)).toBe(fingerprintRow({ ...base }));
  });

  it('changes when the notes change', () => {
    expect(fingerprintRow({ ...base, notes: 'standup' })).not.toBe(fingerprintRow(base));
  });

  it('changes when the hours change', () => {
    expect(fingerprintRow({ ...base, hours: 4.5 })).not.toBe(fingerprintRow(base));
  });

  it('changes when the person changes', () => {
    expect(fingerprintRow({ ...base, lastName: 'Smith' })).not.toBe(fingerprintRow(base));
  });

  it('ignores rate fields, which are metadata rather than identity', () => {
    expect(fingerprintRow({ ...base, costRate: 999 })).toBe(fingerprintRow(base));
  });

  it('does not collide when a value boundary shifts between fields', () => {
    // 'ab' + 'c' must not hash the same as 'a' + 'bc'.
    const a = fingerprintRow({ ...base, project: 'ab', task: 'c' });
    const b = fingerprintRow({ ...base, project: 'a', task: 'bc' });
    expect(a).not.toBe(b);
  });
});
```

- [ ] **Step 2: Run and verify failure**

```bash
pnpm --filter @argos/server test
```

Expected: FAIL — `Failed to resolve import "./fingerprint"`.

- [ ] **Step 3: Implement the fingerprint**

Create `apps/server/src/modules/time/services/import/fingerprint.ts`:

```ts
// apps/server/src/modules/time/services/import/fingerprint.ts
import { createHash } from 'node:crypto';
import type { HarvestRow } from '@argos/types';

/** A separator that cannot occur in Harvest text, so field boundaries are unambiguous. */
const FIELD_SEPARATOR = '';

/**
 * Deterministic identity for a Harvest row (HM-06).
 *
 * Stored UNIQUE on the staging table so re-running the load is a no-op rather
 * than a duplication. Rates are excluded deliberately: correcting a rate in
 * Harvest and re-exporting should update the row, not create a second one.
 */
export function fingerprintRow(row: HarvestRow): string {
  const identity = [
    row.date,
    row.client,
    row.project,
    row.task,
    row.notes,
    row.hours.toFixed(2),
    row.firstName,
    row.lastName,
  ].join(FIELD_SEPARATOR);

  return createHash('sha256').update(identity, 'utf8').digest('hex');
}
```

- [ ] **Step 4: Run and verify the fingerprint tests pass**

```bash
pnpm --filter @argos/server test
```

Expected: PASS, 57 tests total.

- [ ] **Step 5: Write the failing parser tests**

Create `apps/server/src/modules/time/services/import/parseHarvest.test.ts`:

```ts
// apps/server/src/modules/time/services/import/parseHarvest.test.ts
import { describe, it, expect } from 'vitest';
import { parseHarvestCsv } from './parseHarvest';

const HEADER =
  'Date,Client,Project,Project Code,Task,Notes,Hours,Billable?,Invoiced?,Approved?,' +
  'First Name,Last Name,Employee Id,Roles,Teams,Employee?,Billable Rate,Billable Amount,' +
  'Cost Rate,Cost Amount,Currency,External Reference URL';

// Two real rows from harvest_time_report_from2026-01-01to2026-12-31.csv.
const ROW_STATBID =
  '2026-01-01,StatBid,"Operations (team management, support, coordination)",,' +
  'Team Communication,"",4.0,No,No,No,Shilo,Jones,,Strategist,,Yes,0.0,0.0,100.0,400.0,' +
  'United States Dollar - USD,';

const ROW_BILLABLE =
  '2026-02-03,Dungarees,SEO,,SEO / Content,"Category page copy",1.5,Yes,No,No,' +
  'Alex,Rivera,,Specialist,,Yes,150.0,225.0,60.0,90.0,United States Dollar - USD,';

describe('parseHarvestCsv', () => {
  it('parses a row into typed fields', () => {
    const [row] = parseHarvestCsv(`${HEADER}\n${ROW_STATBID}`);
    expect(row.date).toBe('2026-01-01');
    expect(row.client).toBe('StatBid');
    expect(row.task).toBe('Team Communication');
    expect(row.hours).toBe(4);
    expect(row.firstName).toBe('Shilo');
    expect(row.roles).toBe('Strategist');
  });

  it('keeps commas inside quoted fields intact', () => {
    const [row] = parseHarvestCsv(`${HEADER}\n${ROW_STATBID}`);
    expect(row.project).toBe('Operations (team management, support, coordination)');
  });

  it('maps Billable? Yes and No onto a boolean', () => {
    const rows = parseHarvestCsv(`${HEADER}\n${ROW_STATBID}\n${ROW_BILLABLE}`);
    expect(rows[0].billable).toBe(false);
    expect(rows[1].billable).toBe(true);
  });

  it('represents an empty note as an empty string, not undefined', () => {
    const [row] = parseHarvestCsv(`${HEADER}\n${ROW_STATBID}`);
    expect(row.notes).toBe('');
  });

  it('parses decimal hours and rates as numbers', () => {
    const [, row] = parseHarvestCsv(`${HEADER}\n${ROW_STATBID}\n${ROW_BILLABLE}`);
    expect(row.hours).toBe(1.5);
    expect(row.costRate).toBe(60);
    expect(row.billableRate).toBe(150);
  });

  it('returns an empty array for a header-only file', () => {
    expect(parseHarvestCsv(HEADER)).toEqual([]);
  });

  it('throws when a required column is missing', () => {
    expect(() => parseHarvestCsv('Date,Client\n2026-01-01,StatBid')).toThrow(
      /missing required column/i,
    );
  });
});
```

- [ ] **Step 6: Run and verify failure**

```bash
pnpm --filter @argos/server test
```

Expected: FAIL — `Failed to resolve import "./parseHarvest"`.

- [ ] **Step 7: Implement the parser**

Create `apps/server/src/modules/time/services/import/parseHarvest.ts`:

```ts
// apps/server/src/modules/time/services/import/parseHarvest.ts
import { parse } from 'csv-parse/sync';
import type { HarvestRow } from '@argos/types';

const REQUIRED_COLUMNS = [
  'Date',
  'Client',
  'Project',
  'Task',
  'Notes',
  'Hours',
  'Billable?',
  'First Name',
  'Last Name',
] as const;

function toNumber(value: string | undefined): number | null {
  if (value === undefined || value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Parse a Harvest time export into typed rows (HM-07).
 *
 * Nothing is interpreted here — no mapping, no billability derivation, no
 * name resolution. Source values are carried through verbatim so the staging
 * table can retain them for audit.
 */
export function parseHarvestCsv(csv: string): HarvestRow[] {
  const records: Record<string, string>[] = parse(csv, {
    columns: true,
    skip_empty_lines: true,
    bom: true,
    relax_column_count: true,
  });

  if (records.length === 0) {
    // Validate the header even when there are no data rows, so a malformed
    // export fails loudly instead of importing zero rows silently.
    const headerLine = csv.split(/\r?\n/)[0] ?? '';
    for (const column of REQUIRED_COLUMNS) {
      if (!headerLine.includes(column)) {
        throw new Error(`Harvest export is missing required column: ${column}`);
      }
    }
    return [];
  }

  for (const column of REQUIRED_COLUMNS) {
    if (!(column in records[0])) {
      throw new Error(`Harvest export is missing required column: ${column}`);
    }
  }

  return records.map((record) => ({
    date: record['Date'],
    client: record['Client'],
    project: record['Project'] ?? '',
    task: record['Task'] ?? '',
    notes: record['Notes'] ?? '',
    hours: toNumber(record['Hours']) ?? 0,
    billable: record['Billable?'] === 'Yes',
    firstName: record['First Name'] ?? '',
    lastName: record['Last Name'] ?? '',
    roles: record['Roles'] ?? '',
    billableRate: toNumber(record['Billable Rate']),
    costRate: toNumber(record['Cost Rate']),
  }));
}
```

- [ ] **Step 8: Run the tests and verify they pass**

```bash
pnpm --filter @argos/server test
```

Expected: PASS, 64 tests total.

- [ ] **Step 9: Commit**

```bash
git add apps/server/src/modules/time/services/import/
git commit -m "feat(time): parse and fingerprint Harvest export rows"
```

---

### Task 10: Rule matching and classification

Implements spec §8.3.

**Files:**
- Create: `apps/server/src/modules/time/services/import/classify.ts`
- Create: `apps/server/src/modules/time/services/import/classify.test.ts`

**Interfaces:**
- Consumes: `HarvestRow`, `ImportRule`, `ImportScope`, `ClassificationResult` from `@argos/types`.
- Produces:
  - `scopeForClient(client: string): ImportScope`
  - `classifyRow(row: HarvestRow, rules: ImportRule[]): ClassificationResult`

- [ ] **Step 1: Write the failing tests**

Create `apps/server/src/modules/time/services/import/classify.test.ts`:

```ts
// apps/server/src/modules/time/services/import/classify.test.ts
import { describe, it, expect } from 'vitest';
import type { HarvestRow, ImportRule } from '@argos/types';
import { scopeForClient, classifyRow } from './classify';

function row(overrides: Partial<HarvestRow> = {}): HarvestRow {
  return {
    date: '2026-01-01',
    client: 'Dungarees',
    project: 'SEO',
    task: 'SEO / Content',
    notes: '',
    hours: 1,
    billable: true,
    firstName: 'A',
    lastName: 'B',
    roles: 'Specialist',
    billableRate: null,
    costRate: null,
    ...overrides,
  };
}

function rule(overrides: Partial<ImportRule> = {}): ImportRule {
  return {
    id: 1,
    scope: 'any',
    legacyProject: 'SEO',
    legacyTask: 'SEO / Content',
    categoryCode: 'seo_module',
    confidence: 'high',
    ruleSummary: null,
    isActive: true,
    ...overrides,
  };
}

describe('scopeForClient', () => {
  it('classifies StatBid as internal', () => {
    expect(scopeForClient('StatBid')).toBe('statbid_internal');
  });

  it('classifies any Poolaroo entity as the lab scope', () => {
    expect(scopeForClient('Poolaroo, Inc.')).toBe('poolaroo');
    expect(scopeForClient('Poolaroo')).toBe('poolaroo');
  });

  it('classifies everything else as an external client', () => {
    expect(scopeForClient('Dungarees')).toBe('external_client');
    expect(scopeForClient("Jeff's Internal Client")).toBe('external_client');
  });
});

describe('classifyRow', () => {
  it('marks a high-confidence match as auto', () => {
    expect(classifyRow(row(), [rule()])).toEqual({
      status: 'auto',
      categoryCode: 'seo_module',
      matchedRuleId: 1,
    });
  });

  it('marks a medium-confidence match as review, keeping the suggestion', () => {
    const result = classifyRow(row(), [rule({ confidence: 'medium' })]);
    expect(result.status).toBe('review');
    expect(result.categoryCode).toBe('seo_module');
  });

  it('marks a low-confidence match as review', () => {
    expect(classifyRow(row(), [rule({ confidence: 'low' })]).status).toBe('review');
  });

  it('marks a rule with no category as review with no suggestion', () => {
    const result = classifyRow(row(), [rule({ categoryCode: null })]);
    expect(result).toEqual({ status: 'review', categoryCode: null, matchedRuleId: 1 });
  });

  it('marks a row with no matching rule as unmapped', () => {
    const result = classifyRow(row({ task: 'Growth Projects' }), [rule()]);
    expect(result).toEqual({ status: 'unmapped', categoryCode: null, matchedRuleId: null });
  });

  it('prefers a scope-specific rule over an any-scope rule', () => {
    const anyRule = rule({ id: 1, scope: 'any', categoryCode: 'seo_module' });
    const scoped = rule({ id: 2, scope: 'poolaroo', categoryCode: 'ecommerce_operations' });
    const result = classifyRow(row({ client: 'Poolaroo, Inc.' }), [anyRule, scoped]);
    expect(result.matchedRuleId).toBe(2);
    expect(result.categoryCode).toBe('ecommerce_operations');
  });

  it('falls back to the any-scope rule when no scoped rule matches', () => {
    const anyRule = rule({ id: 1, scope: 'any' });
    const scoped = rule({ id: 2, scope: 'statbid_internal', categoryCode: 'team_success' });
    const result = classifyRow(row({ client: 'Dungarees' }), [anyRule, scoped]);
    expect(result.matchedRuleId).toBe(1);
  });

  it('ignores inactive rules', () => {
    expect(classifyRow(row(), [rule({ isActive: false })]).status).toBe('unmapped');
  });

  it('matches on project and task exactly, not loosely', () => {
    expect(classifyRow(row({ project: 'SEO ' }), [rule()]).status).toBe('unmapped');
  });
});
```

- [ ] **Step 2: Run and verify failure**

```bash
pnpm --filter @argos/server test
```

Expected: FAIL — `Failed to resolve import "./classify"`.

- [ ] **Step 3: Write the implementation**

Create `apps/server/src/modules/time/services/import/classify.ts`:

```ts
// apps/server/src/modules/time/services/import/classify.ts
import type {
  ClassificationResult,
  HarvestRow,
  ImportRule,
  ImportScope,
} from '@argos/types';

/**
 * The rule scope a Harvest client name belongs to.
 *
 * Derived from the source string rather than from `clients.entity_type`,
 * because classification runs against staged rows before client
 * reconciliation (BA-5) has necessarily been applied.
 */
export function scopeForClient(client: string): ImportScope {
  if (client === 'StatBid') return 'statbid_internal';
  if (client.startsWith('Poolaroo')) return 'poolaroo';
  return 'external_client';
}

/**
 * Classify one staged row against the rule set (spec §8.3).
 *
 * A scope-specific rule wins over an 'any' rule for the same project and task,
 * which is what lets BA-7's additions narrow the workbook's scope-blind rules
 * without replacing them.
 *
 * Only 'high' confidence classifies automatically. Anything else is routed to
 * the review queue with its suggestion preserved, so an admin sees a proposal
 * rather than a blank.
 *
 * This function never returns 'resolved' — that status is set by a human
 * decision, and reclassification must never overwrite one.
 */
export function classifyRow(row: HarvestRow, rules: ImportRule[]): ClassificationResult {
  const scope = scopeForClient(row.client);

  const candidates = rules.filter(
    (rule) =>
      rule.isActive &&
      rule.legacyProject === row.project &&
      rule.legacyTask === row.task &&
      (rule.scope === scope || rule.scope === 'any'),
  );

  const matched =
    candidates.find((rule) => rule.scope === scope) ??
    candidates.find((rule) => rule.scope === 'any') ??
    null;

  if (matched === null) {
    return { status: 'unmapped', categoryCode: null, matchedRuleId: null };
  }

  const isAutomatic = matched.confidence === 'high' && matched.categoryCode !== null;

  return {
    status: isAutomatic ? 'auto' : 'review',
    categoryCode: matched.categoryCode,
    matchedRuleId: matched.id,
  };
}
```

- [ ] **Step 4: Run the tests and verify they pass**

```bash
pnpm --filter @argos/server test
```

Expected: PASS, 76 tests total.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/modules/time/services/import/classify.ts apps/server/src/modules/time/services/import/classify.test.ts
git commit -m "feat(time): classify Harvest rows against scoped mapping rules"
```

---

### Task 11: Full-export reconciliation script

Proves the engine against the real 17,542-row file. This is the deliverable that makes Phase 0 worth doing before the tables exist.

**Files:**
- Create: `apps/server/scripts/reconcile-harvest.ts`
- Already present: `apps/server/scripts/harvest-rules-seed.json` (committed with this plan)

**Interfaces:**
- Consumes: `parseHarvestCsv`, `fingerprintRow`, `classifyRow` from Tasks 9–10.
- Produces: a CLI command that prints a coverage report.

**Expected result.** Seeded with the August workbook's 38 rules and run over `harvest_time_report_from2026-01-01to2026-12-31.csv`, the classifier must report exactly:

| Status | Entries | Share | Hours |
| --- | --- | --- | --- |
| auto | 5,571 | 31.8% | 12,194.9 |
| review | 10,270 | 58.5% | 11,563.5 |
| unmapped | 1,701 | 9.7% | 2,397.5 |
| **total** | **17,542** | | **26,155.91** |

Entries needing human judgment: **11,971**. Unmapped scope+combo pairs: **35**.

These numbers were produced by running this exact seed against the real export while writing this plan, so they are a genuine regression target rather than an estimate.

> **Note on earlier figures.** The design spec originally cited 4,972 / 10,923 / 1,647. That came from a scope-blind approximation which collapsed each project·task pair to a single status and forced `Comms & Project Management | Calls` — Automatic for external clients but Review for StatBid internal — to Review everywhere. The seed below preserves the workbook's `Scope` column, which is what `time_import_rule` is actually keyed on, and is the correct model. The spec and Confluence have been corrected to match.

- [ ] **Step 1: Verify the provided rule seed**

`apps/server/scripts/harvest-rules-seed.json` is committed alongside this plan, generated directly from `Argos_Harvest_Historical_Mapping - Mapping Rules.csv` so no hand-transcription is needed. Confirm it is intact:

```bash
node -e "const r=require('./apps/server/scripts/harvest-rules-seed.json');console.log(r.length,'rules');console.log('high:',r.filter(x=>x.confidence==='high').length,'low:',r.filter(x=>x.confidence==='low').length)"
```

Expected: `38 rules`, `high: 24 low: 14`.

Structure and derivation, for reference when BA-7 additions are merged in:

```json
{
  "id": 1,
  "scope": "external_client",
  "legacyProject": "Comms & Project Management",
  "legacyTask": "Calls",
  "categoryCode": "client_success_management",
  "confidence": "high",
  "ruleSummary": "Client calls map to Client Success Management.",
  "isActive": true
}
```

- `scope` comes from the workbook's `Scope` column: `External client` → `external_client`, `Poolaroo` → `poolaroo`, `StatBid internal` → `statbid_internal`. Scope distribution is 6 / 6 / 26.
- `categoryCode` is the snake_case form of `Proposed Mapping` — `SEO Module` → `seo_module`, `Paid Time Off (PTO)` → `pto`. `Varies by note` becomes `null` (10 rules).
- `confidence` is `high` only when `Rule Status` is `Automatic` **and** a category exists; otherwise `low`.

- [ ] **Step 2: Write the reconciliation script**

Create `apps/server/scripts/reconcile-harvest.ts`:

```ts
// apps/server/scripts/reconcile-harvest.ts
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ImportRule } from '@argos/types';
import { parseHarvestCsv } from '../src/modules/time/services/import/parseHarvest';
import { fingerprintRow } from '../src/modules/time/services/import/fingerprint';
import { classifyRow } from '../src/modules/time/services/import/classify';

const csvPath = process.argv[2];
if (!csvPath) {
  console.error('Usage: ts-node scripts/reconcile-harvest.ts <path-to-harvest-export.csv>');
  process.exit(1);
}

const rules: ImportRule[] = JSON.parse(
  readFileSync(resolve(__dirname, 'harvest-rules-seed.json'), 'utf8'),
);

const rows = parseHarvestCsv(readFileSync(csvPath, 'utf8'));

const counts = { auto: 0, review: 0, unmapped: 0, resolved: 0 };
const hours = { auto: 0, review: 0, unmapped: 0, resolved: 0 };
const fingerprints = new Set<string>();
const unmappedCombos = new Map<string, { entries: number; hours: number }>();

for (const row of rows) {
  fingerprints.add(fingerprintRow(row));

  const { status } = classifyRow(row, rules);
  counts[status] += 1;
  hours[status] += row.hours;

  if (status === 'unmapped') {
    const key = `${row.project} | ${row.task}`;
    const existing = unmappedCombos.get(key) ?? { entries: 0, hours: 0 };
    unmappedCombos.set(key, {
      entries: existing.entries + 1,
      hours: existing.hours + row.hours,
    });
  }
}

const totalHours = rows.reduce((sum, r) => sum + r.hours, 0);

console.log(`Rows parsed:          ${rows.length}`);
console.log(`Distinct fingerprints: ${fingerprints.size}`);
console.log(`Total hours:          ${totalHours.toFixed(2)}`);
console.log('');
for (const status of ['auto', 'review', 'unmapped'] as const) {
  const share = ((100 * counts[status]) / rows.length).toFixed(1);
  console.log(
    `${status.padEnd(9)} ${String(counts[status]).padStart(6)} entries (${share.padStart(5)}%)  ${hours[status].toFixed(1).padStart(9)} hours`,
  );
}

console.log('\nUnmapped combos, largest first:');
[...unmappedCombos.entries()]
  .sort((a, b) => b[1].hours - a[1].hours)
  .slice(0, 40)
  .forEach(([combo, stat]) =>
    console.log(`  ${stat.entries.toString().padStart(4)}  ${stat.hours.toFixed(1).padStart(7)}h  ${combo}`),
  );

const duplicates = rows.length - fingerprints.size;
if (duplicates > 0) {
  console.warn(`\nWARNING: ${duplicates} rows share a fingerprint with another row.`);
  console.warn('Identical date, person, client, project, task, hours, and note.');
  console.warn('The UNIQUE constraint would reject these on load — investigate before importing.');
}
```

- [ ] **Step 3: Run it against the real export**

```bash
pnpm --filter @argos/server exec ts-node scripts/reconcile-harvest.ts "$USERPROFILE/Downloads/harvest_time_report_from2026-01-01to2026-12-31.csv"
```

Expected: `Rows parsed: 17542`, `Total hours: 26155.91`, and the three-way split matching the table above.

- [ ] **Step 4: Investigate any deviation before proceeding**

The expected numbers were measured against this exact seed and export, so any deviation is a real defect in Tasks 9–10. Check in this order:

1. `unmapped` is 17,542 — the parser is returning empty project/task strings, or `csv-parse` is mis-handling the quoted `Operations (team management, support, coordination)` field.
2. `auto` too low — `classifyRow` is not treating `confidence === 'high'` with a non-null category as automatic.
3. `unmapped` slightly high — the scope-specific-then-`any` fallback in `classifyRow` is inverted, or `scopeForClient` is not matching `Poolaroo, Inc.` by prefix.
4. Row count off by one — the header is being counted as data, or a trailing newline produces an empty record.

Do not adjust the numbers in this plan to match the output, and do not adjust `classifyRow` to reach the target. The target validates the implementation.

- [ ] **Step 5: Record the duplicate-fingerprint finding**

If Step 3 printed the duplicate warning, note the count. It is a genuine finding about the source data that affects HM-06, and it must be reported to the project owner rather than worked around — the staging table's UNIQUE constraint would silently drop those rows.

- [ ] **Step 6: Commit**

```bash
git add apps/server/scripts/reconcile-harvest.ts
git commit -m "feat(time): add Harvest classification reconciliation script"
```

- [ ] **Step 7: Push the branch**

```bash
git push -u origin feature/time-tracking-phase-0
```

---

## Phase 0 exit criteria

- [ ] `pnpm --filter @argos/server test` passes with 77 tests.
- [ ] `pnpm --filter @argos/server build` exits 0 with no TypeScript errors. **Run this after every task, not only Task 1** — Vitest transpiles without typechecking, so a fully green suite can sit on top of code that will not compile.
- [ ] `pnpm --filter @argos/server build` succeeds and `dist/` contains no test files.
- [ ] `reconcile-harvest.ts` reproduces 17,542 rows and 26,155.91 hours from the real export.
- [ ] The auto / review / unmapped split is exactly 5,571 / 10,270 / 1,701.
- [ ] Any duplicate-fingerprint count is reported to the project owner.
- [ ] No file under `apps/server/src/modules/time/` imports `argosPool`, `mysql2`, or any database module.

## What Phase 0 deliberately does not do

No routes, no controllers, no services that query the database, no React components, no module registration. Those all depend on the schema being approved (BA-2) and the module row existing (BA-3). Everything in this plan survives a schema revision unchanged, except `packages/types/src/time/index.ts`, which is cheap to edit.
