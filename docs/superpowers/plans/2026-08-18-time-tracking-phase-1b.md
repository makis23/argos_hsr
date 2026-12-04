# Argos Time Tracking — Phase 1b (Admin configuration) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the reference data editable — categories, entity billability, member profiles, and effective-dated rates — behind `canManageProfiles`, with every write audited, and close the cost-omission gap that entering a real rate would otherwise open.

**Architecture:** Server-first, continuing Phase 1's pure/thin split: every rule is a pure function with unit tests, and the thin layer executes SQL. This phase introduces two things Phase 1 did not have — a write path, and the first use of `time_audit_event`. All four write surfaces share one audit writer that joins the caller's transaction, so an audited change and its event commit together or not at all.

**Tech Stack:** TypeScript, Express, `mysql2/promise` against `argosPool`, Vitest, React + Tailwind, `lucide-react`.

**Spec:** [`docs/superpowers/specs/2026-08-16-argos-time-tracking-design.md`](../specs/2026-08-16-argos-time-tracking-design.md) — §6a (category and entity administration), §7 (API surface), §2.2 (cost restriction).

## Staging

Tasks 1–6 deliver editable categories and entity billability and are shippable on their own; no compensation data is involved. Tasks 7–11 add profiles and rates. **Task 2 must land before any screen displays a rate.**

## Global Constraints

- **Package manager is `pnpm`.** Never `npm` or `yarn`. Install with an explicit filter.
- **Only `argosPool`**, imported from `config/database`. `dataPool` and `poolarooPool` are legacy and must never be used.
- **Parameterised queries only.** Never interpolate a *value* into SQL. A column list chosen from a boolean whitelist is not a value — see Task 2.
- **Acquire a connection, use it, release it in a `finally` block.**
- **Every reference-data write runs in a transaction with its audit event.** Begin, write, audit, commit; roll back on any error.
- **No DDL and no migration runner.** Every table this phase writes already exists.
- **Never `DELETE FROM`** except the one narrowly-scoped rate deletion in Task 10, gated by Task 9's rule.
- **All types live in `packages/types/src/time/`.** Never declare an interface or type alias inside a service, controller, or component file.
- **Every file starts with a path comment**, e.g. `// apps/server/src/modules/time/services/audit.ts`.
- **Pure logic lives in a file importing nothing that reaches `config/database`.** `config/env.ts` calls `process.exit(1)` at import time, so a test importing a database-touching module kills the whole vitest run. A pure sibling lives beside its thin partner and is re-exported from it. **No `vi.mock` anywhere** — if a test seems to need one, the file boundary is wrong.
- **Local dates are `'YYYY-MM-DD'` strings, not `Date` objects.** Never format a driver-returned `Date` with `toISOString()`; mysql2 returns DATE at local midnight and this repo has been bitten three times by the off-by-one. Build from local components — see `services/rowMappers.ts`.
- **Do not modify shared services** — `database.ts`, `authService.ts`, `sessionService.ts`, `passport.ts`, `apps/client/src/shared/`, `BaseFiltersContext.tsx`.
- **All client API calls use `env.API_URL`** with `credentials: 'include'`. Never hardcode `localhost`.
- **Every component supports both themes** via Tailwind `dark:` variants. Brand blue is `text-[#346ED9] dark:text-[#4A88FB]`; font is Inter.
- **Never create mock or sample data.**
- **TypeScript is strict with `noUncheckedIndexedAccess`.** Vitest transpiles without typechecking, so run `pnpm --filter @argos/server typecheck` as well as `build`.
- **Work on a feature branch off `feature/time-tracking-spec`.** Task 1 creates it; Phase 1 has not landed on `main`.

## Decisions already made

Settled with the project owner. Do not re-open them.

1. **Rates are effective from go-live only.** Nobody backdates a rate to cover imported Harvest history, so imported 2026 entries show hours with no cost, and utilization renders `N/A` for those weeks. Expected, not a bug. A backdated row remains possible later.
2. **Rate rows are supersede-only.** A saved rate is never edited in place; a correction is a new row with a later `effective_from`. **Exception:** a rate row may be *deleted* while no time entry exists for that profile on or after its `effective_from`. Before go-live every typo is fixable; afterwards anything that has costed an entry is immutable. Task 9 encodes this.
3. **A category's `code` is immutable and categories are never deleted.** Retiring one sets `is_selectable = 0`. Five foreign keys point at `time_category`, and `time_import_rule` maps Harvest project/task pairs by `code`.

## Schema facts this phase relies on

Verified against the live database. Do not re-derive them.

- `time_category` holds 19 rows, 18 selectable. `time_entity_config` holds 103, one per client. `time_profile` and `time_profile_rate` are **empty**; this phase fills them.
- `clients` primary key is `record_id INT AUTO_INCREMENT`. `clients.id` is a *different* nullable `varchar(255)`. Foreign keys target `record_id`.
- `user.id` is signed `int`; there are 34 users. `time_profile.user_id` is nullable with a `UNIQUE` key — MySQL permits multiple NULLs, deliberately, so departed staff can hold a profile with no login.
- `time_profile_rate` has `UNIQUE KEY uq_tpr_profile_from (profile_id, effective_from)`; two rates cannot share an effective date for one profile.
- `time_audit_event.prior_value` and `new_value` are `JSON NULL`; `actor_user_id` is `NOT NULL` with an FK to `user(id)`; `occurred_at_utc` is `DATETIME NOT NULL`.
- `time_category.category_type` is `enum('module','leave','legacy')`; `clients.entity_type` is `enum('external','internal','lab')`.

## File Structure

| File | Responsibility |
| --- | --- |
| `packages/types/src/time/index.ts` | Add audit, category-write, profile-write and rate types; change `ProfileWithRate` for the cost fix. No logic. |
| `apps/server/src/modules/time/services/audit.ts` | Build a `time_audit_event` insert. Pure. |
| `apps/server/src/modules/time/services/auditWriter.ts` | Insert an audit event on a caller-supplied connection. |
| `apps/server/src/modules/time/services/categoryRules.ts` | Which category fields may change, and their validation. Pure. |
| `apps/server/src/modules/time/services/categoryWrites.ts` | Category insert and update, each in a transaction. |
| `apps/server/src/modules/time/services/entityConfigWrites.ts` | Billability update in a transaction. |
| `apps/server/src/modules/time/services/profileRules.ts` | Profile validation, including IANA timezone. Pure. |
| `apps/server/src/modules/time/services/profileWrites.ts` | Profile insert and update, each in a transaction. |
| `apps/server/src/modules/time/services/rateRules.ts` | Supersede-only and the deletion rule. Pure. |
| `apps/server/src/modules/time/services/rateWrites.ts` | Rate insert and the gated delete. |
| `apps/server/src/modules/time/services/profiles.ts` | *(exists)* gains capability-driven column selection — Task 2. |
| `apps/server/src/modules/time/redactRates.ts` | *(exists — **deleted** in Task 2)* superseded by real column omission. |
| `apps/server/src/modules/time/controller.ts` | *(exists)* gains the write handlers. |
| `apps/server/src/modules/time/routes.ts` | *(exists)* gains the admin write routes. |
| `apps/client/src/modules/time/apiClient.ts` | `getJson` / `sendJson` shared by this module's screens. |
| `apps/client/src/modules/time/setup/TimeSetup.tsx` | *(exists)* becomes editable for admins. |
| `apps/client/src/modules/time/setup/CategoryRow.tsx` | One category row, read or edit. |
| `apps/client/src/modules/time/profiles/TimeProfiles.tsx` | Profile list and editor. |
| `apps/client/src/modules/time/profiles/RateHistory.tsx` | A profile's dated rates; add and delete. |

---

### Task 1: Audit event writer

Every write in this phase emits a `time_audit_event`. Nothing has written to that table before, so this task establishes the pattern the rest of the module — and Phases 2 through 5 — will follow. The pure part builds the insert; the thin part executes it on a connection the caller already owns, so the event shares the caller's transaction.

**Files:**
- Create: `apps/server/src/modules/time/services/audit.ts`
- Create: `apps/server/src/modules/time/services/audit.test.ts`
- Create: `apps/server/src/modules/time/services/auditWriter.ts`
- Modify: `packages/types/src/time/index.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces:
  - `TimeAuditAction` and `TimeAuditEventInput` in `@argos/types`
  - `buildAuditInsert(event: TimeAuditEventInput): { sql: string; params: (string | number | null)[] }`
  - `writeAuditEvent(connection: PoolConnection, event: TimeAuditEventInput): Promise<void>`

- [ ] **Step 1: Create the branch**

```bash
git checkout feature/time-tracking-spec
git checkout -b feature/time-tracking-phase-1b
git branch --show-current
ls apps/server/src/modules/time/services/rowMappers.ts
```

Expected: `feature/time-tracking-phase-1b`, and the Phase 1 file exists.

- [ ] **Step 2: Add the audit types**

In `packages/types/src/time/index.ts`:

```ts
/** Audit actions this module writes. The column is VARCHAR(64), not an enum,
 *  so later phases add members here without a schema change. */
export type TimeAuditAction =
  | 'category.create'
  | 'category.update'
  | 'entity_config.update'
  | 'profile.create'
  | 'profile.update'
  | 'rate.create'
  | 'rate.delete';

export interface TimeAuditEventInput {
  actorUserId: number;
  action: TimeAuditAction;
  recordType: 'time_category' | 'time_entity_config' | 'time_profile' | 'time_profile_rate';
  recordId: number;
  /** State before the change. Null for a create. */
  priorValue: Record<string, unknown> | null;
  /** State after the change. Null for a delete. */
  newValue: Record<string, unknown> | null;
  reason: string | null;
}
```

- [ ] **Step 3: Write the failing test**

Create `apps/server/src/modules/time/services/audit.test.ts`:

```ts
// apps/server/src/modules/time/services/audit.test.ts
import { describe, it, expect } from 'vitest';
import type { TimeAuditEventInput } from '@argos/types';
import { buildAuditInsert } from './audit';

const base: TimeAuditEventInput = {
  actorUserId: 5,
  action: 'category.update',
  recordType: 'time_category',
  recordId: 7,
  priorValue: { displayName: 'Old' },
  newValue: { displayName: 'New' },
  reason: null,
};

