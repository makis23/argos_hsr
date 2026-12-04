# Argos Time Tracking Phase 2 — Entry Workflow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver the time-entry workflow end to end — manual entry, edit and delete, the persistent timer, duration validation, derived billability, the audited admin billability override, and a Daily Log screen — satisfying acceptance criteria AC-1 through AC-6.

**Architecture:** Plan-then-execute. Every rule lives in a pure module (`entryPlan.ts`, `entryRules.ts`, `weekTouchRules.ts`) that imports nothing reaching `config/database`, so it has real unit tests; thin SQL modules (`entryWrites.ts`, `entryReads.ts`, `timerWrites.ts`, `weekStatus.ts`) acquire the connection, take locks in one fixed order, call the pure planner, insert, and audit. `touchWeek` is the single enforcement point for the payment lock and the submitted-to-resubmission transition, so hitting an endpoint directly cannot bypass it.

**Tech Stack:** Node 20 / Express / TypeScript, raw `mysql2/promise` against `argosPool` (no ORM), React 18 + Vite + Tailwind on the client, vitest for unit tests, pnpm workspaces.

**Spec:** `docs/superpowers/specs/2026-08-18-time-tracking-phase-2-design.md` (Phase 2 design, binding for this plan). Parent: `docs/superpowers/specs/2026-08-16-argos-time-tracking-design.md`. Requirements v1.1: Confluence page 828702761.

## Global Constraints

These apply to **every** task. Re-read them before each one.

- **Package manager is pnpm.** Never `npm` or `yarn` — they corrupt the lockfile. Run from the monorepo root.
- **One database and it is production:** `argos-31415:us-west2:argos-db` via the Cloud SQL proxy on `127.0.0.1:3307`. There is no dev copy. Credentials come from the `argosCredentials` secret in Secret Manager, not `.env`. **Never run a write against it without the project owner's explicit approval.** No task in this plan executes SQL against it; the walkthrough in Task 17 is written for the owner to run.
- **No DDL.** Every table already exists. Never write `CREATE TABLE`, `ALTER TABLE`, `DROP TABLE` or `DELETE FROM` as part of this work.
- **Only `argosPool`,** imported from `config/database`. `dataPool` and `poolarooPool` are legacy and must never be referenced.
- **Parameterized queries only.** Never interpolate a request value into SQL. Column *lists* chosen from module-level constants by a boolean are not interpolation and are the established pattern (`rateColumnsFor`).
- **Release the connection in a `finally` block**, every time.
- **`vi.mock` is banned.** If a test seems to need one, the file boundary is wrong — move the logic into a pure module.
- **No test database and no component test framework.** Pure logic gets unit tests. Thin SQL layers are verified by `typecheck` + `build` + the manual walkthrough. Do not invent an integration harness.
- **`config/env.ts` calls `process.exit(1)` at import time.** Any test file that transitively imports `config/database` kills the whole vitest run. Test files may only import pure modules.
- **Run `pnpm --filter @argos/server typecheck` as well as `build`.** Vitest transpiles without typechecking, and `tsconfig.json` excludes tests and scripts while `tsconfig.check.json` includes them.
- **Rebuild `@argos/types` before any server or client build** after touching `packages/types`: `pnpm --filter @argos/types build`.
- **All types live in `packages/types/src/time/index.ts`.** Never declare an interface inline in a component or service file.
- **mysql2 returns a DATE column as a JS Date at LOCAL midnight.** Never format one with `toISOString()`. Use `toLocalDate` in `services/rowMappers.ts`. This repo has been bitten three times (commit 2c815e1a).
- **mysql2 returns a DATETIME column as a JS Date parsed in the Node process's local zone** — `config/database.ts` sets neither `timezone` nor `dateStrings`. Never hand a driver-parsed DATETIME to anything timezone-aware. Select it as an explicit UTC string with `DATE_FORMAT(col, '%Y-%m-%dT%H:%i:%sZ')`.
- **Every file starts with a comment giving its path**, e.g. `// apps/server/src/modules/time/services/entryPlan.ts`.
- **Never create mock or sample data. Never write a README as part of this work.**
- **Module isolation.** Touch only `apps/server/src/modules/time/**`, `apps/client/src/modules/time/**`, `packages/types/src/time/index.ts`, and `apps/server/src/modules/time/routes.ts`. Do not modify `database.ts`, `authService.ts`, `sessionService.ts`, `passport.ts`, `apps/client/src/shared/**`, or any BaseFilters context. If a shared file appears to need a change, **stop and ask the project owner.**
- **Branch:** all work happens on `feature/time-tracking-phase-2`, already created off `feature/time-tracking-phase-1b`. Never work on `main`, never push to `main`, one feature per branch.
- **Design tokens:** primary `#346ED9` (dark-mode `#4A88FB`), font Inter, per `docs/DesignSystem.txt`. Every component supports light and dark via `ThemeContext`. Every interactive control gets a focus ring. Copy the class-name constants from `apps/client/src/modules/time/profiles/TimeProfiles.tsx` rather than inventing new ones.

---

## File Structure

**Created — server (pure, unit tested):**

| File | Responsibility |
|---|---|
| `apps/server/src/modules/time/services/entryPlan.ts` | `resolveEntityForCategory` and `planEntry` — snapshot resolution, billability derivation, the daily-cap verdict |
| `apps/server/src/modules/time/services/entryPlan.test.ts` | Tests for both |
| `apps/server/src/modules/time/services/entryRules.ts` | Request-level validation for entry and timer writes, plus `decideTimerStop` |
| `apps/server/src/modules/time/services/entryRules.test.ts` | Tests |
| `apps/server/src/modules/time/services/weekTouchRules.ts` | `decideWeekTouch` — the three-branch week rule |
| `apps/server/src/modules/time/services/weekTouchRules.test.ts` | Tests |

**Created — server (thin SQL, verified by build + walkthrough):**

| File | Responsibility |
|---|---|
| `apps/server/src/modules/time/services/weekStatus.ts` | `readWeekStatus` (locking, coalesces a missing row to `open`), `touchWeek` |
| `apps/server/src/modules/time/services/entryWrites.ts` | `createEntry`, `updateEntry`, `deleteEntry`, `setBillabilityOverride`, `clearBillabilityOverride` |
| `apps/server/src/modules/time/services/entryReads.ts` | `readDay`, `listRecentCombos` |
| `apps/server/src/modules/time/services/timerWrites.ts` | `readTimer`, `startTimer`, `stopTimer`, `discardTimer` |
| `apps/server/src/modules/time/services/entryRowMappers.ts` | `mapEntryRow`, `mapTimerRow`, `mapRecentComboRow` — kept out of `rowMappers.ts` so Phase 1b's mappers stay untouched |

**Modified — server:**

| File | Change |
|---|---|
| `apps/server/src/modules/time/services/timer.ts` | Add `export` to `MAX_TIMER_MINUTES`. Nothing else. |
| `apps/server/src/modules/time/services/profiles.ts` | Add `resolveOwnProfile(connection, userId)` |
| `apps/server/src/modules/time/services/entityConfig.ts` | Add `resolveInternalEntity(connection)` and `resolveEntityBillability(connection, clientRecordId, actorUserId)` |
| `apps/server/src/modules/time/services/rates.ts` | Cross-reference comment naming `pickLatestRateRow` |
| `apps/server/src/modules/time/services/rateSelection.ts` | Cross-reference comment naming `resolveRateFor`'s new production caller |
| `apps/server/src/modules/time/controller.ts` | Eleven new handlers |
| `apps/server/src/modules/time/routes.ts` | Eleven new routes |

**Modified — shared types:**

| File | Change |
|---|---|
| `packages/types/src/time/index.ts` | All Phase 2 interfaces; `TimeAuditAction` and `TimeAuditEventInput.recordType` widened |

**Created — client:**

| File | Responsibility |
|---|---|
| `apps/client/src/modules/time/daily/DailyLog.tsx` | The screen: date navigation, list, total, empty states |
| `apps/client/src/modules/time/daily/EntryForm.tsx` | Add and edit form |
| `apps/client/src/modules/time/daily/ComboSelect.tsx` | Browsable type-to-search list with pinned recents |
| `apps/client/src/modules/time/daily/EntryRow.tsx` | One entry row with its actions and flags |
| `apps/client/src/modules/time/daily/TimerBar.tsx` | Timer control and the long-stop dialog |
| `apps/client/src/modules/time/daily/BillabilityOverrideDialog.tsx` | Override set and clear, both with a reason |
| `apps/client/src/modules/time/daily/dailyStyles.ts` | The shared class-name constants for this folder |

**Modified — client:**

| File | Change |
|---|---|
| `apps/client/src/modules/time/module.tsx` | Register the Daily Log feature first |
| `apps/client/src/modules/time/setup/TimeSetup.tsx` | Surface auto-created config rows as needing review |

---

## Task 1: Shared types

Everything downstream imports from here, so it lands first. There is no unit test — these are type declarations, and the verification is that three packages compile.

**Files:**
- Modify: `packages/types/src/time/index.ts` (append at end of file)

**Interfaces:**
- Consumes: existing `LocalDate`, `TimeCategoryType`, `TimeProfileRate`, `TimeAuditAction`, `TimeAuditEventInput` from the same file.
- Produces: every type named below. Later tasks import them from `@argos/types`.

- [ ] **Step 1: Widen the two audit unions**

Find `export type TimeAuditAction =` (around line 240) and replace the union and the `recordType` field of `TimeAuditEventInput` with:

```ts
export type TimeAuditAction =
  | 'category.create'
  | 'category.update'
  | 'entity_config.update'
  | 'entity_config.autocreate'
  | 'profile.create'
  | 'profile.update'
  | 'rate.create'
  | 'rate.delete'
  | 'entry.create'
  | 'entry.update'
  | 'entry.delete'
  | 'billability.override'
  | 'billability.clear'
  | 'timer.discard'
  | 'timer.stop_partial'
  | 'week.resubmit';
```

and in `TimeAuditEventInput`:

```ts
  recordType:
    | 'time_category'
    | 'time_entity_config'
    | 'time_profile'
    | 'time_profile_rate'
    | 'time_entry'
    | 'time_timer'
    | 'timesheet_week';
```

Both unions stay closed on purpose: a new action or record type that skips this file must be a compile error, not a silently accepted string.

- [ ] **Step 2: Append the Phase 2 types**

Append to the end of `packages/types/src/time/index.ts`:

```ts
// ---------------------------------------------------------------------------
// Phase 2 — entry, timer, billability
// ---------------------------------------------------------------------------

/** How an entry was created. Matches the `time_entry.entry_method` ENUM. */
export type EntryMethod = 'manual' | 'timer' | 'import';

/**
 * A week's submission status.
 *
 * `'open'` has NO `timesheet_week` row — it is the absence of one, and the
 * stored ENUM has only the other three values. Every query producing this must
 * LEFT JOIN and coalesce. This is the single most error-prone point in the
 * design (parent spec §5.1).
 */
export type TimesheetWeekStatus =
  | 'open'
  | 'submitted'
  | 'resubmission_required'
  | 'payment_locked';

/** A week's identity and status together. `id` is null exactly when `status` is
 *  `'open'`, because an open week has no row to have an id. */
export interface WeekStatusRow {
  id: number | null;
  status: TimesheetWeekStatus;
}

export interface EntryCreateInput {
  localWorkDate: LocalDate;
  clientRecordId: number;
  categoryId: number;
  minutes: number;
  note: string | null;
}

/** Every field an entry's owner or an admin may change. Absent keys are left
 *  alone. Snapshot columns, `entryMethod` and the override columns are absent
 *  by design — snapshots re-resolve only as a consequence of a date change,
 *  and the override has its own endpoint. */
export interface EntryUpdateInput {
  localWorkDate?: LocalDate;
  clientRecordId?: number;
  categoryId?: number;
  minutes?: number;
  note?: string | null;
}

/**
 * One entry as the API returns it.
 *
 * The five cost keys are OPTIONAL because their presence reflects whether the
 * columns were selected at all, not whether they were blanked afterwards —
 * the same contract `ProfileRateView` uses. A caller without `canViewCost`
 * receives an object with no cost key on it, including for their own entries
 * (Requirements §4.2 restricts cost from all team members).
 */
export interface EntryView {
  id: number;
  profileId: number;
  profileDisplayName: string;
  localWorkDate: LocalDate;
  clientRecordId: number;
  clientName: string | null;
  categoryId: number;
  categoryDisplayName: string;
  categoryType: TimeCategoryType;
  minutes: number;
  note: string | null;
  entryMethod: EntryMethod;
  roleSnapshot: string;
  derivedBillable: boolean;
  effectiveBillable: boolean;
  /** True when an admin has overridden billability on this entry. Derived from
   *  `billability_override_at IS NOT NULL`, so it is available without the
   *  cost-gated reason text. */
  isOverridden: boolean;
  weekStatus: TimesheetWeekStatus;
  /** (own OR canEditOthersTime) AND the week is not payment-locked. */
  canEdit: boolean;
  /** TE-10, derived at read time: this single entry is over 16 hours. */
  isLongEntry: boolean;
  costRateSnapshot?: number;
  billableRateSnapshot?: number;
  laborCost?: number;
  billableAmount?: number;
  billabilityOverrideReason?: string | null;
}

/**
 * One member's day.
 *
 * This is the shape of the `GET /entries?date=` response only. It is not the
 * screen-wide aggregate payload that was considered and cut — the timer and
 * recent combinations keep their own endpoints.
 */
export interface DayEntriesView {
  profileId: number;
  localWorkDate: LocalDate;
  entries: EntryView[];
  totalMinutes: number;
  /** TE-09/TE-10 derived at read time: the day's total is over 24 hours. Only
   *  reachable via a timer stop, which saves and flags where a manual entry is
   *  rejected. */
  exceedsDailyCap: boolean;
}

/** A client-and-category pair the member used recently (TE-07). Derived per
 *  request from the last 30 days; nothing is stored. */
export interface RecentCombo {
  clientRecordId: number;
  clientName: string | null;
  categoryId: number;
  categoryDisplayName: string;
  useCount: number;
}

export interface TimerView {
  profileId: number;
  clientRecordId: number;
  clientName: string | null;
  categoryId: number;
  categoryDisplayName: string;
  note: string | null;
  /** ISO 8601 with an explicit `Z`, built by `DATE_FORMAT` in SQL rather than
   *  by the driver — see the DATETIME hazard in the plan's constraints. */
  startedAtUtc: string;
  elapsedMinutes: number;
}

export interface TimerStartInput {
  clientRecordId: number;
  categoryId: number;
  note: string | null;
}

/** Both fields absent is the normal stop. `confirm` accepts a span over 24
 *  hours as-is; `correctedMinutes` replaces the elapsed span entirely. */
export interface TimerStopInput {
  confirm?: boolean;
  correctedMinutes?: number;
}

export type TimerStopVerdict =
  /** Under the confirmation threshold — proceed. */
  | 'split'
  /** Over the threshold, and the member confirmed. Proceed with the split. */
  | 'confirmed'
  /** The member supplied a duration. One entry on the start's local date. */
  | 'corrected'
  /** Over the threshold with no confirmation. Ask. */
  | 'needsConfirm'
  /** Over MAX_TIMER_MINUTES — the span cannot be split, so confirm is refused
   *  and only correct or discard remain. */
  | 'tooLong';

export interface TimerStopDecision {
  verdict: TimerStopVerdict;
  /** Set only for `'corrected'`. */
  minutes: number | null;
  /** False above MAX_TIMER_MINUTES, so the UI knows not to offer confirm. */
  canConfirm: boolean;
}

/** A midnight-split segment that could not be written because its week is
 *  payment-locked. Reported to the caller AND recorded in a
 *  `timer.stop_partial` audit event, so the hours are not lost with the
 *  response. */
export interface SkippedSegment {
  localDate: LocalDate;
  minutes: number;
  reason: string;
}

export interface TimerStopResult {
  entries: EntryView[];
  skipped: SkippedSegment[];
}

export interface BillabilityOverrideInput {
  effectiveBillable: boolean;
  reason: string;
}

export interface BillabilityClearInput {
  reason: string;
}

/** Everything `planEntry` needs, all of it already read. `clientRecordId` is
 *  the COERCED entity — `resolveEntityForCategory` runs before the entity
 *  config is read, because which config row to read depends on it. */
export interface EntryPlanInput {
  entryMethod: EntryMethod;
  localWorkDate: LocalDate;
  clientRecordId: number;
  categoryId: number;
  categoryType: TimeCategoryType;
  categoryIsSelectable: boolean;
  entityDefaultBillable: boolean;
  rates: TimeProfileRate[];
  /** Total minutes already on this local date for this member, EXCLUDING the
   *  entry being edited when this is an update. */
  existingMinutes: number;
  minutes: number;
}

export interface EntryPlan {
  clientRecordId: number;
  minutes: number;
  roleSnapshot: string;
  costRateSnapshot: number;
  billableRateSnapshot: number;
  derivedBillable: boolean;
  effectiveBillable: boolean;
  /** True only for a timer entry that breached the cap and was saved anyway.
   *  A manual breach throws instead of reaching here. */
  exceedsDailyCap: boolean;
  totalMinutesForDate: number;
}
```

- [ ] **Step 3: Build the types package**

```bash
pnpm --filter @argos/types build
```

Expected: success, no output errors.

- [ ] **Step 4: Confirm nothing regressed**

```bash
pnpm --filter @argos/server typecheck
pnpm --filter @argos/client build
```

Expected: both pass. Nothing consumes the new types yet, so a failure here means the audit-union widening broke an existing call site — most likely a `recordType` or `action` string that no longer matches. Fix the union, not the call site.

- [ ] **Step 5: Commit**

```bash
git add packages/types/src/time/index.ts
git commit -m "feat(time): add Phase 2 entry and timer types

Widens TimeAuditAction and TimeAuditEventInput.recordType, both closed
unions so a new action or table cannot be passed as an unchecked string.

Cost keys on EntryView are optional for the same reason ProfileRateView's
are: their presence reflects whether the columns were selected, never
whether they were blanked."
```

---

## Task 2: `weekTouchRules.ts` — the three-branch week rule

The smallest pure module, and the one every write path depends on. Doing it first means `touchWeek` has a tested decision to execute.

**Files:**
- Create: `apps/server/src/modules/time/services/weekTouchRules.ts`
- Test: `apps/server/src/modules/time/services/weekTouchRules.test.ts`

**Interfaces:**
- Consumes: `TimesheetWeekStatus` from `@argos/types` (Task 1).
- Produces: `export type WeekTouchVerdict = 'none' | 'flip' | 'reject'` and `export function decideWeekTouch(status: TimesheetWeekStatus): WeekTouchVerdict`.

- [ ] **Step 1: Write the failing test**

Create `apps/server/src/modules/time/services/weekTouchRules.test.ts`:

```ts
// apps/server/src/modules/time/services/weekTouchRules.test.ts
import { describe, it, expect } from 'vitest';
import { decideWeekTouch } from './weekTouchRules';

describe('decideWeekTouch', () => {
  it('does nothing for an open week, which has no row at all', () => {
    expect(decideWeekTouch('open')).toBe('none');
  });

  it('does nothing for a week already requiring resubmission', () => {
    expect(decideWeekTouch('resubmission_required')).toBe('none');
  });

  it('flips a submitted week so the member must resubmit (TS-06)', () => {
    expect(decideWeekTouch('submitted')).toBe('flip');
  });

  it('rejects a write to a payment-locked week (TS-10)', () => {
    expect(decideWeekTouch('payment_locked')).toBe('reject');
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

```bash
pnpm --filter @argos/server test -- weekTouchRules
```

Expected: FAIL — `Failed to resolve import "./weekTouchRules"`.

- [ ] **Step 3: Write the implementation**

Create `apps/server/src/modules/time/services/weekTouchRules.ts`:

```ts
// apps/server/src/modules/time/services/weekTouchRules.ts
import type { TimesheetWeekStatus } from '@argos/types';

/** What `touchWeek` should do about a week in a given status. */
export type WeekTouchVerdict =
  /** Leave the week alone. */
  | 'none'
  /** Move it to `resubmission_required` and audit the transition (TS-06). */
  | 'flip'
  /** Refuse the write entirely (TS-10). */
  | 'reject';

/**
 * The week-status rule of parent spec §5.2, as a pure decision.
 *
 * This is deliberately separated from the SQL that reads the status and acts on
 * the verdict (`weekStatus.ts`), because that file imports `config/database` and
 * so can never be imported by a test — `config/env.ts` calls `process.exit(1)`
 * at import time and would kill the run. Splitting the decision out is the only
 * way this rule gets a test at all.
 *
 * `'open'` is the absence of a `timesheet_week` row, not a stored ENUM value.
 * The caller is responsible for coalescing a missing row to it; this function
 * only decides what to do once it has.
 *
 * An exhaustive `switch` with no `default`, so adding a status to
 * `TimesheetWeekStatus` without deciding its verdict is a compile error rather
 * than a silent fall-through to "allow".
 */
export function decideWeekTouch(status: TimesheetWeekStatus): WeekTouchVerdict {
  switch (status) {
    case 'open':
      return 'none';
    case 'resubmission_required':
      // Already flagged for resubmission — flipping it again would write a
      // second audit event describing a transition that did not happen.
      return 'none';
    case 'submitted':
      return 'flip';
    case 'payment_locked':
      return 'reject';
  }
}
```

- [ ] **Step 4: Run it and confirm it passes**

```bash
pnpm --filter @argos/server test -- weekTouchRules
```

Expected: PASS, 4 tests.

- [ ] **Step 5: Typecheck**

```bash
pnpm --filter @argos/server typecheck
```

Expected: pass. If it complains the switch lacks a return, a status is missing a case — add it rather than adding a `default`.

- [ ] **Step 6: Commit**

```bash
git add apps/server/src/modules/time/services/weekTouchRules.ts apps/server/src/modules/time/services/weekTouchRules.test.ts
git commit -m "feat(time): add decideWeekTouch, the pure week-status rule

Split out of the SQL that reads and applies it so the rule has a test:
weekStatus.ts imports config/database, and config/env.ts exits the process
at import time, so no test can reach it.

Exhaustive switch with no default, so a new TimesheetWeekStatus without a
verdict is a compile error and not a silent allow."
```

---

## Task 3: `entryRules.ts` — request validation and the stop decision

**Files:**
- Create: `apps/server/src/modules/time/services/entryRules.ts`
- Test: `apps/server/src/modules/time/services/entryRules.test.ts`

**Interfaces:**
- Consumes: `EntryCreateInput`, `EntryUpdateInput`, `TimerStartInput`, `TimerStopInput`, `TimerStopDecision`, `BillabilityOverrideInput`, `BillabilityClearInput` from `@argos/types`; `ValidationError` from `./writeErrors`; `parseLocalDateParam` from `../parseLocalDateParam`; `MAX_TIMER_MINUTES` from `./timer` (exported in Task 5 — **write the import now and expect the typecheck in Step 5 to fail until Task 5 lands; run Task 5's Step 1 first if you are executing tasks in isolation**).
- Produces:
  - `export const MAX_NOTE_LENGTH = 65535`
  - `export const MAX_ENTRY_MINUTES = 1440`
  - `export const TIMER_CONFIRM_MINUTES = 1440`
  - `export function validateEntryCreate(input: unknown): EntryCreateInput`
  - `export function validateEntryUpdate(input: unknown): EntryUpdateInput`
  - `export function validateTimerStart(input: unknown): TimerStartInput`
  - `export function validateTimerStop(input: unknown): TimerStopInput`
  - `export function validateOverride(input: unknown): BillabilityOverrideInput`
  - `export function validateClear(input: unknown): BillabilityClearInput`
  - `export function decideTimerStop(spanMinutes: number, input: TimerStopInput): TimerStopDecision`

- [ ] **Step 1: Write the failing test**

Create `apps/server/src/modules/time/services/entryRules.test.ts`:

```ts
// apps/server/src/modules/time/services/entryRules.test.ts
import { describe, it, expect } from 'vitest';
import {
  validateEntryCreate, validateEntryUpdate, validateTimerStart, validateTimerStop,
  validateOverride, validateClear, decideTimerStop, TIMER_CONFIRM_MINUTES,
} from './entryRules';
import { ValidationError } from './writeErrors';

const validCreate = {
  localWorkDate: '2026-08-18',
  clientRecordId: 42,
  categoryId: 7,
  minutes: 90,
  note: '  drafted the recap  ',
};