describe('buildAuditInsert', () => {
  it('parameterises every value', () => {
    const { sql, params } = buildAuditInsert(base);
    expect(sql).toContain('INSERT INTO time_audit_event');
    expect((sql.match(/\?/g) ?? []).length).toBe(params.length);
    expect(sql).not.toContain('category.update');
    expect(sql).not.toContain('Old');
  });

  it('serialises prior and new value as JSON strings', () => {
    const { params } = buildAuditInsert(base);
    expect(params).toContain(JSON.stringify({ displayName: 'Old' }));
    expect(params).toContain(JSON.stringify({ displayName: 'New' }));
  });

  it('passes a null prior value through as null, not the string "null"', () => {
    const { params } = buildAuditInsert({ ...base, action: 'category.create', priorValue: null });
    expect(params).toContain(null);
    expect(params).not.toContain('null');
  });

  it('passes a null new value through for a delete', () => {
    const { params } = buildAuditInsert({ ...base, action: 'rate.delete', newValue: null });
    expect(params.filter((p) => p === null).length).toBeGreaterThan(0);
  });

  it('stamps occurred_at_utc in SQL rather than from the app clock', () => {
    const { sql } = buildAuditInsert(base);
    expect(sql).toContain('UTC_TIMESTAMP()');
  });

  it('rejects a reason longer than the column', () => {
    expect(() => buildAuditInsert({ ...base, reason: 'x'.repeat(501) }))
      .toThrow(/reason/);
  });

  it('accepts a reason at exactly the column length', () => {
    expect(() => buildAuditInsert({ ...base, reason: 'x'.repeat(500) })).not.toThrow();
  });
});
```

- [ ] **Step 4: Run the test and verify it fails**

```bash
pnpm --filter @argos/server test
```

Expected: FAIL — `Failed to resolve import "./audit"`.

- [ ] **Step 5: Write the pure builder**

Create `apps/server/src/modules/time/services/audit.ts`:

```ts
// apps/server/src/modules/time/services/audit.ts
import type { TimeAuditEventInput } from '@argos/types';

/** `time_audit_event.reason` is VARCHAR(500). */
export const MAX_AUDIT_REASON_LENGTH = 500;

/**
 * The insert for one audit event.
 *
 * `occurred_at_utc` comes from `UTC_TIMESTAMP()` rather than the Node process
 * clock, so every event in a transaction shares the database's notion of now
 * and a skewed app server cannot misorder the trail.
 *
 * Pure: imports only a type, so it can be unit tested without the server's
 * environment validation running at import time.
 */
export function buildAuditInsert(
  event: TimeAuditEventInput,
): { sql: string; params: (string | number | null)[] } {
  if (event.reason !== null && event.reason.length > MAX_AUDIT_REASON_LENGTH) {
    throw new Error(
      `reason is ${event.reason.length} characters, exceeding the ${MAX_AUDIT_REASON_LENGTH}-character column`,
    );
  }

  const sql =
    `INSERT INTO time_audit_event
       (actor_user_id, action, record_type, record_id, prior_value, new_value, reason, occurred_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`;

  return {
    sql,
    params: [
      event.actorUserId,
      event.action,
      event.recordType,
      event.recordId,
      event.priorValue === null ? null : JSON.stringify(event.priorValue),
      event.newValue === null ? null : JSON.stringify(event.newValue),
      event.reason,
    ],
  };
}
```

- [ ] **Step 6: Run the tests and verify they pass**

```bash
pnpm --filter @argos/server test
pnpm --filter @argos/server build
pnpm --filter @argos/server typecheck
```

Expected: PASS, 207 tests (200 from Phase 1 plus 7). Build and typecheck exit 0.

- [ ] **Step 7: Write the thin writer**

Create `apps/server/src/modules/time/services/auditWriter.ts`:

```ts
// apps/server/src/modules/time/services/auditWriter.ts
import type { PoolConnection } from 'mysql2/promise';
import type { TimeAuditEventInput } from '@argos/types';
import { buildAuditInsert } from './audit';

export { buildAuditInsert, MAX_AUDIT_REASON_LENGTH } from './audit';

/**
 * Write one audit event on a connection the caller already owns.
 *
 * Takes the connection rather than acquiring its own on purpose: the event must
 * join the caller's transaction, so a change and the record of that change
 * commit together or not at all. A writer that opened its own connection could
 * leave an event behind after the change it describes was rolled back.
 */
export async function writeAuditEvent(
  connection: PoolConnection,
  event: TimeAuditEventInput,
): Promise<void> {
  const { sql, params } = buildAuditInsert(event);
  await connection.execute(sql, params);
}
```

- [ ] **Step 8: Verify it compiles and commit**

```bash
pnpm --filter @argos/server build
pnpm --filter @argos/server typecheck
git add apps/server/src/modules/time/services/audit.ts apps/server/src/modules/time/services/audit.test.ts apps/server/src/modules/time/services/auditWriter.ts packages/types/src/time/index.ts
git commit -m "feat(time): add the audit event writer"
```

---

### Task 2: Close the cost-omission gap

Spec §2.2 requires that an unauthorized request never has cost columns placed in the `SELECT`. Phase 1 shipped a stopgap instead: `services/profiles.ts` selects `cost_rate` and `billable_rate` for every caller and `redactProfileRates` zeroes them afterwards. That was safe only while `time_profile_rate` was empty. **Task 8 fills it**, so this must land first.

Zeroing is not omission: the keys remain, and `0` is indistinguishable from a genuine zero rate, so a later consumer can compute and publish a wrong figure. The fix is a response type where cost is *absent* and a column list chosen from the caller's capability before any row is read.

**Files:**
- Modify: `packages/types/src/time/index.ts`
- Modify: `apps/server/src/modules/time/services/profiles.ts`
- Modify: `apps/server/src/modules/time/services/rowMappers.ts`
- Modify: `apps/server/src/modules/time/services/rowMappers.test.ts`
- Modify: `apps/server/src/modules/time/controller.ts`
- Delete: `apps/server/src/modules/time/redactRates.ts`
- Delete: `apps/server/src/modules/time/redactRates.test.ts`

**Interfaces:**
- Consumes: `mapProfileRow` from `services/rowMappers.ts`. **Not** `resolveRateFor`: that function's signature takes `TimeProfileRate[]` with cost required, which a cost-omitted view cannot satisfy, so this query expresses the greatest-effective-date rule in SQL instead. Say so in a comment where the query does it — a second expression of that rule is a real duplication risk and the next reader deserves to know why it exists.
- Produces:
  - `ProfileRateView` in `@argos/types` — `costRate` and `billableRate` are **optional**
  - `ProfileWithRate.effectiveRate: ProfileRateView | null`
  - `listProfiles(asOf: LocalDate, options: { includeCost: boolean }): Promise<ProfileWithRate[]>`
  - `mapRateViewRow(row: RowDataPacket, includeCost: boolean): ProfileRateView`

**The test count drops by 5 in this task.** `redactRates.test.ts` is deleted along with the function it covered. That is correct, not a regression — the mechanism it tested no longer exists. Report the number you observe.

- [ ] **Step 1: Change the types**

In `packages/types/src/time/index.ts`, replace `ProfileWithRate`'s rate type:

```ts
/**
 * A rate as returned to a caller.
 *
 * `costRate` and `billableRate` are optional because they are omitted from the
 * SQL SELECT entirely for a caller without `canViewCost` (spec §2.2). Absent
 * means "you may not see this", which is distinguishable from a real zero —
 * unlike the zeroing this replaced.
 */
export interface ProfileRateView {
  id: number;
  profileId: number;
  effectiveFrom: LocalDate;
  roleName: string;
  expectedWeeklyHours: number;
  costRate?: number;
  billableRate?: number;
}

export interface ProfileWithRate {
  profile: TimeProfile;
  /** Null when the profile has no rate effective on or before that date. */
  effectiveRate: ProfileRateView | null;
}
```

Leave `TimeProfileRate` in place — Task 10 still writes full rate rows and Task 9's rules operate on them.

- [ ] **Step 2: Write the failing mapper test**

Append to `apps/server/src/modules/time/services/rowMappers.test.ts`:

```ts
describe('mapRateViewRow', () => {
  const row = {
    id: 3, profile_id: 7, effective_from: new Date(2026, 8, 1),
    role_name: 'Strategist', expected_weekly_hours: '40.00',
    cost_rate: '55.00', billable_rate: '120.00',
  } as unknown as RowDataPacket;

  it('includes cost fields when the caller may see them', () => {
    const view = mapRateViewRow(row, true);
    expect(view.costRate).toBe(55);
    expect(view.billableRate).toBe(120);
  });

  it('omits the cost keys entirely when the caller may not', () => {
    const view = mapRateViewRow(row, false);
    expect('costRate' in view).toBe(false);
    expect('billableRate' in view).toBe(false);
  });

  it('keeps role and expected hours for an unauthorized caller', () => {
    const view = mapRateViewRow(row, false);
    expect(view.roleName).toBe('Strategist');
    expect(view.expectedWeeklyHours).toBe(40);
  });

  it('formats effective_from from local components', () => {
    expect(mapRateViewRow(row, false).effectiveFrom).toBe('2026-09-01');
  });
});
```

- [ ] **Step 3: Run the test and verify it fails**

```bash
pnpm --filter @argos/server test
```

Expected: FAIL — `mapRateViewRow is not exported`.

- [ ] **Step 4: Add the mapper**

In `apps/server/src/modules/time/services/rowMappers.ts`:

```ts
/**
 * A rate row as a view for one caller.
 *
 * `includeCost` decides whether the cost keys exist at all. It reflects whether
 * the columns were selected, not whether to blank them — the caller passes the
 * same flag it used to build the SELECT, so an unauthorized response cannot
 * carry a cost key even by accident.
 */