describe('validateEntryCreate', () => {
  it('accepts a complete entry and trims the note', () => {
    expect(validateEntryCreate(validCreate)).toEqual({
      localWorkDate: '2026-08-18',
      clientRecordId: 42,
      categoryId: 7,
      minutes: 90,
      note: 'drafted the recap',
    });
  });

  it('turns a whitespace-only note into null rather than storing blanks', () => {
    expect(validateEntryCreate({ ...validCreate, note: '   ' }).note).toBeNull();
  });

  it('accepts an omitted note as null (TE-03 — notes are optional)', () => {
    const { note: _dropped, ...withoutNote } = validCreate;
    expect(validateEntryCreate(withoutNote).note).toBeNull();
  });

  it('rejects a non-object body', () => {
    expect(() => validateEntryCreate('nope')).toThrow(ValidationError);
    expect(() => validateEntryCreate(null)).toThrow(ValidationError);
    expect(() => validateEntryCreate([validCreate])).toThrow(ValidationError);
  });

  it('rejects an impossible calendar date that matches the shape', () => {
    expect(() => validateEntryCreate({ ...validCreate, localWorkDate: '2026-02-30' }))
      .toThrow(/real date/);
  });

  it('rejects zero and negative durations (ME-04)', () => {
    expect(() => validateEntryCreate({ ...validCreate, minutes: 0 })).toThrow(/greater than zero/);
    expect(() => validateEntryCreate({ ...validCreate, minutes: -30 })).toThrow(/greater than zero/);
  });

  it('rejects a single entry over 24 hours (TE-09)', () => {
    expect(() => validateEntryCreate({ ...validCreate, minutes: 1441 })).toThrow(/1440/);
  });

  it('accepts a single entry of exactly 24 hours', () => {
    expect(validateEntryCreate({ ...validCreate, minutes: 1440 }).minutes).toBe(1440);
  });

  it('rejects a fractional duration — minutes are integers', () => {
    expect(() => validateEntryCreate({ ...validCreate, minutes: 90.5 })).toThrow(ValidationError);
  });

  it('rejects a missing or non-numeric entity and category', () => {
    expect(() => validateEntryCreate({ ...validCreate, clientRecordId: undefined })).toThrow(/clientRecordId/);
    expect(() => validateEntryCreate({ ...validCreate, categoryId: 'seo' })).toThrow(/categoryId/);
  });
});

describe('validateEntryUpdate', () => {
  it('accepts a patch of one field and omits the rest', () => {
    expect(validateEntryUpdate({ minutes: 45 })).toEqual({ minutes: 45 });
  });

  it('accepts an explicit null note as a clear', () => {
    expect(validateEntryUpdate({ note: null })).toEqual({ note: null });
  });

  it('rejects an empty patch, which would write an audit event for no change', () => {
    expect(() => validateEntryUpdate({})).toThrow(/at least one field/);
  });

  it('applies the same duration bounds as a create', () => {
    expect(() => validateEntryUpdate({ minutes: 0 })).toThrow(/greater than zero/);
    expect(() => validateEntryUpdate({ minutes: 1441 })).toThrow(/1440/);
  });

  it('rejects an unknown field rather than ignoring it', () => {
    expect(() => validateEntryUpdate({ minutes: 45, costRateSnapshot: 1 })).toThrow(/costRateSnapshot/);
  });
});

describe('validateTimerStart', () => {
  it('accepts an entity and category with an optional note', () => {
    expect(validateTimerStart({ clientRecordId: 42, categoryId: 7, note: 'x' }))
      .toEqual({ clientRecordId: 42, categoryId: 7, note: 'x' });
  });

  it('accepts a start with no note (TM-01)', () => {
    expect(validateTimerStart({ clientRecordId: 42, categoryId: 7 }).note).toBeNull();
  });

  it('rejects a start with no category', () => {
    expect(() => validateTimerStart({ clientRecordId: 42 })).toThrow(/categoryId/);
  });
});

describe('validateTimerStop', () => {
  it('accepts an empty body as the normal stop', () => {
    expect(validateTimerStop({})).toEqual({});
    expect(validateTimerStop(undefined)).toEqual({});
  });

  it('accepts a confirmation', () => {
    expect(validateTimerStop({ confirm: true })).toEqual({ confirm: true });
  });

  it('accepts a corrected duration inside the single-entry bound', () => {
    expect(validateTimerStop({ correctedMinutes: 480 })).toEqual({ correctedMinutes: 480 });
  });

  it('rejects a corrected duration of zero or over 24 hours', () => {
    expect(() => validateTimerStop({ correctedMinutes: 0 })).toThrow(ValidationError);
    expect(() => validateTimerStop({ correctedMinutes: 1441 })).toThrow(ValidationError);
  });

  it('rejects confirm and correctedMinutes together — they mean different things', () => {
    expect(() => validateTimerStop({ confirm: true, correctedMinutes: 60 }))
      .toThrow(/not both/);
  });
});

describe('validateOverride', () => {
  it('accepts a value with a reason and trims it', () => {
    expect(validateOverride({ effectiveBillable: false, reason: '  internal rework  ' }))
      .toEqual({ effectiveBillable: false, reason: 'internal rework' });
  });

  it('requires a reason (BL-04)', () => {
    expect(() => validateOverride({ effectiveBillable: false })).toThrow(/reason/);
    expect(() => validateOverride({ effectiveBillable: false, reason: '   ' })).toThrow(/reason/);
  });

  it('rejects a reason over the 500-character column', () => {
    expect(() => validateOverride({ effectiveBillable: true, reason: 'x'.repeat(501) }))
      .toThrow(/500/);
  });

  it('accepts a reason of exactly 500 characters', () => {
    expect(validateOverride({ effectiveBillable: true, reason: 'x'.repeat(500) }).reason)
      .toHaveLength(500);
  });

  it('requires effectiveBillable to be a boolean, not a truthy value', () => {
    expect(() => validateOverride({ effectiveBillable: 'yes', reason: 'r' }))
      .toThrow(/effectiveBillable/);
  });
});

describe('validateClear', () => {
  it('requires a reason for the clear too', () => {
    expect(validateClear({ reason: 'raised in error' })).toEqual({ reason: 'raised in error' });
    expect(() => validateClear({})).toThrow(/reason/);
  });
});

describe('decideTimerStop', () => {
  it('splits a normal stop without asking', () => {
    expect(decideTimerStop(480, {})).toEqual({ verdict: 'split', minutes: null, canConfirm: true });
  });

  it('splits a stop landing exactly on the confirmation threshold', () => {
    expect(decideTimerStop(TIMER_CONFIRM_MINUTES, {}).verdict).toBe('split');
  });

  it('asks for confirmation one minute past the threshold', () => {
    const decision = decideTimerStop(TIMER_CONFIRM_MINUTES + 1, {});
    expect(decision.verdict).toBe('needsConfirm');
    expect(decision.canConfirm).toBe(true);
  });

  it('proceeds once the member confirms', () => {
    expect(decideTimerStop(3720, { confirm: true }).verdict).toBe('confirmed');
  });

  it('refuses to confirm a span the splitter cannot handle', () => {
    const spanMinutes = 32 * 24 * 60;
    expect(decideTimerStop(spanMinutes, {}).verdict).toBe('tooLong');
    expect(decideTimerStop(spanMinutes, {}).canConfirm).toBe(false);
    expect(decideTimerStop(spanMinutes, { confirm: true }).verdict).toBe('tooLong');
  });

  it('accepts a corrected duration whatever the span, including an unsplittable one', () => {
    expect(decideTimerStop(3720, { correctedMinutes: 90 }))
      .toEqual({ verdict: 'corrected', minutes: 90, canConfirm: true });
    expect(decideTimerStop(32 * 24 * 60, { correctedMinutes: 90 }).verdict).toBe('corrected');
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

```bash
pnpm --filter @argos/server test -- entryRules
```

Expected: FAIL — `Failed to resolve import "./entryRules"`.

- [ ] **Step 3: Write the implementation**

Create `apps/server/src/modules/time/services/entryRules.ts`:

```ts
// apps/server/src/modules/time/services/entryRules.ts
import type {
  BillabilityClearInput, BillabilityOverrideInput, EntryCreateInput, EntryUpdateInput,
  TimerStartInput, TimerStopDecision, TimerStopInput,
} from '@argos/types';
import { ValidationError } from './writeErrors';
import { parseLocalDateParam } from '../parseLocalDateParam';
import { MAX_TIMER_MINUTES } from './timer';
import { MAX_AUDIT_REASON_LENGTH } from './audit';

/** `time_entry.note` is TEXT, whose maximum is 65,535 bytes. Checked here so
 *  an over-long note is a 400 naming the field rather than a driver
 *  out-of-range error surfacing as a 500. */
export const MAX_NOTE_LENGTH = 65535;

/** `chk_te_minutes` allows 1..1440, and TE-09 caps a single entry at 24 hours.
 *  Checked in the app layer as well as the constraint so the caller gets a
 *  message naming the rule instead of a constraint violation. */
export const MAX_ENTRY_MINUTES = 1440;

/**
 * The span above which a timer stop asks the member to confirm.
 *
 * Deliberately 24 hours rather than `MAX_TIMER_MINUTES`: the timer left running
 * over a weekend is the case that actually happens, and a prompt that only
 * fired after a month would never see it. Above this the member confirms the
 * split as-is, supplies the real duration, or discards. Above
 * `MAX_TIMER_MINUTES` confirming is refused, because `splitTimerSpan` cannot
 * produce the segments.
 */
export const TIMER_CONFIRM_MINUTES = 1440;

/**
 * The reason cap, taken from `MAX_AUDIT_REASON_LENGTH` rather than redeclared.
 *
 * `time_entry.billability_override_reason` and `time_audit_event.reason` are both
 * VARCHAR(500), and every reason this module validates is written to the audit
 * event whether or not the record also has a column for it. Deriving the bound
 * from the audit constant means the two cannot drift apart.
 */
const MAX_REASON_LENGTH = MAX_AUDIT_REASON_LENGTH;

function asObject(input: unknown, label: string): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new ValidationError(`${label} must be an object`);
  }
  return input as Record<string, unknown>;
}

function requireId(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new ValidationError(`${field} must be a positive integer`);
  }
  return value;
}

/**
 * Minutes as stored: a positive whole number no greater than 24 hours.
 *
 * Zero and negatives are rejected per ME-04, and the fractional check matters
 * because `SMALLINT UNSIGNED` would silently round 90.5 to 91 — a duration the
 * member never entered.
 */
function requireMinutes(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ValidationError('minutes must be a number');
  }
  if (!Number.isInteger(value)) {
    throw new ValidationError('minutes must be a whole number');
  }
  if (value <= 0) {
    throw new ValidationError('minutes must be greater than zero');
  }
  if (value > MAX_ENTRY_MINUTES) {
    throw new ValidationError(`a single entry cannot exceed ${MAX_ENTRY_MINUTES} minutes`);
  }
  return value;
}

/**
 * An optional note as it will be stored.
 *
 * Whitespace-only collapses to null rather than being stored: a note column
 * holding three spaces reads as "there is a note" everywhere downstream, which
 * is worse than an honest absence.
 */
function normaliseNote(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new ValidationError('note must be a string');
  }
  if (value.length > MAX_NOTE_LENGTH) {
    throw new ValidationError(`note exceeds ${MAX_NOTE_LENGTH} characters`);
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function requireReason(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ValidationError('reason is required');
  }
  const trimmed = value.trim();
  if (trimmed.length > MAX_REASON_LENGTH) {
    throw new ValidationError(`reason exceeds ${MAX_REASON_LENGTH} characters`);
  }
  return trimmed;
}

function requireLocalDate(value: unknown, field: string): string {
  const parsed = parseLocalDateParam(value);
  if (parsed === null) {
    throw new ValidationError(`${field} must be a real date as YYYY-MM-DD`);
  }
  return parsed;
}

export function validateEntryCreate(input: unknown): EntryCreateInput {
  const raw = asObject(input, 'entry');
  return {
    localWorkDate: requireLocalDate(raw.localWorkDate, 'localWorkDate'),
    clientRecordId: requireId(raw.clientRecordId, 'clientRecordId'),
    categoryId: requireId(raw.categoryId, 'categoryId'),
    minutes: requireMinutes(raw.minutes),
    note: normaliseNote(raw.note),
  };
}

/** The fields an update may carry. Listed as a constant and checked against the
 *  request's own keys, so a caller who sends `costRateSnapshot` gets a 400
 *  naming it rather than having it silently dropped — an entry's snapshots are
 *  not the caller's to set. */
const UPDATABLE_FIELDS = [
  'localWorkDate', 'clientRecordId', 'categoryId', 'minutes', 'note',
] as const;

export function validateEntryUpdate(input: unknown): EntryUpdateInput {
  const raw = asObject(input, 'patch');

  for (const key of Object.keys(raw)) {
    if (!(UPDATABLE_FIELDS as readonly string[]).includes(key)) {
      throw new ValidationError(`${key} is not an editable field`);
    }
  }

  const patch: EntryUpdateInput = {};
  if (raw.localWorkDate !== undefined) {
    patch.localWorkDate = requireLocalDate(raw.localWorkDate, 'localWorkDate');
  }
  if (raw.clientRecordId !== undefined) {
    patch.clientRecordId = requireId(raw.clientRecordId, 'clientRecordId');
  }
  if (raw.categoryId !== undefined) {
    patch.categoryId = requireId(raw.categoryId, 'categoryId');
  }
  if (raw.minutes !== undefined) {
    patch.minutes = requireMinutes(raw.minutes);
  }
  // `note` is the one field whose explicit null is meaningful — it clears the
  // note — so it is keyed on presence rather than on being non-null.
  if ('note' in raw) {
    patch.note = normaliseNote(raw.note);
  }

  if (Object.keys(patch).length === 0) {
    throw new ValidationError('a patch must change at least one field');
  }
  return patch;
}

export function validateTimerStart(input: unknown): TimerStartInput {
  const raw = asObject(input, 'timer');
  return {
    clientRecordId: requireId(raw.clientRecordId, 'clientRecordId'),
    categoryId: requireId(raw.categoryId, 'categoryId'),
    note: normaliseNote(raw.note),
  };
}

export function validateTimerStop(input: unknown): TimerStopInput {
  // An empty POST body arrives as undefined or {} depending on the client; both
  // mean the ordinary stop.
  if (input === undefined || input === null) return {};
  const raw = asObject(input, 'stop');

  const stop: TimerStopInput = {};
  if (raw.confirm !== undefined) {
    if (typeof raw.confirm !== 'boolean') {
      throw new ValidationError('confirm must be a boolean');
    }
    if (raw.confirm) stop.confirm = true;
  }
  if (raw.correctedMinutes !== undefined) {
    stop.correctedMinutes = requireMinutes(raw.correctedMinutes);
  }
  if (stop.confirm !== undefined && stop.correctedMinutes !== undefined) {
    throw new ValidationError(
      'send confirm or correctedMinutes, not both — one accepts the elapsed span, the other replaces it',
    );
  }
  return stop;
}

export function validateOverride(input: unknown): BillabilityOverrideInput {
  const raw = asObject(input, 'override');
  if (typeof raw.effectiveBillable !== 'boolean') {
    throw new ValidationError('effectiveBillable must be true or false');
  }
  return {
    effectiveBillable: raw.effectiveBillable,
    reason: requireReason(raw.reason),
  };
}

export function validateClear(input: unknown): BillabilityClearInput {
  const raw = asObject(input, 'clear');
  return { reason: requireReason(raw.reason) };
}

/**
 * What to do with a timer stop of `spanMinutes` (BL-nothing; TM-04, TE-09).
 *
 * Order matters. A supplied duration wins over everything, because the member
 * has told us what actually happened and the elapsed span is then irrelevant —
 * including for a span too long to split. After that, an unsplittable span is
 * refused whether or not confirmation was sent, since confirming would ask
 * `splitTimerSpan` for segments it throws on.
 */
export function decideTimerStop(
  spanMinutes: number,
  input: TimerStopInput,
): TimerStopDecision {
  const canConfirm = spanMinutes <= MAX_TIMER_MINUTES;

  if (input.correctedMinutes !== undefined) {
    return { verdict: 'corrected', minutes: input.correctedMinutes, canConfirm };
  }
  if (!canConfirm) {
    return { verdict: 'tooLong', minutes: null, canConfirm };
  }
  if (spanMinutes <= TIMER_CONFIRM_MINUTES) {
    return { verdict: 'split', minutes: null, canConfirm };
  }
  return {
    verdict: input.confirm === true ? 'confirmed' : 'needsConfirm',
    minutes: null,
    canConfirm,
  };
}
```

- [ ] **Step 4: Export `MAX_TIMER_MINUTES` so the import above resolves**

In `apps/server/src/modules/time/services/timer.ts`, change:

```ts
/** A corrupt end timestamp must not turn into an unbounded minute walk. */
const MAX_TIMER_MINUTES = 31 * 24 * 60;
```

to:

```ts
/**
 * A corrupt end timestamp must not turn into an unbounded minute walk.
 *
 * Exported because the timer-stop path must detect an over-long span BEFORE
 * calling `splitTimerSpan` — see `decideTimerStop` in `entryRules.ts`. The
 * alternative, catching the throw below and classifying it by matching its
 * message text, is exactly the fragility `writeErrors.ts` exists to avoid.
 */
export const MAX_TIMER_MINUTES = 31 * 24 * 60;
```

This is the only change to this file.

- [ ] **Step 5: Run the tests and confirm they pass**

```bash
pnpm --filter @argos/server test -- entryRules
pnpm --filter @argos/server test -- timer
```

Expected: entryRules PASS (all cases), timer PASS (unchanged — the export does not alter behaviour).

- [ ] **Step 6: Typecheck**

```bash
pnpm --filter @argos/server typecheck
```

Expected: pass.

- [ ] **Step 7: Commit**

```bash
git add apps/server/src/modules/time/services/entryRules.ts apps/server/src/modules/time/services/entryRules.test.ts apps/server/src/modules/time/services/timer.ts
git commit -m "feat(time): add entry and timer request validation

Rejects unknown fields on a patch rather than dropping them, so a caller
sending a snapshot column gets a 400 naming it instead of a silent no-op.

decideTimerStop asks for confirmation above 24 hours rather than above
MAX_TIMER_MINUTES: a timer forgotten over a weekend is the case that
happens, and a prompt firing only after a month would never see it.

Exports MAX_TIMER_MINUTES from timer.ts so the stop path can check the span
before splitTimerSpan throws, instead of classifying by message text."
```
---

## Task 4: `entryPlan.ts` — the entry rules

The heart of the phase. Everything that decides *what an entry becomes* lives here, so it can be tested without a database.

**Files:**
- Create: `apps/server/src/modules/time/services/entryPlan.ts`
- Test: `apps/server/src/modules/time/services/entryPlan.test.ts`

**Interfaces:**
- Consumes: `EntryPlan`, `EntryPlanInput`, `TimeCategoryType`, `TimeProfileRate` from `@argos/types`; `resolveRateFor` from `./rates`; `deriveBillable` from `./billability`; `checkDailyCap` from `./validation`; `ValidationError` from `./writeErrors`. All four imports are pure — none reaches `config/database`.
- Produces:
  - `export function resolveEntityForCategory(categoryType: TimeCategoryType, requestedClientRecordId: number, internalClientRecordId: number | null): number`
  - `export function planEntry(input: EntryPlanInput): EntryPlan`

- [ ] **Step 1: Write the failing test**

Create `apps/server/src/modules/time/services/entryPlan.test.ts`:

```ts
// apps/server/src/modules/time/services/entryPlan.test.ts
import { describe, it, expect } from 'vitest';
import type { EntryPlanInput, TimeProfileRate } from '@argos/types';
import { resolveEntityForCategory, planEntry } from './entryPlan';
import { ValidationError } from './writeErrors';

const JULY_RATE: TimeProfileRate = {
  id: 1,
  profileId: 5,
  effectiveFrom: '2026-07-01',
  roleName: 'Analyst',
  expectedWeeklyHours: 40,
  costRate: 45,
  billableRate: 120,
};

const AUGUST_RATE: TimeProfileRate = {
  id: 2,
  profileId: 5,
  effectiveFrom: '2026-08-01',
  roleName: 'Senior Analyst',
  expectedWeeklyHours: 40,
  costRate: 52.5,
  billableRate: 150,
};

function input(overrides: Partial<EntryPlanInput> = {}): EntryPlanInput {
  return {
    entryMethod: 'manual',
    localWorkDate: '2026-08-18',
    clientRecordId: 42,
    categoryId: 7,
    categoryType: 'module',
    categoryIsSelectable: true,
    entityDefaultBillable: true,
    rates: [JULY_RATE, AUGUST_RATE],
    existingMinutes: 0,
    minutes: 120,
    ...overrides,
  };
}

describe('resolveEntityForCategory', () => {
  it('leaves a module entry on the entity the member chose', () => {
    expect(resolveEntityForCategory('module', 42, 91)).toBe(42);
  });

  it('moves a leave entry onto the internal entity whatever was sent (decision 12)', () => {
    expect(resolveEntityForCategory('leave', 42, 91)).toBe(91);
  });

  it('leaves a legacy entry alone — it is never created by this path anyway', () => {
    expect(resolveEntityForCategory('legacy', 42, 91)).toBe(42);
  });

  it('refuses a leave entry when no internal entity exists (BA-12 not done)', () => {
    expect(() => resolveEntityForCategory('leave', 42, null)).toThrow(ValidationError);
    expect(() => resolveEntityForCategory('leave', 42, null)).toThrow(/StatBid/);
  });

  it('does not need an internal entity for a non-leave entry', () => {
    expect(resolveEntityForCategory('module', 42, null)).toBe(42);
  });
});

describe('planEntry snapshots', () => {
  it('snapshots the rate effective on the work date, not the newest one', () => {
    const plan = planEntry(input({ localWorkDate: '2026-07-15' }));
    expect(plan.roleSnapshot).toBe('Analyst');
    expect(plan.costRateSnapshot).toBe(45);
    expect(plan.billableRateSnapshot).toBe(120);
  });

  it('snapshots the newer rate for a date on its effective day', () => {
    const plan = planEntry(input({ localWorkDate: '2026-08-01' }));
    expect(plan.roleSnapshot).toBe('Senior Analyst');
    expect(plan.costRateSnapshot).toBe(52.5);
  });

  it('is unaffected by the order the rate rows arrive in', () => {
    const forwards = planEntry(input({ rates: [JULY_RATE, AUGUST_RATE] }));
    const backwards = planEntry(input({ rates: [AUGUST_RATE, JULY_RATE] }));
    expect(backwards).toEqual(forwards);
  });

  it('refuses an entry dated before every rate row rather than defaulting', () => {
    expect(() => planEntry(input({ localWorkDate: '2026-06-30' })))
      .toThrow(/no rate/i);
    expect(() => planEntry(input({ rates: [] }))).toThrow(ValidationError);
  });
});

describe('planEntry billability', () => {
  it('is billable for a module entry against a billable entity (BL-02)', () => {
    const plan = planEntry(input());
    expect(plan.derivedBillable).toBe(true);
    expect(plan.effectiveBillable).toBe(true);
  });

  it('is nonbillable for a module entry against a nonbillable entity', () => {
    const plan = planEntry(input({ entityDefaultBillable: false }));
    expect(plan.derivedBillable).toBe(false);
    expect(plan.effectiveBillable).toBe(false);
  });

  it('is nonbillable for paid leave even against a billable entity (BL-02)', () => {
    const plan = planEntry(input({ categoryType: 'leave', entityDefaultBillable: true }));
    expect(plan.derivedBillable).toBe(false);
    expect(plan.effectiveBillable).toBe(false);
  });

  it('sets effectiveBillable equal to derived — an override never arrives here', () => {
    const plan = planEntry(input({ entityDefaultBillable: false }));
    expect(plan.effectiveBillable).toBe(plan.derivedBillable);
  });
});

describe('planEntry selectability', () => {
  it('refuses a non-selectable category server-side (AC-15)', () => {
    expect(() => planEntry(input({ categoryIsSelectable: false, categoryType: 'legacy' })))
      .toThrow(/cannot be selected/);
  });
});

describe('planEntry daily cap', () => {
  it('permits a manual entry that fits the day', () => {
    const plan = planEntry(input({ existingMinutes: 1000, minutes: 200 }));
    expect(plan.exceedsDailyCap).toBe(false);
    expect(plan.totalMinutesForDate).toBe(1200);
  });

  it('permits a manual entry landing exactly on 24 hours', () => {
    const plan = planEntry(input({ existingMinutes: 1380, minutes: 60 }));
    expect(plan.exceedsDailyCap).toBe(false);
    expect(plan.totalMinutesForDate).toBe(1440);
  });

  it('rejects a manual entry one minute over the cap, naming the overage (TE-09)', () => {
    expect(() => planEntry(input({ existingMinutes: 1380, minutes: 61 })))
      .toThrow(/1 minute/);
  });

  it('saves and flags a timer entry over the cap rather than discarding tracked time', () => {
    const plan = planEntry(input({ entryMethod: 'timer', existingMinutes: 1380, minutes: 120 }));
    expect(plan.exceedsDailyCap).toBe(true);
    expect(plan.totalMinutesForDate).toBe(1500);
  });

  it('treats an imported entry like a timer entry, not like a manual one', () => {
    const plan = planEntry(input({ entryMethod: 'import', existingMinutes: 1380, minutes: 120 }));
    expect(plan.exceedsDailyCap).toBe(true);
  });

  it('carries the coerced entity and minutes through onto the plan', () => {
    const plan = planEntry(input({ clientRecordId: 91, minutes: 45 }));
    expect(plan.clientRecordId).toBe(91);
    expect(plan.minutes).toBe(45);
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

```bash
pnpm --filter @argos/server test -- entryPlan
```

Expected: FAIL — `Failed to resolve import "./entryPlan"`.

- [ ] **Step 3: Write the implementation**

Create `apps/server/src/modules/time/services/entryPlan.ts`:

```ts
// apps/server/src/modules/time/services/entryPlan.ts
import type { EntryPlan, EntryPlanInput, TimeCategoryType } from '@argos/types';
import { resolveRateFor } from './rates';
import { deriveBillable } from './billability';
import { checkDailyCap } from './validation';
import { ValidationError } from './writeErrors';

/**
 * Which entity an entry actually lands on.
 *
 * Selecting a paid-leave category assigns the internal StatBid entity rather
 * than prompting (parent spec §13 decision 12): TE-02 requires an entity on
 * every entry, and leave does not belong to a client. The server does the
 * coercion so the rule holds however the endpoint is reached — the UI locking
 * its dropdown to StatBid is a courtesy, not the enforcement.
 *
 * This is separate from `planEntry` because it has to run FIRST: which
 * `time_entity_config` row the caller reads depends on which entity wins, and
 * `planEntry` receives that config already resolved.
 *
 * A missing internal entity is a `ValidationError` rather than a thrown
 * assertion because it is actionable — BA-12 creates the StatBid client row —
 * and the member deserves to be told that rather than "something went wrong".
 */
export function resolveEntityForCategory(
  categoryType: TimeCategoryType,
  requestedClientRecordId: number,
  internalClientRecordId: number | null,
): number {
  if (categoryType !== 'leave') return requestedClientRecordId;

  if (internalClientRecordId === null) {
    throw new ValidationError(
      'Paid leave is recorded against StatBid, and no StatBid entity is configured yet. '
        + 'An admin must create it before leave can be logged.',
    );
  }
  return internalClientRecordId;
}

/**
 * Everything an entry becomes, decided in one place.
 *
 * Pure: it receives what the caller has already read and locked, so the rules
 * are testable while the transaction that applies them is not. Importing only
 * `rates.ts`, `billability.ts`, `validation.ts` and `writeErrors.ts` keeps
 * `config/database` out of the import graph — `config/env.ts` calls
 * `process.exit(1)` at import time and would kill the vitest run.
 *
 * Week status is deliberately NOT an input. `touchWeek` throws on a
 * payment-locked week before this runs, and the timer-stop path filters locked
 * dates out before planning, so this function can never see one.
 */
export function planEntry(input: EntryPlanInput): EntryPlan {
  // AC-15: enforced here, not only by leaving the option out of the dropdown.
  // `unclassified_legacy` exists for historical reporting and must never be
  // chosen for new time, and an API caller does not go through the dropdown.
  if (!input.categoryIsSelectable) {
    throw new ValidationError('that category cannot be selected for new time');
  }

  // The rate effective for the WORK date, not for today (§13 decision 5), so a
  // backdated entry prices correctly. Null is a hard error: an entry with no
  // resolvable cost rate must not exist, and substituting a default would put a
  // number nobody chose into labor-cost reporting.
  const rate = resolveRateFor(input.rates, input.localWorkDate);
  if (rate === null) {
    throw new ValidationError(
      `no rate is effective on ${input.localWorkDate} for this team member — `
        + 'an admin must add one with an earlier effective date',
    );
  }

  const derivedBillable = deriveBillable(input.categoryType, input.entityDefaultBillable);

  const cap = checkDailyCap(input.existingMinutes, input.minutes);

  // The same breach is handled differently depending on how the time arrived
  // (§13 decision 3). A manual entry is rejected because the member can simply
  // type a different number. A timer stop is saved and flagged, because the
  // elapsed time is real and refusing it would discard tracked work with no
  // recourse. An import follows the timer: the hours already happened.
  if (!cap.withinCap && input.entryMethod === 'manual') {
    const overage = cap.overageMinutes === 1 ? '1 minute' : `${cap.overageMinutes} minutes`;
    throw new ValidationError(
      `this would put ${input.localWorkDate} ${overage} over the 24-hour daily limit`,
    );
  }

  return {
    clientRecordId: input.clientRecordId,
    minutes: input.minutes,
    roleSnapshot: rate.roleName,
    costRateSnapshot: rate.costRate,
    billableRateSnapshot: rate.billableRate,
    derivedBillable,
    // At creation the effective value IS the derived one. An override only ever
    // arrives through its own endpoint, which is what keeps BL-04's "reason
    // required" impossible to bypass by including a flag on a create.
    effectiveBillable: derivedBillable,
    exceedsDailyCap: !cap.withinCap,
    totalMinutesForDate: cap.totalMinutes,
  };
}
```

- [ ] **Step 4: Run the tests and confirm they pass**

```bash
pnpm --filter @argos/server test -- entryPlan
```

Expected: PASS, all cases.

- [ ] **Step 5: Run the whole suite and typecheck**

```bash
pnpm --filter @argos/server test
pnpm --filter @argos/server typecheck
```

Expected: both pass. `resolveRateFor` now has its first caller, so if `rates.test.ts` fails, the regression is in this task.

- [ ] **Step 6: Commit**

```bash
git add apps/server/src/modules/time/services/entryPlan.ts apps/server/src/modules/time/services/entryPlan.test.ts
git commit -m "feat(time): add entryPlan, the pure entry-resolution rules

resolveRateFor finally has a production caller. resolveEntityForCategory is
separate because it must run before the entity config is read — which config
row to read depends on which entity a leave category coerces to.

A manual entry over the daily cap is rejected and a timer entry is saved and
flagged, per spec decision 3: the member can retype a number, but refusing a
timer stop discards tracked time with no recourse."
```

---

## Task 5: The transactional substrate

Four small additions the write paths all need, plus the two cross-reference comments the spec requires. One task because none of them is independently reviewable — they exist only to serve Task 6 onward.

**Files:**
- Create: `apps/server/src/modules/time/services/weekStatus.ts`
- Create: `apps/server/src/modules/time/services/entryRowMappers.ts`
- Modify: `apps/server/src/modules/time/services/profiles.ts` (append)
- Modify: `apps/server/src/modules/time/services/entityConfig.ts` (append)
- Modify: `apps/server/src/modules/time/services/rates.ts` (doc comment)
- Modify: `apps/server/src/modules/time/services/rateSelection.ts` (doc comment)

**Interfaces:**
- Consumes: `decideWeekTouch` (Task 2); `weekStartFor` from `./weeks`; `writeAuditEvent` from `./auditWriter`; `ConflictError`, `NotFoundError`, `isDuplicateKeyError` from `./writeErrors`; `mapProfileRow` from `./rowMappers`; `defaultBillableFor` from `./billability`; `WeekStatusRow`, `TimesheetWeekStatus`, `TimeProfile`, `EntryView`, `TimerView`, `RecentCombo`, `EntryMethod`, `TimeCategoryType` from `@argos/types`.
- Produces:
  - `weekStatus.ts`: `readWeekStatus(connection, profileId, weekStart): Promise<WeekStatusRow>`, `touchWeek(connection, profileId, localWorkDate, actorUserId): Promise<void>`
  - `profiles.ts`: `resolveOwnProfile(connection, userId): Promise<TimeProfile>`
  - `entityConfig.ts`: `resolveInternalEntity(connection): Promise<number | null>`, `resolveEntityBillability(connection, clientRecordId, actorUserId): Promise<boolean>`
  - `entryRowMappers.ts`: `mapEntryRow(row, options): EntryView`, `mapTimerRow(row, elapsedMinutes): TimerView`, `mapRecentComboRow(row): RecentCombo`, `ENTRY_BASE_COLUMNS`, `ENTRY_COST_COLUMNS`, `entryColumnsFor(includeCost)`

- [ ] **Step 1: Create `weekStatus.ts`**

```ts
// apps/server/src/modules/time/services/weekStatus.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { LocalDate, TimesheetWeekStatus, WeekStatusRow } from '@argos/types';
import { weekStartFor } from './weeks';
import { decideWeekTouch } from './weekTouchRules';
import { writeAuditEvent } from './auditWriter';
import { ConflictError } from './writeErrors';

/**
 * A week's status, locked for the rest of the caller's transaction.
 *
 * THE MISSING ROW IS THE POINT. An unsubmitted week has no `timesheet_week`
 * row at all — `'open'` is the absence of one, and the stored ENUM has only the
 * other three values (parent spec §5.1, the design's most error-prone point).
 * So no row here is a legitimate `'open'`, never a `NotFoundError`.
 *
 * `FOR UPDATE` rather than a plain `SELECT`: the caller is about to act on this
 * status, and under REPEATABLE READ a plain read would let a concurrent
 * submission or payment lock land between the read and the act. On a missing
 * row the lock is a gap lock on `uq_tw_profile_week`, which is what stops a
 * concurrent INSERT of the very row we just concluded does not exist.
 *
 * Takes the caller's connection rather than acquiring its own, for the same
 * reason `writeAuditEvent` does: the lock is worth nothing outside the
 * transaction whose write it is protecting.
 */
export async function readWeekStatus(
  connection: PoolConnection,
  profileId: number,
  weekStart: LocalDate,
): Promise<WeekStatusRow> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT id, status FROM timesheet_week
      WHERE profile_id = ? AND week_start_date = ?
        FOR UPDATE`,
    [profileId, weekStart],
  );

  const row = rows[0];
  if (!row) return { id: null, status: 'open' };

  return { id: Number(row.id), status: String(row.status) as TimesheetWeekStatus };
}

/**
 * The single enforcement point for TS-06 and TS-10.
 *
 * Every entry create, edit and delete calls this. It lives in the service layer
 * rather than in a controller so that hitting the API directly cannot bypass it
 * (parent spec §5.2).
 *
 * The three branches are all built now, even though in Phase 2 nothing can
 * submit or lock a week yet, so two of them are correct but unreachable until
 * Phase 3. Writing them now costs a few lines; retrofitting an enforcement
 * point under live writes later does not.
 *
 * `stopTimer` does NOT call this — it needs to report an unwritable week rather
 * than throw on one, so it calls `readWeekStatus` itself, filters, then calls
 * this for each segment it does write. The second read is free: the transaction
 * already holds that row's lock.
 */
export async function touchWeek(
  connection: PoolConnection,
  profileId: number,
  localWorkDate: LocalDate,
  actorUserId: number,
): Promise<void> {
  const weekStart = weekStartFor(localWorkDate);
  const week = await readWeekStatus(connection, profileId, weekStart);

  switch (decideWeekTouch(week.status)) {
    case 'none':
      return;

    case 'reject':
      // A 409, not a 403: the request is well-formed and the caller is
      // permitted, but the week's current state forbids the change. The
      // message is forwarded to the caller verbatim by classifyWriteError
      // because naming the week is the actionable part.
      throw new ConflictError(
        `the week of ${weekStart} is locked for payment and cannot be changed. `
          + 'An admin can reopen it with a reason.',
      );

    case 'flip': {
      if (week.id === null) {
        // Unreachable: 'flip' comes only from a stored status, which requires a
        // row. Asserted rather than assumed because the audit event below needs
        // a real record id and a null would be written as 0.
        throw new Error('a submitted week must have a timesheet_week row');
      }
      await connection.execute(
        `UPDATE timesheet_week SET status = 'resubmission_required' WHERE id = ?`,
        [week.id],
      );
      await writeAuditEvent(connection, {
        actorUserId,
        action: 'week.resubmit',
        recordType: 'timesheet_week',
        recordId: week.id,
        priorValue: { status: week.status, weekStartDate: weekStart },
        newValue: { status: 'resubmission_required', weekStartDate: weekStart },
        // No reason: this is a system consequence of editing the week, not a
        // human decision. The reason column carries why a PERSON chose
        // something — see billability.override, which does populate it.
        reason: null,
      });
      return;
    }
  }
}
```

- [ ] **Step 2: Append `resolveOwnProfile` to `profiles.ts`**

Add the import of `PoolConnection` to the existing type import line, add `TimeProfile` to the `@argos/types` import, add `mapProfileRow` to the `./rowMappers` import, add `ConflictError` from `./writeErrors`, then append:

```ts
/**
 * The caller's own time profile.
 *
 * `profile_id` is never accepted from a request body. Parent spec §7 gives
 * `POST /entries` the bare `access` capability with no `canEditOthersTime`
 * alternative, and TE-01 links every entry to the *authenticated* team member,
 * so the only profile an entry can be created against is the one resolved here.
 * Admin-on-behalf work happens through PATCH and DELETE, where the spec puts it.
 *
 * Both failures are `ConflictError` (409) rather than 403 or 404: the caller is
 * authenticated and permitted, and the state that forbids the write is
 * fixable by an admin — so the message names the fix.
 *
 * Takes the caller's connection so it runs inside their transaction and cannot
 * observe a profile that a concurrent deactivation has since changed.
 */
export async function resolveOwnProfile(
  connection: PoolConnection,
  userId: number,
): Promise<TimeProfile> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT id, user_id, display_name, timezone, is_paid_hourly,
            is_active, tracking_start_date
       FROM time_profile WHERE user_id = ?`,
    [userId],
  );

  const row = rows[0];
  if (!row) {
    throw new ConflictError(
      'You do not have a time profile yet, so time cannot be recorded against you. '
        + 'An admin can create one under Time Tracking > Profiles.',
    );
  }

  const profile = mapProfileRow(row);
  if (!profile.isActive) {
    throw new ConflictError(
      'Your time profile is inactive, so new time cannot be recorded. '
        + 'An admin can reactivate it under Time Tracking > Profiles.',
    );
  }
  return profile;
}
```

- [ ] **Step 3: Append the two entity helpers to `entityConfig.ts`**

Add `PoolConnection` to the `mysql2/promise` type import, add `ConflictError`, `NotFoundError` and `isDuplicateKeyError` from `./writeErrors`, add `writeAuditEvent` from `./auditWriter`, then append:

```ts
/**
 * The internal StatBid entity, or null when none exists.
 *
 * `clients` has no unique key on `entity_type`, so "the StatBid row" has to be
 * resolved rather than assumed. Exactly one row is the only good answer:
 * zero means BA-12 (create the StatBid client) has not been done, and two or
 * more means a second internal entity was added without deciding which one
 * paid leave belongs to. Neither is a silent pick — `resolveEntityForCategory`
 * turns null into a message naming the fix, and ambiguity throws here.
 *
 * Returns null rather than throwing on zero rows so the caller can decide
 * whether it matters: a module entry does not need this at all, and resolving
 * it unconditionally would make every entry pay for a query only leave uses.
 */
export async function resolveInternalEntity(
  connection: PoolConnection,
): Promise<number | null> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT record_id FROM clients WHERE entity_type = 'internal'`,
  );

  if (rows.length === 0) return null;
  if (rows.length > 1) {
    throw new ConflictError(
      `${rows.length} clients are marked as the internal entity, so paid leave cannot be `
        + 'assigned unambiguously. An admin must leave exactly one row with entity_type = internal.',
    );
  }
  return Number(rows[0]!.record_id);
}

/**
 * An entity's default billability, creating the config row if it is missing.
 *
 * `listEntityConfig` above DERIVES a value for a client with no config row so
 * the admin screen can still render it, and warns that the write path must not
 * reuse that fallback. This is the write path's answer: it creates the row, so
 * the value becomes a decision of record rather than a derivation nobody made
 * (§13 decision 28, and decision 2's "no default rule exists").
 *
 * The insert is attributed to the actor and audited under its own action,
 * `entity_config.autocreate`, because `time_entity_config` has no column
 * distinguishing an admin's choice from an entry's side effect — the audit
 * trail is the only place that distinction can live, which is why the Setup
 * screen surfaces these rows as needing review.
 *
 * A concurrent creator's duplicate-key error re-reads instead of failing, so
 * the audit event appears exactly once: only the transaction that really
 * created the row writes it.
 */
export async function resolveEntityBillability(
  connection: PoolConnection,
  clientRecordId: number,
  actorUserId: number,
): Promise<boolean> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT c.entity_type, tec.default_billable
       FROM clients c
       LEFT JOIN time_entity_config tec ON tec.client_record_id = c.record_id
      WHERE c.record_id = ?`,
    [clientRecordId],
  );

  const row = rows[0];
  if (!row) throw new NotFoundError(`no client with record_id ${clientRecordId}`);

  if (row.default_billable !== null) return Boolean(row.default_billable);

  const entityType = String(row.entity_type) as EntityType;
  const derived = defaultBillableFor(entityType);

  try {
    await connection.execute(
      `INSERT INTO time_entity_config (client_record_id, default_billable, updated_by)
       VALUES (?, ?, ?)`,
      [clientRecordId, derived ? 1 : 0, actorUserId],
    );
  } catch (insertError) {
    // fk_tec_client is satisfied — the client row was just read — so the only
    // constraint this INSERT can violate is the primary key, which means
    // another transaction created the row first. Its value wins.
    if (!isDuplicateKeyError(insertError)) throw insertError;

    const [reread] = await connection.execute<RowDataPacket[]>(
      `SELECT default_billable FROM time_entity_config WHERE client_record_id = ?`,
      [clientRecordId],
    );
    const rereadRow = reread[0];
    if (!rereadRow) {
      throw new Error('time_entity_config row vanished after a duplicate-key insert');
    }
    return Boolean(rereadRow.default_billable);
  }

  await writeAuditEvent(connection, {
    actorUserId,
    action: 'entity_config.autocreate',
    recordType: 'time_entity_config',
    recordId: clientRecordId,
    priorValue: null,
    newValue: { clientRecordId, defaultBillable: derived, entityType, source: 'entry-write' },
    reason: null,
  });

  return derived;
}
```

- [ ] **Step 4: Create `entryRowMappers.ts`**

```ts
// apps/server/src/modules/time/services/entryRowMappers.ts
import type { RowDataPacket } from 'mysql2/promise';
import type {
  EntryMethod, EntryView, LocalDate, RecentCombo, TimeCategoryType,
  TimerView, TimesheetWeekStatus,
} from '@argos/types';