export function mapRateViewRow(row: RowDataPacket, includeCost: boolean): ProfileRateView {
  const effectiveFrom = toLocalDate(row.effective_from);
  if (effectiveFrom === null) {
    throw new Error('time_profile_rate.effective_from must not be null');
  }

  const view: ProfileRateView = {
    id: Number(row.id),
    profileId: Number(row.profile_id),
    effectiveFrom,
    roleName: String(row.role_name),
    expectedWeeklyHours: toNumber(row.expected_weekly_hours),
  };

  if (includeCost) {
    view.costRate = toNumber(row.cost_rate);
    view.billableRate = toNumber(row.billable_rate);
  }

  return view;
}
```

Add `ProfileRateView` to the type import at the top.

- [ ] **Step 5: Make the SELECT capability-driven**

Rewrite the rate query in `apps/server/src/modules/time/services/profiles.ts`:

```ts
/** Rate columns every caller may see. */
const RATE_COLUMNS = ['id', 'profile_id', 'effective_from', 'role_name', 'expected_weekly_hours'] as const;
/** Added only for a caller with `canViewCost` (spec §2.2). */
const RATE_COST_COLUMNS = ['cost_rate', 'billable_rate'] as const;

/**
 * Profiles with the rate effective on `asOf`.
 *
 * `options.includeCost` chooses the column list before any row is read, which
 * is what spec §2.2 means by "enforced by omission". The list is assembled from
 * two module-level constants and a boolean — no request value reaches the SQL
 * string, so this is not value interpolation.
 */
export async function listProfiles(
  asOf: LocalDate,
  options: { includeCost: boolean },
): Promise<ProfileWithRate[]> {
  const columns = options.includeCost
    ? [...RATE_COLUMNS, ...RATE_COST_COLUMNS]
    : [...RATE_COLUMNS];

  const connection = await argosPool.getConnection();
  try {
    const [profileRows] = await connection.execute<RowDataPacket[]>(
      `SELECT id, user_id, display_name, timezone, is_paid_hourly, is_active, tracking_start_date
         FROM time_profile
        ORDER BY display_name`,
    );

    const [rateRows] = await connection.execute<RowDataPacket[]>(
      `SELECT ${columns.join(', ')}
         FROM time_profile_rate
        WHERE effective_from <= ?
        ORDER BY profile_id, effective_from`,
      [asOf],
    );

    return profileRows.map((profileRow) => {
      const profile = mapProfileRow(profileRow);
      const mine = rateRows.filter((r) => Number(r.profile_id) === profile.id);
      const chosen = mine.length === 0 ? null : mine[mine.length - 1]!;
      return {
        profile,
        effectiveRate: chosen === null ? null : mapRateViewRow(chosen, options.includeCost),
      };
    });
  } finally {
    connection.release();
  }
}
```

The `WHERE effective_from <= ?` moves rate selection into SQL and the trailing row of each profile's ordered group is the greatest effective date at or before `asOf` — the same rule `resolveRateFor` applies, without needing every historical row in memory.

- [ ] **Step 6: Delete the stopgap and update the controller**

```bash
git rm apps/server/src/modules/time/redactRates.ts apps/server/src/modules/time/redactRates.test.ts
```

In `controller.ts`, remove the `redactProfileRates` import and re-export, and pass the capability straight through:

```ts
const profiles = await listProfiles(asOf, { includeCost: capabilities.canViewCost });
res.json({ success: true, data: profiles });
```

- [ ] **Step 7: Verify and commit**

```bash
pnpm --filter @argos/types build
pnpm --filter @argos/server test
pnpm --filter @argos/server build
pnpm --filter @argos/server typecheck
pnpm --filter @argos/client build
```

Expected: 206 tests (207 minus the 5 deleted, plus the 4 added). Report the number you observe rather than forcing it. All four commands exit 0.

```bash
git add -A apps/server/src/modules/time packages/types/src/time/index.ts
git commit -m "fix(time): omit cost columns from the SELECT instead of zeroing them"
```

---

### Task 3: Category write rules

Which fields on a category may change, and what a valid change looks like. Pure, so every rule is unit tested before anything writes.

**Files:**
- Create: `apps/server/src/modules/time/services/categoryRules.ts`
- Create: `apps/server/src/modules/time/services/categoryRules.test.ts`
- Modify: `packages/types/src/time/index.ts`

**Interfaces:**
- Consumes: `TimeCategory`, `TimeCategoryType` from `@argos/types`.
- Produces:
  - `CategoryCreateInput`, `CategoryUpdateInput` in `@argos/types`
  - `EDITABLE_CATEGORY_FIELDS: readonly (keyof CategoryUpdateInput)[]`
  - `validateCategoryCreate(input: unknown): CategoryCreateInput` — throws with a field-named message
  - `validateCategoryUpdate(input: unknown): CategoryUpdateInput` — throws; rejects `code`
  - `isCodeTaken(code: string, existing: readonly Pick<TimeCategory, 'code'>[]): boolean`

- [ ] **Step 1: Add the input types**

In `packages/types/src/time/index.ts`:

```ts
export interface CategoryCreateInput {
  code: string;
  displayName: string;
  categoryType: TimeCategoryType;
  systemArea: string | null;
  isSelectable: boolean;
  displayOrder: number;
}

/** Every field an admin may change after creation. `code` is absent by design:
 *  time_import_rule maps Harvest project/task pairs to categories by code. */
export interface CategoryUpdateInput {
  displayName?: string;
  categoryType?: TimeCategoryType;
  systemArea?: string | null;
  isSelectable?: boolean;
  displayOrder?: number;
}
```

- [ ] **Step 2: Write the failing test**

Create `apps/server/src/modules/time/services/categoryRules.test.ts`:

```ts
// apps/server/src/modules/time/services/categoryRules.test.ts
import { describe, it, expect } from 'vitest';
import { validateCategoryCreate, validateCategoryUpdate, isCodeTaken } from './categoryRules';

const valid = {
  code: 'client_strategy',
  displayName: 'Client Strategy',
  categoryType: 'module',
  systemArea: 'SEM',
  isSelectable: true,
  displayOrder: 20,
};

describe('validateCategoryCreate', () => {
  it('accepts a well-formed category', () => {
    expect(validateCategoryCreate(valid).code).toBe('client_strategy');
  });

  it('rejects a code that is not lower snake case', () => {
    expect(() => validateCategoryCreate({ ...valid, code: 'Client Strategy' })).toThrow(/code/);
  });

  it('rejects an empty display name', () => {
    expect(() => validateCategoryCreate({ ...valid, displayName: '  ' })).toThrow(/displayName/);
  });

  it('rejects a category type outside the enum', () => {
    expect(() => validateCategoryCreate({ ...valid, categoryType: 'billable' })).toThrow(/categoryType/);
  });

  it('accepts a null system area', () => {
    expect(validateCategoryCreate({ ...valid, systemArea: null }).systemArea).toBeNull();
  });

  it('rejects a negative display order', () => {
    expect(() => validateCategoryCreate({ ...valid, displayOrder: -1 })).toThrow(/displayOrder/);
  });
});

describe('validateCategoryUpdate', () => {
  it('accepts a single changed field', () => {
    expect(validateCategoryUpdate({ displayName: 'Renamed' })).toEqual({ displayName: 'Renamed' });
  });

  it('rejects an attempt to change the code', () => {
    expect(() => validateCategoryUpdate({ code: 'something_else' })).toThrow(/code/);
  });

  it('rejects an empty patch, which would write an audit event for no change', () => {
    expect(() => validateCategoryUpdate({})).toThrow(/no fields/);
  });

  it('rejects an unknown field rather than silently dropping it', () => {
    expect(() => validateCategoryUpdate({ colour: 'red' })).toThrow(/colour/);
  });

  it('allows retiring a category by clearing isSelectable', () => {
    expect(validateCategoryUpdate({ isSelectable: false })).toEqual({ isSelectable: false });
  });
});

describe('isCodeTaken', () => {
  it('is true for an existing code', () => {
    expect(isCodeTaken('paid_leave', [{ code: 'paid_leave' }])).toBe(true);
  });

  it('is false for a free code', () => {
    expect(isCodeTaken('new_code', [{ code: 'paid_leave' }])).toBe(false);
  });
});
```

- [ ] **Step 3: Run the test and verify it fails**

```bash
pnpm --filter @argos/server test
```

Expected: FAIL — `Failed to resolve import "./categoryRules"`.

- [ ] **Step 4: Write the rules**

Create `apps/server/src/modules/time/services/categoryRules.ts`:

```ts
// apps/server/src/modules/time/services/categoryRules.ts
import type { CategoryCreateInput, CategoryUpdateInput, TimeCategory, TimeCategoryType } from '@argos/types';

const CATEGORY_TYPES: readonly TimeCategoryType[] = ['module', 'leave', 'legacy'];
const CODE_PATTERN = /^[a-z][a-z0-9_]*$/;

/**
 * Fields an admin may change after creation.
 *
 * `code` is deliberately absent. time_import_rule maps Harvest project/task
 * pairs to categories by code and the reconciliation figures are keyed on it,
 * so changing one silently invalidates the migration audit trail (spec §6a.1).
 */
export const EDITABLE_CATEGORY_FIELDS = [
  'displayName', 'categoryType', 'systemArea', 'isSelectable', 'displayOrder',
] as const satisfies readonly (keyof CategoryUpdateInput)[];

function asRecord(input: unknown, what: string): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error(`${what} must be an object`);
  }
  return input as Record<string, unknown>;
}