/**
 * Mappers for the Phase 2 rows.
 *
 * Kept out of `rowMappers.ts` so Phase 1b's four mappers stay untouched — that
 * file is imported by every read in the module and growing it for a new phase
 * is how a shared file becomes a bottleneck. The DATE formatter is duplicated
 * rather than exported from there because `toLocalDate` is deliberately private
 * to that file's substrate contract; see the SUBSTRATE note below.
 */

/**
 * A DATE column as a LocalDate string.
 *
 * SUBSTRATE: local-midnight Date from the driver, formatted from LOCAL
 * components. mysql2 returns DATE as a JS Date at local midnight because
 * `config/database.ts` sets neither `timezone` nor `dateStrings`, so
 * `toISOString()` would render the UTC instant and shift the calendar day back
 * by one in any positive-UTC-offset zone (commit 2c815e1a).
 *
 * Three sibling formatters exist and are deliberately not merged:
 * `rowMappers.ts` (driver DATE output, same substrate as this one),
 * `weeks.ts` (UTC-anchored Date via toISOString), and `localToday.ts`
 * (`new Date()`). Pick the one matching your input; do not copy whichever is
 * nearest.
 */
function toLocalDate(value: unknown): LocalDate {
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  const asString = String(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asString)) {
    throw new Error(`Expected a DATE column formatted YYYY-MM-DD, received: ${asString}`);
  }
  return asString;
}

/** A DECIMAL column as a number. mysql2 returns these as strings. */
function toNumber(value: unknown): number {
  return typeof value === 'number' ? value : Number(value);
}

/**
 * A money amount rounded to cents.
 *
 * Computed from raw minutes rather than through `toDecimalHours`, which rounds
 * to two decimal places first: 40 minutes becomes 0.67 hours, and 0.67 * 45
 * is 30.15 where the honest figure is 30.00. Rounding once, at the end, is the
 * difference between a cent of drift per entry and none.
 */
function money(minutes: number, rate: number): number {
  return Math.round((minutes / 60) * rate * 100) / 100;
}

/** The columns every caller of an entry read gets. */
export const ENTRY_BASE_COLUMNS = [
  'te.id', 'te.profile_id', 'tp.display_name AS profile_display_name',
  'te.local_work_date', 'te.client_record_id', 'c.name AS client_name',
  'te.category_id', 'tc.display_name AS category_display_name',
  'tc.category_type', 'te.minutes', 'te.note', 'te.entry_method',
  'te.role_snapshot', 'te.derived_billable', 'te.effective_billable',
  'te.billability_override_at',
] as const;

/**
 * The columns that require `canViewCost` (EX-03).
 *
 * `billability_override_reason` is in here rather than with the base columns
 * because `capabilities.ts` classifies it as a cost column — the reason text
 * frequently explains a billing decision. `EntryView.isOverridden` is derived
 * from `billability_override_at`, which IS a base column, so an unauthorised
 * caller can still see THAT an override exists without reading why.
 */
export const ENTRY_COST_COLUMNS = [
  'te.cost_rate_snapshot', 'te.billable_rate_snapshot', 'te.billability_override_reason',
] as const;

/**
 * The column list for one caller.
 *
 * Assembled from two module-level constants and a boolean — no request value
 * reaches the SQL string, so this is not interpolation. Choosing the columns
 * BEFORE any row is read is what parent spec §2.2 means by enforcement by
 * omission: an unauthorised response cannot carry a cost key even by accident,
 * including on the caller's own entries (Requirements §4.2 restricts cost from
 * all team members, not just from other people's rows).
 */
export function entryColumnsFor(includeCost: boolean): string[] {
  return includeCost
    ? [...ENTRY_BASE_COLUMNS, ...ENTRY_COST_COLUMNS]
    : [...ENTRY_BASE_COLUMNS];
}

/** A single entry longer than this is flagged for review (TE-10). Mirrors
 *  LONG_ENTRY_MINUTES in validation.ts, imported rather than restated. */
import { isLongEntry } from './validation';

export function mapEntryRow(
  row: RowDataPacket,
  options: { includeCost: boolean; canEdit: boolean; weekStatus: TimesheetWeekStatus },
): EntryView {
  const minutes = Number(row.minutes);

  const view: EntryView = {
    id: Number(row.id),
    profileId: Number(row.profile_id),
    profileDisplayName: String(row.profile_display_name),
    localWorkDate: toLocalDate(row.local_work_date),
    clientRecordId: Number(row.client_record_id),
    clientName: row.client_name === null ? null : String(row.client_name),
    categoryId: Number(row.category_id),
    categoryDisplayName: String(row.category_display_name),
    categoryType: String(row.category_type) as TimeCategoryType,
    minutes,
    note: row.note === null ? null : String(row.note),
    entryMethod: String(row.entry_method) as EntryMethod,
    roleSnapshot: String(row.role_snapshot),
    derivedBillable: Boolean(row.derived_billable),
    effectiveBillable: Boolean(row.effective_billable),
    isOverridden: row.billability_override_at !== null,
    weekStatus: options.weekStatus,
    canEdit: options.canEdit,
    isLongEntry: isLongEntry(minutes),
  };

  if (options.includeCost) {
    if (row.cost_rate_snapshot === undefined || row.billable_rate_snapshot === undefined) {
      // toNumber(undefined) is NaN, which serialises to null — silently wrong
      // rather than loudly wrong. This can only happen if includeCost disagrees
      // with the columns actually selected, so it is a caller bug, not a data
      // gap. Same guard, same reason, as mapRateViewRow.
      throw new Error(
        'mapEntryRow: includeCost is true but the row has no cost columns '
          + '— the flag disagrees with entryColumnsFor',
      );
    }
    const costRate = toNumber(row.cost_rate_snapshot);
    const billableRate = toNumber(row.billable_rate_snapshot);
    view.costRateSnapshot = costRate;
    view.billableRateSnapshot = billableRate;
    view.laborCost = money(minutes, costRate);
    // Only billable time contributes a billable amount; a nonbillable entry's
    // rate snapshot is still recorded but the amount it would imply was never
    // billable, and reporting it as one would inflate every total.
    view.billableAmount = view.effectiveBillable ? money(minutes, billableRate) : 0;
    view.billabilityOverrideReason = row.billability_override_reason === null
      ? null
      : String(row.billability_override_reason);
  }

  return view;
}

/**
 * The running timer.
 *
 * `startedAtUtc` arrives already formatted as an ISO string with an explicit
 * `Z` by `DATE_FORMAT` in SQL, NOT parsed by the driver — mysql2 reads a
 * DATETIME as if it were local time, which would misreport the start by the
 * server's UTC offset and, worse, put a midnight split on the wrong day.
 * `elapsedMinutes` is computed by the caller from the database clock for the
 * same reason.
 */
export function mapTimerRow(row: RowDataPacket, elapsedMinutes: number): TimerView {
  return {
    profileId: Number(row.profile_id),
    clientRecordId: Number(row.client_record_id),
    clientName: row.client_name === null ? null : String(row.client_name),
    categoryId: Number(row.category_id),
    categoryDisplayName: String(row.category_display_name),
    note: row.note === null ? null : String(row.note),
    startedAtUtc: String(row.started_at_iso),
    elapsedMinutes,
  };
}

export function mapRecentComboRow(row: RowDataPacket): RecentCombo {
  return {
    clientRecordId: Number(row.client_record_id),
    clientName: row.client_name === null ? null : String(row.client_name),
    categoryId: Number(row.category_id),
    categoryDisplayName: String(row.category_display_name),
    useCount: Number(row.use_count),
  };
}
```

Move the `import { isLongEntry } from './validation';` line up with the other imports at the top of the file — it is shown inline above only to keep its comment beside it.

- [ ] **Step 5: Add the two cross-reference comments the spec requires**

In `apps/server/src/modules/time/services/rates.ts`, extend `resolveRateFor`'s doc comment with a final paragraph:

```ts
 * THE RULE HAS A SECOND EXPRESSION. `pickLatestRateRow` in
 * `services/rateSelection.ts` applies the same "greatest effective date at or
 * before" rule to raw rows, because the cost-omitted profiles view cannot
 * satisfy this function's required `costRate`/`billableRate`. This function is
 * the owner for the ENTRY WRITE PATH (`entryPlan.ts`, via the FOR UPDATE read
 * in `entryWrites.ts`); that one is the owner for the profiles read. If the
 * rule ever changes, BOTH must change together.
```

In `apps/server/src/modules/time/services/rateSelection.ts`, replace the sentence "Pure and importing nothing that reaches `config/database`…" paragraph's preceding line about the second expression with:

```ts
 * This is a second, deliberate expression of the same "latest effective date"
 * rule `resolveRateFor` (services/rates.ts) applies to `TimeProfileRate[]`.
 * That function's signature requires `costRate`/`billableRate`, which a
 * cost-omitted view cannot supply, so `listProfiles` cannot call it directly.
 * As of Phase 2 `resolveRateFor` is the owner for the entry write path, where
 * it resolves the snapshot under a `FOR UPDATE` lock on the candidate rows.
 * If the rule ever changes, both expressions must change together.
```

- [ ] **Step 6: Typecheck and build**

```bash
pnpm --filter @argos/server typecheck
pnpm --filter @argos/server build
pnpm --filter @argos/server test
```

Expected: all three pass. Nothing calls the new functions yet, so a failure is a signature or import error in this task.

- [ ] **Step 7: Commit**

```bash
git add apps/server/src/modules/time/services/weekStatus.ts apps/server/src/modules/time/services/entryRowMappers.ts apps/server/src/modules/time/services/profiles.ts apps/server/src/modules/time/services/entityConfig.ts apps/server/src/modules/time/services/rates.ts apps/server/src/modules/time/services/rateSelection.ts
git commit -m "feat(time): add the transactional substrate for entry writes

touchWeek is the single enforcement point for TS-06 and TS-10 and lives in
the service layer, so hitting the API directly cannot bypass it. All three
branches ship now; two are unreachable until Phase 3 can submit a week.

readWeekStatus coalesces a missing row to 'open' — an unsubmitted week has
no timesheet_week row, and treating that as not-found is the single most
likely error in this design.

resolveEntityBillability creates the config row an entry needs rather than
deriving a value nobody chose, audited under its own action because the
table cannot record that an entry rather than an admin set it.

Cross-references resolveRateFor and pickLatestRateRow in both directions."
```
---

## Task 6: `entryReads.ts` — the daily log and recent combinations

Comes before the writes because every write reads its result back through `readEntryViewById` to build both its response and its audit payload.

**Files:**
- Create: `apps/server/src/modules/time/services/entryReads.ts`

**Interfaces:**
- Consumes: `argosPool` from `../../../config/database`; `entryColumnsFor`, `mapEntryRow`, `mapRecentComboRow` from `./entryRowMappers`; `NotFoundError` from `./writeErrors`; `DayEntriesView`, `EntryView`, `LocalDate`, `RecentCombo`, `TimesheetWeekStatus` from `@argos/types`.
- Produces:
  - `readDay(profileId, localWorkDate, options): Promise<DayEntriesView>` where `options` is `{ includeCost: boolean; canEditOthers: boolean; ownProfileId: number }`
  - `listRecentCombos(profileId, asOf): Promise<RecentCombo[]>`
  - `readEntryViewById(connection, entryId, options): Promise<EntryView>` where `options` is `{ includeCost: boolean; canEditOthers: boolean; ownProfileId: number }`
  - `readEntryOwner(connection, entryId): Promise<{ profileId: number; localWorkDate: LocalDate }>`

- [ ] **Step 1: Create the file**

```ts
// apps/server/src/modules/time/services/entryReads.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type {
  DayEntriesView, EntryView, LocalDate, RecentCombo, TimesheetWeekStatus,
} from '@argos/types';
import { argosPool } from '../../../config/database';
import { entryColumnsFor, mapEntryRow, mapRecentComboRow } from './entryRowMappers';
import { NotFoundError } from './writeErrors';

/** How many pinned recent combinations the entry form shows (TE-07, spec §4.1). */
const RECENT_COMBO_LIMIT = 8;

/** How far back the recent-combination query looks (TE-07). */
const RECENT_COMBO_DAYS = 30;

/**
 * The FROM and JOIN clauses every entry read shares.
 *
 * `clients` and `time_category` are INNER joins because `fk_te_client` and
 * `fk_te_category` guarantee the rows exist; `time_profile` likewise via
 * `fk_te_profile`.
 *
 * `timesheet_week` is a LEFT JOIN and its status is coalesced to `'open'`,
 * and this is THE most important line in the module to get right. An
 * unsubmitted week has NO `timesheet_week` row — Open is the absence of one,
 * and the stored ENUM has only the other three values (parent spec §5.1). An
 * inner join here would silently hide every entry in an unsubmitted week,
 * which is very nearly all of them, and the screen would render an empty day
 * with no error to explain it.
 *
 * The join condition derives the Monday from `local_work_date` rather than
 * reading a stored column, because `time_entry` deliberately has none: the
 * date is already local, so `WEEKDAY` arithmetic needs no timezone conversion
 * and cannot go stale if a member's timezone is later corrected (§13
 * decision 14).
 */
const ENTRY_FROM = `
    FROM time_entry te
    JOIN time_profile tp ON tp.id = te.profile_id
    JOIN time_category tc ON tc.id = te.category_id
    JOIN clients c ON c.record_id = te.client_record_id
    LEFT JOIN timesheet_week tw
           ON tw.profile_id = te.profile_id
          AND tw.week_start_date = DATE_SUB(te.local_work_date,
                                            INTERVAL WEEKDAY(te.local_work_date) DAY)`;

interface ViewOptions {
  includeCost: boolean;
  canEditOthers: boolean;
  /** The caller's own profile id, for the ownership half of `canEdit`. */
  ownProfileId: number;
}

/**
 * Whether this caller may change this row.
 *
 * Two independent conditions, both required: the row is theirs or they hold
 * `canEditOthersTime` (TE-08), AND the week is not locked for payment (TS-10).
 * A payment-locked week is unwritable by everyone including an admin — the
 * reopen path in Phase 3 is how an admin gets access, not this flag.
 */
function canEditRow(
  rowProfileId: number,
  weekStatus: TimesheetWeekStatus,
  options: ViewOptions,
): boolean {
  const isOwn = rowProfileId === options.ownProfileId;
  if (!isOwn && !options.canEditOthers) return false;
  return weekStatus !== 'payment_locked';
}

function mapRow(row: RowDataPacket, options: ViewOptions): EntryView {
  const weekStatus = String(row.week_status) as TimesheetWeekStatus;
  return mapEntryRow(row, {
    includeCost: options.includeCost,
    canEdit: canEditRow(Number(row.profile_id), weekStatus, options),
    weekStatus,
  });
}

/**
 * One member's entries for one local date, with the day's total.
 *
 * The ORDER BY is `created_at` then `id`: entries appear in the order they were
 * logged, and `id` breaks the tie for two entries created inside the same
 * second so the list order is stable across reloads.
 */
export async function readDay(
  profileId: number,
  localWorkDate: LocalDate,
  options: ViewOptions,
): Promise<DayEntriesView> {
  const columns = entryColumnsFor(options.includeCost);

  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT ${columns.join(', ')}, COALESCE(tw.status, 'open') AS week_status
         ${ENTRY_FROM}
        WHERE te.profile_id = ? AND te.local_work_date = ?
        ORDER BY te.created_at, te.id`,
      [profileId, localWorkDate],
    );

    const entries = rows.map((row) => mapRow(row, options));
    const totalMinutes = entries.reduce((sum, entry) => sum + entry.minutes, 0);

    return {
      profileId,
      localWorkDate,
      entries,
      totalMinutes,
      // Derived here rather than stored (§13 decision 26). Only a timer stop can
      // produce a day over the cap — a manual entry is rejected — so this is
      // the flag TE-10 asks for, with nothing to go stale when an entry is
      // later edited.
      exceedsDailyCap: totalMinutes > 24 * 60,
    };
  } finally {
    connection.release();
  }
}

/**
 * One entry as a view, on the caller's connection.
 *
 * Used by every write to build both its response and its audit `newValue`, so
 * the shape a caller sees and the shape the trail records cannot drift apart.
 */
export async function readEntryViewById(
  connection: PoolConnection,
  entryId: number,
  options: ViewOptions,
): Promise<EntryView> {
  const columns = entryColumnsFor(options.includeCost);

  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT ${columns.join(', ')}, COALESCE(tw.status, 'open') AS week_status
       ${ENTRY_FROM}
      WHERE te.id = ?`,
    [entryId],
  );

  const row = rows[0];
  if (!row) throw new NotFoundError(`no time entry with id ${entryId}`);
  return mapRow(row, options);
}

/**
 * Who owns an entry and which date it is on, with the row locked.
 *
 * The first thing every update, delete and override does: authorisation needs
 * the owner, and `touchWeek` needs the date. `FOR UPDATE` here is what makes the
 * audited prior value actually the state the write replaces — a plain SELECT
 * under REPEATABLE READ leaves a window for a concurrent edit to land between
 * this read and the write.
 */
export async function readEntryOwner(
  connection: PoolConnection,
  entryId: number,
): Promise<{ profileId: number; localWorkDate: LocalDate }> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT profile_id, local_work_date FROM time_entry WHERE id = ? FOR UPDATE`,
    [entryId],
  );

  const row = rows[0];
  if (!row) throw new NotFoundError(`no time entry with id ${entryId}`);

  const rawDate = row.local_work_date;
  const localWorkDate = rawDate instanceof Date
    ? `${rawDate.getFullYear()}-${String(rawDate.getMonth() + 1).padStart(2, '0')}-${String(rawDate.getDate()).padStart(2, '0')}`
    : String(rawDate);

  return { profileId: Number(row.profile_id), localWorkDate };
}

/**
 * The member's most-used client-and-category pairs (TE-07).
 *
 * Derived on every request from the last 30 days, with nothing stored — §13
 * decision 9 rejected a stored preference. `asOf` is the member's local today,
 * passed in rather than taken from the server clock, so the window means the
 * same thing as the dates on the entries it counts.
 *
 * `is_selectable = 1` filters out categories that cannot be chosen for new time
 * (AC-15). Without it, a member whose imported history is full of
 * `unclassified_legacy` would be offered it as a shortcut.
 *
 * The LIMIT is a module constant, not a request value, so writing it into the
 * string is not interpolation of caller input.
 */
export async function listRecentCombos(
  profileId: number,
  asOf: LocalDate,
): Promise<RecentCombo[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT te.client_record_id,
              c.name AS client_name,
              te.category_id,
              tc.display_name AS category_display_name,
              COUNT(*) AS use_count
         FROM time_entry te
         JOIN clients c ON c.record_id = te.client_record_id
         JOIN time_category tc ON tc.id = te.category_id
        WHERE te.profile_id = ?
          AND te.local_work_date >= DATE_SUB(?, INTERVAL ${RECENT_COMBO_DAYS} DAY)
          AND tc.is_selectable = 1
        GROUP BY te.client_record_id, c.name, te.category_id, tc.display_name
        ORDER BY use_count DESC, tc.display_name
        LIMIT ${RECENT_COMBO_LIMIT}`,
      [profileId, asOf],
    );

    return rows.map(mapRecentComboRow);
  } finally {
    connection.release();
  }
}
```

- [ ] **Step 2: Typecheck and build**

```bash
pnpm --filter @argos/server typecheck
pnpm --filter @argos/server build
```

Expected: both pass.

- [ ] **Step 3: Commit**

```bash
git add apps/server/src/modules/time/services/entryReads.ts
git commit -m "feat(time): add the daily-log and recent-combination reads

The timesheet_week join is LEFT with status coalesced to 'open'. An
unsubmitted week has no row, so an inner join would silently hide nearly
every entry and render an empty day with no error.

Cost columns are chosen before any row is read, so an unauthorised response
cannot carry a cost key even on the caller's own entries.

Recent combinations filter is_selectable = 1, so a member with imported
unclassified_legacy history is never offered it as a shortcut."
```

---

## Task 7: `entryWrites.ts` — `createEntry`

**Files:**
- Create: `apps/server/src/modules/time/services/entryWrites.ts`

**Interfaces:**
- Consumes: everything from Tasks 4–6.
- Produces:
  - `export interface EntryWriteParams` — the internal shape shared by create and timer-stop
  - `export async function planAndInsertEntry(connection, profile, params, actorUserId): Promise<number>` (returns the new entry id) — **imported by `timerWrites.ts` in Task 10**
  - `export async function createEntry(input, actorUserId, capabilities): Promise<EntryView>`

- [ ] **Step 1: Create the file**

```ts
// apps/server/src/modules/time/services/entryWrites.ts
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type {
  EntryCreateInput, EntryMethod, EntryView, LocalDate, TimeCapabilities,
  TimeCategoryType, TimeProfile,
} from '@argos/types';
import { argosPool } from '../../../config/database';
import { writeAuditEvent } from './auditWriter';
import { mapRateRow } from './rowMappers';
import { planEntry, resolveEntityForCategory } from './entryPlan';
import { resolveEntityBillability, resolveInternalEntity } from './entityConfig';
import { resolveOwnProfile } from './profiles';
import { touchWeek } from './weekStatus';
import { readEntryViewById } from './entryReads';
import { NotFoundError } from './writeErrors';
import { rollbackAndRethrow } from './transactions';

/**
 * One entry's worth of input, before any resolution.
 *
 * `clientRecordId` is what the CALLER asked for — a leave category may move it
 * (see `resolveEntityForCategory`). `excludeEntryId` is set only by an update,
 * so the entry being edited is not counted twice against the daily cap.
 *
 * `startedAtUtc`/`endedAtUtc` are MySQL DATETIME strings ('YYYY-MM-DD HH:MM:SS')
 * already in UTC, set only by the timer path.
 */
export interface EntryWriteParams {
  entryMethod: EntryMethod;
  localWorkDate: LocalDate;
  clientRecordId: number;
  categoryId: number;
  minutes: number;
  note: string | null;
  startedAtUtc?: string | null;
  endedAtUtc?: string | null;
  excludeEntryId?: number;
}

/** The rate columns the entry write path snapshots from. */
const RATE_SNAPSHOT_COLUMNS =
  'id, profile_id, effective_from, role_name, expected_weekly_hours, cost_rate, billable_rate';

/**
 * Resolve everything an entry needs, taking locks in the module's fixed order.
 *
 * THE LOCK ORDER IS `time_entity_config` -> `timesheet_week` ->
 * `time_profile_rate` -> `time_entry` (date range), and every path in Phase 2
 * follows it. Two paths acquiring the same locks in different orders is the
 * whole mechanism of a deadlock, so the order lives here in one comment and
 * nowhere else decides it.
 */
async function resolveEntryPlan(
  connection: PoolConnection,
  profile: TimeProfile,
  params: EntryWriteParams,
  actorUserId: number,
) {
  // --- Non-locking reads first -------------------------------------------
  const [categoryRows] = await connection.execute<RowDataPacket[]>(
    `SELECT id, category_type, is_selectable FROM time_category WHERE id = ?`,
    [params.categoryId],
  );
  const categoryRow = categoryRows[0];
  if (!categoryRow) throw new NotFoundError(`no category with id ${params.categoryId}`);
  const categoryType = String(categoryRow.category_type) as TimeCategoryType;

  // Resolved only for a leave category, so a module entry does not pay for a
  // query it cannot use.
  const internalClientRecordId = categoryType === 'leave'
    ? await resolveInternalEntity(connection)
    : null;
  const clientRecordId = resolveEntityForCategory(
    categoryType, params.clientRecordId, internalClientRecordId,
  );

  // --- Lock order step 1: time_entity_config ------------------------------
  // May INSERT the row and write an entity_config.autocreate event.
  const entityDefaultBillable = await resolveEntityBillability(
    connection, clientRecordId, actorUserId,
  );

  // --- Lock order step 2: timesheet_week ----------------------------------
  // Rejects a payment-locked week (TS-10) and flips a submitted one (TS-06).
  // Runs before the rate and cap reads so a locked week costs the least work.
  await touchWeek(connection, profile.id, params.localWorkDate, actorUserId);

  // --- Lock order step 3: time_profile_rate -------------------------------
  // FOR UPDATE on the whole CANDIDATE SET, which is what discharges the
  // obligation stated in deleteRate's doc comment: without a matching lock
  // taken here, that delete's lock is worthless, because MySQL row locks block
  // only conflicting lockers — not an unlocked SELECT, and not an INSERT into
  // time_entry. Locking the set rather than one pre-chosen row also means a row
  // that vanished before this read simply is not in it, so the resolution
  // re-runs over what actually exists rather than snapshotting a stale rate.
  const [rateRows] = await connection.execute<RowDataPacket[]>(
    `SELECT ${RATE_SNAPSHOT_COLUMNS}
       FROM time_profile_rate
      WHERE profile_id = ? AND effective_from <= ?
        FOR UPDATE`,
    [profile.id, params.localWorkDate],
  );

  // --- Lock order step 4: time_entry, this member's rows for this date ----
  // The ROWS are selected rather than SUM(minutes), deliberately. A locking read
  // on `(profile_id, local_work_date)` takes next-key locks over that range of
  // idx_te_profile_date, and the GAP lock is the only thing that stops a
  // concurrent INSERT for the same date. An aggregate would lock the rows that
  // exist and let a new one land beside them, and both transactions would pass
  // the cap check.
  const [dayRows] = await connection.execute<RowDataPacket[]>(
    `SELECT id, minutes FROM time_entry
      WHERE profile_id = ? AND local_work_date = ?
        FOR UPDATE`,
    [profile.id, params.localWorkDate],
  );

  const existingMinutes = dayRows
    .filter((row) => Number(row.id) !== params.excludeEntryId)
    .reduce((sum, row) => sum + Number(row.minutes), 0);

  return planEntry({
    entryMethod: params.entryMethod,
    localWorkDate: params.localWorkDate,
    clientRecordId,
    categoryId: params.categoryId,
    categoryType,
    categoryIsSelectable: Boolean(categoryRow.is_selectable),
    entityDefaultBillable,
    rates: rateRows.map(mapRateRow),
    existingMinutes,
    minutes: params.minutes,
  });
}

/**
 * Plan and insert one entry on an open transaction, returning its id.
 *
 * Exported because the timer stop calls it once per midnight-split segment
 * (TM-06) — the parent spec's §4.2 "one write path" requirement means manual
 * entry and timer stop must not have separate validation and snapshot
 * resolution, and this is that single path.
 *
 * `effective_billable` is set from the plan, which always equals
 * `derived_billable` here. An override can only arrive through its own
 * endpoint, which is what makes BL-04's mandatory reason impossible to bypass
 * by smuggling a flag onto a create.
 */
export async function planAndInsertEntry(
  connection: PoolConnection,
  profile: TimeProfile,
  params: EntryWriteParams,
  actorUserId: number,
): Promise<number> {
  const plan = await resolveEntryPlan(connection, profile, params, actorUserId);

  const [result] = await connection.execute<ResultSetHeader>(
    `INSERT INTO time_entry
       (profile_id, client_record_id, category_id, local_work_date, minutes, note,
        entry_method, role_snapshot, cost_rate_snapshot, billable_rate_snapshot,
        derived_billable, effective_billable, started_at_utc, ended_at_utc,
        source_system, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'argos', ?)`,
    [
      profile.id,
      plan.clientRecordId,
      params.categoryId,
      params.localWorkDate,
      plan.minutes,
      params.note,
      params.entryMethod,
      plan.roleSnapshot,
      plan.costRateSnapshot,
      plan.billableRateSnapshot,
      plan.derivedBillable ? 1 : 0,
      plan.effectiveBillable ? 1 : 0,
      params.startedAtUtc ?? null,
      params.endedAtUtc ?? null,
      actorUserId,
    ],
  );

  if (plan.exceedsDailyCap) {
    // Saved and flagged rather than rejected, because the elapsed time is real
    // (§13 decision 3). The flag itself is derived at read time from the day's
    // total, so nothing is stored here — this line only makes the breach
    // visible in the server log at the moment it happens.
    console.warn(
      `[time] entry ${result.insertId} puts profile ${profile.id} at `
        + `${plan.totalMinutesForDate} minutes on ${params.localWorkDate}, over the 24-hour cap`,
    );
  }

  return result.insertId;
}

/**
 * Create one entry from the daily log (AC-1).
 *
 * The profile is resolved server-side and the caller's `profile_id` is never
 * read from the body — TE-01 links every entry to the authenticated member, and
 * parent spec §7 gives this endpoint no `canEditOthersTime` alternative.
 */
export async function createEntry(
  input: EntryCreateInput,
  actorUserId: number,
  capabilities: TimeCapabilities,
): Promise<EntryView> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const profile = await resolveOwnProfile(connection, actorUserId);

    const entryId = await planAndInsertEntry(connection, profile, {
      entryMethod: 'manual',
      localWorkDate: input.localWorkDate,
      clientRecordId: input.clientRecordId,
      categoryId: input.categoryId,
      minutes: input.minutes,
      note: input.note,
    }, actorUserId);

    // Read back through the same view the daily log uses, so the response and
    // the audit payload are the same shape a reader will later see.
    const created = await readEntryViewById(connection, entryId, {
      includeCost: capabilities.canViewCost,
      canEditOthers: capabilities.canEditOthersTime,
      ownProfileId: profile.id,
    });

    // The audit payload is read with cost included regardless of what the
    // CALLER may see: the trail is the record of what happened, and omitting
    // the snapshotted rates from it because this particular actor lacks
    // canViewCost would make the event useless for the audit it exists for.
    const forAudit = capabilities.canViewCost
      ? created
      : await readEntryViewById(connection, entryId, {
        includeCost: true,
        canEditOthers: capabilities.canEditOthersTime,
        ownProfileId: profile.id,
      });

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'entry.create',
      recordType: 'time_entry',
      recordId: entryId,
      priorValue: null,
      newValue: forAudit as unknown as Record<string, unknown>,
      reason: null,
    });

    await connection.commit();
    return created;
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}
```

- [ ] **Step 2: Typecheck and build**

```bash
pnpm --filter @argos/server typecheck
pnpm --filter @argos/server build
pnpm --filter @argos/server test
```

Expected: all pass.

- [ ] **Step 3: Commit**

```bash
git add apps/server/src/modules/time/services/entryWrites.ts
git commit -m "feat(time): add createEntry, the single entry write path

Locks in one fixed order across every path — entity config, week, rate,
entry date range — because two paths taking the same locks in different
orders is the whole mechanism of a deadlock.

The rate read is FOR UPDATE over the candidate set, which is the matching
lock deleteRate's doc comment requires: without it that delete's lock blocks
nothing and a costed entry can outlive the rate it snapshotted.

The daily-cap read selects rows rather than SUM(minutes) on purpose. The gap
lock on idx_te_profile_date is the only thing stopping a concurrent insert
for the same date; an aggregate would let both transactions pass."
```

---

## Task 8: `updateEntry` and `deleteEntry`

**Files:**
- Modify: `apps/server/src/modules/time/services/entryWrites.ts` (append)

**Interfaces:**
- Consumes: Task 7's `resolveEntryPlan` (make it visible to these functions — it is already module-private, which is enough), `readEntryOwner`, `readEntryViewById`, `touchWeek`, `weekStartFor`.
- Produces:
  - `export async function updateEntry(entryId, patch, actorUserId, capabilities): Promise<EntryView>`
  - `export async function deleteEntry(entryId, actorUserId, capabilities): Promise<void>`

- [ ] **Step 1: Add the imports these need**

Add to the existing import block in `entryWrites.ts`:

```ts
import type { EntryUpdateInput } from '@argos/types';
import { weekStartFor } from './weeks';
import { readEntryOwner } from './entryReads';
import { ValidationError } from './writeErrors';
```

- [ ] **Step 2: Append the authorisation helper and both functions**

```ts
/**
 * Who may change an entry (TE-08).
 *
 * A member may edit or delete their own; an admin holding
 * `canEditOthersTime` may edit anyone's. Returns nothing and throws, so a
 * caller cannot accidentally use the result as a boolean and invert it.
 *
 * A `NotFoundError` rather than a 403 for someone else's entry would leak
 * less, but every team member can already READ all time (TE-03, AC-6), so the
 * entry's existence is not a secret and naming the real reason is more useful.
 */