function requireText(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${field} must be a non-empty string`);
  }
  if (value.length > max) throw new Error(`${field} exceeds ${max} characters`);
  return value.trim();
}

function requireOrder(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new Error('displayOrder must be a non-negative integer');
  }
  return value;
}

function requireType(value: unknown): TimeCategoryType {
  if (typeof value !== 'string' || !CATEGORY_TYPES.includes(value as TimeCategoryType)) {
    throw new Error(`categoryType must be one of ${CATEGORY_TYPES.join(', ')}`);
  }
  return value as TimeCategoryType;
}

function optionalArea(value: unknown): string | null {
  if (value === null) return null;
  return requireText(value, 'systemArea', 64);
}

export function validateCategoryCreate(input: unknown): CategoryCreateInput {
  const raw = asRecord(input, 'category');
  const code = requireText(raw.code, 'code', 64);
  if (!CODE_PATTERN.test(code)) {
    throw new Error('code must be lower snake case, starting with a letter');
  }
  if (typeof raw.isSelectable !== 'boolean') {
    throw new Error('isSelectable must be a boolean');
  }
  return {
    code,
    displayName: requireText(raw.displayName, 'displayName', 128),
    categoryType: requireType(raw.categoryType),
    systemArea: optionalArea(raw.systemArea),
    isSelectable: raw.isSelectable,
    displayOrder: requireOrder(raw.displayOrder),
  };
}

export function validateCategoryUpdate(input: unknown): CategoryUpdateInput {
  const raw = asRecord(input, 'patch');

  if ('code' in raw) {
    throw new Error('code cannot be changed: import rules and reconciliation figures are keyed on it');
  }
  for (const key of Object.keys(raw)) {
    if (!(EDITABLE_CATEGORY_FIELDS as readonly string[]).includes(key)) {
      throw new Error(`${key} is not an editable field`);
    }
  }

  const patch: CategoryUpdateInput = {};
  if ('displayName' in raw) patch.displayName = requireText(raw.displayName, 'displayName', 128);
  if ('categoryType' in raw) patch.categoryType = requireType(raw.categoryType);
  if ('systemArea' in raw) patch.systemArea = optionalArea(raw.systemArea);
  if ('displayOrder' in raw) patch.displayOrder = requireOrder(raw.displayOrder);
  if ('isSelectable' in raw) {
    if (typeof raw.isSelectable !== 'boolean') throw new Error('isSelectable must be a boolean');
    patch.isSelectable = raw.isSelectable;
  }

  if (Object.keys(patch).length === 0) {
    throw new Error('no fields to update');
  }
  return patch;
}

export function isCodeTaken(code: string, existing: readonly Pick<TimeCategory, 'code'>[]): boolean {
  return existing.some((c) => c.code === code);
}
```

- [ ] **Step 5: Run the tests, verify, commit**

```bash
pnpm --filter @argos/server test
pnpm --filter @argos/server build
pnpm --filter @argos/server typecheck
```

Expected: PASS, 13 more tests than Task 2 left you with. Build and typecheck exit 0.

```bash
git add apps/server/src/modules/time/services/categoryRules.ts apps/server/src/modules/time/services/categoryRules.test.ts packages/types/src/time/index.ts
git commit -m "feat(time): add category write validation"
```

---

### Task 4: Category write services and endpoints

Execute the validated changes, each with its audit event, in one transaction.

**Files:**
- Create: `apps/server/src/modules/time/services/categoryWrites.ts`
- Modify: `apps/server/src/modules/time/controller.ts`
- Modify: `apps/server/src/modules/time/routes.ts`

**Interfaces:**
- Consumes: `validateCategoryCreate`, `validateCategoryUpdate`, `isCodeTaken` from `./services/categoryRules`; `writeAuditEvent` from `./services/auditWriter`; `mapCategoryRow` from `./services/rowMappers`.
- Produces:
  - `createCategory(input: CategoryCreateInput, actorUserId: number): Promise<TimeCategory>`
  - `updateCategory(id: number, patch: CategoryUpdateInput, actorUserId: number): Promise<TimeCategory>`
  - `POST /api/time/admin/categories`, `PATCH /api/time/admin/categories/:id`

- [ ] **Step 1: Write the service**

Create `apps/server/src/modules/time/services/categoryWrites.ts`:

```ts
// apps/server/src/modules/time/services/categoryWrites.ts
import type { RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import type { CategoryCreateInput, CategoryUpdateInput, TimeCategory } from '@argos/types';
import { argosPool } from '../../../config/database';
import { writeAuditEvent } from './auditWriter';
import { mapCategoryRow } from './rowMappers';

/** Patch field -> column. The only place this mapping exists. */
const COLUMN_FOR: Record<keyof CategoryUpdateInput, string> = {
  displayName: 'display_name',
  categoryType: 'category_type',
  systemArea: 'system_area',
  isSelectable: 'is_selectable',
  displayOrder: 'display_order',
};

async function readCategory(
  connection: { execute: <T>(sql: string, params: unknown[]) => Promise<[T, unknown]> },
  id: number,
): Promise<TimeCategory> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT id, code, display_name, category_type, system_area, is_selectable, display_order
       FROM time_category WHERE id = ?`,
    [id],
  );
  const row = rows[0];
  if (!row) throw new Error(`no category with id ${id}`);
  return mapCategoryRow(row);
}

export async function createCategory(
  input: CategoryCreateInput,
  actorUserId: number,
): Promise<TimeCategory> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const [result] = await connection.execute<ResultSetHeader>(
      `INSERT INTO time_category
         (code, display_name, category_type, system_area, is_selectable, display_order)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        input.code, input.displayName, input.categoryType,
        input.systemArea, input.isSelectable ? 1 : 0, input.displayOrder,
      ],
    );

    const created = await readCategory(connection, result.insertId);

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'category.create',
      recordType: 'time_category',
      recordId: created.id,
      priorValue: null,
      newValue: created as unknown as Record<string, unknown>,
      reason: null,
    });

    await connection.commit();
    return created;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function updateCategory(
  id: number,
  patch: CategoryUpdateInput,
  actorUserId: number,
): Promise<TimeCategory> {
  const entries = Object.entries(patch) as [keyof CategoryUpdateInput, unknown][];

  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    // Read inside the transaction so the audited prior value is the state the
    // update actually replaced, not something a concurrent write changed since.
    const prior = await readCategory(connection, id);

    const assignments = entries.map(([field]) => `${COLUMN_FOR[field]} = ?`).join(', ');
    const values = entries.map(([field, value]) =>
      field === 'isSelectable' ? (value === true ? 1 : 0) : (value as string | number | null),
    );

    await connection.execute(
      `UPDATE time_category SET ${assignments} WHERE id = ?`,
      [...values, id],
    );

    const updated = await readCategory(connection, id);

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'category.update',
      recordType: 'time_category',
      recordId: id,
      priorValue: prior as unknown as Record<string, unknown>,
      newValue: updated as unknown as Record<string, unknown>,
      reason: null,
    });

    await connection.commit();
    return updated;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
```

`assignments` is built from `COLUMN_FOR`, a module-level whitelist keyed by a validated field name — no request value reaches the SQL string.

- [ ] **Step 2: Add the handlers**

In `apps/server/src/modules/time/controller.ts`:

```ts
async createCategory(req: Request, res: Response): Promise<void> {
  const capabilities = req.timeCapabilities;
  if (!capabilities) {
    res.status(500).json({ success: false, error: 'Capabilities not resolved' });
    return;
  }
  if (!capabilities.canManageProfiles) {
    res.status(403).json({ success: false, error: 'Reference data management access required' });
    return;
  }
  const actorUserId = Number(req.user?.id);
  try {
    const input = validateCategoryCreate(req.body);
    const existing = await listCategories();
    if (isCodeTaken(input.code, existing)) {
      res.status(409).json({ success: false, error: `code "${input.code}" already exists` });
      return;
    }
    res.status(201).json({ success: true, data: await createCategory(input, actorUserId) });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid category';
    console.error('[time] createCategory failed:', error);
    res.status(400).json({ success: false, error: message });
  }
},

async updateCategory(req: Request, res: Response): Promise<void> {
  const capabilities = req.timeCapabilities;
  if (!capabilities) {
    res.status(500).json({ success: false, error: 'Capabilities not resolved' });
    return;
  }
  if (!capabilities.canManageProfiles) {
    res.status(403).json({ success: false, error: 'Reference data management access required' });
    return;
  }
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ success: false, error: 'id must be a positive integer' });
    return;
  }
  const actorUserId = Number(req.user?.id);
  try {
    const patch = validateCategoryUpdate(req.body);
    res.json({ success: true, data: await updateCategory(id, patch, actorUserId) });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid patch';
    console.error('[time] updateCategory failed:', error);
    res.status(400).json({ success: false, error: message });
  }
},
```

- [ ] **Step 3: Add the routes**

In `apps/server/src/modules/time/routes.ts`, after the existing admin route:

```ts
router.post('/admin/categories', timeController.createCategory);
router.patch('/admin/categories/:id', timeController.updateCategory);
```

- [ ] **Step 4: Verify and commit**

```bash
pnpm --filter @argos/server test
pnpm --filter @argos/server build
pnpm --filter @argos/server typecheck
```

Expected: the same test count as Task 3 — this task adds no unit tests, because every rule it relies on is already covered and the rest is SQL that needs a database. Build and typecheck exit 0.

```bash
git add apps/server/src/modules/time
git commit -m "feat(time): add category create and update endpoints"
```

---

### Task 5: Entity billability write

One field, one endpoint, same transaction-plus-audit shape.

**Files:**
- Create: `apps/server/src/modules/time/services/entityConfigWrites.ts`
- Modify: `apps/server/src/modules/time/controller.ts`
- Modify: `apps/server/src/modules/time/routes.ts`

**Interfaces:**
- Consumes: `writeAuditEvent` from `./services/auditWriter`.
- Produces:
  - `setEntityBillability(clientRecordId: number, defaultBillable: boolean, actorUserId: number): Promise<void>`
  - `PUT /api/time/admin/entity-config/:clientRecordId`

- [ ] **Step 1: Write the service**

Create `apps/server/src/modules/time/services/entityConfigWrites.ts`:

```ts
// apps/server/src/modules/time/services/entityConfigWrites.ts
import type { RowDataPacket } from 'mysql2/promise';
import { argosPool } from '../../../config/database';
import { writeAuditEvent } from './auditWriter';

/**
 * Set one entity's billability default.
 *
 * An upsert rather than an update: Phase 1's seed gave every current client a
 * row, but a client added since would have none, and an admin editing that
 * client must not silently write nothing.
 */
export async function setEntityBillability(
  clientRecordId: number,
  defaultBillable: boolean,
  actorUserId: number,
): Promise<void> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const [priorRows] = await connection.execute<RowDataPacket[]>(
      `SELECT default_billable FROM time_entity_config WHERE client_record_id = ?`,
      [clientRecordId],
    );
    const priorRow = priorRows[0];
    const priorValue = priorRow
      ? { defaultBillable: Boolean(priorRow.default_billable) }
      : null;

    await connection.execute(
      `INSERT INTO time_entity_config (client_record_id, default_billable, updated_by)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE default_billable = VALUES(default_billable),
                               updated_by       = VALUES(updated_by)`,
      [clientRecordId, defaultBillable ? 1 : 0, actorUserId],
    );

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'entity_config.update',
      recordType: 'time_entity_config',
      recordId: clientRecordId,
      priorValue,
      newValue: { defaultBillable },
      reason: null,
    });

    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
```

- [ ] **Step 2: Add the handler**

In `controller.ts`:

```ts
async setEntityBillability(req: Request, res: Response): Promise<void> {
  const capabilities = req.timeCapabilities;
  if (!capabilities) {
    res.status(500).json({ success: false, error: 'Capabilities not resolved' });
    return;
  }
  if (!capabilities.canManageProfiles) {
    res.status(403).json({ success: false, error: 'Reference data management access required' });
    return;
  }
  const clientRecordId = Number(req.params.clientRecordId);
  if (!Number.isInteger(clientRecordId) || clientRecordId <= 0) {
    res.status(400).json({ success: false, error: 'clientRecordId must be a positive integer' });
    return;
  }
  const { defaultBillable } = req.body as { defaultBillable?: unknown };
  if (typeof defaultBillable !== 'boolean') {
    res.status(400).json({ success: false, error: 'defaultBillable must be a boolean' });
    return;
  }
  try {
    await setEntityBillability(clientRecordId, defaultBillable, Number(req.user?.id));
    res.json({ success: true, data: { clientRecordId, defaultBillable } });
  } catch (error) {
    console.error('[time] setEntityBillability failed:', error);
    res.status(500).json({ success: false, error: 'Failed to update billability' });
  }
},
```

- [ ] **Step 3: Add the route, verify, commit**

```ts
router.put('/admin/entity-config/:clientRecordId', timeController.setEntityBillability);
```

```bash
pnpm --filter @argos/server test
pnpm --filter @argos/server build
pnpm --filter @argos/server typecheck
git add apps/server/src/modules/time
git commit -m "feat(time): add the entity billability write endpoint"
```

---

### Task 6: Make the setup screen editable

Admins get inline editing for both tables; team members keep exactly the read-only view Phase 1 shipped.

**Files:**
- Create: `apps/client/src/modules/time/apiClient.ts`
- Create: `apps/client/src/modules/time/setup/CategoryRow.tsx`
- Modify: `apps/client/src/modules/time/setup/TimeSetup.tsx`
- Modify: `apps/server/src/modules/time/controller.ts`
- Modify: `packages/types/src/time/index.ts`

**Interfaces:**
- Consumes: `TimeCategory`, `EntityConfigEntry` from `@argos/types`.
- Produces:
  - `getJson<T>(path: string): Promise<T>` and `sendJson<T>(path, method, body): Promise<T>` in `apiClient.ts`
  - `TimeSetupPayload` in `@argos/types` — adds `canManage` so the screen knows whether to render controls

- [ ] **Step 1: Tell the client whether it may edit**

The screen must not guess from the absence of an error. Add to `packages/types/src/time/index.ts`:

```ts
/** What the setup screen needs in one shape, including whether this caller
 *  may edit — so the UI never has to infer permission from a failed write. */
export interface TimeSetupPayload {
  categories: TimeCategory[];
  entities: EntityConfigEntry[];
  canManage: boolean;
}
```

In `controller.ts`, add a handler returning it:

```ts
async getSetup(req: Request, res: Response): Promise<void> {
  const capabilities = req.timeCapabilities;
  if (!capabilities) {
    res.status(500).json({ success: false, error: 'Capabilities not resolved' });
    return;
  }
  if (!capabilities.canViewTime) {
    res.status(403).json({ success: false, error: 'Time module access required' });
    return;
  }
  try {
    const [categories, entities] = await Promise.all([listCategories(), listEntityConfig()]);
    res.json({
      success: true,
      data: { categories, entities, canManage: capabilities.canManageProfiles },
    });
  } catch (error) {
    console.error('[time] getSetup failed:', error);
    res.status(500).json({ success: false, error: 'Failed to load setup' });
  }
},
```

Route: `router.get('/setup', timeController.getSetup);`

**Keep `GET /categories` and `GET /entity-config` and their handlers.** The setup screen stops calling them, but spec §7 lists both at module-access level and Phase 2's daily log needs the category list to populate its dropdowns. Deleting them here would force Phase 2 to re-add them.

- [ ] **Step 2: Extract the shared fetch helpers**

Create `apps/client/src/modules/time/apiClient.ts`:

```tsx
// apps/client/src/modules/time/apiClient.ts
import env from '@/config/env';

/** Prefer the server's message: a 403 from the module gate explains itself
 *  better than the status code does. */
async function unwrap<T>(res: Response): Promise<T> {
  let body: { success?: boolean; data?: T; error?: string } | null = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok || body?.success !== true) {
    throw new Error(body?.error ?? `Request failed (${res.status})`);
  }
  return body.data as T;
}

export async function getJson<T>(path: string): Promise<T> {
  return unwrap<T>(await fetch(`${env.API_URL}/api/time${path}`, { credentials: 'include' }));
}

export async function sendJson<T>(
  path: string,
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  body?: unknown,
): Promise<T> {
  return unwrap<T>(await fetch(`${env.API_URL}/api/time${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }));
}
```

- [ ] **Step 3: Build the editable category row**

Create `apps/client/src/modules/time/setup/CategoryRow.tsx`:

```tsx
// apps/client/src/modules/time/setup/CategoryRow.tsx
import { useState } from 'react';
import type { TimeCategory, TimeCategoryType } from '@argos/types';
import { Check, X, Pencil } from 'lucide-react';
import { sendJson } from '../apiClient';