function assertMayEditEntry(
  entryProfileId: number,
  ownProfileId: number,
  capabilities: TimeCapabilities,
): void {
  if (entryProfileId === ownProfileId) return;
  if (capabilities.canEditOthersTime) return;
  throw new ValidationError("you may only change your own time entries");
}

/**
 * Edit one entry (TE-08).
 *
 * Three things happen here that a naive update would get wrong.
 *
 * 1. BOTH weeks are touched when the date moves. Either could be payment-locked
 *    and both change, so skipping the old one would let time leave a locked week.
 *    They are touched in date order, matching the module's rule that a path
 *    holding two locks of the same kind takes them in a deterministic order.
 *
 * 2. Billability is ALWAYS re-derived, because it derives from the client and
 *    category rather than from the rate table — parent spec §4.6's snapshot
 *    freeze does not cover it. Moving an entry from a billable client to
 *    StatBid must change it.
 *
 * 3. The rate re-resolves ONLY when the date changes (amendment A in the Phase 2
 *    design). §4.6 says edits never re-resolve snapshots and §13 decision 5 says
 *    the rate is the one effective for `local_work_date`; those agree until the
 *    date moves, and the amendment resolves it in favour of the snapshot always
 *    matching the date it sits on.
 *
 * An existing override is cleared when the client or category changed (§13
 * decision 32): the override was a judgment about a combination this entry no
 * longer has, and a surviving reason would describe an entity that is not there.
 */
export async function updateEntry(
  entryId: number,
  patch: EntryUpdateInput,
  actorUserId: number,
  capabilities: TimeCapabilities,
): Promise<EntryView> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const profile = await resolveOwnProfile(connection, actorUserId);
    const owner = await readEntryOwner(connection, entryId);
    assertMayEditEntry(owner.profileId, profile.id, capabilities);

    const priorView = await readEntryViewById(connection, entryId, {
      includeCost: true,
      canEditOthers: capabilities.canEditOthersTime,
      ownProfileId: profile.id,
    });

    const nextDate = patch.localWorkDate ?? priorView.localWorkDate;
    const nextClient = patch.clientRecordId ?? priorView.clientRecordId;
    const nextCategory = patch.categoryId ?? priorView.categoryId;
    const nextMinutes = patch.minutes ?? priorView.minutes;
    const nextNote = 'note' in patch ? (patch.note ?? null) : priorView.note;

    const dateChanged = nextDate !== priorView.localWorkDate;
    const entityChanged = nextClient !== priorView.clientRecordId
      || nextCategory !== priorView.categoryId;

    // Touch every affected week before resolving anything else, in date order.
    const weeksToTouch = dateChanged
      ? [priorView.localWorkDate, nextDate].sort()
      : [priorView.localWorkDate];
    for (const date of weeksToTouch) {
      await touchWeek(connection, owner.profileId, date, actorUserId);
    }

    // The full resolution runs against the entry's OWNER, not the actor: an
    // admin editing someone else's time must snapshot that person's rate, not
    // their own.
    const ownerProfile: TimeProfile = owner.profileId === profile.id
      ? profile
      : await readProfileById(connection, owner.profileId);

    const plan = await resolveEntryPlan(connection, ownerProfile, {
      entryMethod: priorView.entryMethod,
      localWorkDate: nextDate,
      clientRecordId: nextClient,
      categoryId: nextCategory,
      minutes: nextMinutes,
      note: nextNote,
      excludeEntryId: entryId,
    }, actorUserId);

    // Amendment A: the rate snapshot moves only with the date. Otherwise the
    // frozen values stay exactly as they were, even though `plan` recomputed
    // them — recomputing is unavoidable because the plan also produces the
    // billability and the cap verdict.
    const roleSnapshot = dateChanged ? plan.roleSnapshot : priorView.roleSnapshot;
    const costRate = dateChanged ? plan.costRateSnapshot : priorView.costRateSnapshot;
    const billableRate = dateChanged ? plan.billableRateSnapshot : priorView.billableRateSnapshot;
    if (costRate === undefined || billableRate === undefined) {
      // priorView was read with includeCost: true, so these are always present.
      throw new Error('prior entry view is missing its cost snapshots');
    }

    // The override survives a minutes/note/date-only edit and is cleared by an
    // entity or category change.
    const clearOverride = entityChanged && priorView.isOverridden;
    const effectiveBillable = clearOverride || !priorView.isOverridden
      ? plan.derivedBillable
      : priorView.effectiveBillable;

    await connection.execute(
      `UPDATE time_entry
          SET client_record_id = ?, category_id = ?, local_work_date = ?, minutes = ?,
              note = ?, role_snapshot = ?, cost_rate_snapshot = ?, billable_rate_snapshot = ?,
              derived_billable = ?, effective_billable = ?,
              billability_override_reason = CASE WHEN ? THEN NULL ELSE billability_override_reason END,
              billability_override_by = CASE WHEN ? THEN NULL ELSE billability_override_by END,
              billability_override_at = CASE WHEN ? THEN NULL ELSE billability_override_at END
        WHERE id = ?`,
      [
        plan.clientRecordId, nextCategory, nextDate, plan.minutes, nextNote,
        roleSnapshot, costRate, billableRate,
        plan.derivedBillable ? 1 : 0, effectiveBillable ? 1 : 0,
        clearOverride ? 1 : 0, clearOverride ? 1 : 0, clearOverride ? 1 : 0,
        entryId,
      ],
    );

    const updatedForAudit = await readEntryViewById(connection, entryId, {
      includeCost: true,
      canEditOthers: capabilities.canEditOthersTime,
      ownProfileId: profile.id,
    });

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'entry.update',
      recordType: 'time_entry',
      recordId: entryId,
      priorValue: priorView as unknown as Record<string, unknown>,
      newValue: updatedForAudit as unknown as Record<string, unknown>,
      // The one place an entry.update carries a reason: the override was
      // dropped as a consequence of the edit, and the trail should say so
      // rather than leaving a reader to infer it from two billability values.
      reason: clearOverride
        ? 'billability override cleared because the entity or category changed'
        : null,
    });

    await connection.commit();

    return capabilities.canViewCost
      ? updatedForAudit
      : await readEntryViewByIdOutsideTransaction(entryId, {
        includeCost: false,
        canEditOthers: capabilities.canEditOthersTime,
        ownProfileId: profile.id,
      });
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}

/**
 * Delete one entry (TE-08).
 *
 * Hard delete — there is no `deleted_at`, because a soft-delete column would add
 * `AND deleted_at IS NULL` to every query in the module forever and omitting it
 * once would silently corrupt a report (§13 decision 15). That makes this audit
 * event's `prior_value` the ONLY surviving record of the row, so it is read with
 * cost included regardless of the actor's own permissions and captures the full
 * view.
 */
export async function deleteEntry(
  entryId: number,
  actorUserId: number,
  capabilities: TimeCapabilities,
): Promise<void> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const profile = await resolveOwnProfile(connection, actorUserId);
    const owner = await readEntryOwner(connection, entryId);
    assertMayEditEntry(owner.profileId, profile.id, capabilities);

    const prior = await readEntryViewById(connection, entryId, {
      includeCost: true,
      canEditOthers: capabilities.canEditOthersTime,
      ownProfileId: profile.id,
    });

    await touchWeek(connection, owner.profileId, owner.localWorkDate, actorUserId);

    await connection.execute(`DELETE FROM time_entry WHERE id = ?`, [entryId]);

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'entry.delete',
      recordType: 'time_entry',
      recordId: entryId,
      priorValue: prior as unknown as Record<string, unknown>,
      newValue: null,
      reason: null,
    });

    await connection.commit();
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}
```

- [ ] **Step 3: Add the two helpers the above referenced**

`updateEntry` referenced `readProfileById` and `readEntryViewByIdOutsideTransaction`. Add both.

To `apps/server/src/modules/time/services/profiles.ts`, append:

```ts
/**
 * One profile by id, for an admin acting on someone else's entry.
 *
 * Separate from `resolveOwnProfile` because the two failures mean different
 * things: no profile for the CALLER is a fixable state (`ConflictError`), while
 * a missing profile for an id read off an existing entry row is a broken foreign
 * key (`NotFoundError`). An inactive profile is returned rather than refused —
 * an admin must be able to correct a departed member's history (HM-01).
 */
export async function readProfileById(
  connection: PoolConnection,
  profileId: number,
): Promise<TimeProfile> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT id, user_id, display_name, timezone, is_paid_hourly,
            is_active, tracking_start_date
       FROM time_profile WHERE id = ?`,
    [profileId],
  );

  const row = rows[0];
  if (!row) throw new NotFoundError(`no time profile with id ${profileId}`);
  return mapProfileRow(row);
}
```

Add `NotFoundError` to that file's `./writeErrors` import.

To `apps/server/src/modules/time/services/entryReads.ts`, append:

```ts
/**
 * One entry as a view, on its own connection.
 *
 * Used by a write that has already committed and now needs the caller's
 * cost-omitted shape: the in-transaction read had cost included so the audit
 * event could record the full row, and re-reading with the columns omitted is
 * what keeps `EntryView`'s contract — a cost key is absent because it was never
 * selected, never because it was deleted from an object afterwards.
 */
export async function readEntryViewByIdOutsideTransaction(
  entryId: number,
  options: ViewOptions,
): Promise<EntryView> {
  const connection = await argosPool.getConnection();
  try {
    return await readEntryViewById(connection, entryId, options);
  } finally {
    connection.release();
  }
}
```

Then add to `entryWrites.ts`'s imports: `readEntryViewByIdOutsideTransaction` from `./entryReads` and `readProfileById` from `./profiles`.

- [ ] **Step 4: Typecheck and build**

```bash
pnpm --filter @argos/server typecheck
pnpm --filter @argos/server build
```

Expected: both pass. If the typecheck complains that `costRate` may be `undefined`, the guard in Step 2 is missing — add it rather than a non-null assertion.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/modules/time/services/entryWrites.ts apps/server/src/modules/time/services/entryReads.ts apps/server/src/modules/time/services/profiles.ts
git commit -m "feat(time): add updateEntry and deleteEntry

Touches both weeks when a date moves — either can be payment-locked and both
change, so skipping the old one would let time leave a locked week.

Re-derives billability always, because it derives from the client and
category rather than from the rate table, and re-resolves the rate only when
the date changes (Phase 2 design amendment A): otherwise an entry could
carry a rate that was never in effect on the date it sits on.

An admin editing someone else's entry snapshots the OWNER's rate, not their
own. The delete's audit prior_value is the only surviving record of the row,
so it is read with cost included whatever the actor may see."
```

---

## Task 9: The billability override

**Files:**
- Modify: `apps/server/src/modules/time/services/entryWrites.ts` (append)

**Interfaces:**
- Produces:
  - `export async function setBillabilityOverride(entryId, input, actorUserId, capabilities): Promise<EntryView>`
  - `export async function clearBillabilityOverride(entryId, input, actorUserId, capabilities): Promise<EntryView>`

- [ ] **Step 1: Append both functions**

Add `BillabilityClearInput` and `BillabilityOverrideInput` to the `@argos/types` import, `readWeekStatus` to the `./weekStatus` import, `decideWeekTouch` from `./weekTouchRules`, and `ConflictError` to the `./writeErrors` import. Then append:

```ts
/**
 * Refuse an override on a payment-locked week, without flipping a submitted one.
 *
 * AMENDMENT B to the parent spec. §4.6 says every mutation calls `touchWeek`,
 * which would also move a submitted week to `resubmission_required`. This path
 * deliberately does not, for two reasons:
 *
 * - §5.5 excludes resubmission-required weeks from payment preparation, so
 *   flipping would let an admin's billability correction silently pull a week
 *   out of payroll and delay someone's pay.
 * - Submission is the member's acknowledgement that HOURS AND LEAVE are
 *   complete (Requirements §6). An override changes neither, so there is
 *   nothing for the member to re-acknowledge.
 *
 * The payment lock still applies: a locked week's figures were used to pay
 * someone, and changing what they billed after the fact is exactly what TS-10
 * exists to prevent.
 */
async function assertWeekAcceptsOverride(
  connection: PoolConnection,
  profileId: number,
  localWorkDate: LocalDate,
): Promise<void> {
  const weekStart = weekStartFor(localWorkDate);
  const week = await readWeekStatus(connection, profileId, weekStart);

  // Reuses the shared verdict rather than comparing to 'payment_locked' by
  // hand, so a future status that should also block a write blocks this path
  // too without anyone having to remember it.
  if (decideWeekTouch(week.status) === 'reject') {
    throw new ConflictError(
      `the week of ${weekStart} is locked for payment, so its billability cannot be changed. `
        + 'An admin can reopen it with a reason.',
    );
  }
}

/**
 * Override an entry's derived billability (BL-04, AC-5).
 *
 * The reason is mandatory and is written in BOTH places: onto the entry, where
 * a reader of the row can see it, and onto the audit event, where the trail
 * records why the change was made. This and `clearBillabilityOverride` are the
 * FIRST two events in the module to populate `time_audit_event.reason` — the
 * other actions all pass null, so the trail has so far answered who, from what
 * and to what, but never why. This is the pattern the rest of the module copies.
 *
 * `billability_override_at` comes from `UTC_TIMESTAMP()` rather than the Node
 * clock, so it agrees with the audit event's own `occurred_at_utc` and a skewed
 * app server cannot order the two inconsistently.
 */
export async function setBillabilityOverride(
  entryId: number,
  input: BillabilityOverrideInput,
  actorUserId: number,
  capabilities: TimeCapabilities,
): Promise<EntryView> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const profile = await resolveOwnProfile(connection, actorUserId);
    const owner = await readEntryOwner(connection, entryId);
    await assertWeekAcceptsOverride(connection, owner.profileId, owner.localWorkDate);

    const prior = await readEntryViewById(connection, entryId, {
      includeCost: true,
      canEditOthers: capabilities.canEditOthersTime,
      ownProfileId: profile.id,
    });

    await connection.execute(
      `UPDATE time_entry
          SET effective_billable = ?,
              billability_override_reason = ?,
              billability_override_by = ?,
              billability_override_at = UTC_TIMESTAMP()
        WHERE id = ?`,
      [input.effectiveBillable ? 1 : 0, input.reason, actorUserId, entryId],
    );

    const updated = await readEntryViewById(connection, entryId, {
      includeCost: true,
      canEditOthers: capabilities.canEditOthersTime,
      ownProfileId: profile.id,
    });

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'billability.override',
      recordType: 'time_entry',
      recordId: entryId,
      priorValue: prior as unknown as Record<string, unknown>,
      newValue: updated as unknown as Record<string, unknown>,
      reason: input.reason,
    });

    await connection.commit();
    return updated;
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}

/**
 * Return an entry to its derived billability (Phase 2 design decision 33).
 *
 * The reason is mandatory here too. Without a clear path, undoing an override
 * would mean posting one whose value happens to equal the derived value, and the
 * entry would keep its override metadata forever — indistinguishable in every
 * report from a live override.
 *
 * `derived_billable` is read from the row rather than recomputed. It was
 * snapshotted at creation and re-derived on every edit, so it is already
 * correct for this entry's current client and category, and recomputing it here
 * would mean resolving the entity config again for no gain.
 */
export async function clearBillabilityOverride(
  entryId: number,
  input: BillabilityClearInput,
  actorUserId: number,
  capabilities: TimeCapabilities,
): Promise<EntryView> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const profile = await resolveOwnProfile(connection, actorUserId);
    const owner = await readEntryOwner(connection, entryId);
    await assertWeekAcceptsOverride(connection, owner.profileId, owner.localWorkDate);

    const prior = await readEntryViewById(connection, entryId, {
      includeCost: true,
      canEditOthers: capabilities.canEditOthersTime,
      ownProfileId: profile.id,
    });

    if (!prior.isOverridden) {
      throw new ConflictError('this entry has no billability override to clear');
    }

    await connection.execute(
      `UPDATE time_entry
          SET effective_billable = derived_billable,
              billability_override_reason = NULL,
              billability_override_by = NULL,
              billability_override_at = NULL
        WHERE id = ?`,
      [entryId],
    );

    const updated = await readEntryViewById(connection, entryId, {
      includeCost: true,
      canEditOthers: capabilities.canEditOthersTime,
      ownProfileId: profile.id,
    });

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'billability.clear',
      recordType: 'time_entry',
      recordId: entryId,
      priorValue: prior as unknown as Record<string, unknown>,
      newValue: updated as unknown as Record<string, unknown>,
      reason: input.reason,
    });

    await connection.commit();
    return updated;
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}
```

Both return the cost-included view because both endpoints require `canOverrideBillability`, which resolves from the same admin flag as `canViewCost` — so a caller who reached here can already see cost. That coupling is stated here rather than assumed: if a third permission tier later separates them, these two returns need the same cost-omitted re-read `updateEntry` does.

- [ ] **Step 2: Typecheck and build**

```bash
pnpm --filter @argos/server typecheck
pnpm --filter @argos/server build
```

Expected: both pass.

- [ ] **Step 3: Commit**

```bash
git add apps/server/src/modules/time/services/entryWrites.ts
git commit -m "feat(time): add the billability override, set and cleared

The first two audit events in the module to populate reason. All seven
existing actions pass null, so the trail has answered who and from what to
what but never why; BL-04 is the first place it genuinely matters.

An override refuses a payment-locked week but does not flip a submitted one
to resubmission-required. Flipping would pull the week out of payment
preparation and delay someone's pay, and submission acknowledges hours and
leave, which an override does not change."
```
---

## Task 10: `timerWrites.ts` — read, start, stop, discard

**Files:**
- Create: `apps/server/src/modules/time/services/timerErrors.ts`
- Create: `apps/server/src/modules/time/services/timerWrites.ts`
- Modify: `apps/server/src/modules/time/services/profiles.ts` (append `findProfileByUserId`, refactor `resolveOwnProfile` onto it)

**Interfaces:**
- Consumes: `planAndInsertEntry` from `./entryWrites`; `splitTimerSpan`, `localDateIn`, `MAX_TIMER_MINUTES` from `./timer`; `decideTimerStop` from `./entryRules`; `readWeekStatus` from `./weekStatus`; `decideWeekTouch` from `./weekTouchRules`; `mapTimerRow` from `./entryRowMappers`.
- Produces:
  - `timerErrors.ts`: `export class TimerConfirmationError extends ConflictError` with `elapsedMinutes`, `canConfirm`, `preview`
  - `timerWrites.ts`: `readTimer(userId): Promise<TimerView | null>`, `startTimer(input, actorUserId): Promise<TimerView>`, `stopTimer(input, actorUserId, capabilities): Promise<TimerStopResult>`, `discardTimer(actorUserId): Promise<void>`
  - `profiles.ts`: `findProfileByUserId(connection, userId): Promise<TimeProfile | null>`

- [ ] **Step 1: Refactor `resolveOwnProfile` onto a lenient finder**

In `profiles.ts`, add above `resolveOwnProfile`:

```ts
/**
 * The profile for a user id, or null when there is none.
 *
 * The lenient half of `resolveOwnProfile`. A read that should degrade rather
 * than fail — the running timer, which is simply absent for someone with no
 * profile — uses this; anything about to WRITE uses `resolveOwnProfile`, which
 * turns the same absence into a message naming the fix.
 */
export async function findProfileByUserId(
  connection: PoolConnection,
  userId: number,
): Promise<TimeProfile | null> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT id, user_id, display_name, timezone, is_paid_hourly,
            is_active, tracking_start_date
       FROM time_profile WHERE user_id = ?`,
    [userId],
  );

  const row = rows[0];
  return row ? mapProfileRow(row) : null;
}
```

and rewrite `resolveOwnProfile`'s body to use it, keeping its existing doc comment:

```ts
export async function resolveOwnProfile(
  connection: PoolConnection,
  userId: number,
): Promise<TimeProfile> {
  const profile = await findProfileByUserId(connection, userId);

  if (profile === null) {
    throw new ConflictError(
      'You do not have a time profile yet, so time cannot be recorded against you. '
        + 'An admin can create one under Time Tracking > Profiles.',
    );
  }
  if (!profile.isActive) {
    throw new ConflictError(
      'Your time profile is inactive, so new time cannot be recorded. '
        + 'An admin can reactivate it under Time Tracking > Profiles.',
    );
  }
  return profile;
}
```

- [ ] **Step 2: Create `timerErrors.ts`**

```ts
// apps/server/src/modules/time/services/timerErrors.ts
import type { TimerSegment } from '@argos/types';
import { ConflictError } from './writeErrors';

/**
 * A stop that needs the member to decide something first.
 *
 * Extends `ConflictError` so `classifyWriteError` already gives it a 409 with
 * its message forwarded verbatim — no change to that function is needed. The
 * extra fields exist because this is the one response in the module whose
 * message alone is not enough: the UI has to show the elapsed span and the
 * segments it would write in order to offer confirm, correct or discard.
 *
 * `canConfirm` is false above `MAX_TIMER_MINUTES`, where `splitTimerSpan` cannot
 * produce segments at all, so the UI must not offer to accept the span as-is.
 * `preview` is empty in exactly that case.
 *
 * Pure — importing only a type and `writeErrors.ts` — so nothing here drags
 * `config/database` into a caller's import graph.
 */
export class TimerConfirmationError extends ConflictError {
  constructor(
    message: string,
    public readonly elapsedMinutes: number,
    public readonly canConfirm: boolean,
    public readonly preview: TimerSegment[],
  ) {
    super(message);
    this.name = 'TimerConfirmationError';
  }
}
```

- [ ] **Step 3: Create `timerWrites.ts`**

```ts
// apps/server/src/modules/time/services/timerWrites.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type {
  EntryView, SkippedSegment, TimerSegment, TimerStartInput, TimerStopInput,
  TimerStopResult, TimerView, TimeCapabilities, TimeCategoryType,
} from '@argos/types';
import { argosPool } from '../../../config/database';
import { writeAuditEvent } from './auditWriter';
import { mapTimerRow } from './entryRowMappers';
import { resolveEntityForCategory } from './entryPlan';
import { resolveInternalEntity } from './entityConfig';
import { resolveOwnProfile } from './profiles';
import { readWeekStatus } from './weekStatus';
import { decideWeekTouch } from './weekTouchRules';
import { decideTimerStop } from './entryRules';
import { localDateIn, splitTimerSpan, MAX_TIMER_MINUTES } from './timer';
import { weekStartFor } from './weeks';
import { planAndInsertEntry } from './entryWrites';
import { readEntryViewById } from './entryReads';
import { NotFoundError, isDuplicateKeyError, ConflictError } from './writeErrors';
import { TimerConfirmationError } from './timerErrors';
import { rollbackAndRethrow } from './transactions';

/**
 * The running timer, with both instants as EXPLICIT UTC STRINGS.
 *
 * `DATE_FORMAT` rather than letting the driver hand back a Date, and this is
 * not a stylistic choice. `config/database.ts` sets neither `timezone` nor
 * `dateStrings`, so mysql2 parses a DATETIME as if it were in the Node
 * process's local zone: a stored `03:00` UTC becomes a Date MEANING 03:00
 * local. Feeding that to `localDateIn` would put a midnight split on the wrong
 * local day everywhere the server is not UTC — the fourth distinct date
 * substrate in this module, and mixing them has already cost this repo three
 * bugs (commit 2c815e1a).
 *
 * `now_iso` comes from the DATABASE clock, not `Date.now()`, so the stop instant
 * agrees with the `occurred_at_utc` the audit insert stamps and a skewed app
 * server cannot compute a negative span.
 *
 * SUBSTRATE: ISO-8601 string with an explicit `Z`, parsed with `new Date(iso)`.
 * Never mix with the three local-component formatters in `rowMappers.ts`,
 * `weeks.ts` and `localToday.ts`.
 */
const TIMER_COLUMNS = `
         tt.profile_id, tt.client_record_id, c.name AS client_name,
         tt.category_id, tc.display_name AS category_display_name, tt.note,
         DATE_FORMAT(tt.started_at_utc, '%Y-%m-%dT%H:%i:%sZ') AS started_at_iso,
         DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%dT%H:%i:%sZ') AS now_iso`;

const TIMER_FROM = `
    FROM time_timer tt
    JOIN clients c ON c.record_id = tt.client_record_id
    JOIN time_category tc ON tc.id = tt.category_id`;

/** A UTC ISO string as the naive UTC DATETIME the column stores. */
function isoToMysqlDateTime(iso: string): string {
  return iso.replace('T', ' ').replace('Z', '');
}

/**
 * Whole minutes elapsed, for DISPLAY.
 *
 * Floored, so a timer running 90 seconds reads as 1 minute rather than 2. The
 * WRITE path uses `spanMinutesFor` below instead, which rounds — the two differ
 * deliberately, and conflating them would make the number the member watched
 * disagree with the entry they got.
 */
function elapsedMinutesFor(startUtc: Date, nowUtc: Date): number {
  return Math.max(0, Math.floor((nowUtc.getTime() - startUtc.getTime()) / 60_000));
}