const TYPE_LABEL: Record<string, string> = {
  module: 'System module', leave: 'Paid leave', legacy: 'Migration only',
};

export default function CategoryRow({
  category, canManage, onSaved,
}: {
  category: TimeCategory;
  canManage: boolean;
  onSaved: (updated: TimeCategory) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [displayName, setDisplayName] = useState(category.displayName);
  const [systemArea, setSystemArea] = useState(category.systemArea ?? '');
  const [categoryType, setCategoryType] = useState<TimeCategoryType>(category.categoryType);
  const [isSelectable, setIsSelectable] = useState(category.isSelectable);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const typeChanged = categoryType !== category.categoryType;

  async function save() {
    if (typeChanged && !window.confirm(
      `Changing the type to "${TYPE_LABEL[categoryType]}" changes how billability is derived for NEW entries. `
      + 'Existing entries keep the billability they were saved with. Continue?',
    )) return;

    setSaving(true);
    setError(null);
    try {
      const updated = await sendJson<TimeCategory>(`/admin/categories/${category.id}`, 'PATCH', {
        displayName,
        systemArea: systemArea.trim() === '' ? null : systemArea.trim(),
        categoryType,
        isSelectable,
      });
      onSaved(updated);
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  const cell = 'px-3 py-2 text-sm text-gray-700 dark:text-gray-300';

  if (!editing) {
    return (
      <tr className="border-t border-gray-200 dark:border-gray-700">
        <td className={`${cell} font-mono text-xs`}>{category.code}</td>
        <td className={cell}>{category.displayName}</td>
        <td className={cell}>{TYPE_LABEL[category.categoryType] ?? category.categoryType}</td>
        <td className={cell}>{category.systemArea ?? '—'}</td>
        <td className={cell}>
          {category.isSelectable
            ? 'Yes'
            : <span className="text-amber-700 dark:text-amber-400">No — historical only</span>}
        </td>
        <td className={cell}>
          {canManage && (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-[#346ED9] hover:bg-blue-50
                         dark:text-[#4A88FB] dark:hover:bg-blue-950"
            >
              <Pencil className="h-3.5 w-3.5" /> Edit
            </button>
          )}
        </td>
      </tr>
    );
  }

  const input = 'w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-gray-900 '
    + 'dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100';

  return (
    <tr className="border-t border-gray-200 bg-blue-50/40 dark:border-gray-700 dark:bg-blue-950/20">
      <td className={`${cell} font-mono text-xs`}>
        {category.code}
        <div className="text-[10px] text-gray-500 dark:text-gray-400">not editable</div>
      </td>
      <td className={cell}>
        <input className={input} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
      </td>
      <td className={cell}>
        <select
          className={input}
          value={categoryType}
          onChange={(e) => setCategoryType(e.target.value as TimeCategoryType)}
        >
          <option value="module">System module</option>
          <option value="leave">Paid leave</option>
          <option value="legacy">Migration only</option>
        </select>
      </td>
      <td className={cell}>
        <input className={input} value={systemArea} onChange={(e) => setSystemArea(e.target.value)} />
      </td>
      <td className={cell}>
        <label className="inline-flex items-center gap-2">
          <input type="checkbox" checked={isSelectable} onChange={(e) => setIsSelectable(e.target.checked)} />
          <span>Selectable</span>
        </label>
      </td>
      <td className={cell}>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={saving}
            onClick={save}
            className="inline-flex items-center gap-1 rounded bg-[#346ED9] px-2 py-1 text-white
                       disabled:opacity-50 dark:bg-[#4A88FB]"
          >
            <Check className="h-3.5 w-3.5" /> Save
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => { setEditing(false); setError(null); }}
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-gray-600
                       hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
          >
            <X className="h-3.5 w-3.5" /> Cancel
          </button>
        </div>
        {error && <div className="mt-1 text-xs text-red-700 dark:text-red-300">{error}</div>}
      </td>
    </tr>
  );
}
```

- [ ] **Step 4: Wire it into `TimeSetup.tsx`**

Fetch `/setup` instead of the two endpoints, keep `canManage` in state, render `CategoryRow` per category, and add a billability toggle in the entity table shown only when `canManage`:

```tsx
async function toggleBillable(entry: EntityConfigEntry) {
  const next = !entry.defaultBillable;
  await sendJson(`/admin/entity-config/${entry.clientRecordId}`, 'PUT', { defaultBillable: next });
  setEntities((current) => current.map((e) =>
    e.clientRecordId === entry.clientRecordId
      ? { ...e, defaultBillable: next, configured: true }
      : e));
}
```

Replace the local `getJson` with the import from `../apiClient`, and update the category-row rendering to:

```tsx
{categories.map((c) => (
  <CategoryRow
    key={c.id}
    category={c}
    canManage={canManage}
    onSaved={(updated) => setCategories((cur) => cur.map((x) => (x.id === updated.id ? updated : x)))}
  />
))}
```

- [ ] **Step 5: Verify and commit**

```bash
pnpm --filter @argos/types build
pnpm --filter @argos/server build
pnpm --filter @argos/server typecheck
pnpm --filter @argos/client build
pnpm --filter @argos/server test
```

Expected: all exit 0; the test count is unchanged by this task.

```bash
git add apps/client/src/modules/time apps/server/src/modules/time packages/types/src/time/index.ts
git commit -m "feat(time): make categories and entity billability editable"
```

- [ ] **Step 6: Manual verification**

Run `pnpm dev`. As an admin: rename a category and confirm it persists across a reload; change one to Paid leave and confirm the warning appears; clear Selectable and confirm the row shows "historical only"; toggle a client's billability. Then remove your own Time Tracking **admin** flag in the Permission Manager, reload, and confirm the Edit buttons and the billability toggles are gone while both tables still render. Restore the flag.

**Stage A is complete here.** Tasks 1–6 can be reviewed and merged without Tasks 7–11.

---

### Task 7: Profile write rules

**Files:**
- Create: `apps/server/src/modules/time/services/profileRules.ts`
- Create: `apps/server/src/modules/time/services/profileRules.test.ts`
- Modify: `packages/types/src/time/index.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces:
  - `ProfileCreateInput`, `ProfileUpdateInput` in `@argos/types`
  - `isValidIanaTimezone(value: string): boolean`
  - `validateProfileCreate(input: unknown): ProfileCreateInput`
  - `validateProfileUpdate(input: unknown): ProfileUpdateInput`

- [ ] **Step 1: Add the types**

```ts
export interface ProfileCreateInput {
  /** Null for departed staff with no Argos login (HM-01). */
  userId: number | null;
  displayName: string;
  timezone: string;
  isPaidHourly: boolean;
  trackingStartDate: LocalDate | null;
}

export interface ProfileUpdateInput {
  displayName?: string;
  timezone?: string;
  isPaidHourly?: boolean;
  isActive?: boolean;
  trackingStartDate?: LocalDate | null;
}
```

- [ ] **Step 2: Write the failing test**

```ts
// apps/server/src/modules/time/services/profileRules.test.ts
import { describe, it, expect } from 'vitest';
import { isValidIanaTimezone, validateProfileCreate, validateProfileUpdate } from './profileRules';

const valid = {
  userId: 5,
  displayName: 'Andrew Flicker',
  timezone: 'America/Los_Angeles',
  isPaidHourly: false,
  trackingStartDate: '2026-09-01',
};

describe('isValidIanaTimezone', () => {
  it('accepts a real zone', () => {
    expect(isValidIanaTimezone('America/New_York')).toBe(true);
  });

  it('rejects a made-up zone', () => {
    expect(isValidIanaTimezone('Mars/Olympus')).toBe(false);
  });

  it('rejects a UTC offset, which is not a zone and does not track DST', () => {
    expect(isValidIanaTimezone('-07:00')).toBe(false);
  });
});

describe('validateProfileCreate', () => {
  it('accepts a well-formed profile', () => {
    expect(validateProfileCreate(valid).displayName).toBe('Andrew Flicker');
  });

  it('accepts a null userId for departed staff', () => {
    expect(validateProfileCreate({ ...valid, userId: null }).userId).toBeNull();
  });

  it('rejects an invalid timezone', () => {
    expect(() => validateProfileCreate({ ...valid, timezone: 'PST' })).toThrow(/timezone/);
  });

  it('rejects a malformed tracking start date', () => {
    expect(() => validateProfileCreate({ ...valid, trackingStartDate: '2026-02-30' }))
      .toThrow(/trackingStartDate/);
  });

  it('accepts a null tracking start date', () => {
    expect(validateProfileCreate({ ...valid, trackingStartDate: null }).trackingStartDate).toBeNull();
  });

  it('rejects a non-integer userId', () => {
    expect(() => validateProfileCreate({ ...valid, userId: 1.5 })).toThrow(/userId/);
  });
});

describe('validateProfileUpdate', () => {
  it('accepts deactivation on its own', () => {
    expect(validateProfileUpdate({ isActive: false })).toEqual({ isActive: false });
  });

  it('rejects an empty patch', () => {
    expect(() => validateProfileUpdate({})).toThrow(/no fields/);
  });

  it('rejects changing userId, which would move a profile between people', () => {
    expect(() => validateProfileUpdate({ userId: 9 })).toThrow(/userId/);
  });
});
```

- [ ] **Step 3: Run the test and verify it fails**

Expected: FAIL — `Failed to resolve import "./profileRules"`.

- [ ] **Step 4: Write the rules**

```ts
// apps/server/src/modules/time/services/profileRules.ts
import type { LocalDate, ProfileCreateInput, ProfileUpdateInput } from '@argos/types';
import { parseLocalDateParam } from '../parseLocalDateParam';

const EDITABLE_PROFILE_FIELDS = [
  'displayName', 'timezone', 'isPaidHourly', 'isActive', 'trackingStartDate',
] as const satisfies readonly (keyof ProfileUpdateInput)[];

/**
 * Whether a string is an IANA zone name.
 *
 * Asks Intl rather than carrying a list: the runtime's own database is the
 * authority and it stays current. A bare UTC offset is rejected because a
 * fixed offset does not observe DST, and timer midnight splitting depends on
 * the zone's real transitions (TM-06).
 */
export function isValidIanaTimezone(value: string): boolean {
  if (!value.includes('/')) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function asRecord(input: unknown, what: string): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error(`${what} must be an object`);
  }
  return input as Record<string, unknown>;
}

function requireName(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error('displayName must be a non-empty string');
  }
  if (value.length > 128) throw new Error('displayName exceeds 128 characters');
  return value.trim();
}

function requireZone(value: unknown): string {
  if (typeof value !== 'string' || !isValidIanaTimezone(value)) {
    throw new Error('timezone must be an IANA zone name such as America/Los_Angeles');
  }
  return value;
}

function optionalStart(value: unknown): LocalDate | null {
  if (value === null) return null;
  const parsed = parseLocalDateParam(value);
  if (parsed === null) throw new Error('trackingStartDate must be a real date as YYYY-MM-DD');
  return parsed;
}

function requireBool(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`${field} must be a boolean`);
  return value;
}

export function validateProfileCreate(input: unknown): ProfileCreateInput {
  const raw = asRecord(input, 'profile');
  const userId = raw.userId;
  if (userId !== null && (typeof userId !== 'number' || !Number.isInteger(userId) || userId <= 0)) {
    throw new Error('userId must be a positive integer or null');
  }
  return {
    userId: userId as number | null,
    displayName: requireName(raw.displayName),
    timezone: requireZone(raw.timezone),
    isPaidHourly: requireBool(raw.isPaidHourly, 'isPaidHourly'),
    trackingStartDate: optionalStart(raw.trackingStartDate),
  };
}

export function validateProfileUpdate(input: unknown): ProfileUpdateInput {
  const raw = asRecord(input, 'patch');
  if ('userId' in raw) {
    throw new Error('userId cannot be changed: it would move a profile between people');
  }
  for (const key of Object.keys(raw)) {
    if (!(EDITABLE_PROFILE_FIELDS as readonly string[]).includes(key)) {
      throw new Error(`${key} is not an editable field`);
    }
  }
  const patch: ProfileUpdateInput = {};
  if ('displayName' in raw) patch.displayName = requireName(raw.displayName);
  if ('timezone' in raw) patch.timezone = requireZone(raw.timezone);
  if ('isPaidHourly' in raw) patch.isPaidHourly = requireBool(raw.isPaidHourly, 'isPaidHourly');
  if ('isActive' in raw) patch.isActive = requireBool(raw.isActive, 'isActive');
  if ('trackingStartDate' in raw) patch.trackingStartDate = optionalStart(raw.trackingStartDate);
  if (Object.keys(patch).length === 0) throw new Error('no fields to update');
  return patch;
}
```

- [ ] **Step 5: Run the tests, verify, commit**

```bash
pnpm --filter @argos/server test
pnpm --filter @argos/server build
pnpm --filter @argos/server typecheck
git add apps/server/src/modules/time/services/profileRules.ts apps/server/src/modules/time/services/profileRules.test.ts packages/types/src/time/index.ts
git commit -m "feat(time): add profile write validation"
```

Expected: 12 more tests than Task 6 left you with.

---

### Task 8: Profile write services and endpoints

**Files:**
- Create: `apps/server/src/modules/time/services/profileWrites.ts`
- Modify: `apps/server/src/modules/time/controller.ts`
- Modify: `apps/server/src/modules/time/routes.ts`

**Interfaces:**
- Consumes: `validateProfileCreate`, `validateProfileUpdate`; `writeAuditEvent`; `mapProfileRow`.
- Produces:
  - `createProfile(input: ProfileCreateInput, actorUserId: number): Promise<TimeProfile>`
  - `updateProfile(id: number, patch: ProfileUpdateInput, actorUserId: number): Promise<TimeProfile>`
  - `POST /api/time/admin/profiles`, `PATCH /api/time/admin/profiles/:id`

- [ ] **Step 1: Write the service**

```ts
// apps/server/src/modules/time/services/profileWrites.ts
import type { RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import type { ProfileCreateInput, ProfileUpdateInput, TimeProfile } from '@argos/types';
import { argosPool } from '../../../config/database';
import { writeAuditEvent } from './auditWriter';
import { mapProfileRow } from './rowMappers';

const COLUMN_FOR: Record<keyof ProfileUpdateInput, string> = {
  displayName: 'display_name',
  timezone: 'timezone',
  isPaidHourly: 'is_paid_hourly',
  isActive: 'is_active',
  trackingStartDate: 'tracking_start_date',
};

const SELECT_PROFILE =
  `SELECT id, user_id, display_name, timezone, is_paid_hourly, is_active, tracking_start_date
     FROM time_profile WHERE id = ?`;

export async function createProfile(
  input: ProfileCreateInput,
  actorUserId: number,
): Promise<TimeProfile> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const [result] = await connection.execute<ResultSetHeader>(
      `INSERT INTO time_profile
         (user_id, display_name, timezone, is_paid_hourly, is_active, tracking_start_date)
       VALUES (?, ?, ?, ?, 1, ?)`,
      [
        input.userId, input.displayName, input.timezone,
        input.isPaidHourly ? 1 : 0, input.trackingStartDate,
      ],
    );

    const [rows] = await connection.execute<RowDataPacket[]>(SELECT_PROFILE, [result.insertId]);
    const row = rows[0];
    if (!row) throw new Error('profile vanished immediately after insert');
    const created = mapProfileRow(row);

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'profile.create',
      recordType: 'time_profile',
      recordId: created.id,
      priorValue: null,
      newValue: created as unknown as Record<string, unknown>,
      reason: null,
    });

    await connection.commit();
    return created;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function updateProfile(
  id: number,
  patch: ProfileUpdateInput,
  actorUserId: number,
): Promise<TimeProfile> {
  const entries = Object.entries(patch) as [keyof ProfileUpdateInput, unknown][];

  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const [priorRows] = await connection.execute<RowDataPacket[]>(SELECT_PROFILE, [id]);
    const priorRow = priorRows[0];
    if (!priorRow) throw new Error(`no profile with id ${id}`);
    const prior = mapProfileRow(priorRow);

    const assignments = entries.map(([field]) => `${COLUMN_FOR[field]} = ?`).join(', ');
    const values = entries.map(([field, value]) =>
      field === 'isPaidHourly' || field === 'isActive'
        ? (value === true ? 1 : 0)
        : (value as string | null),
    );
    await connection.execute(`UPDATE time_profile SET ${assignments} WHERE id = ?`, [...values, id]);

    const [afterRows] = await connection.execute<RowDataPacket[]>(SELECT_PROFILE, [id]);
    const afterRow = afterRows[0];
    if (!afterRow) throw new Error(`no profile with id ${id}`);
    const updated = mapProfileRow(afterRow);

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'profile.update',
      recordType: 'time_profile',
      recordId: id,
      priorValue: prior as unknown as Record<string, unknown>,
      newValue: updated as unknown as Record<string, unknown>,
      reason: null,
    });

    await connection.commit();
    return updated;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
```

- [ ] **Step 2: Add the handlers and routes**

Both handlers follow Task 4's shape exactly: `capabilities` guard, `canManageProfiles` 403, validate, call the service, 400 on a validation error. `createProfile` returns 201.

`uq_time_profile_user` means a second profile for the same user fails with `ER_DUP_ENTRY`. Map it to a 409 rather than a 500, because it is the caller's mistake:

```ts
} catch (error) {
  const code = (error as { code?: string }).code;
  if (code === 'ER_DUP_ENTRY') {
    res.status(409).json({ success: false, error: 'That user already has a time profile' });
    return;
  }
  const message = error instanceof Error ? error.message : 'Invalid profile';
  console.error('[time] createProfile failed:', error);
  res.status(400).json({ success: false, error: message });
}
```

Routes:

```ts
router.post('/admin/profiles', timeController.createProfile);
router.patch('/admin/profiles/:id', timeController.updateProfile);
```

- [ ] **Step 3: Verify and commit**

```bash
pnpm --filter @argos/server test
pnpm --filter @argos/server build
pnpm --filter @argos/server typecheck
git add apps/server/src/modules/time
git commit -m "feat(time): add profile create and update endpoints"
```

---

### Task 9: Rate rules

Encodes both halves of the supersede-only decision.

**Files:**
- Create: `apps/server/src/modules/time/services/rateRules.ts`
- Create: `apps/server/src/modules/time/services/rateRules.test.ts`
- Modify: `packages/types/src/time/index.ts`

**Interfaces:**
- Consumes: `LocalDate` from `@argos/types`; `parseLocalDateParam`.
- Produces:
  - `RateCreateInput` in `@argos/types`
  - `validateRateCreate(input: unknown): RateCreateInput`
  - `canDeleteRate(entriesOnOrAfter: number): { ok: true } | { ok: false; reason: string }`

- [ ] **Step 1: Add the type**

```ts
export interface RateCreateInput {
  effectiveFrom: LocalDate;
  roleName: string;
  expectedWeeklyHours: number;
  costRate: number;
  billableRate: number;
}
```

- [ ] **Step 2: Write the failing test**

```ts
// apps/server/src/modules/time/services/rateRules.test.ts
import { describe, it, expect } from 'vitest';
import { validateRateCreate, canDeleteRate } from './rateRules';

const valid = {
  effectiveFrom: '2026-09-01',
  roleName: 'Strategist',
  expectedWeeklyHours: 40,
  costRate: 55,
  billableRate: 120,
};

describe('validateRateCreate', () => {
  it('accepts a well-formed rate', () => {
    expect(validateRateCreate(valid).costRate).toBe(55);
  });

  it('rejects a non-existent calendar date', () => {
    expect(() => validateRateCreate({ ...valid, effectiveFrom: '2026-02-30' }))
      .toThrow(/effectiveFrom/);
  });

  it('rejects a negative cost rate', () => {
    expect(() => validateRateCreate({ ...valid, costRate: -1 })).toThrow(/costRate/);
  });

  it('accepts a zero cost rate, which is a real case for unpaid roles', () => {
    expect(validateRateCreate({ ...valid, costRate: 0 }).costRate).toBe(0);
  });

  it('rejects expected weekly hours above the hours in a week', () => {
    expect(() => validateRateCreate({ ...valid, expectedWeeklyHours: 169 }))
      .toThrow(/expectedWeeklyHours/);
  });

  it('rejects a rate with more than two decimal places, which the column would round', () => {
    expect(() => validateRateCreate({ ...valid, costRate: 55.555 })).toThrow(/costRate/);
  });

  it('rejects an empty role name', () => {
    expect(() => validateRateCreate({ ...valid, roleName: ' ' })).toThrow(/roleName/);
  });
});

describe('canDeleteRate', () => {
  it('permits deleting a rate that has costed nothing', () => {
    expect(canDeleteRate(0)).toEqual({ ok: true });
  });

  it('refuses once an entry exists on or after the effective date', () => {
    const verdict = canDeleteRate(1);
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.reason).toMatch(/1 time entry/);
  });

  it('pluralises the refusal for several entries', () => {
    const verdict = canDeleteRate(4);
    if (!verdict.ok) expect(verdict.reason).toMatch(/4 time entries/);
  });
});
```

- [ ] **Step 3: Run the test and verify it fails**

Expected: FAIL — `Failed to resolve import "./rateRules"`.

- [ ] **Step 4: Write the rules**

```ts
// apps/server/src/modules/time/services/rateRules.ts
import type { RateCreateInput } from '@argos/types';
import { parseLocalDateParam } from '../parseLocalDateParam';

/** DECIMAL(5,2) and DECIMAL(8,2) both keep two decimal places. */
const MAX_DECIMALS = 2;
/** There are 168 hours in a week; anything above it is a typo. */
const MAX_WEEKLY_HOURS = 168;

function requireMoney(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`${field} must be a number of zero or more`);
  }
  if (Number(value.toFixed(MAX_DECIMALS)) !== value) {
    throw new Error(`${field} has more than ${MAX_DECIMALS} decimal places and would be rounded`);
  }
  return value;
}

export function validateRateCreate(input: unknown): RateCreateInput {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error('rate must be an object');
  }
  const raw = input as Record<string, unknown>;

  const effectiveFrom = parseLocalDateParam(raw.effectiveFrom);
  if (effectiveFrom === null) {
    throw new Error('effectiveFrom must be a real date as YYYY-MM-DD');
  }
  if (typeof raw.roleName !== 'string' || raw.roleName.trim() === '') {
    throw new Error('roleName must be a non-empty string');
  }
  if (raw.roleName.length > 64) throw new Error('roleName exceeds 64 characters');

  const expectedWeeklyHours = requireMoney(raw.expectedWeeklyHours, 'expectedWeeklyHours');
  if (expectedWeeklyHours > MAX_WEEKLY_HOURS) {
    throw new Error(`expectedWeeklyHours cannot exceed ${MAX_WEEKLY_HOURS}`);
  }

  return {
    effectiveFrom,
    roleName: raw.roleName.trim(),
    expectedWeeklyHours,
    costRate: requireMoney(raw.costRate, 'costRate'),
    billableRate: requireMoney(raw.billableRate, 'billableRate'),
  };
}

/**
 * Whether a rate row may be deleted.
 *
 * Rates are supersede-only once they have costed something: a correction to a
 * rate that entries were written against would silently disagree with the cost
 * those entries snapshotted. Before any entry falls on or after the effective
 * date there is nothing to disagree with, so a launch-week typo stays fixable.
 */
export function canDeleteRate(
  entriesOnOrAfter: number,
): { ok: true } | { ok: false; reason: string } {
  if (entriesOnOrAfter === 0) return { ok: true };
  const plural = entriesOnOrAfter === 1 ? '1 time entry' : `${entriesOnOrAfter} time entries`;
  return {
    ok: false,
    reason: `${plural} already fall on or after this date. Add a later rate instead of changing this one.`,
  };
}
```

- [ ] **Step 5: Run the tests, verify, commit**

```bash
pnpm --filter @argos/server test
pnpm --filter @argos/server build
pnpm --filter @argos/server typecheck
git add apps/server/src/modules/time/services/rateRules.ts apps/server/src/modules/time/services/rateRules.test.ts packages/types/src/time/index.ts
git commit -m "feat(time): add rate validation and the supersede-only deletion rule"
```

Expected: 10 more tests than Task 8 left you with.

---

### Task 10: Rate write services and endpoints

**Files:**
- Create: `apps/server/src/modules/time/services/rateWrites.ts`
- Modify: `apps/server/src/modules/time/controller.ts`
- Modify: `apps/server/src/modules/time/routes.ts`

**Interfaces:**
- Consumes: `validateRateCreate`, `canDeleteRate`; `writeAuditEvent`; `mapRateRow`.
- Produces:
  - `listRates(profileId: number): Promise<TimeProfileRate[]>`
  - `addRate(profileId: number, input: RateCreateInput, actorUserId: number): Promise<TimeProfileRate>`
  - `deleteRate(profileId: number, rateId: number, actorUserId: number): Promise<void>`
  - `GET`/`POST` `/api/time/admin/profiles/:id/rates`, `DELETE /api/time/admin/profiles/:id/rates/:rateId`

- [ ] **Step 1: Write the service**

```ts
// apps/server/src/modules/time/services/rateWrites.ts
import type { RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import type { RateCreateInput, TimeProfileRate } from '@argos/types';
import { argosPool } from '../../../config/database';
import { writeAuditEvent } from './auditWriter';
import { mapRateRow } from './rowMappers';
import { canDeleteRate } from './rateRules';

const SELECT_RATES =
  `SELECT id, profile_id, effective_from, role_name, expected_weekly_hours, cost_rate, billable_rate
     FROM time_profile_rate WHERE profile_id = ? ORDER BY effective_from DESC`;

export async function listRates(profileId: number): Promise<TimeProfileRate[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(SELECT_RATES, [profileId]);
    return rows.map(mapRateRow);
  } finally {
    connection.release();
  }
}

export async function addRate(
  profileId: number,
  input: RateCreateInput,
  actorUserId: number,
): Promise<TimeProfileRate> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const [result] = await connection.execute<ResultSetHeader>(
      `INSERT INTO time_profile_rate
         (profile_id, effective_from, role_name, expected_weekly_hours, cost_rate, billable_rate, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        profileId, input.effectiveFrom, input.roleName,
        input.expectedWeeklyHours, input.costRate, input.billableRate, actorUserId,
      ],
    );

    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT id, profile_id, effective_from, role_name, expected_weekly_hours, cost_rate, billable_rate
         FROM time_profile_rate WHERE id = ?`,
      [result.insertId],
    );
    const row = rows[0];
    if (!row) throw new Error('rate vanished immediately after insert');
    const created = mapRateRow(row);

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'rate.create',
      recordType: 'time_profile_rate',
      recordId: created.id,
      priorValue: null,
      newValue: created as unknown as Record<string, unknown>,
      reason: null,
    });

    await connection.commit();
    return created;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

/**
 * Delete a rate row, but only while nothing has been costed against it.
 *
 * The count and the delete run in one transaction with the row locked FOR
 * UPDATE, so an entry written concurrently cannot slip in between the check and
 * the delete and leave a costed entry with no rate behind it.
 */
export async function deleteRate(
  profileId: number,
  rateId: number,
  actorUserId: number,
): Promise<void> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT id, profile_id, effective_from, role_name, expected_weekly_hours, cost_rate, billable_rate
         FROM time_profile_rate WHERE id = ? AND profile_id = ? FOR UPDATE`,
      [rateId, profileId],
    );
    const row = rows[0];
    if (!row) throw new Error(`no rate ${rateId} on profile ${profileId}`);
    const rate = mapRateRow(row);

    const [countRows] = await connection.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM time_entry
        WHERE profile_id = ? AND local_work_date >= ?`,
      [profileId, rate.effectiveFrom],
    );
    const countRow = countRows[0];
    if (!countRow) throw new Error('entry count query returned no rows');

    const verdict = canDeleteRate(Number(countRow.n));
    if (!verdict.ok) throw new Error(verdict.reason);

    await connection.execute(
      `DELETE FROM time_profile_rate WHERE id = ? AND profile_id = ?`,
      [rateId, profileId],
    );

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'rate.delete',
      recordType: 'time_profile_rate',
      recordId: rateId,
      priorValue: rate as unknown as Record<string, unknown>,
      newValue: null,
      reason: null,
    });

    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
```

- [ ] **Step 2: Add the handlers and routes**

All three follow Task 4's shape. Two specifics:

- A duplicate `(profile_id, effective_from)` raises `ER_DUP_ENTRY`; return 409 with "a rate already starts on that date — pick a different effective date".
- A refused delete is a 409, not a 400: the request was well-formed and the state forbids it. Surface `verdict.reason` verbatim, since it tells the admin what to do instead.
- **`listRates` requires `canViewCost` as well as `canManageProfiles`.** Both resolve from the module `admin` flag today, so this changes nothing now — but spec §2 anticipates a third tier that sees the submission dashboard without cost rates, and this endpoint returns full `TimeProfileRate` rows including `costRate`. Checking both means that future tier cannot read rates through it.

```ts
router.get('/admin/profiles/:id/rates', timeController.listRates);
router.post('/admin/profiles/:id/rates', timeController.addRate);
router.delete('/admin/profiles/:id/rates/:rateId', timeController.deleteRate);
```

- [ ] **Step 3: Verify and commit**

```bash
pnpm --filter @argos/server test
pnpm --filter @argos/server build
pnpm --filter @argos/server typecheck
git add apps/server/src/modules/time
git commit -m "feat(time): add rate endpoints with the gated delete"
```

---

### Task 11: Profiles and rates screen

**Files:**
- Create: `apps/client/src/modules/time/profiles/TimeProfiles.tsx`
- Create: `apps/client/src/modules/time/profiles/RateHistory.tsx`
- Modify: `apps/client/src/modules/time/module.tsx`

**Interfaces:**
- Consumes: `getJson`, `sendJson` from `../apiClient`; `TimeProfile`, `TimeProfileRate`, `ProfileWithRate` from `@argos/types`.
- Produces: a route at `/time/profiles`.

- [ ] **Step 1: Register the route**

Add a second nav item to `module.tsx` pointing at `/time/profiles`, following the existing entry's shape.

- [ ] **Step 2: Build `RateHistory.tsx`**

A profile's rates, newest first, with an add form and a delete button per row. The delete button surfaces the server's 409 message inline rather than as an alert, because that message is instructional:

```tsx
async function remove(rate: TimeProfileRate) {
  setRowError(null);
  try {
    await sendJson(`/admin/profiles/${profileId}/rates/${rate.id}`, 'DELETE');
    onChanged();
  } catch (err) {
    setRowError(err instanceof Error ? err.message : 'Delete failed');
  }
}
```

The add form takes effective date, role, expected weekly hours, cost rate and billable rate. Label the cost fields plainly — "Cost rate (what they cost us, per hour)" and "Billable rate (what we bill, per hour)" — because mixing them up silently corrupts every margin figure downstream, and the two numbers look identical in a table.

Show a hint under the effective-date field: "Rates apply from this date forward. Entries before it have no cost." That is the one consequence of the go-live-only decision an admin will meet in the UI.

- [ ] **Step 3: Build `TimeProfiles.tsx`**

A table of profiles (name, linked user, timezone, hourly, active, tracking start) with an inline editor per row and a "New profile" form. The new-profile form picks the Argos user from a dropdown of users without a profile — that dropdown is what replaces the BA-4 spreadsheet, so it must show every user and mark those already having a profile as unavailable rather than hiding them, which would look like missing data.

Both themes throughout, per the constraint block. Use `text-[#346ED9] dark:text-[#4A88FB]` for any brand-colored element.

- [ ] **Step 4: Verify and commit**

```bash
pnpm --filter @argos/types build
pnpm --filter @argos/client build
pnpm --filter @argos/server build
pnpm --filter @argos/server typecheck
pnpm --filter @argos/server test
```

```bash
git add apps/client/src/modules/time
git commit -m "feat(time): add the profiles and rates screen"
```

- [ ] **Step 5: Manual verification**

With `pnpm dev`: create a profile for yourself, add a rate effective today, and confirm it appears. Delete that rate and confirm it goes (no entries exist yet). Add it again, then confirm `GET /api/time/admin/profiles` shows `costRate` for you as an admin. Remove your own admin flag, reload, and confirm `/time/profiles` refuses and that `GET /api/time/admin/profiles` returns 403 rather than a rate with a zeroed cost. Restore the flag.

- [ ] **Step 6: Verify the audit rollback, which is the one exit criterion nothing else exercises**

Every write commits its audit event in the same transaction, so a failed write must leave no event. `uq_tpr_profile_from` gives a way to force a failure without breaking anything: submit a second rate for the same profile with the **same** effective date. It must return 409, and no `rate.create` event may appear for it.

Ask the project owner to run this read-only count before and after the failed attempt — it needs the production credentials, which they hold:

```sql
SELECT action, COUNT(*) FROM time_audit_event GROUP BY action ORDER BY action;
```

Expected: the `rate.create` count is identical before and after the 409. Report both numbers rather than asserting they matched.

---

## Phase 1b exit criteria

- [ ] `pnpm --filter @argos/server test` passes; report the final count.
- [ ] `pnpm --filter @argos/server build`, `typecheck`, and `pnpm --filter @argos/client build` all exit 0.
- [ ] An admin can rename a category, change its system area, retire it from selection, and change its type after a confirmation.
- [ ] A category's `code` cannot be changed through the API, and no endpoint deletes a category.
- [ ] An admin can toggle an entity's billability default, including for a client that had no config row.
- [ ] An admin can create a profile for an Argos user and add a dated rate carrying cost and billable amounts.
- [ ] A rate row can be deleted while no entry falls on or after its effective date, and is refused with an instructional message once one does.
- [ ] `GET /api/time/admin/profiles` omits `costRate` and `billableRate` from the JSON entirely for a caller without `canViewCost` — the keys are absent, not zero.
- [ ] Every write in this phase leaves a `time_audit_event` row carrying the prior value, and rolls that event back if the write fails.
- [ ] A team member sees both setup tables and no editing controls.

## Deliberately not in Phase 1b

**Backdated rates for imported history.** Decided against: imported 2026 entries keep their hours and show no cost, and utilization is `N/A` for those weeks. Reversible by adding a rate row with an earlier `effective_from`.

**Editing a rate in place.** Supersede-only, except the pre-entry deletion in Task 9.

**Deleting a profile.** Deactivation via `isActive` is the retirement path; `time_entry.profile_id` references profiles.

**Category reordering by drag.** `displayOrder` is editable as a number; a drag-to-reorder surface is presentation work with no new rules behind it.