/**
 * Whole minutes elapsed, for the WRITE.
 *
 * Must match `splitTimerSpan`'s own computation exactly — `Math.max(1,
 * Math.round(...))` — because `decideTimerStop` is asked about this number and
 * the split then produces segments from the same span. If the two disagreed at
 * a boundary, a stop could be told it needs confirmation and then split into
 * segments totalling a different number of minutes.
 */
function spanMinutesFor(startUtc: Date, nowUtc: Date): number {
  const deltaMs = nowUtc.getTime() - startUtc.getTime();
  if (deltaMs <= 0) return 0;
  return Math.max(1, Math.round(deltaMs / 60_000));
}

async function readTimerOnConnection(
  connection: PoolConnection,
  profileId: number,
  forUpdate: boolean,
): Promise<RowDataPacket | null> {
  // FOR UPDATE OF tt, not a bare FOR UPDATE: the bare form would also lock the
  // joined `clients` and `time_category` rows, which are shared across the whole
  // application and are not part of this module's lock order.
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT ${TIMER_COLUMNS} ${TIMER_FROM}
      WHERE tt.profile_id = ?${forUpdate ? ' FOR UPDATE OF tt' : ''}`,
    [profileId],
  );
  return rows[0] ?? null;
}

/**
 * The caller's running timer, or null (TM-03).
 *
 * Joins through `time_profile` on `user_id` rather than resolving the profile
 * first, so a user with no profile gets a plain null instead of an error: a
 * missing timer and a missing profile both mean "nothing is running", and this
 * is a read that should degrade rather than fail.
 *
 * No polling is needed to keep this fresh. The timer is server state and the
 * client renders elapsed time from `startedAtUtc` locally, which is the whole
 * of TM-03 — it survives navigation, browser closure and a later login because
 * there is nothing client-side to survive.
 */
export async function readTimer(userId: number): Promise<TimerView | null> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT ${TIMER_COLUMNS} ${TIMER_FROM}
         JOIN time_profile tp ON tp.id = tt.profile_id
        WHERE tp.user_id = ?`,
      [userId],
    );

    const row = rows[0];
    if (!row) return null;

    return mapTimerRow(row, elapsedMinutesFor(
      new Date(String(row.started_at_iso)),
      new Date(String(row.now_iso)),
    ));
  } finally {
    connection.release();
  }
}

/**
 * Start a timer (TM-01, TM-02, AC-2).
 *
 * The leave-to-StatBid coercion happens HERE as well as on the entry write, so
 * `time_timer.client_record_id` already holds the entity the entry will land on
 * and the stop path never re-decides. Without that, a member could start a
 * timer against a client, and the stop would silently move it — the same
 * outcome, but arrived at too late for the running timer to have displayed the
 * truth.
 *
 * TM-02 is enforced by the SCHEMA: `time_timer`'s primary key is `profile_id`,
 * so a second concurrent start raises `ER_DUP_ENTRY` and no application check
 * can be forgotten. `fk_tt_client` likewise means a nonexistent client is a
 * foreign-key violation, which `classifyWriteError` already renders as a 404.
 *
 * No audit event. The row IS the visible state and nothing is destroyed —
 * unlike `discardTimer`, whose whole purpose is to destroy it.
 */
export async function startTimer(
  input: TimerStartInput,
  actorUserId: number,
): Promise<TimerView> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const profile = await resolveOwnProfile(connection, actorUserId);

    const [categoryRows] = await connection.execute<RowDataPacket[]>(
      `SELECT id, category_type, is_selectable FROM time_category WHERE id = ?`,
      [input.categoryId],
    );
    const categoryRow = categoryRows[0];
    if (!categoryRow) throw new NotFoundError(`no category with id ${input.categoryId}`);
    if (!categoryRow.is_selectable) {
      // AC-15, checked at start as well as at the write, so a member cannot
      // spend an afternoon on a timer that refuses to stop into an entry.
      throw new ConflictError('that category cannot be selected for new time');
    }

    const categoryType = String(categoryRow.category_type) as TimeCategoryType;
    const internalClientRecordId = categoryType === 'leave'
      ? await resolveInternalEntity(connection)
      : null;
    const clientRecordId = resolveEntityForCategory(
      categoryType, input.clientRecordId, internalClientRecordId,
    );

    try {
      await connection.execute(
        `INSERT INTO time_timer (profile_id, client_record_id, category_id, note, started_at_utc)
         VALUES (?, ?, ?, ?, UTC_TIMESTAMP())`,
        [profile.id, clientRecordId, input.categoryId, input.note],
      );
    } catch (insertError) {
      // The primary key on profile_id is the only unique key this statement can
      // violate, so a duplicate here always means a timer is already running.
      // The catch is scoped to this INSERT alone, so an unrelated ER_DUP_ENTRY
      // from elsewhere is never mislabelled with this message.
      if (isDuplicateKeyError(insertError)) {
        throw new ConflictError(
          'a timer is already running. Stop or discard it before starting another.',
        );
      }
      throw insertError;
    }

    const row = await readTimerOnConnection(connection, profile.id, false);
    if (!row) throw new Error('the timer row vanished immediately after being inserted');

    const view = mapTimerRow(row, elapsedMinutesFor(
      new Date(String(row.started_at_iso)),
      new Date(String(row.now_iso)),
    ));

    await connection.commit();
    return view;
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}

/**
 * Discard a running timer without writing an entry (Phase 2 design decision 25).
 *
 * The escape hatch that keeps a member from ever being stuck: a mis-started
 * timer, or one so old it cannot be split, is abandoned rather than turned into
 * a junk entry that then has to be deleted.
 *
 * This DOES write an audit event, unlike start, because the row is destroyed and
 * `prior_value` becomes the only remaining trace of it — the same reasoning
 * `deleteRate` applies to its own prior value. The elapsed span is recorded
 * alongside the row, since it is the one fact a reader would otherwise have to
 * recompute from a start time whose end no longer exists.
 */
export async function discardTimer(actorUserId: number): Promise<void> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const profile = await resolveOwnProfile(connection, actorUserId);
    const row = await readTimerOnConnection(connection, profile.id, true);
    if (!row) throw new NotFoundError('no timer is running');

    const startUtc = new Date(String(row.started_at_iso));
    const nowUtc = new Date(String(row.now_iso));

    await connection.execute(`DELETE FROM time_timer WHERE profile_id = ?`, [profile.id]);

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'timer.discard',
      // The timer's primary key IS profile_id, so that is the record id — there
      // is no separate timer id to reference.
      recordType: 'time_timer',
      recordId: profile.id,
      priorValue: {
        profileId: profile.id,
        clientRecordId: Number(row.client_record_id),
        categoryId: Number(row.category_id),
        note: row.note === null ? null : String(row.note),
        startedAtUtc: String(row.started_at_iso),
        discardedAtUtc: String(row.now_iso),
        elapsedMinutes: elapsedMinutesFor(startUtc, nowUtc),
      },
      newValue: null,
      reason: null,
    });

    await connection.commit();
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}

/**
 * Stop a timer and write its entries (TM-04, TM-06, AC-2, AC-3).
 *
 * ONE TRANSACTION for the whole stop. "Writes what it can" (Phase 2 design
 * decision 27) means skipping dates whose week is payment-locked, NOT committing
 * some entries and losing others — the timer delete and every entry it produced
 * commit together or not at all, which preserves the parent spec's §4.2
 * one-write-path property.
 *
 * Every segment goes through `planAndInsertEntry`, the same function manual
 * entry uses, so validation and snapshot resolution cannot diverge between the
 * two doors. `entry_method` records which door it came through.
 *
 * `started_at_utc` and `ended_at_utc` on each entry are the TIMER RUN's bounds,
 * not the segment's own. TM-05 asks that the timestamps be stored in UTC and
 * rendered in the member's zone; TM-06 asks only that the dates be right; and
 * §13 decision 17 refused to link split entries to each other. Clipping each
 * segment's bounds would invent precision that nothing asked for.
 */
export async function stopTimer(
  input: TimerStopInput,
  actorUserId: number,
  capabilities: TimeCapabilities,
): Promise<TimerStopResult> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const profile = await resolveOwnProfile(connection, actorUserId);
    const row = await readTimerOnConnection(connection, profile.id, true);
    if (!row) throw new NotFoundError('no timer is running');

    const startIso = String(row.started_at_iso);
    const nowIso = String(row.now_iso);
    const startUtc = new Date(startIso);
    const nowUtc = new Date(nowIso);
    const spanMinutes = spanMinutesFor(startUtc, nowUtc);

    const decision = decideTimerStop(spanMinutes, input);

    if (decision.verdict === 'needsConfirm' || decision.verdict === 'tooLong') {
      const hours = Math.round((spanMinutes / 60) * 10) / 10;
      throw new TimerConfirmationError(
        decision.canConfirm
          ? `This timer has been running for ${hours} hours. Confirm to record it as it stands, `
            + 'enter the time you actually worked, or discard it.'
          : `This timer has been running for ${hours} hours, which is too long to record `
            + 'automatically. Enter the time you actually worked, or discard it.',
        spanMinutes,
        decision.canConfirm,
        // The preview is only computable below MAX_TIMER_MINUTES; above it,
        // splitTimerSpan throws, which is exactly why confirm is refused.
        decision.canConfirm ? splitTimerSpan(startUtc, nowUtc, profile.timezone) : [],
      );
    }

    const segments: TimerSegment[] = decision.verdict === 'corrected'
      ? [{ localDate: localDateIn(startUtc, profile.timezone), minutes: decision.minutes! }]
      : splitTimerSpan(startUtc, nowUtc, profile.timezone);

    const startedAtUtc = isoToMysqlDateTime(startIso);
    const endedAtUtc = isoToMysqlDateTime(nowIso);

    const entries: EntryView[] = [];
    const skipped: SkippedSegment[] = [];

    for (const segment of segments) {
      const weekStart = weekStartFor(segment.localDate);
      const week = await readWeekStatus(connection, profile.id, weekStart);

      // The shared verdict rather than a literal comparison to 'payment_locked',
      // so a future status that should also block a write blocks this path too.
      if (decideWeekTouch(week.status) === 'reject') {
        skipped.push({
          localDate: segment.localDate,
          minutes: segment.minutes,
          reason: `the week of ${weekStart} is locked for payment`,
        });
        continue;
      }

      const entryId = await planAndInsertEntry(connection, profile, {
        entryMethod: 'timer',
        localWorkDate: segment.localDate,
        clientRecordId: Number(row.client_record_id),
        categoryId: Number(row.category_id),
        minutes: segment.minutes,
        note: row.note === null ? null : String(row.note),
        startedAtUtc,
        endedAtUtc,
      }, actorUserId);

      entries.push(await readEntryViewById(connection, entryId, {
        includeCost: capabilities.canViewCost,
        canEditOthers: capabilities.canEditOthersTime,
        ownProfileId: profile.id,
      }));
    }

    await connection.execute(`DELETE FROM time_timer WHERE profile_id = ?`, [profile.id]);

    if (skipped.length > 0) {
      // WITHOUT THIS EVENT THE HOURS ARE GONE. The response carries `skipped`,
      // but a response is dismissible and nothing else records that tracked time
      // was dropped. This makes it recoverable from the trail.
      await writeAuditEvent(connection, {
        actorUserId,
        action: 'timer.stop_partial',
        recordType: 'time_timer',
        recordId: profile.id,
        priorValue: {
          startedAtUtc: startIso,
          stoppedAtUtc: nowIso,
          spanMinutes,
          clientRecordId: Number(row.client_record_id),
          categoryId: Number(row.category_id),
        },
        newValue: { written: entries.map((entry) => entry.id), skipped },
        reason: 'segments fell in payment-locked weeks and could not be written',
      });
    }

    await connection.commit();
    return { entries, skipped };
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}
```

- [ ] **Step 4: Typecheck, build, test**

```bash
pnpm --filter @argos/server typecheck
pnpm --filter @argos/server build
pnpm --filter @argos/server test
```

Expected: all pass. If the typecheck rejects `decision.minutes!`, replace the non-null assertion with an explicit guard — `if (decision.minutes === null) throw new Error('a corrected stop must carry minutes')` — rather than keeping the assertion.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/modules/time/services/timerErrors.ts apps/server/src/modules/time/services/timerWrites.ts apps/server/src/modules/time/services/profiles.ts
git commit -m "feat(time): add the timer read, start, stop and discard

Both instants come back as explicit UTC strings from DATE_FORMAT, never as
driver-parsed Dates: mysql2 reads a DATETIME as local time, which would put a
midnight split on the wrong day anywhere the server is not UTC. The stop
instant comes from the database clock so it agrees with occurred_at_utc.

TM-02 is enforced by the primary key on profile_id, so a second start is a
duplicate-key error rather than a check that could be forgotten.

A stop over 24 hours asks the member to confirm, correct or discard. Over 31
days confirm is refused because splitTimerSpan cannot produce the segments.

Segments in payment-locked weeks are skipped and recorded in a
timer.stop_partial event — a response is dismissible, and nothing else would
record that tracked time was dropped."
```

---

## Task 11: Controller handlers and routes

**Files:**
- Modify: `apps/server/src/modules/time/controller.ts` (append eleven handlers to the exported object)
- Modify: `apps/server/src/modules/time/routes.ts`

**Interfaces:**
- Consumes: every service from Tasks 6–10.
- Produces: the eleven routes of the Phase 2 design §9.

- [ ] **Step 1: Add the imports**

To `controller.ts`:

```ts
import { createEntry, updateEntry, deleteEntry, setBillabilityOverride, clearBillabilityOverride } from './services/entryWrites';
import { readDay, listRecentCombos } from './services/entryReads';
import { readTimer, startTimer, stopTimer, discardTimer } from './services/timerWrites';
import {
  validateEntryCreate, validateEntryUpdate, validateTimerStart, validateTimerStop,
  validateOverride, validateClear,
} from './services/entryRules';
import { TimerConfirmationError } from './services/timerErrors';
import { findProfileByUserId } from './services/profiles';
import { localDateIn } from './services/timer';
import { argosPool } from '../../config/database';
```

- [ ] **Step 2: Add the three shared helpers above the exported object**

```ts
/**
 * The capabilities on a request, or a 500.
 *
 * Every handler in this module checks its own capability rather than trusting
 * the mount point: the middleware's job stops at attaching them, and a handler
 * must not depend on how it is mounted.
 */
function requireCapabilities(req: Request, res: Response): TimeCapabilities | null {
  const capabilities = req.timeCapabilities;
  if (!capabilities) {
    res.status(500).json({ success: false, error: 'Capabilities not resolved' });
    return null;
  }
  if (!capabilities.canViewTime) {
    res.status(403).json({ success: false, error: 'Time module access required' });
    return null;
  }
  return capabilities;
}

/**
 * One error path for every Phase 2 write.
 *
 * `TimerConfirmationError` is the only response in the module that carries
 * structured data beside its message: the UI needs the elapsed span and the
 * segment preview to offer confirm, correct or discard. It is checked before
 * `classifyWriteError` because that function would flatten it to a plain 409.
 */
function sendWriteError(res: Response, label: string, error: unknown): void {
  if (error instanceof TimerConfirmationError) {
    res.status(409).json({
      success: false,
      error: error.message,
      elapsedMinutes: error.elapsedMinutes,
      canConfirm: error.canConfirm,
      preview: error.preview,
    });
    return;
  }
  const { status, error: message } = classifyWriteError(error);
  if (status >= 500) console.error(`[time] ${label} failed:`, error);
  res.status(status).json({ success: false, error: message });
}
```

`getEntries` and `getRecentCombos` each resolve the profile inline rather than through a shared today-helper, because both need the profile object itself — its id as well as its timezone — and a helper returning only the date would have them query twice. The date they derive is `localDateIn(new Date(), profile.timezone)`: **not** `localToday()`, which is server-local and whose own doc comment says not to reuse it for member-facing entry (ME-02 — a member in New York must see their own today, not the server's).

- [ ] **Step 3: Append the eleven handlers to the `timeController` object**

```ts
  async getEntries(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    const userId = Number(req.user?.id);

    try {
      // An explicit profileId views someone else's day — all time is visible
      // (TE-03, AC-6) — and then the date is required, because the server has no
      // business guessing which day of another member's week was meant. Without
      // it, the caller's own profile answers both questions.
      const requestedProfileId = req.query.profileId === undefined
        ? null
        : Number(req.query.profileId);
      if (requestedProfileId !== null
        && (!Number.isInteger(requestedProfileId) || requestedProfileId <= 0)) {
        res.status(400).json({ success: false, error: 'profileId must be a positive integer' });
        return;
      }

      let date = req.query.date === undefined ? null : parseLocalDateParam(req.query.date);
      if (req.query.date !== undefined && date === null) {
        res.status(400).json({ success: false, error: 'date must be a real date as YYYY-MM-DD' });
        return;
      }

      let ownProfileId = -1;
      if (requestedProfileId === null || date === null) {
        const connection = await argosPool.getConnection();
        try {
          const own = await findProfileByUserId(connection, userId);
          if (own === null) {
            res.status(409).json({
              success: false,
              error: 'You do not have a time profile yet. An admin can create one under '
                + 'Time Tracking > Profiles.',
            });
            return;
          }
          ownProfileId = own.id;
          if (date === null) date = localDateIn(new Date(), own.timezone);
        } finally {
          connection.release();
        }
      }

      const data = await readDay(requestedProfileId ?? ownProfileId, date, {
        includeCost: capabilities.canViewCost,
        canEditOthers: capabilities.canEditOthersTime,
        ownProfileId,
      });
      res.json({ success: true, data });
    } catch (error) {
      sendWriteError(res, 'getEntries', error);
    }
  },

  async getRecentCombos(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    const userId = Number(req.user?.id);

    try {
      const connection = await argosPool.getConnection();
      let profileId: number;
      let asOf: string;
      try {
        const profile = await findProfileByUserId(connection, userId);
        // An empty list rather than an error: the entry form's pinned shortcuts
        // are a convenience, and a member with no profile has a bigger problem
        // that GET /entries already reports.
        if (profile === null) {
          res.json({ success: true, data: [] });
          return;
        }
        profileId = profile.id;
        asOf = localDateIn(new Date(), profile.timezone);
      } finally {
        connection.release();
      }

      res.json({ success: true, data: await listRecentCombos(profileId, asOf) });
    } catch (error) {
      sendWriteError(res, 'getRecentCombos', error);
    }
  },

  async createEntry(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    const actorUserId = Number(req.user?.id);

    try {
      const input = validateEntryCreate(req.body);
      res.status(201).json({
        success: true,
        data: await createEntry(input, actorUserId, capabilities),
      });
    } catch (error) {
      sendWriteError(res, 'createEntry', error);
    }
  },

  async updateEntry(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    const actorUserId = Number(req.user?.id);
    const entryId = Number(req.params.id);
    if (!Number.isInteger(entryId) || entryId <= 0) {
      res.status(400).json({ success: false, error: 'entry id must be a positive integer' });
      return;
    }

    try {
      const patch = validateEntryUpdate(req.body);
      res.json({
        success: true,
        data: await updateEntry(entryId, patch, actorUserId, capabilities),
      });
    } catch (error) {
      sendWriteError(res, 'updateEntry', error);
    }
  },

  async deleteEntry(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    const actorUserId = Number(req.user?.id);
    const entryId = Number(req.params.id);
    if (!Number.isInteger(entryId) || entryId <= 0) {
      res.status(400).json({ success: false, error: 'entry id must be a positive integer' });
      return;
    }

    try {
      await deleteEntry(entryId, actorUserId, capabilities);
      res.status(204).end();
    } catch (error) {
      sendWriteError(res, 'deleteEntry', error);
    }
  },

  async setBillabilityOverride(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    if (!capabilities.canOverrideBillability) {
      res.status(403).json({ success: false, error: 'Billability override access required' });
      return;
    }
    const actorUserId = Number(req.user?.id);
    const entryId = Number(req.params.id);
    if (!Number.isInteger(entryId) || entryId <= 0) {
      res.status(400).json({ success: false, error: 'entry id must be a positive integer' });
      return;
    }

    try {
      const input = validateOverride(req.body);
      res.json({
        success: true,
        data: await setBillabilityOverride(entryId, input, actorUserId, capabilities),
      });
    } catch (error) {
      sendWriteError(res, 'setBillabilityOverride', error);
    }
  },

  async clearBillabilityOverride(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    if (!capabilities.canOverrideBillability) {
      res.status(403).json({ success: false, error: 'Billability override access required' });
      return;
    }
    const actorUserId = Number(req.user?.id);
    const entryId = Number(req.params.id);
    if (!Number.isInteger(entryId) || entryId <= 0) {
      res.status(400).json({ success: false, error: 'entry id must be a positive integer' });
      return;
    }

    try {
      const input = validateClear(req.body);
      res.json({
        success: true,
        data: await clearBillabilityOverride(entryId, input, actorUserId, capabilities),
      });
    } catch (error) {
      sendWriteError(res, 'clearBillabilityOverride', error);
    }
  },

  async getTimer(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;

    try {
      res.json({ success: true, data: await readTimer(Number(req.user?.id)) });
    } catch (error) {
      sendWriteError(res, 'getTimer', error);
    }
  },

  async startTimer(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;

    try {
      const input = validateTimerStart(req.body);
      res.status(201).json({
        success: true,
        data: await startTimer(input, Number(req.user?.id)),
      });
    } catch (error) {
      sendWriteError(res, 'startTimer', error);
    }
  },

  async stopTimer(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;

    try {
      const input = validateTimerStop(req.body);
      res.json({
        success: true,
        data: await stopTimer(input, Number(req.user?.id), capabilities),
      });
    } catch (error) {
      sendWriteError(res, 'stopTimer', error);
    }
  },

  async discardTimer(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;

    try {
      await discardTimer(Number(req.user?.id));
      res.status(204).end();
    } catch (error) {
      sendWriteError(res, 'discardTimer', error);
    }
  },
```

Also add `TimeCapabilities` to the `@argos/types` type import at the top of `controller.ts`.

- [ ] **Step 4: Add the routes**

In `routes.ts`, add above the existing `/admin` routes:

```ts
// Phase 2 — entry and timer. `/entries/recents` is registered BEFORE
// `/entries/:id` so Express does not capture the literal segment as an id.
router.get('/entries', timeController.getEntries);
router.get('/entries/recents', timeController.getRecentCombos);
router.post('/entries', timeController.createEntry);
router.patch('/entries/:id', timeController.updateEntry);
router.delete('/entries/:id', timeController.deleteEntry);
router.post('/entries/:id/billability-override', timeController.setBillabilityOverride);
router.delete('/entries/:id/billability-override', timeController.clearBillabilityOverride);
router.get('/timer', timeController.getTimer);
router.post('/timer/start', timeController.startTimer);
router.post('/timer/stop', timeController.stopTimer);
router.delete('/timer', timeController.discardTimer);
```

- [ ] **Step 5: Verify the whole server**

```bash
pnpm --filter @argos/server typecheck
pnpm --filter @argos/server build
pnpm --filter @argos/server test
```

Expected: all pass.

- [ ] **Step 6: Start the dev server and confirm the routes mount**

```bash
pnpm dev
```

Expected: the server starts with no errors. Watch the log for a route-registration or import-cycle failure. Stop it once clean — **do not call any endpoint that writes.**

- [ ] **Step 7: Commit**

```bash
git add apps/server/src/modules/time/controller.ts apps/server/src/modules/time/routes.ts
git commit -m "feat(time): expose the Phase 2 entry and timer endpoints

Every handler re-checks its own capability rather than trusting the mount
point. /entries/recents is registered before /entries/:id so the literal
segment is not captured as an id.

TimerConfirmationError is the one response carrying structured data beside
its message, checked before classifyWriteError so the elapsed span and
segment preview survive rather than being flattened to a plain 409.

The daily-log default date is today in the MEMBER's timezone (ME-02), not
localToday(), whose own comment says not to reuse it for member-facing time."
```
---

## Task 12: Client foundation — styles and the two-dropdown control

**Files:**
- Create: `apps/client/src/modules/time/daily/dailyStyles.ts`
- Create: `apps/client/src/modules/time/daily/ComboSelect.tsx`

**Interfaces:**
- Produces:
  - `dailyStyles.ts`: `inputClass`, `labelClass`, `primaryButtonClass`, `secondaryButtonClass`, `dangerButtonClass`, `linkButtonClass`, `cardClass`, `badgeClass`
  - `ComboSelect.tsx`: `export interface ComboOption { id: number; label: string; sublabel?: string }` and `export default function ComboSelect(props: ComboSelectProps)` where props are `{ label: string; options: ComboOption[]; recentIds: number[]; value: number | null; onChange: (id: number) => void; disabled?: boolean; placeholder?: string; lockedNote?: string }`

- [ ] **Step 1: Create `dailyStyles.ts`**

```ts
// apps/client/src/modules/time/daily/dailyStyles.ts

/**
 * Class names shared across the daily-log screen.
 *
 * Copied from `profiles/TimeProfiles.tsx` rather than imported from it: these
 * are two sibling feature folders, and importing across them would make either
 * one unable to change its own look without breaking the other. The brand
 * colours are the design-system tokens — #346ED9 light, #4A88FB dark — and every
 * interactive class carries a focus ring, matching the Phase 1b commits.
 */

export const inputClass = 'w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-gray-900 '
  + 'focus:outline-none focus:ring-2 focus:ring-[#346ED9] focus:border-[#346ED9] '
  + 'dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100 dark:focus:ring-[#4A88FB] dark:focus:border-[#4A88FB]';

export const labelClass = 'block text-xs text-gray-600 dark:text-gray-400';

export const primaryButtonClass = 'inline-flex items-center gap-1 rounded bg-[#346ED9] px-3 py-1.5 text-sm text-white '
  + 'disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-[#346ED9] focus:ring-offset-1 '
  + 'dark:bg-[#4A88FB] dark:focus:ring-[#4A88FB]';

export const secondaryButtonClass = 'inline-flex items-center gap-1 rounded px-2 py-1 text-sm text-gray-600 hover:bg-gray-100 '
  + 'disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-[#346ED9] dark:text-gray-300 '
  + 'dark:hover:bg-gray-700 dark:focus:ring-[#4A88FB]';

export const dangerButtonClass = 'inline-flex items-center gap-1 rounded px-2 py-1 text-sm text-red-600 hover:bg-red-50 '
  + 'disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-red-500 dark:text-red-400 '
  + 'dark:hover:bg-red-950 dark:focus:ring-red-400';

export const linkButtonClass = 'inline-flex items-center gap-1 rounded px-2 py-1 text-sm text-[#346ED9] hover:bg-blue-50 '
  + 'focus:outline-none focus:ring-2 focus:ring-[#346ED9] dark:text-[#4A88FB] dark:hover:bg-blue-950 '
  + 'dark:focus:ring-[#4A88FB]';

export const cardClass = 'rounded border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900';

export const badgeClass = 'inline-flex items-center rounded px-1.5 py-0.5 text-xs';
```

- [ ] **Step 2: Create `ComboSelect.tsx`**

```tsx
// apps/client/src/modules/time/daily/ComboSelect.tsx
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { inputClass, labelClass } from './dailyStyles';

export interface ComboOption {
  id: number;
  label: string;
  sublabel?: string;
}

interface ComboSelectProps {
  label: string;
  options: ComboOption[];
  /** Ids to pin above the full list (TE-07). Order is preserved. */
  recentIds: number[];
  value: number | null;
  onChange: (id: number) => void;
  disabled?: boolean;
  placeholder?: string;
  /** Shown instead of the chevron when the control is locked by a rule rather
   *  than merely busy — the leave-category case, where the entity is decided. */
  lockedNote?: string;
}

/**
 * A fully browsable, type-to-search list with pinned recents.
 *
 * Spec §4.1: there are only ~35 selectable clients and 19 categories, so the
 * COMPLETE list is always reachable. Recents are a fast path pinned above it,
 * never a replacement for it — nothing is hidden behind a truncated list, which
 * is the failure mode of a recents-only control.
 *
 * A native `<select>` was the alternative and was rejected: it cannot show the
 * recents section, and 102 client rows in an unsearchable list is worse than
 * this component's cost.
 */
export default function ComboSelect({
  label, options, recentIds, value, onChange, disabled, placeholder, lockedNote,
}: ComboSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  const selected = useMemo(
    () => options.find((option) => option.id === value) ?? null,
    [options, value],
  );

  // Close on an outside click or Escape. Without this the list stays open behind
  // the next control the member tabs into.
  useEffect(() => {
    if (!open) return undefined;

    function onPointerDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (needle === '') return options;
    return options.filter((option) =>
      option.label.toLowerCase().includes(needle)
      || (option.sublabel ?? '').toLowerCase().includes(needle));
  }, [options, query]);

  // Recents are only pinned while browsing the unfiltered list. Once the member
  // is searching, a pinned section duplicating a result below it is noise.
  const recents = useMemo(() => {
    if (query.trim() !== '') return [];
    return recentIds
      .map((id) => options.find((option) => option.id === id))
      .filter((option): option is ComboOption => option !== undefined);
  }, [options, recentIds, query]);

  function choose(id: number) {
    onChange(id);
    setQuery('');
    setOpen(false);
  }

  function renderOption(option: ComboOption, keyPrefix: string) {
    return (
      <button
        key={`${keyPrefix}-${option.id}`}
        type="button"
        onClick={() => choose(option.id)}
        className={'flex w-full items-center justify-between px-2 py-1.5 text-left text-sm '
          + 'hover:bg-gray-100 focus:bg-gray-100 focus:outline-none '
          + 'dark:hover:bg-gray-700 dark:focus:bg-gray-700'}
      >
        <span className="text-gray-900 dark:text-gray-100">
          {option.label}
          {option.sublabel && (
            <span className="ml-1 text-xs text-gray-500 dark:text-gray-400">{option.sublabel}</span>
          )}
        </span>
        {option.id === value && <Check className="h-3 w-3 text-[#346ED9] dark:text-[#4A88FB]" />}
      </button>
    );
  }

  return (
    <div ref={containerRef} className="relative">
      <span className={labelClass}>{label}</span>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`${inputClass} flex items-center justify-between text-left disabled:opacity-60`}
      >
        <span className={selected ? '' : 'text-gray-400 dark:text-gray-500'}>
          {selected?.label ?? placeholder ?? 'Select…'}
        </span>
        {lockedNote
          ? <span className="text-xs text-gray-500 dark:text-gray-400">{lockedNote}</span>
          : <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />}
      </button>

      {open && !disabled && (
        <div
          role="listbox"
          className={'absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded border '
            + 'border-gray-300 bg-white shadow-lg dark:border-gray-600 dark:bg-gray-800'}
        >
          <div className="sticky top-0 flex items-center gap-1 border-b border-gray-200 bg-white p-1 dark:border-gray-700 dark:bg-gray-800">
            <Search className="h-3 w-3 shrink-0 text-gray-400" />
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Type to search"
              className={'w-full bg-transparent px-1 py-0.5 text-sm text-gray-900 '
                + 'focus:outline-none dark:text-gray-100'}
            />
          </div>

          {recents.length > 0 && (
            <>
              <div className="px-2 pt-1.5 text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
                Recent
              </div>
              {recents.map((option) => renderOption(option, 'recent'))}
              <div className="my-1 border-t border-gray-200 dark:border-gray-700" />
            </>
          )}

          {matches.length === 0
            ? <div className="px-2 py-2 text-sm text-gray-500 dark:text-gray-400">No matches</div>
            : matches.map((option) => renderOption(option, 'all'))}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 3: Build the client**

```bash
pnpm --filter @argos/client build
```

Expected: pass. Nothing imports these yet.

- [ ] **Step 4: Commit**

```bash
git add apps/client/src/modules/time/daily/dailyStyles.ts apps/client/src/modules/time/daily/ComboSelect.tsx
git commit -m "feat(time): add the daily-log style constants and ComboSelect

The complete list is always reachable and recents are pinned above it rather
than replacing it — there are only ~35 selectable clients and 19 categories,
so hiding any of them behind a truncated recents list buys nothing.

Recents unpin while the member is searching, where a pinned section
duplicating a result below it is just noise."
```

---

## Task 13: The Daily Log screen

**Files:**
- Create: `apps/client/src/modules/time/daily/EntryForm.tsx`
- Create: `apps/client/src/modules/time/daily/EntryRow.tsx`
- Create: `apps/client/src/modules/time/daily/DailyLog.tsx`
- Modify: `apps/client/src/modules/time/module.tsx`

**Interfaces:**
- Consumes: `getJson`, `sendJson` from `../apiClient`; `ComboSelect`, `ComboOption` from `./ComboSelect`; the style constants; `DayEntriesView`, `EntryView`, `RecentCombo`, `TimeSetupPayload`, `EntryCreateInput`, `EntryUpdateInput`, `TimeCategory`, `EntityConfigEntry` from `@argos/types`.
- Produces: `DailyLog` as the feature component; `EntryForm` and `EntryRow` as its children.

- [ ] **Step 1: Create `EntryForm.tsx`**

```tsx
// apps/client/src/modules/time/daily/EntryForm.tsx
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { EntityConfigEntry, EntryView, RecentCombo, TimeCategory } from '@argos/types';
import { Play, Plus, X } from 'lucide-react';
import ComboSelect, { type ComboOption } from './ComboSelect';
import { inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from './dailyStyles';

interface EntryFormProps {
  categories: TimeCategory[];
  entities: EntityConfigEntry[];
  recents: RecentCombo[];
  /** Present when editing; absent when adding. */
  editing: EntryView | null;
  busy: boolean;
  /** Hidden when a timer is already running — TM-02 allows only one. */
  canStartTimer: boolean;
  onSubmit: (values: { clientRecordId: number; categoryId: number; minutes: number; note: string | null }) => void;
  onStartTimer: (values: { clientRecordId: number; categoryId: number; note: string | null }) => void;
  onCancelEdit: () => void;
}

/** Hours and minutes as stored minutes. Mirrors the server's `toMinutes`, which
 *  also allows minutes above 59 — someone typing "0h 90m" means 90 minutes, and
 *  rejecting that is pedantry rather than validation. The server revalidates; a
 *  duplicated bound here only spares a round trip. */
function toMinutes(hours: string, minutes: string): number {
  const h = hours.trim() === '' ? 0 : Number(hours);
  const m = minutes.trim() === '' ? 0 : Number(minutes);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || m < 0) return NaN;
  return h * 60 + m;
}

export default function EntryForm({
  categories, entities, recents, editing, busy, canStartTimer,
  onSubmit, onStartTimer, onCancelEdit,
}: EntryFormProps) {
  const [clientRecordId, setClientRecordId] = useState<number | null>(null);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [hours, setHours] = useState('');
  const [minutes, setMinutes] = useState('');
  const [note, setNote] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  // Load the entry being edited into the form, and clear it again when the
  // member cancels. Keyed on the entry id so switching directly from editing
  // one row to editing another reloads rather than keeping the first one's values.
  useEffect(() => {
    if (editing === null) {
      setClientRecordId(null);
      setCategoryId(null);
      setHours('');
      setMinutes('');
      setNote('');
      return;
    }
    setClientRecordId(editing.clientRecordId);
    setCategoryId(editing.categoryId);
    setHours(String(Math.floor(editing.minutes / 60)));
    setMinutes(String(editing.minutes % 60));
    setNote(editing.note ?? '');
  }, [editing?.id, editing]);

  const selectableCategories = useMemo(
    () => categories.filter((category) => category.isSelectable),
    [categories],
  );

  const selectedCategory = useMemo(
    () => selectableCategories.find((category) => category.id === categoryId) ?? null,
    [selectableCategories, categoryId],
  );

  const internalEntity = useMemo(
    () => entities.find((entity) => entity.entityType === 'internal') ?? null,
    [entities],
  );

  /**
   * TE-04: the selector offers ACTIVE client records plus StatBid and Poolaroo.
   * An inactive external client stays out — its history remains reportable, but
   * new time should not be logged against it — while an internal or lab entity
   * is always available whatever its status, because internal work and paid
   * leave have to go somewhere.
   */
  const entityOptions = useMemo<ComboOption[]>(() => entities
    .filter((entity) => entity.entityType !== 'external' || entity.clientStatus === 'Active')
    .map((entity) => ({
      id: entity.clientRecordId,
      label: entity.clientName ?? `Client ${entity.clientRecordId}`,
      sublabel: entity.entityType === 'external'
        ? undefined
        : (entity.entityType === 'internal' ? 'StatBid' : 'Lab'),
    })), [entities]);

  const categoryOptions = useMemo<ComboOption[]>(() => selectableCategories.map((category) => ({
    id: category.id,
    label: category.displayName,
    sublabel: category.categoryType === 'leave' ? 'Leave' : (category.systemArea ?? undefined),
  })), [selectableCategories]);

  /**
   * Selecting a paid-leave category locks the entity to StatBid (§13 decision
   * 12). The SERVER coerces this regardless of what is sent, so this only makes
   * the coercion visible instead of surprising — the member sees where their
   * leave is going before they save it.
   */
  const leaveSelected = selectedCategory?.categoryType === 'leave';
  useEffect(() => {
    if (leaveSelected && internalEntity !== null) {
      setClientRecordId(internalEntity.clientRecordId);
    }
  }, [leaveSelected, internalEntity]);

  const recentEntityIds = useMemo(
    () => [...new Set(recents.map((combo) => combo.clientRecordId))],
    [recents],
  );
  const recentCategoryIds = useMemo(
    () => [...new Set(recents.map((combo) => combo.categoryId))],
    [recents],
  );

  function readValues(): { clientRecordId: number; categoryId: number; note: string | null } | null {
    setLocalError(null);
    if (clientRecordId === null) {
      setLocalError('Choose a client or entity');
      return null;
    }
    if (categoryId === null) {
      setLocalError('Choose a module or leave type');
      return null;
    }
    const trimmed = note.trim();
    return { clientRecordId, categoryId, note: trimmed === '' ? null : trimmed };
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const values = readValues();
    if (values === null) return;

    const total = toMinutes(hours, minutes);
    if (!Number.isFinite(total)) {
      setLocalError('Enter hours and minutes as whole numbers');
      return;
    }
    if (total <= 0) {
      setLocalError('Enter a duration greater than zero');
      return;
    }
    if (total > 1440) {
      setLocalError('A single entry cannot exceed 24 hours');
      return;
    }
    onSubmit({ ...values, minutes: total });
  }

  function startTimer() {
    const values = readValues();
    if (values === null) return;
    onStartTimer(values);
  }

  return (
    <form onSubmit={submit} className="grid gap-2 md:grid-cols-[2fr_2fr_auto_3fr_auto]">
      <ComboSelect
        label="Client / entity"
        options={entityOptions}
        recentIds={recentEntityIds}
        value={clientRecordId}
        onChange={setClientRecordId}
        disabled={busy || leaveSelected}
        placeholder="Select a client"
        lockedNote={leaveSelected ? 'Leave → StatBid' : undefined}
      />

      <ComboSelect
        label="Module / leave type"
        options={categoryOptions}
        recentIds={recentCategoryIds}
        value={categoryId}
        onChange={setCategoryId}
        disabled={busy}
        placeholder="Select a module"
      />

      <div>
        <span className={labelClass}>Duration</span>
        <div className="flex items-center gap-1">
          <input
            aria-label="Hours"
            value={hours}
            onChange={(event) => setHours(event.target.value)}
            inputMode="numeric"
            placeholder="0"
            disabled={busy}
            className={`${inputClass} w-14 text-right`}
          />
          <span className="text-xs text-gray-500 dark:text-gray-400">h</span>
          <input
            aria-label="Minutes"
            value={minutes}
            onChange={(event) => setMinutes(event.target.value)}
            inputMode="numeric"
            placeholder="0"
            disabled={busy}
            className={`${inputClass} w-14 text-right`}
          />
          <span className="text-xs text-gray-500 dark:text-gray-400">m</span>
        </div>
      </div>

      <div>
        <label className={labelClass} htmlFor="entry-note">Note (optional)</label>
        <input
          id="entry-note"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          disabled={busy}
          className={inputClass}
        />
      </div>

      <div className="flex items-end gap-1">
        <button type="submit" disabled={busy} className={primaryButtonClass}>
          <Plus className="h-4 w-4" />
          {editing ? 'Save' : 'Add'}
        </button>
        {editing
          ? (
            <button type="button" onClick={onCancelEdit} disabled={busy} className={secondaryButtonClass}>
              <X className="h-4 w-4" />
              Cancel
            </button>
          )
          : canStartTimer && (
            <button type="button" onClick={startTimer} disabled={busy} className={secondaryButtonClass}>
              <Play className="h-4 w-4" />
              Start timer
            </button>
          )}
      </div>

      {localError && (
        <p className="md:col-span-5 text-sm text-red-600 dark:text-red-400">{localError}</p>
      )}
    </form>
  );
}
```

- [ ] **Step 2: Create `EntryRow.tsx`**

```tsx
// apps/client/src/modules/time/daily/EntryRow.tsx
import type { EntryView } from '@argos/types';
import { AlertTriangle, Clock, Pencil, Scale, Trash2 } from 'lucide-react';
import { badgeClass, dangerButtonClass, linkButtonClass } from './dailyStyles';

interface EntryRowProps {
  entry: EntryView;
  canOverride: boolean;
  busy: boolean;
  onEdit: (entry: EntryView) => void;
  onDelete: (entry: EntryView) => void;
  onOverride: (entry: EntryView) => void;
}

function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export default function EntryRow({
  entry, canOverride, busy, onEdit, onDelete, onOverride,
}: EntryRowProps) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 px-3 py-2 last:border-b-0 dark:border-gray-800">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm font-medium text-gray-900 dark:text-gray-100">
            {entry.clientName ?? `Client ${entry.clientRecordId}`}
          </span>
          <span className="text-gray-400">·</span>
          <span className="text-sm text-gray-700 dark:text-gray-300">{entry.categoryDisplayName}</span>

          {/* Billability is derived and never chosen by the member (BL-03), so
              this is a status label, not a control. */}
          <span
            className={`${badgeClass} ${entry.effectiveBillable
              ? 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200'
              : 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300'}`}
          >
            {entry.effectiveBillable ? 'Billable' : 'Nonbillable'}
          </span>

          {entry.isOverridden && (
            <span
              className={`${badgeClass} bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200`}
              title={entry.billabilityOverrideReason
                ?? 'An admin overrode this entry’s billability'}
            >
              <Scale className="mr-1 h-3 w-3" />
              Overridden
            </span>
          )}

          {entry.entryMethod === 'timer' && (
            <Clock className="h-3 w-3 text-gray-400" title="Recorded with a timer" />
          )}

          {/* TE-10, derived at read time and never stored. */}
          {entry.isLongEntry && (
            <span
              className={`${badgeClass} bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200`}
              title="Over 16 hours — flagged for review, not rejected"
            >
              <AlertTriangle className="mr-1 h-3 w-3" />
              Long entry
            </span>
          )}
        </div>

        {entry.note && (
          <p className="mt-0.5 truncate text-xs text-gray-500 dark:text-gray-400">{entry.note}</p>
        )}
      </div>

      <span className="w-20 text-right text-sm tabular-nums text-gray-900 dark:text-gray-100">
        {formatDuration(entry.minutes)}
      </span>

      {entry.laborCost !== undefined && (
        <span className="w-24 text-right text-sm tabular-nums text-gray-500 dark:text-gray-400">
          ${entry.laborCost.toFixed(2)}
        </span>
      )}

      <div className="flex items-center gap-0.5">
        {canOverride && (
          <button
            type="button"
            onClick={() => onOverride(entry)}
            disabled={busy}
            className={linkButtonClass}
            title="Override billability"
          >
            <Scale className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          onClick={() => onEdit(entry)}
          disabled={busy || !entry.canEdit}
          className={linkButtonClass}
          title={entry.canEdit
            ? 'Edit'
            : (entry.weekStatus === 'payment_locked'
              ? 'This week is locked for payment'
              : 'You can only edit your own time')}
        >
          <Pencil className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => onDelete(entry)}
          disabled={busy || !entry.canEdit}
          className={dangerButtonClass}
          title="Delete"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Create `DailyLog.tsx`**

```tsx
// apps/client/src/modules/time/daily/DailyLog.tsx
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  DayEntriesView, EntityConfigEntry, EntryView, RecentCombo, TimeCategory,
  TimeSetupPayload, TimerView,
} from '@argos/types';
import { AlertCircle, ChevronLeft, ChevronRight, Clock } from 'lucide-react';
import { getJson, sendJson } from '../apiClient';
import EntryForm from './EntryForm';
import EntryRow from './EntryRow';
import TimerBar from './TimerBar';
import BillabilityOverrideDialog from './BillabilityOverrideDialog';
import { cardClass, secondaryButtonClass } from './dailyStyles';

/** A LocalDate shifted by whole days, using UTC purely as a calendar substrate
 *  so the arithmetic cannot be shifted by a DST transition. The same reason
 *  `services/weeks.ts` anchors to UTC. */
function shiftDate(localDate: string, days: number): string {
  const [y, m, d] = localDate.split('-').map(Number);
  const shifted = new Date(Date.UTC(y!, m! - 1, d! + days));
  return shifted.toISOString().slice(0, 10);
}

function formatHeading(localDate: string): string {
  const [y, m, d] = localDate.split('-').map(Number);
  // Constructed at UTC noon and rendered in UTC, so the label can never show the
  // adjacent day the way a local-midnight Date would in a negative-offset zone.
  return new Date(Date.UTC(y!, m! - 1, d!, 12)).toLocaleDateString(undefined, {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC',
  });
}

function formatTotal(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export default function DailyLog() {
  const [day, setDay] = useState<DayEntriesView | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [categories, setCategories] = useState<TimeCategory[]>([]);
  const [entities, setEntities] = useState<EntityConfigEntry[]>([]);
  const [recents, setRecents] = useState<RecentCombo[]>([]);
  const [timer, setTimer] = useState<TimerView | null>(null);
  const [canOverride, setCanOverride] = useState(false);
  const [editing, setEditing] = useState<EntryView | null>(null);
  const [overriding, setOverriding] = useState<EntryView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  /** The day, plus whatever else changed with it. `date` is null on the first
   *  load so the server answers with today in the MEMBER's timezone (ME-02) —
   *  the browser's own today can disagree with it. */
  const loadDay = useCallback(async (forDate: string | null) => {
    const query = forDate === null ? '' : `?date=${forDate}`;
    const loaded = await getJson<DayEntriesView>(`/entries${query}`);
    setDay(loaded);
    setDate(loaded.localWorkDate);
  }, []);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        // The setup payload supplies both dropdowns' full lists and tells us
        // whether this caller may override billability.
        const [setup, loadedTimer, loadedRecents] = await Promise.all([
          getJson<TimeSetupPayload>('/setup'),
          getJson<TimerView | null>('/timer'),
          getJson<RecentCombo[]>('/entries/recents'),
        ]);
        if (cancelled) return;
        setCategories(setup.categories);
        setEntities(setup.entities);
        setCanOverride(setup.canManage);
        setTimer(loadedTimer);
        setRecents(loadedRecents);
        await loadDay(null);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [loadDay]);

  const refresh = useCallback(async () => {
    const [loadedRecents] = await Promise.all([
      getJson<RecentCombo[]>('/entries/recents'),
      loadDay(date),
    ]);
    setRecents(loadedRecents);
  }, [date, loadDay]);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  function goto(days: number) {
    if (date === null) return;
    const next = shiftDate(date, days);
    void run(async () => { await loadDay(next); });
  }

  const total = useMemo(() => day?.totalMinutes ?? 0, [day]);

  if (loading) {
    return <p className="p-4 text-sm text-gray-500 dark:text-gray-400">Loading…</p>;
  }

  // A member with no time profile, an inactive profile, or no rate on the date
  // all arrive here as a message naming the fix, which is more useful than an
  // empty list that looks like a working screen with nothing in it.
  if (day === null) {
    return (
      <div className="m-4 flex items-start gap-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
        <span>{error ?? 'Your daily log could not be loaded.'}</span>
      </div>
    );
  }

  return (
    <div className="space-y-3 p-4">
      <div className="flex items-center gap-2">
        <Clock className="h-5 w-5 text-[#346ED9] dark:text-[#4A88FB]" />
        <h1 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Daily Log</h1>
      </div>

      <TimerBar
        timer={timer}
        busy={busy}
        onChanged={async (next) => { setTimer(next); await refresh(); }}
        onError={setError}
      />

      <div className={`${cardClass} p-3`}>
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => goto(-1)} disabled={busy} className={secondaryButtonClass} title="Previous day">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-56 text-center text-sm font-medium text-gray-900 dark:text-gray-100">
              {formatHeading(day.localWorkDate)}
            </span>
            <button type="button" onClick={() => goto(1)} disabled={busy} className={secondaryButtonClass} title="Next day">
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="text-right">
            <span className="text-sm text-gray-500 dark:text-gray-400">Total </span>
            <span className="text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
              {formatTotal(total)}
            </span>
            {/* Derived at read time, never stored. Only a timer stop can produce
                this — a manual entry over the cap is rejected outright. */}
            {day.exceedsDailyCap && (
              <p className="text-xs text-amber-700 dark:text-amber-300">Over 24 hours — flagged for review</p>
            )}
          </div>
        </div>

        <EntryForm
          categories={categories}
          entities={entities}
          recents={recents}
          editing={editing}
          busy={busy}
          canStartTimer={timer === null}
          onCancelEdit={() => setEditing(null)}
          onSubmit={(values) => void run(async () => {
            if (editing) {
              await sendJson(`/entries/${editing.id}`, 'PATCH', values);
              setEditing(null);
            } else {
              await sendJson('/entries', 'POST', { ...values, localWorkDate: day.localWorkDate });
            }
          })}
          onStartTimer={(values) => void run(async () => {
            setTimer(await sendJson<TimerView>('/timer/start', 'POST', values));
          })}
        />
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded border border-red-300 bg-red-50 p-2 text-sm text-red-800 dark:border-red-700 dark:bg-red-950 dark:text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className={cardClass}>
        {day.entries.length === 0
          ? (
            <p className="p-4 text-sm text-gray-500 dark:text-gray-400">
              No time recorded on this day yet.
            </p>
          )
          : day.entries.map((entry) => (
            <EntryRow
              key={entry.id}
              entry={entry}
              canOverride={canOverride}
              busy={busy}
              onEdit={setEditing}
              onOverride={setOverriding}
              onDelete={(target) => void run(async () => {
                await sendJson(`/entries/${target.id}`, 'DELETE');
                if (editing?.id === target.id) setEditing(null);
              })}
            />
          ))}
      </div>

      {overriding && (
        <BillabilityOverrideDialog
          entry={overriding}
          onClose={() => setOverriding(null)}
          onDone={async () => { setOverriding(null); await refresh(); }}
        />
      )}
    </div>
  );
}
```

- [ ] **Step 4: Register the feature**

In `apps/client/src/modules/time/module.tsx`, add the import and put Daily Log first — it is the screen members use every day, where Setup and Profiles are occasional admin surfaces:

```tsx
import DailyLog from './daily/DailyLog';
```

and as the first entry of `features`:

```tsx
    {
      name: 'Daily Log',
      path: '/daily',
      component: DailyLog,
    },
```

- [ ] **Step 5: Build**

```bash
pnpm --filter @argos/client build
```

Expected: fails on the missing `TimerBar` and `BillabilityOverrideDialog` imports — those are Tasks 14 and 15. **Do not stub them.** Complete Task 14, then Task 15, then return here and re-run this build before committing.

- [ ] **Step 6: Commit (after Tasks 14 and 15 make the build pass)**

```bash
git add apps/client/src/modules/time/daily/EntryForm.tsx apps/client/src/modules/time/daily/EntryRow.tsx apps/client/src/modules/time/daily/DailyLog.tsx apps/client/src/modules/time/module.tsx
git commit -m "feat(time): add the Daily Log screen

The first load sends no date so the server answers with today in the
MEMBER's timezone (ME-02) — the browser's own today can disagree with it.

The entity dropdown offers active clients plus StatBid and Poolaroo (TE-04),
and locks itself to StatBid when a leave category is chosen, so the server's
coercion is visible rather than surprising.

Billability renders as a status label, never a checkbox (BL-03)."
```

---

## Task 14: `TimerBar.tsx`

**Files:**
- Create: `apps/client/src/modules/time/daily/TimerBar.tsx`

**Interfaces:**
- Produces: `export default function TimerBar(props: { timer: TimerView | null; busy: boolean; onChanged: (next: TimerView | null) => Promise<void>; onError: (message: string) => void })`

- [ ] **Step 1: Create the file**

```tsx
// apps/client/src/modules/time/daily/TimerBar.tsx
import { useEffect, useState } from 'react';
import type { TimerSegment, TimerStopResult, TimerView } from '@argos/types';
import { Play, Square, Trash2 } from 'lucide-react';
import env from '@/config/env';
import { sendJson } from '../apiClient';
import { cardClass, dangerButtonClass, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from './dailyStyles';

interface TimerBarProps {
  timer: TimerView | null;
  busy: boolean;
  onChanged: (next: TimerView | null) => Promise<void>;
  onError: (message: string) => void;
}

/** The structured half of the long-stop 409. `apiClient`'s `unwrap` throws only
 *  the message, so this one response is fetched directly — it is the only place
 *  in the module where a body carries data beside `error`. */
interface StopConfirmation {
  message: string;
  elapsedMinutes: number;
  canConfirm: boolean;
  preview: TimerSegment[];
}

function formatElapsed(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

/**
 * Stop the timer, surfacing the confirmation body when the server asks for one.
 *
 * Written against `fetch` rather than `sendJson` because a 409 here is not
 * simply an error: it carries the elapsed span and the segment preview the
 * dialog needs. `sendJson` would correctly reduce it to its message.
 */
async function requestStop(
  body: Record<string, unknown>,
): Promise<{ result: TimerStopResult } | { confirmation: StopConfirmation }> {
  const response = await fetch(`${env.API_URL}/api/time/timer/stop`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  });

  const payload = await response.json().catch(() => null) as
    | {
      success?: boolean; data?: TimerStopResult; error?: string;
      elapsedMinutes?: number; canConfirm?: boolean; preview?: TimerSegment[];
    }
    | null;

  if (response.status === 409 && payload?.elapsedMinutes !== undefined) {
    return {
      confirmation: {
        message: payload.error ?? 'This timer has been running a long time.',
        elapsedMinutes: payload.elapsedMinutes,
        canConfirm: payload.canConfirm === true,
        preview: payload.preview ?? [],
      },
    };
  }

  if (!response.ok || payload?.success !== true || payload.data === undefined) {
    throw new Error(payload?.error ?? `Stop failed (${response.status})`);
  }
  return { result: payload.data };
}

export default function TimerBar({ timer, busy, onChanged, onError }: TimerBarProps) {
  const [elapsed, setElapsed] = useState(timer?.elapsedMinutes ?? 0);
  const [confirmation, setConfirmation] = useState<StopConfirmation | null>(null);
  const [correctedHours, setCorrectedHours] = useState('');
  const [correctedMinutes, setCorrectedMinutes] = useState('');
  const [working, setWorking] = useState(false);

  /**
   * Elapsed minutes, recomputed locally from `startedAtUtc`.
   *
   * No polling: the timer is server state and TM-03 is satisfied by that alone.
   * Rendering the count locally means a member watching the bar sees it advance
   * without a request every minute, and a reload re-reads the truth.
   */
  useEffect(() => {
    if (timer === null) {
      setElapsed(0);
      return undefined;
    }
    const startedAt = new Date(timer.startedAtUtc).getTime();
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 60_000)));
    tick();
    const handle = window.setInterval(tick, 15_000);
    return () => window.clearInterval(handle);
  }, [timer?.startedAtUtc, timer]);

  async function act(action: () => Promise<void>) {
    if (working || busy) return;
    setWorking(true);
    try {
      await action();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Timer action failed');
    } finally {
      setWorking(false);
    }
  }

  function stop(body: Record<string, unknown>) {
    void act(async () => {
      const outcome = await requestStop(body);
      if ('confirmation' in outcome) {
        setConfirmation(outcome.confirmation);
        return;
      }
      setConfirmation(null);
      if (outcome.result.skipped.length > 0) {
        // Surfaced rather than swallowed: these hours were tracked and not
        // written. The server also records them in a timer.stop_partial audit
        // event, so they are recoverable even if this message is dismissed.
        onError(
          `${outcome.result.skipped.length} day(s) of this timer were not saved because their `
            + `week is locked for payment: ${outcome.result.skipped
              .map((segment) => `${segment.localDate} (${segment.minutes}m)`).join(', ')}. `
            + 'An admin can reopen the week.',
        );
      }
      await onChanged(null);
    });
  }

  function discard() {
    void act(async () => {
      await sendJson('/timer', 'DELETE');
      setConfirmation(null);
      await onChanged(null);
    });
  }

  function submitCorrection() {
    const h = correctedHours.trim() === '' ? 0 : Number(correctedHours);
    const m = correctedMinutes.trim() === '' ? 0 : Number(correctedMinutes);
    if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || m < 0) {
      onError('Enter hours and minutes as whole numbers');
      return;
    }
    const total = h * 60 + m;
    if (total <= 0 || total > 1440) {
      onError('Enter a duration between 1 minute and 24 hours');
      return;
    }
    stop({ correctedMinutes: total });
  }

  if (timer === null) {
    return (
      <div className={`${cardClass} flex items-center gap-2 px-3 py-2 text-sm text-gray-500 dark:text-gray-400`}>
        <Play className="h-4 w-4" />
        No timer running. Choose a client and module below, then start one.
      </div>
    );
  }

  return (
    <div className={`${cardClass} px-3 py-2`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-2 w-2 animate-ping rounded-full bg-[#346ED9] opacity-75 dark:bg-[#4A88FB]" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-[#346ED9] dark:bg-[#4A88FB]" />
        </span>
        <span className="text-sm font-medium text-gray-900 dark:text-gray-100">
          {timer.clientName ?? `Client ${timer.clientRecordId}`} · {timer.categoryDisplayName}
        </span>
        {timer.note && (
          <span className="truncate text-xs text-gray-500 dark:text-gray-400">{timer.note}</span>
        )}
        <span className="ml-auto text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
          {formatElapsed(elapsed)}
        </span>
        <button type="button" onClick={() => stop({})} disabled={working || busy} className={primaryButtonClass}>
          <Square className="h-4 w-4" />
          Stop
        </button>
        <button type="button" onClick={discard} disabled={working || busy} className={dangerButtonClass} title="Discard without saving an entry">
          <Trash2 className="h-4 w-4" />
          Discard
        </button>
      </div>

      {confirmation && (
        <div className="mt-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-700 dark:bg-amber-950">
          <p className="text-amber-900 dark:text-amber-200">{confirmation.message}</p>

          {confirmation.preview.length > 0 && (
            <ul className="mt-1 text-xs text-amber-800 dark:text-amber-300">
              {confirmation.preview.map((segment) => (
                <li key={segment.localDate}>
                  {segment.localDate}: {formatElapsed(segment.minutes)}
                </li>
              ))}
            </ul>
          )}

          <div className="mt-2 flex flex-wrap items-end gap-2">
            {confirmation.canConfirm && (
              <button type="button" onClick={() => stop({ confirm: true })} disabled={working} className={primaryButtonClass}>
                Record as shown
              </button>
            )}

            <div>
              <span className={labelClass}>Or enter what you worked</span>
              <div className="flex items-center gap-1">
                <input
                  aria-label="Corrected hours"
                  value={correctedHours}
                  onChange={(event) => setCorrectedHours(event.target.value)}
                  inputMode="numeric"
                  placeholder="0"
                  className={`${inputClass} w-14 text-right`}
                />
                <span className="text-xs text-gray-500 dark:text-gray-400">h</span>
                <input
                  aria-label="Corrected minutes"
                  value={correctedMinutes}
                  onChange={(event) => setCorrectedMinutes(event.target.value)}
                  inputMode="numeric"
                  placeholder="0"
                  className={`${inputClass} w-14 text-right`}
                />
                <span className="text-xs text-gray-500 dark:text-gray-400">m</span>
                <button type="button" onClick={submitCorrection} disabled={working} className={secondaryButtonClass}>
                  Save that instead
                </button>
              </div>
            </div>

            <button type="button" onClick={discard} disabled={working} className={dangerButtonClass}>
              Discard the timer
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add apps/client/src/modules/time/daily/TimerBar.tsx
git commit -m "feat(time): add the timer bar and long-stop dialog

Elapsed time is recomputed locally from startedAtUtc rather than polled: the
timer is server state, which is the whole of TM-03, so a reload re-reads the
truth and no request is needed every minute.

The stop is written against fetch rather than sendJson because a 409 here
carries the elapsed span and segment preview the dialog needs, which
sendJson would correctly reduce to a message.

Skipped segments are surfaced to the member as well as audited — tracked
hours that were not written should not be visible only in a dismissed toast."
```

---

## Task 15: `BillabilityOverrideDialog.tsx`

**Files:**
- Create: `apps/client/src/modules/time/daily/BillabilityOverrideDialog.tsx`

**Interfaces:**
- Produces: `export default function BillabilityOverrideDialog(props: { entry: EntryView; onClose: () => void; onDone: () => Promise<void> })`

- [ ] **Step 1: Create the file**

```tsx
// apps/client/src/modules/time/daily/BillabilityOverrideDialog.tsx
import { useState, type FormEvent } from 'react';
import type { EntryView } from '@argos/types';
import { AlertCircle, Scale, X } from 'lucide-react';
import { sendJson } from '../apiClient';
import { cardClass, dangerButtonClass, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from './dailyStyles';

interface Props {
  entry: EntryView;
  onClose: () => void;
  onDone: () => Promise<void>;
}

/** `time_entry.billability_override_reason` and `time_audit_event.reason` are
 *  both VARCHAR(500). Enforced here so the member sees the limit while typing
 *  rather than losing the text to a 400. */
const MAX_REASON = 500;

/**
 * Set or clear an entry's billability override (BL-04, AC-5).
 *
 * The reason is mandatory in BOTH directions, which is why the clear is a button
 * inside this dialog rather than a one-click action on the row: clearing an
 * override is as much a decision as setting one, and the audit trail records why
 * for each.
 */
export default function BillabilityOverrideDialog({ entry, onClose, onDone }: Props) {
  const [effectiveBillable, setEffectiveBillable] = useState(!entry.effectiveBillable);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    const trimmed = reason.trim();
    if (trimmed === '') {
      setError('A reason is required');
      return;
    }
    if (trimmed.length > MAX_REASON) {
      setError(`A reason cannot exceed ${MAX_REASON} characters`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await action();
      await onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await sendJson(`/entries/${entry.id}/billability-override`, 'POST', {
        effectiveBillable,
        reason: reason.trim(),
      });
    });
  }

  function clear() {
    void run(async () => {
      await sendJson(`/entries/${entry.id}/billability-override`, 'DELETE', {
        reason: reason.trim(),
      });
    });
  }

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/40 p-4">
      <form onSubmit={submit} className={`${cardClass} w-full max-w-lg p-4`}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-1 text-base font-semibold text-gray-900 dark:text-gray-100">
            <Scale className="h-4 w-4" />
            Billability override
          </h2>
          <button type="button" onClick={onClose} className={secondaryButtonClass} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mb-3 text-sm text-gray-600 dark:text-gray-400">
          {entry.clientName ?? `Client ${entry.clientRecordId}`} · {entry.categoryDisplayName} ·{' '}
          {entry.minutes} minutes on {entry.localWorkDate}
        </p>

        <dl className="mb-3 grid grid-cols-2 gap-2 text-sm">
          <div>
            <dt className={labelClass}>Derived</dt>
            <dd className="text-gray-900 dark:text-gray-100">
              {entry.derivedBillable ? 'Billable' : 'Nonbillable'}
            </dd>
          </div>
          <div>
            <dt className={labelClass}>Current</dt>
            <dd className="text-gray-900 dark:text-gray-100">
              {entry.effectiveBillable ? 'Billable' : 'Nonbillable'}
              {entry.isOverridden && ' (overridden)'}
            </dd>
          </div>
        </dl>

        {entry.isOverridden && entry.billabilityOverrideReason && (
          <p className="mb-3 rounded bg-gray-50 p-2 text-xs text-gray-600 dark:bg-gray-800 dark:text-gray-300">
            Existing reason: {entry.billabilityOverrideReason}
          </p>
        )}

        <fieldset className="mb-3">
          <legend className={labelClass}>Set billability to</legend>
          <div className="mt-1 flex gap-3 text-sm text-gray-900 dark:text-gray-100">
            <label className="flex items-center gap-1">
              <input
                type="radio"
                name="effectiveBillable"
                checked={effectiveBillable}
                onChange={() => setEffectiveBillable(true)}
                className="focus:outline-none focus:ring-2 focus:ring-[#346ED9] dark:focus:ring-[#4A88FB]"
              />
              Billable
            </label>
            <label className="flex items-center gap-1">
              <input
                type="radio"
                name="effectiveBillable"
                checked={!effectiveBillable}
                onChange={() => setEffectiveBillable(false)}
                className="focus:outline-none focus:ring-2 focus:ring-[#346ED9] dark:focus:ring-[#4A88FB]"
              />
              Nonbillable
            </label>
          </div>
        </fieldset>

        <div className="mb-3">
          <label className={labelClass} htmlFor="override-reason">
            Reason (required, recorded in the audit trail)
          </label>
          <input
            id="override-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={MAX_REASON}
            className={inputClass}
            autoFocus
          />
        </div>

        {error && (
          <p className="mb-3 flex items-start gap-1 text-sm text-red-600 dark:text-red-400">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            {error}
          </p>
        )}

        <div className="flex items-center gap-2">
          <button type="submit" disabled={busy} className={primaryButtonClass}>
            Apply override
          </button>
          {entry.isOverridden && (
            <button type="button" onClick={clear} disabled={busy} className={dangerButtonClass}>
              Clear override
            </button>
          )}
          <button type="button" onClick={onClose} disabled={busy} className={secondaryButtonClass}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
```

- [ ] **Step 2: Build the client and finish Task 13's commit**

```bash
pnpm --filter @argos/client build
```

Expected: pass — all of Task 13's imports now resolve. Go back and run **Task 13 Step 6** to commit the screen, then commit this dialog.

- [ ] **Step 3: Commit**

```bash
git add apps/client/src/modules/time/daily/BillabilityOverrideDialog.tsx
git commit -m "feat(time): add the billability override dialog

The reason is mandatory in both directions, which is why clearing is a button
inside this dialog rather than a one-click row action: undoing an override is
as much a decision as making one, and each writes its own audit reason."
```

---

## Task 16: Surface auto-created config rows on the Setup screen

Decision 28 auto-creates a `time_entity_config` row when an entry needs one. The table has no column recording that an entry rather than an admin set the value, so the audit trail is the only place that distinction lives — and the Setup screen has to read it, or the rows accumulate unreviewed.

**Files:**
- Modify: `packages/types/src/time/index.ts` (add one field to `EntityConfigEntry`)
- Modify: `apps/server/src/modules/time/services/entityConfig.ts` (`listEntityConfig`)
- Modify: `apps/client/src/modules/time/setup/TimeSetup.tsx`

- [ ] **Step 1: Add the field**

Find `EntityConfigEntry` in `packages/types/src/time/index.ts` and add:

```ts
  /**
   * True when this row was created by an entry write rather than chosen by an
   * admin (audit action `entity_config.autocreate`).
   *
   * Derived from the audit trail, not from a column: `time_entity_config` has no
   * field distinguishing the two, and adding one would need DDL. It stays true
   * after an admin reviews the value — the trail records that the row was
   * auto-created, which remains a fact — so the screen treats it as "worth a
   * look", not as an unresolved task.
   */
  autoCreated: boolean;
```

Then rebuild: `pnpm --filter @argos/types build`.

- [ ] **Step 2: Extend `listEntityConfig`**

Change the query to add the flag, and the mapper to read it:

```ts
      `SELECT c.record_id, c.name, c.status, c.entity_type,
              tec.default_billable,
              EXISTS (
                SELECT 1 FROM time_audit_event tae
                 WHERE tae.record_type = 'time_entity_config'
                   AND tae.action = 'entity_config.autocreate'
                   AND tae.record_id = c.record_id
              ) AS auto_created
         FROM clients c
         LEFT JOIN time_entity_config tec ON tec.client_record_id = c.record_id
        ORDER BY c.name`,
```

and in the returned object:

```ts
        autoCreated: Boolean(row.auto_created),
```

The correlated `EXISTS` is served by `idx_tae_record (record_type, record_id)`; the `action` predicate is evaluated on the few rows that index returns, so this adds no scan over the audit table.

- [ ] **Step 3: Surface it in `TimeSetup.tsx`**

In the entities table, add a marker beside any auto-created row. Add the import `import { Info } from 'lucide-react';` alongside the existing icon imports, and render inside the row that already shows the entity label:

```tsx
              {entry.autoCreated && (
                <span
                  className="ml-1 inline-flex items-center rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800 dark:bg-amber-900 dark:text-amber-200"
                  title="This default was created automatically when someone logged time against this entity. Confirm it is right."
                >
                  <Info className="mr-1 h-3 w-3" />
                  Set automatically
                </span>
              )}
```

- [ ] **Step 4: Verify**

```bash
pnpm --filter @argos/types build
pnpm --filter @argos/server typecheck
pnpm --filter @argos/server build
pnpm --filter @argos/client build
```

Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add packages/types/src/time/index.ts apps/server/src/modules/time/services/entityConfig.ts apps/client/src/modules/time/setup/TimeSetup.tsx
git commit -m "feat(time): flag auto-created billability defaults in Setup

time_entity_config has no column distinguishing an admin's choice from an
entry write's side effect, so the flag is derived from the audit trail — the
only place that distinction lives without DDL.

The correlated EXISTS is served by idx_tae_record, so it adds no scan."
```

---

## Task 17: Full verification and handoff

**Files:** none created or modified.

- [ ] **Step 1: Run everything**

```bash
pnpm --filter @argos/types build
pnpm --filter @argos/server test
pnpm --filter @argos/server typecheck
pnpm --filter @argos/server build
pnpm --filter @argos/client build
```

Expected: all five pass. **Record the actual output.** Do not claim completion on any step whose output you have not read — a passing typecheck is not evidence that the tests passed.

- [ ] **Step 2: Confirm no test reaches the database**

```bash
pnpm --filter @argos/server test 2>&1 | tail -20
```

Expected: no `process.exit`, no connection error, no missing-env failure. If a run dies abruptly, a test file has imported something that transitively reaches `config/database` — find it and move the logic under test into a pure module rather than reaching for `vi.mock`, which is banned.

- [ ] **Step 3: Confirm `vi.mock` appears nowhere**

```bash
grep -rn "vi.mock" apps/server/src/modules/time/ || echo "clean"
```

Expected: `clean`.

- [ ] **Step 4: Start the dev server**

```bash
pnpm dev
```

Expected: server and client both start with no errors. Open the Time Tracking module and confirm Daily Log renders, the two dropdowns populate, and the timer bar shows its idle state. **Do not create an entry** — that writes to production. Stop the server.

- [ ] **Step 5: Review the diff against the spec**

```bash
git diff --stat feature/time-tracking-phase-1b..HEAD
git log --oneline feature/time-tracking-phase-1b..HEAD
```

Read `docs/superpowers/specs/2026-08-18-time-tracking-phase-2-design.md` §4 (decisions 25–35) and confirm each has code behind it. Then check the three must-not-get-wrong items of §3:

1. `grep -n "FOR UPDATE" apps/server/src/modules/time/services/entryWrites.ts` — the rate read must be there.
2. `grep -n "pickLatestRateRow" apps/server/src/modules/time/services/rates.ts` and `grep -n "resolveRateFor" apps/server/src/modules/time/services/rateSelection.ts` — both cross-references must exist.
3. `grep -rn "COALESCE(tw.status" apps/server/src/modules/time/services/` — the daily-log join must coalesce, and `readWeekStatus` must return `'open'` for a missing row.

- [ ] **Step 6: Hand off**

Report to the project owner:

- What was built, and the verification output from Step 1 verbatim.
- **That the manual walkthrough in the design's §11.1 has not been run, because every step of it writes to production and needs their explicit approval.** Offer the numbered list for them to run or to authorise.
- That the PR is **not** created yet. `gh pr create` runs only when they ask, from this branch, and **never** merges — they review and merge.

---

## Plan Self-Review

Run against the Phase 2 design document.

**Spec coverage.** §3.1 rate lock → Task 7. §3.2 rule ownership → Tasks 4 and 5. §3.3 the LEFT JOIN → Tasks 5 and 6. Decisions 25 (discard + confirm) → Tasks 3, 10, 14. 26 (read-derived cap flag) → Tasks 4, 6, 13. 27 (partial split + audit) → Task 10. 28 (autocreate) → Tasks 5 and 16. 29 (own profile) → Tasks 5 and 10. 30 (cost omission) → Tasks 5, 6, 7. 31 and 32 (edit re-resolution, override clearing) → Task 8. 33 (clear path) → Tasks 3, 9, 15. 34 (leave coercion) → Tasks 4, 7, 10, 13. 35 (no start audit) → Task 10. Amendment A → Task 8. Amendment B → Task 9. Amendment C → Task 11. §6.1 file table → Tasks 2–10. §9 all eleven routes → Task 11. §10 all six client files → Tasks 12–15. §11 verification → Task 17.

**Two gaps found and closed while reviewing:** `readProfileById` was referenced by `updateEntry` before it existed (added in Task 8 Step 3), and `readEntryViewByIdOutsideTransaction` likewise (same step). `findProfileByUserId` was needed by both the timer read and two controller handlers, so `resolveOwnProfile` was refactored onto it in Task 10 Step 1 rather than duplicating the query.

**Placeholder scan.** No "TBD", no "add error handling", no "similar to Task N", no test described without its code. Task 13 Step 5 deliberately expects a failing build and says explicitly not to stub the missing components.

**Type consistency.** `EntryPlanInput.clientRecordId` is the coerced entity in every use. `ViewOptions` is `{ includeCost, canEditOthers, ownProfileId }` identically in `entryReads.ts` and every caller. `readWeekStatus` returns `WeekStatusRow` (Task 1) in both `weekStatus.ts` and `timerWrites.ts`. `planAndInsertEntry` returns `number` (the id) in Task 7 and is consumed as one in Task 10. `decideTimerStop` returns `TimerStopDecision` with `minutes: number | null` in Tasks 3 and 10. `TimerConfirmationError`'s four constructor arguments match its four read sites in Task 11's `sendWriteError` and Task 14's `requestStop`.

**One naming hazard called out rather than renamed:** the controller handler `createEntry` and the service `createEntry` share a name and are both imported into `controller.ts`. The handler is a property of the `timeController` object literal, so there is no shadowing — but if the typecheck reports a conflict, alias the import (`import { createEntry as createEntryService }`) rather than renaming the route handler, whose name matches its route.
