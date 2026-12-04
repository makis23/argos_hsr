# Time Tracking Phase 4 (Reporting) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Six report views, utilization, and permission-aware CSV export — AC-11 through AC-13.

**Architecture:** One shared entry-grain query builder (`reporting.ts`) that four views compose a predicate against, plus two views at a different grain that reuse code that already exists (`utilization.ts` for the arithmetic, `listOutstandingWeeks` for submission status). The caller's column list comes from `exportColumnsFor`, which already exists; a new `COLUMN_SQL` map turns each published column name into its SELECT expression, so a column the caller may not have is never placed into the SQL. Screen and CSV come from one read.

**Tech Stack:** Node/Express, raw `mysql2/promise` against `argosPool`, React + Tailwind, vitest, pnpm monorepo.

**Spec:** `docs/superpowers/specs/2026-08-20-time-tracking-phase-4-design.md` (and its parent, `2026-08-16-argos-time-tracking-design.md` §2.2, §6, §7)

## Global Constraints

- **No DDL, ever.** All 13 tables exist. No `CREATE TABLE`, `ALTER TABLE`, `DROP TABLE`, `DELETE FROM`. Phase 4 adds no table, no column, no index.
- **There is exactly one database and it is production** (`argos-31415:us-west2:argos-db` via a Cloud SQL proxy on `127.0.0.1:3307`). Never run a write against it without the project owner's explicit approval. Every query this plan adds is a `SELECT`.
- **Only `argosPool`,** imported from `config/database`. `dataPool` and `poolarooPool` are legacy and must never be used.
- **Every query is parameterized.** No user input is ever interpolated into a SQL string. Column names placed into SQL come from module-level constants only, never from a request value.
- **`vi.mock` is banned in this project.** Test pure functions directly. SQL layers are verified by build, typecheck and the owner walkthrough.
- **`config/env.ts` calls `process.exit(1)` at import time.** A test file that transitively imports `config/database` kills the whole vitest run. Keep every unit-tested module free of DB imports.
- **All types live in `packages/types/src/time/index.ts`.** Never define a type inline in a component or service.
- **`billable_amount`, never `revenue`** (§6.4 decision 3). This applies to column names, UI labels, CSV headers, comments and commit messages.
- **Decimal hours are computed from stored minutes at read time** (§6.5, ME-04) — never stored, never round-tripped.
- **Role and rates come from `time_entry.*_snapshot`,** never from a join back to `time_profile` for a role or rate (§2.3 principle 3, AC-13). `tp.display_name` is identity, not role, and is allowed.
- **File headers:** every file starts with a comment giving its path, e.g. `// apps/server/src/modules/time/services/csv.ts`.
- **Both themes.** Every client component supports dark and light. Tokens from `docs/DESIGN_SYSTEM.txt`; brand `#346ED9` light / `#4A88FB` dark.
- **pnpm only.** Never npm or yarn.
- **Branch:** `feature/time-tracking-phase-4`, already created off `feature/time-tracking-phase-3`. Never work on `main`, never push to it, never merge a PR.
- **Latency is round-trip count, not query cost.** `SELECT 1` costs 179–281ms through the proxy plus ~556ms of fixed middleware. Respect the per-view round-trip budget in §6 of the design; never issue a query per profile or per week.
- **Dates:** filters arrive as `YYYY-MM-DD` and are parsed with the existing `parseLocalDateParam`. Any DATE/DATETIME leaving SQL is formatted with `DATE_FORMAT` in the query. A `YYYY-MM-DD` local date is never handed to `new Date(iso)`.

**Gates — run all four before claiming any task complete:**

```bash
pnpm --filter @argos/server exec vitest run
pnpm --filter @argos/server exec tsc --noEmit
pnpm --filter @argos/client build
cd apps/client && npx tsc --noEmit -p tsconfig.json    # filter output to modules/time
```

`vite build` does not typecheck, which is why the fourth command exists. Client ESLint is broken repo-wide (a missing `globals` package); do not try to fix it and do not treat it as a gate.

---

## File Structure

**Create (server):**
- `apps/server/src/modules/time/services/csv.ts` — pure CSV serialization. No DB import.
- `apps/server/src/modules/time/services/csv.test.ts`
- `apps/server/src/modules/time/services/reportFilters.ts` — pure WHERE-fragment builder and the caps. No DB import.
- `apps/server/src/modules/time/services/reportFilters.test.ts`
- `apps/server/src/modules/time/services/reporting.ts` — `COLUMN_SQL` and the entry-grain builder. Imports `argosPool`.
- `apps/server/src/modules/time/services/reportViews.ts` — utilization and submission-status. Imports `argosPool`.
- `apps/server/src/modules/time/services/paymentPrep.ts` — the batch list and the batch-scoped report. Imports `argosPool`.

**Modify (server):**
- `apps/server/src/modules/time/services/capabilities.ts` — the paid-leave cost opt-in (D1).
- `apps/server/src/modules/time/services/capabilities.test.ts` — cases for it.
- `apps/server/src/modules/time/controller.ts` — three handlers.
- `apps/server/src/modules/time/routes.ts` — three routes.
- `apps/server/src/modules/time/services/entryWrites.ts` — the one-argument audit fix (§11).

**Create (client):**
- `apps/client/src/modules/time/reports/Reports.tsx` — the screen.
- `apps/client/src/modules/time/reports/ReportFilterBar.tsx` — the shared filter bar.
- `apps/client/src/modules/time/reports/ReportTable.tsx` — the generic column-driven table.

**Modify (client / types):**
- `apps/client/src/modules/time/apiClient.ts` — `downloadCsv`.
- `apps/client/src/modules/time/module.tsx` — register the Reports feature.
- `packages/types/src/time/index.ts` — the reporting types.

Why this split: `reporting.ts` owns the one thing §6.1 requires be shared, and stays readable. The two off-grain views live apart from it so neither distorts the other. The three client files split by responsibility (data + orchestration, filters, presentation) rather than growing one 600-line screen.

---

## Task 1: Reporting types

**Files:**
- Modify: `packages/types/src/time/index.ts` (append a `// ---- Reporting (Phase 4) ----` section after the `ReportView` union at :103)

**Interfaces:**
- Consumes: `LocalDate`, `ReportView`, `TimesheetWeekStatus` — all already in this file.
- Produces: `ReportCellValue`, `ReportRow`, `ReportFilters`, `ReportClientTotal`, `ReportSummary`, `ReportResponse`, `PaymentBatchSummary`, `PaymentPrepWeekTotal`. Every later task depends on these exact names.

- [ ] **Step 1: Append the types**

Add after the `ReportView` union:

```ts
// ---- Reporting (Phase 4) ----

/**
 * One cell of a report row.
 *
 * Rows are keyed by PUBLISHED COLUMN NAME rather than being a fixed interface
 * per view, because the column set legitimately varies by capability
 * (`exportColumnsFor`): a caller without `canViewCost` receives a row with no
 * cost key on it at all, not a row with nulls where the cost would be. A fixed
 * interface would have to declare those keys optional and would then lie about
 * which ones are present. This record shape is also what lets the on-screen
 * table and the CSV read from ONE substrate — the CSV is this array serialized,
 * not a second query (parent spec EX-04).
 */
export type ReportCellValue = string | number | boolean | null;

export type ReportRow = Record<string, ReportCellValue>;

/**
 * The filter set every view composes against (parent spec §6.1).
 *
 * `role` filters `time_entry.role_snapshot`, never the member's current role
 * (§6.3, AC-13). `from`/`to` are required for the five range-scoped views and
 * ignored by payment-prep, which is scoped by `batchId` instead (design D2).
 */
export interface ReportFilters {
  from: LocalDate;
  to: LocalDate;
  profileId?: number;
  /** Matched against `time_entry.role_snapshot` (AC-13). */
  role?: string;
  clientRecordId?: number;
  categoryId?: number;
  /** Filters on `effective_billable` — the post-override value. */
  billable?: boolean;
  /**
   * The admin cost opt-in for the paid-leave view (design D1, §6.4 decision 1).
   * Honoured only when the caller already holds `canViewCost`, so it can widen
   * nothing they were not already entitled to.
   */
  includeCost?: boolean;
  /** Payment-prep only: the batch this report reports on (design D2). */
  batchId?: number;
}

export interface ReportClientTotal {
  clientRecordId: number;
  clientName: string | null;
  hours: number;
  /** Null — never 0 — when the caller may not see cost. 0 is a real amount. */
  laborCost: number | null;
  billableAmount: number | null;
}

/**
 * Totals computed in JavaScript from the rows the report already read — no
 * extra query, the way `readWeek` computes `byClient`/`byCategory`.
 *
 * The cost fields are null rather than 0 when the caller may not see cost, for
 * the reason `WeekOutstandingRow.laborCost` documents: 0 is a real amount, and
 * a screen cannot otherwise tell "no cost" from "not allowed to know".
 */
export interface ReportSummary {
  rowCount: number;
  totalHours: number;
  billableHours: number;
  totalLaborCost: number | null;
  totalBillableAmount: number | null;
  /** Populated for the client-labor view; empty for the others. */
  byClient: ReportClientTotal[];
}

export interface ReportResponse {
  view: ReportView;
  /**
   * The published column names, in render order, exactly as
   * `exportColumnsFor` produced them. Travels with the response so the client
   * renders what it was actually sent rather than keeping a second opinion
   * about which columns it got.
   */
  columns: string[];
  rows: ReportRow[];
  /** Null for the views where a roll-up is meaningless (submission-status). */
  summary: ReportSummary | null;
  /** Payment-prep only: the per-week paid-versus-current comparison (D2a). */
  paymentWeeks?: PaymentPrepWeekTotal[];
}

/** One payment batch, for the payment-prep view's picker (design D2). */
export interface PaymentBatchSummary {
  id: number;
  periodStart: LocalDate;
  periodEnd: LocalDate;
  generatedAtUtc: string;
  weekCount: number;
  /** Summed from `payment_batch_week`; `payment_batch` stores no totals. */
  hours: number;
  costAmount: number;
}

/**
 * One week inside a payment batch, as paid and as it stands now (design D2a).
 *
 * `paidHours`/`paidCostAmount` are READ FROM `payment_batch_week`, frozen at
 * lock time — never re-aggregated from `time_entry`, because a week reopened
 * and edited after payment would then report today's numbers as though they
 * had been paid. `currentHours`/`currentCostAmount` are today's sum, reported
 * BESIDE the paid figures rather than instead of them: when the two disagree
 * the week changed after payment, and that is a fact to surface, not to
 * reconcile away.
 */
export interface PaymentPrepWeekTotal {
  timesheetWeekId: number;
  profileId: number;
  displayName: string;
  weekStart: LocalDate;
  submissionVersionAtLock: number;
  currentSubmissionVersion: number;
  currentStatus: TimesheetWeekStatus;
  paidHours: number;
  paidCostAmount: number;
  currentHours: number;
  currentCostAmount: number;
  /**
   * True when this week's `submission_version` has moved past
   * `submission_version_at_lock`, or its current total no longer matches what
   * was paid. Either means it was reopened and edited after payment.
   */
  divergedSincePayment: boolean;
}
```

- [ ] **Step 2: Verify it typechecks**

Run: `pnpm --filter @argos/server exec tsc --noEmit`
Expected: PASS. Types with no consumers yet cannot fail, but a syntax error or a reference to a type that does not exist in this file will.

- [ ] **Step 3: Commit**

```bash
git add packages/types/src/time/index.ts
git commit -m "feat(time): add the Phase 4 reporting types

Rows are keyed by published column name rather than a fixed interface per
view, because the column set varies by capability and a fixed interface
would have to declare every cost key optional and then lie about which are
present. PaymentPrepWeekTotal carries paid-versus-current side by side so a
week edited after payment shows the divergence instead of one reconciled
number."
```

---

## Task 2: `csv.ts` — pure CSV serialization

**Files:**
- Create: `apps/server/src/modules/time/services/csv.ts`
- Test: `apps/server/src/modules/time/services/csv.test.ts`

**Interfaces:**
- Consumes: `ReportRow`, `ReportCellValue` from Task 1.
- Produces: `toCsv(columns: string[], rows: ReportRow[]): string`, and `CSV_CONTENT_TYPE: string`. Task 8 calls both.

This file imports **no** DB module, so it is unit testable (see Global Constraints).

- [ ] **Step 1: Write the failing test**

Create `apps/server/src/modules/time/services/csv.test.ts`:

```ts
// apps/server/src/modules/time/services/csv.test.ts
import { describe, it, expect } from 'vitest';
import { toCsv } from './csv';

const BOM = '﻿';

describe('toCsv', () => {
  it('writes the header row from the column list, in order', () => {
    const csv = toCsv(['team_member', 'duration_hours'], []);
    expect(csv).toBe(`${BOM}team_member,duration_hours\r\n`);
  });

  it('writes one line per row, reading cells by column name', () => {
    const csv = toCsv(['team_member', 'duration_hours'], [
      { team_member: 'Saira', duration_hours: 1.5 },
      { team_member: 'Andrew', duration_hours: 8 },
    ]);
    expect(csv).toBe(
      `${BOM}team_member,duration_hours\r\nSaira,1.5\r\nAndrew,8\r\n`,
    );
  });

  it('quotes a cell containing a comma, and does not quote one without', () => {
    const csv = toCsv(['note'], [{ note: 'Reviewed ads, then paused two' }]);
    expect(csv).toBe(`${BOM}note\r\n"Reviewed ads, then paused two"\r\n`);
  });

  it('doubles an embedded quote and wraps the cell', () => {
    const csv = toCsv(['note'], [{ note: 'Client said "no"' }]);
    expect(csv).toBe(`${BOM}note\r\n"Client said ""no"""\r\n`);
  });

  it('quotes a cell containing a newline so the row stays one record', () => {
    const csv = toCsv(['note'], [{ note: 'line one\nline two' }]);
    expect(csv).toBe(`${BOM}note\r\n"line one\nline two"\r\n`);
  });

  it('writes an empty field for null, distinct from the string "null"', () => {
    const csv = toCsv(['client_name'], [{ client_name: null }]);
    expect(csv).toBe(`${BOM}client_name\r\n\r\n`);
  });

  it('writes a column the row does not carry as an empty field', () => {
    // A row missing a column is a caller bug, but an exception here would fail
    // the whole export over one absent cell.
    const csv = toCsv(['a', 'b'], [{ a: 'x' }]);
    expect(csv).toBe(`${BOM}a,b\r\nx,\r\n`);
  });

  it('keeps false and 0 as themselves rather than as empty', () => {
    const csv = toCsv(['billable', 'hours'], [{ billable: false, hours: 0 }]);
    expect(csv).toBe(`${BOM}billable,hours\r\nfalse,0\r\n`);
  });

  it('neutralises a cell that Excel would read as a formula', () => {
    const csv = toCsv(['note'], [{ note: '=SUM(A1:A9)' }]);
    expect(csv).toBe(`${BOM}note\r\n'=SUM(A1:A9)\r\n`);
  });

  it('leaves a leading hyphen alone so ordinary text is not mangled', () => {
    const csv = toCsv(['note'], [{ note: '-- handover notes' }]);
    expect(csv).toBe(`${BOM}note\r\n-- handover notes\r\n`);
  });

  it('starts with a UTF-8 BOM so Excel reads accented names correctly', () => {
    const csv = toCsv(['client_name'], [{ client_name: 'Café Ltd' }]);
    expect(csv.startsWith(BOM)).toBe(true);
    expect(csv).toContain('Café Ltd');
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @argos/server exec vitest run csv.test`
Expected: FAIL — cannot resolve `./csv`.

- [ ] **Step 3: Write the implementation**

Create `apps/server/src/modules/time/services/csv.ts`:

```ts
// apps/server/src/modules/time/services/csv.ts
import type { ReportCellValue, ReportRow } from '@argos/types';

export const CSV_CONTENT_TYPE = 'text/csv; charset=utf-8';

/**
 * A UTF-8 byte-order mark.
 *
 * Excel on Windows opens a bare UTF-8 CSV as the system codepage, which turns
 * an accented client name into mojibake. The BOM is what makes it read the
 * file as UTF-8. It is deliberately part of the payload rather than a header,
 * because the header is not what Excel consults.
 */
const UTF8_BOM = '﻿';

/** Characters that force a field to be quoted (RFC 4180 §2.6). */
const MUST_QUOTE = /[",\r\n]/;

/**
 * Characters that make Excel and Sheets evaluate a cell as a formula.
 *
 * `note` is free text typed by a team member, so `=cmd|...` in a note becomes
 * a live formula when Payroll opens the export. Prefixing with an apostrophe
 * is the standard neutraliser: the cell displays as typed and is not
 * evaluated. `-` is deliberately NOT in this set — a note beginning "-- " or
 * "-3 hours" is ordinary text, and mangling every one of those to defend
 * against a contrived `-1+1` was judged the worse trade. Numeric cells never
 * reach here as strings, so no real number is affected either way.
 */
const FORMULA_LEAD = /^[=+@\t\r]/;

function cell(value: ReportCellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);

  const text = FORMULA_LEAD.test(value) ? `'${value}` : value;
  if (MUST_QUOTE.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

/**
 * A report as CSV — buffered, not streamed (parent spec §6.5).
 *
 * `columns` decides both the header and which cells are written, in order, so
 * a column the caller was never granted cannot appear here even if a row
 * happened to carry it. That is the same enforce-by-omission rule the SELECT
 * follows (§2.2); this is the second place it has to hold.
 *
 * CRLF line endings and RFC 4180 quoting, because the consumer is Excel.
 */
export function toCsv(columns: string[], rows: ReportRow[]): string {
  const lines: string[] = [columns.map((name) => cell(name)).join(',')];
  for (const row of rows) {
    lines.push(columns.map((name) => cell(row[name] ?? null)).join(','));
  }
  return `${UTF8_BOM}${lines.join('\r\n')}\r\n`;
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @argos/server exec vitest run csv.test`
Expected: PASS, 11 tests.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/modules/time/services/csv.ts apps/server/src/modules/time/services/csv.test.ts
git commit -m "feat(time): add pure CSV serialization for report export

RFC 4180 quoting, CRLF, and a UTF-8 BOM because Excel on Windows otherwise
reads an accented client name as mojibake. Cells whose text would be
evaluated as a formula are neutralised with a leading apostrophe: note is
free text and the file is opened by Payroll. A leading hyphen is left alone
so ordinary text is not mangled.

Columns decide which cells are written, so a column the caller was never
granted cannot appear even if a row carries it."
```

---

## Task 3: The paid-leave cost opt-in (design D1)

**Files:**
- Modify: `apps/server/src/modules/time/services/capabilities.ts` (the `exportColumnsFor` signature and its `paid-leave` case)
- Test: `apps/server/src/modules/time/services/capabilities.test.ts` (append)

**Interfaces:**
- Consumes: `ReportView`, `TimeCapabilities`.
- Produces: `exportColumnsFor(view, capabilities, options?: { includeCost?: boolean }): string[]`. Tasks 5, 7 and 8 call it. The third argument is **optional**, so no existing call site changes.

- [ ] **Step 1: Write the failing test**

Append to `apps/server/src/modules/time/services/capabilities.test.ts` (keep the existing imports; add `COST_COLUMNS` to the import from `./capabilities` if it is not already there):

```ts
describe('exportColumnsFor — paid-leave cost opt-in (design D1, §6.4 decision 1)', () => {
  const admin = resolveCapabilities({ access: true, admin: true });
  const member = resolveCapabilities({ access: true, admin: false });

  it('gives an admin no cost columns by default', () => {
    const columns = exportColumnsFor('paid-leave', admin);
    for (const costColumn of COST_COLUMNS) {
      expect(columns).not.toContain(costColumn);
    }
  });

  it('gives an admin no cost columns when the opt-in is explicitly off', () => {
    const columns = exportColumnsFor('paid-leave', admin, { includeCost: false });
    for (const costColumn of COST_COLUMNS) {
      expect(columns).not.toContain(costColumn);
    }
  });

  it('adds the cost columns for an admin who opts in', () => {
    const columns = exportColumnsFor('paid-leave', admin, { includeCost: true });
    for (const costColumn of COST_COLUMNS) {
      expect(columns).toContain(costColumn);
    }
  });

  it('ignores the opt-in for a member who may not see cost', () => {
    // The toggle widens nothing the caller was not already entitled to.
    const columns = exportColumnsFor('paid-leave', member, { includeCost: true });
    for (const costColumn of COST_COLUMNS) {
      expect(columns).not.toContain(costColumn);
    }
  });

  it('leaves the general columns in place either way', () => {
    const withoutCost = exportColumnsFor('paid-leave', admin);
    const withCost = exportColumnsFor('paid-leave', admin, { includeCost: true });
    expect(withCost.slice(0, withoutCost.length)).toEqual(withoutCost);
  });

  it('does not let the opt-in add cost to a view that has none', () => {
    // team-time is unrestricted precisely because it carries no cost columns;
    // the paid-leave toggle must not become a general-purpose cost switch.
    const columns = exportColumnsFor('team-time', admin, { includeCost: true });
    for (const costColumn of COST_COLUMNS) {
      expect(columns).not.toContain(costColumn);
    }
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @argos/server exec vitest run capabilities.test`
Expected: FAIL — "adds the cost columns for an admin who opts in" fails because the `paid-leave` case ignores the third argument. (Some cases pass already; that is expected and correct — they are the ones asserting the current default.)

- [ ] **Step 3: Change the implementation**

In `apps/server/src/modules/time/services/capabilities.ts`, change the signature and the `paid-leave` case only. Leave every other case exactly as it is.

```ts
export function exportColumnsFor(
  view: ReportView,
  capabilities: TimeCapabilities,
  options: { includeCost?: boolean } = {},
): string[] {
```

Extend that function's doc comment with:

```
 * `options.includeCost` is the paid-leave view's admin cost opt-in (§6.4
 * decision 1). It is read by that case ALONE, and only after `canViewCost` is
 * already true, so the toggle can widen nothing the caller was not already
 * entitled to — it is a default-off narrowing of an existing entitlement, not
 * a grant. It is optional so that no existing call site changes.
```

Replace the `paid-leave` case with:

```ts
    case 'paid-leave': {
      // §6.4 decision 1: no cost by DEFAULT, even for an admin — the leave
      // report's ordinary audience does not need it. An admin who asks gets
      // it; a member who asks does not, because the opt-in is gated on a
      // capability they do not hold.
      const columns: string[] = [...GENERAL_COLUMNS];
      if (capabilities.canViewCost && options.includeCost === true) {
        columns.push(...COST_COLUMNS);
      }
      return columns;
    }
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @argos/server exec vitest run capabilities.test`
Expected: PASS, including every pre-existing case in the file — the third argument defaults to `{}`, so old behaviour is unchanged everywhere else.

Then confirm nothing else broke: `pnpm --filter @argos/server exec vitest run`

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/modules/time/services/capabilities.ts apps/server/src/modules/time/services/capabilities.test.ts
git commit -m "feat(time): implement the paid-leave cost opt-in

Closes the 'deferred to Phase 4' case in exportColumnsFor. Cost is off by
default even for an admin, per spec 6.4 decision 1, and the opt-in is read
only after canViewCost is already true — so the toggle narrows an existing
entitlement rather than granting one. The third argument is optional, so no
existing call site changes."
```

---

## Task 4: `reportFilters.ts` — the WHERE builder and the caps

**Files:**
- Create: `apps/server/src/modules/time/services/reportFilters.ts`
- Test: `apps/server/src/modules/time/services/reportFilters.test.ts`

**Interfaces:**
- Consumes: `ReportFilters`, `LocalDate` from Task 1.
- Produces: `MAX_RANGE_DAYS: 371`, `MAX_REPORT_ROWS: 25000`, `rangeSpanDays(from, to): number`, `buildEntryWhere(filters): { sql: string; params: (string | number)[] }`, `VIEW_PREDICATE: Record<ReportView, string | null>`. Task 5 composes all of them.

No DB import, so it unit tests.

- [ ] **Step 1: Write the failing test**

Create `apps/server/src/modules/time/services/reportFilters.test.ts`:

```ts
// apps/server/src/modules/time/services/reportFilters.test.ts
import { describe, it, expect } from 'vitest';
import {
  MAX_RANGE_DAYS, MAX_REPORT_ROWS, rangeSpanDays, buildEntryWhere, VIEW_PREDICATE,
} from './reportFilters';

describe('rangeSpanDays', () => {
  it('counts a single day as zero span', () => {
    expect(rangeSpanDays('2026-08-03', '2026-08-03')).toBe(0);
  });

  it('counts whole days between two dates', () => {
    expect(rangeSpanDays('2026-08-03', '2026-08-10')).toBe(7);
  });

  it('crosses a month boundary correctly', () => {
    expect(rangeSpanDays('2026-07-30', '2026-08-02')).toBe(3);
  });

  it('is unaffected by a DST transition, because the substrate is UTC', () => {
    // US DST ends 2026-11-01. A local-time subtraction would give 366.958…
    expect(rangeSpanDays('2026-10-25', '2026-11-08')).toBe(14);
  });

  it('caps a rolling year plus a week', () => {
    expect(MAX_RANGE_DAYS).toBe(371);
  });
});

describe('MAX_REPORT_ROWS', () => {
  it('leaves headroom above the largest plausible export', () => {
    // Parent spec §6.5 sizes the full history at roughly 17,500 rows.
    expect(MAX_REPORT_ROWS).toBeGreaterThan(17_500);
    expect(MAX_REPORT_ROWS).toBe(25_000);
  });
});

describe('buildEntryWhere', () => {
  const base = { from: '2026-08-03' as const, to: '2026-08-09' as const };

  it('always filters the date range, and always by parameter', () => {
    const where = buildEntryWhere(base);
    expect(where.sql).toBe('te.local_work_date BETWEEN ? AND ?');
    expect(where.params).toEqual(['2026-08-03', '2026-08-09']);
  });

  it('adds one fragment and one param per optional filter', () => {
    const where = buildEntryWhere({ ...base, profileId: 4 });
    expect(where.sql).toBe('te.local_work_date BETWEEN ? AND ? AND te.profile_id = ?');
    expect(where.params).toEqual(['2026-08-03', '2026-08-09', 4]);
  });

  it('filters role against the SNAPSHOT, never the profile (AC-13)', () => {
    const where = buildEntryWhere({ ...base, role: 'Analyst' });
    expect(where.sql).toContain('te.role_snapshot = ?');
    expect(where.sql).not.toContain('tp.');
    expect(where.params).toContain('Analyst');
  });

  it('filters billability on the effective (post-override) value', () => {
    const where = buildEntryWhere({ ...base, billable: true });
    expect(where.sql).toContain('te.effective_billable = ?');
    expect(where.params).toEqual(['2026-08-03', '2026-08-09', 1]);
  });

  it('treats billable:false as a real filter, not as absent', () => {
    const where = buildEntryWhere({ ...base, billable: false });
    expect(where.sql).toContain('te.effective_billable = ?');
    expect(where.params).toEqual(['2026-08-03', '2026-08-09', 0]);
  });

  it('composes every filter, in a stable order', () => {
    const where = buildEntryWhere({
      ...base, profileId: 4, role: 'Analyst', clientRecordId: 12,
      categoryId: 3, billable: true,
    });
    expect(where.sql).toBe(
      'te.local_work_date BETWEEN ? AND ? AND te.profile_id = ?'
      + ' AND te.role_snapshot = ? AND te.client_record_id = ?'
      + ' AND te.category_id = ? AND te.effective_billable = ?',
    );
    expect(where.params).toEqual(['2026-08-03', '2026-08-09', 4, 'Analyst', 12, 3, 1]);
  });

  it('never places a filter VALUE into the SQL string', () => {
    const where = buildEntryWhere({
      ...base, role: "Analyst' OR 1=1 --", profileId: 4,
    });
    expect(where.sql).not.toContain('1=1');
    expect(where.sql).not.toContain('Analyst');
    expect(where.sql).not.toContain('4');
    expect(where.params).toContain("Analyst' OR 1=1 --");
  });

  it('ignores includeCost and batchId, which are not row filters', () => {
    const where = buildEntryWhere({ ...base, includeCost: true, batchId: 7 });
    expect(where.sql).toBe('te.local_work_date BETWEEN ? AND ?');
    expect(where.params).toEqual(['2026-08-03', '2026-08-09']);
  });
});

describe('VIEW_PREDICATE', () => {
  it('restricts paid-leave to leave categories', () => {
    expect(VIEW_PREDICATE['paid-leave']).toBe("tc.category_type = 'leave'");
  });

  it('adds nothing to team-time or client-labor', () => {
    expect(VIEW_PREDICATE['team-time']).toBeNull();
    expect(VIEW_PREDICATE['client-labor']).toBeNull();
  });

  it('has an entry for every view, so a new view cannot silently default', () => {
    expect(Object.keys(VIEW_PREDICATE).sort()).toEqual([
      'client-labor', 'paid-leave', 'payment-prep',
      'submission-status', 'team-time', 'utilization',
    ]);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @argos/server exec vitest run reportFilters.test`
Expected: FAIL — cannot resolve `./reportFilters`.

- [ ] **Step 3: Write the implementation**

Create `apps/server/src/modules/time/services/reportFilters.ts`:

```ts
// apps/server/src/modules/time/services/reportFilters.ts
import type { LocalDate, ReportFilters, ReportView } from '@argos/types';

/**
 * The widest range a range-scoped report may span.
 *
 * The same 371 days `getOutstandingWeeks` already enforces, and for the same
 * reason: a rolling year of history plus a week of buffer is generous for any
 * real report, while refusing an accidental request for a decade.
 */
export const MAX_RANGE_DAYS = 371;

/**
 * The most rows an entry-grain report will return.
 *
 * Parent spec §6.5 sizes the largest plausible export — the full history — at
 * roughly 17,500 rows, so this is headroom rather than a limit anyone meets.
 * Over it, the request is REFUSED (design D4). A truncated CSV in a
 * payroll-adjacent report is the worst failure available here, because it
 * looks complete and is not.
 */
export const MAX_REPORT_ROWS = 25_000;

/**
 * Whole days between two local dates.
 *
 * Both are parsed as UTC-midnight instants purely as a calendar substrate, the
 * way `weeks.ts` does, so the subtraction cannot be shifted by a DST
 * transition — a local-time subtraction across one gives a non-integer number
 * of days. A 'YYYY-MM-DD' local date is never handed to `new Date(iso)`; the
 * explicit `T00:00:00Z` is what makes this a UTC instant rather than a
 * zone-dependent parse.
 */
export function rangeSpanDays(from: LocalDate, to: LocalDate): number {
  const fromMs = Date.parse(`${from}T00:00:00Z`);
  const toMs = Date.parse(`${to}T00:00:00Z`);
  return Math.round((toMs - fromMs) / 86_400_000);
}

/**
 * The extra predicate each view adds to the shared builder (design §2).
 *
 * An explicit entry for all six views — including the three that add nothing
 * and the two that are not entry-grain at all — so that adding a `ReportView`
 * member without deciding its predicate is a compile error rather than a
 * silent "no filter". `Record<ReportView, …>` is what buys that.
 *
 * `utilization` and `submission-status` are null because they do not go
 * through this builder at all (`reportViews.ts` owns them); their entries
 * exist to keep the exhaustiveness guarantee, not to be used.
 */
export const VIEW_PREDICATE: Record<ReportView, string | null> = {
  'team-time': null,
  'client-labor': null,
  // §6.1's paid-leave view. `category_type` is the taxonomy's own marker for
  // leave; `deriveBillable` already treats it as non-billable (§6a.1).
  'paid-leave': "tc.category_type = 'leave'",
  // Scoped by batch, not by predicate — see `paymentPrep.ts` (design D2).
  'payment-prep': null,
  'utilization': null,
  'submission-status': null,
};

/**
 * The WHERE clause for an entry-grain report, and its parameters.
 *
 * EVERY value is a placeholder. The returned `sql` is assembled purely from
 * string literals in this file, so no request value can reach it — which is
 * what makes it safe for the caller to concatenate into a query. The tests
 * assert that directly.
 *
 * `role` matches `te.role_snapshot` and nothing else. Filtering on the
 * member's CURRENT role would let a promotion rewrite last quarter's numbers,
 * which is exactly what AC-13 forbids (§6.3).
 *
 * `billable` is checked against `!== undefined`, not for truthiness: `false`
 * is a real filter ("show me nonbillable time") and a truthiness test would
 * silently drop it.
 *
 * `includeCost` and `batchId` are deliberately absent — the first selects
 * columns and the second scopes a different view, and neither filters rows.
 */
export function buildEntryWhere(
  filters: ReportFilters,
): { sql: string; params: (string | number)[] } {
  const clauses: string[] = ['te.local_work_date BETWEEN ? AND ?'];
  const params: (string | number)[] = [filters.from, filters.to];

  if (filters.profileId !== undefined) {
    clauses.push('te.profile_id = ?');
    params.push(filters.profileId);
  }
  if (filters.role !== undefined) {
    clauses.push('te.role_snapshot = ?');
    params.push(filters.role);
  }
  if (filters.clientRecordId !== undefined) {
    clauses.push('te.client_record_id = ?');
    params.push(filters.clientRecordId);
  }
  if (filters.categoryId !== undefined) {
    clauses.push('te.category_id = ?');
    params.push(filters.categoryId);
  }
  if (filters.billable !== undefined) {
    clauses.push('te.effective_billable = ?');
    params.push(filters.billable ? 1 : 0);
  }

  return { sql: clauses.join(' AND '), params };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @argos/server exec vitest run reportFilters.test`
Expected: PASS, 17 tests.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/modules/time/services/reportFilters.ts apps/server/src/modules/time/services/reportFilters.test.ts
git commit -m "feat(time): add the shared report filter builder and caps

One place where every view's filters compose, which is what makes spec
6.1's single builder more than an aspiration. Role matches role_snapshot
and nothing else, so a promotion cannot rewrite last quarter. Every value
is a placeholder and the SQL is assembled only from literals in this file;
a test asserts a quote-and-comment payload reaches params and not the SQL.

VIEW_PREDICATE is a Record over ReportView so adding a view without
deciding its predicate is a compile error, not a silent no-filter."
```

---

## Task 5: `reporting.ts` — `COLUMN_SQL` and the entry-grain builder

**Files:**
- Create: `apps/server/src/modules/time/services/reporting.ts`

**Interfaces:**
- Consumes: `buildEntryWhere`, `VIEW_PREDICATE`, `MAX_REPORT_ROWS` (Task 4); `ENTRY_FROM` from `./entryReads`; `ReportRow`, `ReportSummary`, `ReportFilters`, `ReportView` (Task 1).
- Produces: `COLUMN_SQL: Record<string, ColumnSpec>`, `ReportTooLargeError`, `runEntryReport(view, columns, filters, options): Promise<{ rows: ReportRow[]; summary: ReportSummary }>`. Tasks 7 and 8 call `runEntryReport`; Task 7 also uses `COLUMN_SQL`.

No unit test: this file imports `argosPool`, so a test importing it would pull in `config/env` and `process.exit(1)` the vitest run (see Global Constraints). It is verified by typecheck, build, and walkthrough steps 1–4.

- [ ] **Step 1: Write the implementation**

Create `apps/server/src/modules/time/services/reporting.ts`:

```ts
// apps/server/src/modules/time/services/reporting.ts
import type { RowDataPacket } from 'mysql2/promise';
import type {
  ReportCellValue, ReportClientTotal, ReportFilters, ReportRow, ReportSummary, ReportView,
} from '@argos/types';
import { argosPool } from '../../../config/database';
import { ENTRY_FROM } from './entryReads';
import { MAX_REPORT_ROWS, VIEW_PREDICATE, buildEntryWhere } from './reportFilters';

/**
 * One published report column: how to select it, and how to read it back.
 *
 * `sql` is a complete SELECT expression INCLUDING its `AS <output name>`
 * alias, so the mapper can find its value under the published name and the two
 * halves cannot drift apart.
 */
interface ColumnSpec {
  sql: string;
  map: (row: RowDataPacket) => ReportCellValue;
}

const text = (name: string) => (row: RowDataPacket): ReportCellValue => (
  row[name] === null || row[name] === undefined ? null : String(row[name])
);

/** DECIMAL arithmetic comes back from the driver as a string, so convert
 *  deliberately rather than relying on coercion — the same care
 *  `entryRowMappers.ts`'s `toNumber` takes. */
const decimal = (name: string) => (row: RowDataPacket): ReportCellValue => (
  row[name] === null || row[name] === undefined ? null : Number(row[name])
);

/**
 * The one map from a published column name to its SQL.
 *
 * `exportColumnsFor` (capabilities.ts) decides WHICH names a caller gets; this
 * decides what each name means. The SELECT is built by walking the caller's
 * list through this map, so a column they were not granted is never placed
 * into the SQL at all — parent spec §2.2's enforcement by omission, and the
 * reason there is no "select then blank" path anywhere in this file.
 *
 * Keys here are the published, machine-readable column names (EX-05). Once
 * shipped they are an interface: renaming one breaks whatever spreadsheet
 * Payroll built on the export, so they are not cosmetic.
 *
 * Every value read from `te.*_snapshot`. Nothing reads a role or a rate from
 * `time_profile` — `tp.display_name` is identity, not role (§2.3 principle 3,
 * AC-13).
 */
export const COLUMN_SQL: Record<string, ColumnSpec> = {
  local_work_date: {
    sql: "DATE_FORMAT(te.local_work_date, '%Y-%m-%d') AS local_work_date",
    map: text('local_work_date'),
  },
  // Derived, not stored: `time_entry` deliberately has no week column, so the
  // Monday is plain arithmetic on an already-local date and cannot go stale if
  // a profile's timezone is corrected later. Same expression as `ENTRY_FROM`'s
  // join condition and `listOutstandingWeeks`'s GROUP BY.
  week_start_date: {
    sql: "DATE_FORMAT(DATE_SUB(te.local_work_date, INTERVAL WEEKDAY(te.local_work_date) DAY),"
      + " '%Y-%m-%d') AS week_start_date",
    map: text('week_start_date'),
  },
  team_member: { sql: 'tp.display_name AS team_member', map: text('team_member') },
  role_snapshot: { sql: 'te.role_snapshot AS role_snapshot', map: text('role_snapshot') },
  client_name: { sql: 'c.name AS client_name', map: text('client_name') },
  category_name: { sql: 'tc.display_name AS category_name', map: text('category_name') },
  category_type: { sql: 'tc.category_type AS category_type', map: text('category_type') },
  // ME-04: decimal hours are DERIVED from stored minutes at read time. The
  // minutes are what is selected; the division happens here.
  duration_hours: {
    sql: 'te.minutes AS duration_hours_minutes',
    map: (row) => Math.round((Number(row.duration_hours_minutes) / 60) * 100) / 100,
  },
  // A word, not a boolean: this lands in a spreadsheet a person reads.
  billable_status: {
    sql: 'te.effective_billable AS billable_status_flag',
    map: (row) => (Number(row.billable_status_flag) === 1 ? 'billable' : 'nonbillable'),
  },
  note: { sql: 'te.note AS note', map: text('note') },
  submission_status: {
    sql: "COALESCE(tw.status, 'open') AS submission_status",
    map: text('submission_status'),
  },

  // ---- Cost columns (EX-03). Reached only when the caller holds
  // canViewCost, because only then does exportColumnsFor name them. ----
  cost_rate_snapshot: {
    sql: 'te.cost_rate_snapshot AS cost_rate_snapshot',
    map: decimal('cost_rate_snapshot'),
  },
  labor_cost: {
    sql: 'ROUND(te.minutes * te.cost_rate_snapshot / 60, 2) AS labor_cost',
    map: decimal('labor_cost'),
  },
  billable_rate_snapshot: {
    sql: 'te.billable_rate_snapshot AS billable_rate_snapshot',
    map: decimal('billable_rate_snapshot'),
  },
  // `billable_amount`, NEVER `revenue` (§6.4 decision 3): this is
  // rate x hours for analysis and is explicitly not recognized revenue.
  //
  // Zero for a nonbillable entry, matching `mapEntryRow`: a nonbillable
  // entry still carries a rate snapshot, but the amount it would imply was
  // never billable, and reporting it as one would inflate every total.
  billable_amount: {
    sql: 'ROUND(IF(te.effective_billable, te.minutes * te.billable_rate_snapshot / 60, 0), 2)'
      + ' AS billable_amount',
    map: decimal('billable_amount'),
  },
  billability_override_reason: {
    sql: 'te.billability_override_reason AS billability_override_reason',
    map: text('billability_override_reason'),
  },
  // On `timesheet_week`, already LEFT JOINed by `ENTRY_FROM`, so this costs no
  // extra join. Formatted as an explicit UTC string in SQL rather than left as
  // a DATETIME: mysql2 parses DATETIME in the Node process's local zone.
  payment_locked_at: {
    sql: "DATE_FORMAT(tw.payment_locked_at, '%Y-%m-%dT%H:%i:%sZ') AS payment_locked_at",
    map: text('payment_locked_at'),
  },
};

/**
 * The columns the SUMMARY needs, which are NOT the columns the caller asked
 * for.
 *
 * Underscore-prefixed so they cannot collide with a published name, and
 * stripped from the output rows — they never appear in `columns`, in a
 * response row, or in the CSV. Selecting them separately means the summary
 * does not depend on which published columns happen to be present: a view
 * that omitted `duration_hours` would otherwise silently report zero hours.
 */
const SUMMARY_COLUMNS = [
  'te.minutes AS _minutes',
  'te.effective_billable AS _billable',
  'te.client_record_id AS _client_record_id',
  'c.name AS _client_name',
];

/** Cost aggregates for the summary — added ONLY when the caller's published
 *  column set already includes cost, so cost never enters the SQL for a caller
 *  who may not see it (§2.2). */
const SUMMARY_COST_COLUMNS = [
  'ROUND(te.minutes * te.cost_rate_snapshot / 60, 2) AS _labor_cost',
  'ROUND(IF(te.effective_billable, te.minutes * te.billable_rate_snapshot / 60, 0), 2)'
    + ' AS _billable_amount',
];

/** Over the row cap (design D4). The controller turns this into a 400 — the
 *  request is refused, never silently truncated. */
export class ReportTooLargeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReportTooLargeError';
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * An entry-grain report: one row per `time_entry`, plus a summary.
 *
 * ONE round trip. The summary is computed in JavaScript from the rows this
 * function already read — the way `readWeek` computes `byClient`/`byCategory`
 * — rather than costing a second grouped query. Latency in this deployment is
 * round-trip COUNT, not query cost.
 *
 * `columns` MUST come from `exportColumnsFor`. This function does not
 * re-derive or re-check capabilities: the column list IS the permission
 * decision, already made before any row is read, and duplicating the check
 * here would create a second place for the two to disagree. An unknown column
 * name throws rather than being skipped, because a silently dropped column
 * would make the CSV header and its rows disagree.
 *
 * The row cap is enforced with `LIMIT cap + 1`: one row over the cap is enough
 * to know the request must be refused, and it avoids a `COUNT(*)` round trip
 * just to produce a number nobody acts on. The message therefore says "more
 * than", which is what is actually known.
 */
export async function runEntryReport(
  view: ReportView,
  columns: string[],
  filters: ReportFilters,
  options: { includeCost: boolean },
): Promise<{ rows: ReportRow[]; summary: ReportSummary }> {
  const specs = columns.map((name) => {
    const spec = COLUMN_SQL[name];
    if (!spec) {
      throw new Error(`runEntryReport: no SQL is defined for the column '${name}'`);
    }
    return { name, spec };
  });

  const selected = [
    ...specs.map((entry) => entry.spec.sql),
    ...SUMMARY_COLUMNS,
    ...(options.includeCost ? SUMMARY_COST_COLUMNS : []),
  ];

  const where = buildEntryWhere(filters);
  const predicate = VIEW_PREDICATE[view];
  const whereSql = predicate === null ? where.sql : `${where.sql} AND ${predicate}`;

  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT ${selected.join(', ')}
         ${ENTRY_FROM}
        WHERE ${whereSql}
        ORDER BY te.local_work_date, tp.display_name, te.id
        LIMIT ${MAX_REPORT_ROWS + 1}`,
      where.params,
    );

    if (rows.length > MAX_REPORT_ROWS) {
      throw new ReportTooLargeError(
        `This report covers more than ${MAX_REPORT_ROWS.toLocaleString('en-US')} entries. `
        + 'Narrow the date range or add a filter — the export is refused rather than '
        + 'truncated, so a partial file cannot be mistaken for a complete one.',
      );
    }

    const reportRows: ReportRow[] = [];
    const clientTotals = new Map<number, ReportClientTotal>();
    let totalMinutes = 0;
    let billableMinutes = 0;
    let totalLaborCost = 0;
    let totalBillableAmount = 0;

    for (const row of rows) {
      const reportRow: ReportRow = {};
      for (const entry of specs) {
        reportRow[entry.name] = entry.spec.map(row);
      }
      reportRows.push(reportRow);

      const minutes = Number(row._minutes);
      const isBillable = Number(row._billable) === 1;
      totalMinutes += minutes;
      if (isBillable) billableMinutes += minutes;

      const laborCost = options.includeCost ? Number(row._labor_cost) : 0;
      const billableAmount = options.includeCost ? Number(row._billable_amount) : 0;
      totalLaborCost += laborCost;
      totalBillableAmount += billableAmount;

      const clientRecordId = Number(row._client_record_id);
      const existing = clientTotals.get(clientRecordId);
      if (existing) {
        existing.hours = round2(existing.hours + minutes / 60);
        if (existing.laborCost !== null) {
          existing.laborCost = round2(existing.laborCost + laborCost);
        }
        if (existing.billableAmount !== null) {
          existing.billableAmount = round2(existing.billableAmount + billableAmount);
        }
      } else {
        clientTotals.set(clientRecordId, {
          clientRecordId,
          clientName: row._client_name === null ? null : String(row._client_name),
          hours: round2(minutes / 60),
          // Null, never 0, when withheld: 0 is a real amount, and a screen
          // cannot otherwise tell "no cost" from "not allowed to know".
          laborCost: options.includeCost ? round2(laborCost) : null,
          billableAmount: options.includeCost ? round2(billableAmount) : null,
        });
      }
    }

    const byClient = [...clientTotals.values()].sort((a, b) => (
      b.hours - a.hours || (a.clientName ?? '').localeCompare(b.clientName ?? '')
    ));

    return {
      rows: reportRows,
      summary: {
        rowCount: reportRows.length,
        totalHours: round2(totalMinutes / 60),
        billableHours: round2(billableMinutes / 60),
        totalLaborCost: options.includeCost ? round2(totalLaborCost) : null,
        totalBillableAmount: options.includeCost ? round2(totalBillableAmount) : null,
        byClient,
      },
    };
  } finally {
    connection.release();
  }
}
```

- [ ] **Step 2: Verify it typechecks and the suite is unaffected**

Run: `pnpm --filter @argos/server exec tsc --noEmit`
Expected: PASS.

Run: `pnpm --filter @argos/server exec vitest run`
Expected: PASS — the existing suite, unchanged. **If the run dies with no output or a non-zero exit and no failing test names, a test file has transitively imported `config/database`.** Nothing in this task should be imported by a test; check that first.

- [ ] **Step 3: Confirm `MAX_REPORT_ROWS` is not interpolated from a request value**

Run: `grep -n 'LIMIT' apps/server/src/modules/time/services/reporting.ts`
Expected: one line, interpolating `MAX_REPORT_ROWS + 1` — a module-level constant, not a request value. This is the only interpolation in the file and it must stay that way; MySQL will not accept a placeholder for `LIMIT` in a prepared statement via `execute`.

- [ ] **Step 4: Commit**

```bash
git add apps/server/src/modules/time/services/reporting.ts
git commit -m "feat(time): add the shared entry-grain report query builder

COLUMN_SQL maps each published column name to its SELECT expression, so the
SELECT is built by walking the caller's granted column list. A column the
caller was not granted is never placed into the SQL — spec 2.2's
enforcement by omission, with no select-then-blank path anywhere.

One round trip: the summary is computed in JS from the rows already read,
the way readWeek does. Summary aggregates are selected under underscore
names so they do not depend on which published columns happen to be
present, and the cost aggregates are added only when the published cost
columns already are.

Over the row cap the request is refused, never truncated: a partial
payroll-adjacent CSV looks complete and is not."
```

---

## Task 6: `reportViews.ts` — utilization and submission status

**Files:**
- Create: `apps/server/src/modules/time/services/reportViews.ts`

**Interfaces:**
- Consumes: `calculateUtilization`, `adjustedExpectedHours` from `./utilization`; `resolveRateFor` from `./rates`; `mapRateRow` from `./rowMappers`; `expectedWeekStarts`, `weekStartFor` from `./weeks`; `listOutstandingWeeks` from `./weekReads`; `ReportRow`, `ReportFilters` (Task 1).
- Produces: `runUtilizationReport(filters): Promise<ReportRow[]>`, `runSubmissionStatusReport(filters, options): Promise<ReportRow[]>`. Task 8 calls both.

Both return rows keyed by the published column names in `UTILIZATION_COLUMNS` and `SUBMISSION_COLUMNS` (in `capabilities.ts`) — the same `ReportRow` substrate as Task 5, so Task 2's `toCsv` serializes all six views without knowing which is which.

- [ ] **Step 1: Write the implementation**

Create `apps/server/src/modules/time/services/reportViews.ts`:

```ts
// apps/server/src/modules/time/services/reportViews.ts
import type { RowDataPacket } from 'mysql2/promise';
import type { LocalDate, ReportFilters, ReportRow } from '@argos/types';
import { argosPool } from '../../../config/database';
import { mapProfileRow, mapRateRow } from './rowMappers';
import { resolveRateFor } from './rates';
import { adjustedExpectedHours, calculateUtilization } from './utilization';
import { expectedWeekStarts, weekEndFor, weekStartFor } from './weeks';
import { listOutstandingWeeks } from './weekReads';

/**
 * The two report views that are NOT entry-grain (design §2).
 *
 * Utilization is profile x week and submission status is week-grain, so
 * neither fits `reporting.ts`'s one-row-per-entry builder. Forcing them
 * through it would mean a fake GROUP BY and columns that do not exist on
 * `time_entry`. Both still return the same `ReportRow` shape, keyed by their
 * published column names, so the CSV serializer needs to know nothing about
 * which view it is writing.
 */

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Utilization per profile per week (parent spec §6.2, requirements §7.1).
 *
 * THREE round trips, and the count is FIXED — it does not grow with the number
 * of profiles or weeks in range:
 *
 * 1. Profiles, with each one's LAST ENTRY DATE as a correlated subquery. That
 *    subquery is design decision D3: §6.4 decision 2 excludes weeks outside a
 *    profile's `tracking_start_date`-to-deactivation range from the denominator
 *    entirely rather than counting them 0%, but `time_profile` has NO
 *    deactivation date and DDL is forbidden. So the end of the range is derived
 *    as the last week the profile actually logged time in, applied only when
 *    `is_active = 0`. Riding it along here costs no extra round trip. Dropping
 *    inactive profiles wholesale was rejected: it would make a departed
 *    member's real logged weeks invisible, which is worse than unbounded.
 * 2. Billable and leave minutes per profile per derived Monday, GROUPED IN SQL.
 *    `paid_leave_hours` is `category_type = 'leave'` — the taxonomy's own
 *    marker, the same one `deriveBillable` treats as non-billable (§6a.1).
 * 3. Every rate row for these profiles, resolved per profile-week in
 *    JavaScript by `resolveRateFor`. A rate query per week was explicitly
 *    rejected: a profile's rate history is a handful of rows, read once and
 *    reused for every week that profile has in range.
 *
 * `expected_weekly_hours` and the role come from the rate row effective for
 * THAT week, never today's (§6.2, AC-13, invariant I4). Reading the role from
 * the same resolved rate row is what makes this view's role agree with the
 * entries' `role_snapshot` by construction: both resolve by the same
 * `effective_from <= date` rule from the same table. This is not the join
 * §2.3 forbids — that one is `time_entry` back to `time_profile` for a role or
 * rate, and `time_profile_rate` is where §6.2 REQUIRES expected hours come
 * from.
 *
 * A week with a zero denominator yields `utilization: null`, which the client
 * renders as N/A. Null is not 0%: a week entirely consumed by paid leave is
 * not an unproductive week (invariant I5). The value is uncapped, so a 130%
 * week stays visible.
 */
export async function runUtilizationReport(filters: ReportFilters): Promise<ReportRow[]> {
  const weeks = expectedWeekStarts(filters.from, filters.to);
  if (weeks.length === 0) return [];

  // The entry-bearing range extends past `filters` itself: `from` may fall
  // mid-week, and that week's whole Monday-to-Sunday needs totalling. Same at
  // the tail. `listOutstandingWeeks` reasons identically.
  const entryRangeStart = weekStartFor(filters.from);
  const entryRangeEnd = weekEndFor(filters.to);

  const connection = await argosPool.getConnection();
  try {
    // Round trip 1. See D3 above for the correlated last-entry subquery.
    const profileParams: (string | number)[] = [];
    let profileWhere = '1 = 1';
    if (filters.profileId !== undefined) {
      profileWhere = 'tp.id = ?';
      profileParams.push(filters.profileId);
    }
    const [profileRows] = await connection.execute<RowDataPacket[]>(
      `SELECT tp.id, tp.user_id, tp.display_name, tp.timezone, tp.is_paid_hourly,
              tp.is_active, tp.tracking_start_date,
              (SELECT DATE_FORMAT(MAX(te2.local_work_date), '%Y-%m-%d')
                 FROM time_entry te2 WHERE te2.profile_id = tp.id) AS last_entry_date
         FROM time_profile tp
        WHERE ${profileWhere}
        ORDER BY tp.display_name`,
      profileParams,
    );
    if (profileRows.length === 0) return [];

    const profiles = profileRows.map((row) => ({
      ...mapProfileRow(row),
      lastEntryDate: row.last_entry_date === null ? null : String(row.last_entry_date) as LocalDate,
    }));
    const profileIds = profiles.map((profile) => profile.id);

    // Round trip 2. The Monday is derived, not stored — same expression as
    // `ENTRY_FROM`'s join and `listOutstandingWeeks`'s GROUP BY. MySQL permits
    // GROUP BY on a SELECT alias, so the derivation is written once.
    const [hoursRows] = await connection.query<RowDataPacket[]>(
      `SELECT te.profile_id AS profile_id,
              DATE_FORMAT(
                DATE_SUB(te.local_work_date, INTERVAL WEEKDAY(te.local_work_date) DAY),
                '%Y-%m-%d'
              ) AS week_start,
              SUM(IF(te.effective_billable, te.minutes, 0)) AS billable_minutes,
              SUM(IF(tc.category_type = 'leave', te.minutes, 0)) AS leave_minutes
         FROM time_entry te
         JOIN time_category tc ON tc.id = te.category_id
        WHERE te.local_work_date BETWEEN ? AND ?
          AND te.profile_id IN (?)
        GROUP BY te.profile_id, week_start`,
      [entryRangeStart, entryRangeEnd, profileIds],
    );

    // Round trip 3. `query`, not `execute`, is this codebase's way of expanding
    // an `IN (?)` from an array, and the array is built from round trip 1's own
    // result, never from caller input.
    const [rateRows] = await connection.query<RowDataPacket[]>(
      `SELECT id, profile_id, effective_from, role_name, expected_weekly_hours,
              cost_rate, billable_rate
         FROM time_profile_rate
        WHERE profile_id IN (?)
        ORDER BY profile_id, effective_from`,
      [profileIds],
    );

    const key = (profileId: number, weekStart: LocalDate): string => `${profileId}|${weekStart}`;

    const hoursByKey = new Map<string, { billableMinutes: number; leaveMinutes: number }>();
    for (const row of hoursRows) {
      hoursByKey.set(key(Number(row.profile_id), String(row.week_start) as LocalDate), {
        billableMinutes: Number(row.billable_minutes),
        leaveMinutes: Number(row.leave_minutes),
      });
    }

    const ratesByProfile = new Map<number, ReturnType<typeof mapRateRow>[]>();
    for (const row of rateRows) {
      const rate = mapRateRow(row);
      const existing = ratesByProfile.get(rate.profileId);
      if (existing) existing.push(rate);
      else ratesByProfile.set(rate.profileId, [rate]);
    }

    const rows: ReportRow[] = [];
    for (const profile of profiles) {
      const profileRates = ratesByProfile.get(profile.id) ?? [];
      // D3's bounds, both derived, neither stored.
      const startBound = profile.trackingStartDate === null
        ? null
        : weekStartFor(profile.trackingStartDate);
      const endBound = profile.isActive || profile.lastEntryDate === null
        ? null
        : weekStartFor(profile.lastEntryDate);

      for (const weekStart of weeks) {
        // §6.4 decision 2 / D3: OUT OF RANGE means excluded from the
        // denominator entirely — the row is not emitted at all. Emitting it
        // with 0% would drag every historical average down, which is the exact
        // failure that decision exists to prevent.
        if (startBound !== null && weekStart < startBound) continue;
        if (endBound !== null && weekStart > endBound) continue;

        const hours = hoursByKey.get(key(profile.id, weekStart))
          ?? { billableMinutes: 0, leaveMinutes: 0 };
        const resolvedRate = resolveRateFor(profileRates, weekStart);
        // 0 means "no rate resolves for this week" — the week precedes every
        // rate row. Documented as correct rather than a bug in `readWeek`'s
        // round trip 2, and here it makes the denominator 0 and so the
        // utilization N/A, which is the honest answer.
        const expectedWeeklyHours = resolvedRate === null ? 0 : resolvedRate.expectedWeeklyHours;
        const billableHours = round2(hours.billableMinutes / 60);
        const paidLeaveHours = round2(hours.leaveMinutes / 60);
        const utilization = calculateUtilization({
          billableHours, expectedWeeklyHours, paidLeaveHours,
        });

        rows.push({
          team_member: profile.displayName,
          // The role from the rate row effective THAT week — see the doc
          // comment above for why this agrees with `role_snapshot`.
          role_snapshot: resolvedRate === null ? null : resolvedRate.roleName,
          week_start_date: weekStart,
          billable_hours: billableHours,
          expected_weekly_hours: expectedWeeklyHours,
          paid_leave_hours: paidLeaveHours,
          adjusted_expected_hours: adjustedExpectedHours(expectedWeeklyHours, paidLeaveHours),
          // Null renders as N/A, never 0% (invariant I5). Uncapped.
          utilization: utilization === null ? null : Math.round(utilization * 10_000) / 10_000,
        });
      }
    }

    return rows;
  } finally {
    connection.release();
  }
}

/**
 * The submission-status view (TS-08).
 *
 * This is `listOutstandingWeeks` — Phase 3's own dashboard query — mapped to
 * report rows. It deliberately does NOT issue a second query that computes the
 * same thing: two queries answering one question is how a dashboard and a
 * report come to disagree, and there would be no way to tell which was right.
 * The cost of that reuse is its five round trips, which is the honest price of
 * a week-grain view whose 'open' rows have no row in any table.
 *
 * `exception_flags` is flattened to a readable, comma-joined list because this
 * column lands in a spreadsheet; an empty string means no exceptions, which is
 * distinguishable from a missing cell.
 */
export async function runSubmissionStatusReport(
  filters: ReportFilters,
  options: { includeCost: boolean },
): Promise<ReportRow[]> {
  const weeks = await listOutstandingWeeks(
    { from: filters.from, to: filters.to },
    { includeCost: options.includeCost },
  );

  return weeks
    .filter((week) => (
      filters.profileId === undefined || week.profileId === filters.profileId
    ))
    .map((week) => {
      const flags: string[] = [];
      if (week.exceptions.hasLongEntry) flags.push('long-entry');
      if (week.exceptions.isHighWeek) flags.push('high-week');
      if (week.exceptions.hasOverCapDay) flags.push('over-cap-day');
      if (week.isHistorical) flags.push('historical');
      if (week.previouslyLockedInBatch) flags.push('previously-paid');

      return {
        team_member: week.displayName,
        week_start_date: week.weekStart,
        status: week.status,
        submission_version: week.submissionVersion,
        submitted_at_utc: week.submittedAtUtc,
        total_hours: round2(week.totalMinutes / 60),
        exception_flags: flags.join(','),
      };
    });
}
```

- [ ] **Step 2: Verify the imports match the real signatures**

Run: `pnpm --filter @argos/server exec tsc --noEmit`
Expected: PASS. If `mapProfileRow`, `weekEndFor` or `expectedWeekStarts` is not exported where this expects, tsc says so — fix the import to match the real export rather than adding a new one.

- [ ] **Step 3: Verify the whole suite still runs**

Run: `pnpm --filter @argos/server exec vitest run`
Expected: PASS, unchanged.

- [ ] **Step 4: Commit**

```bash
git add apps/server/src/modules/time/services/reportViews.ts
git commit -m "feat(time): add the utilization and submission-status views

Neither is entry-grain, so neither goes through reporting.ts's builder;
both still return the same ReportRow shape so one CSV serializer covers all
six views.

Utilization is three fixed round trips. Expected hours and the role come
from the rate row effective for THAT week, never today's, so a promotion
cannot move last quarter. Weeks outside a profile's range are not emitted
at all rather than emitted as 0%, and for an inactive profile the end of
that range is derived from its last entry date, since there is no
deactivation column and no DDL is permitted.

Submission status calls listOutstandingWeeks rather than reimplementing it:
two queries answering one question is how a dashboard and a report come to
disagree with no way to tell which is right."
```

---

## Task 7: `paymentPrep.ts` — the batch list and the batch-scoped report

**Files:**
- Create: `apps/server/src/modules/time/services/paymentPrep.ts`

**Interfaces:**
- Consumes: `COLUMN_SQL` (Task 5); `ENTRY_FROM` from `./entryReads`; `PaymentBatchSummary`, `PaymentPrepWeekTotal`, `ReportRow`, `ReportSummary` (Task 1).
- Produces: `listPaymentBatches(): Promise<PaymentBatchSummary[]>`, `runPaymentPrepReport(batchId, columns, options): Promise<{ rows; summary; paymentWeeks }>`, `PaymentBatchNotFoundError`. Task 8 calls all three.

- [ ] **Step 1: Write the implementation**

Create `apps/server/src/modules/time/services/paymentPrep.ts`:

```ts
// apps/server/src/modules/time/services/paymentPrep.ts
import type { RowDataPacket } from 'mysql2/promise';
import type {
  LocalDate, PaymentBatchSummary, PaymentPrepWeekTotal, ReportRow, ReportSummary,
  TimesheetWeekStatus,
} from '@argos/types';
import { argosPool } from '../../../config/database';
import { ENTRY_FROM } from './entryReads';
import { COLUMN_SQL } from './reporting';

/** The requested batch does not exist. The controller turns this into a 404. */
export class PaymentBatchNotFoundError extends Error {
  constructor(batchId: number) {
    super(`Payment batch ${batchId} does not exist`);
    this.name = 'PaymentBatchNotFoundError';
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Every payment batch, newest first — the payment-prep view's picker.
 *
 * ONE round trip. `payment_batch` deliberably stores no totals (parent spec
 * §3.3), so hours and cost are summed from `payment_batch_week` here: one
 * source of truth rather than two that can disagree. The LEFT JOIN keeps a
 * batch with no weeks visible as a zero-week batch rather than hiding it,
 * because a batch that locked nothing is a fact worth seeing.
 *
 * `generated_at_utc` is formatted as an explicit UTC string in SQL, not left
 * as a DATETIME for the driver to parse in the Node process's local zone.
 */
export async function listPaymentBatches(): Promise<PaymentBatchSummary[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT pb.id AS id,
              DATE_FORMAT(pb.period_start, '%Y-%m-%d') AS period_start,
              DATE_FORMAT(pb.period_end, '%Y-%m-%d') AS period_end,
              DATE_FORMAT(pb.generated_at_utc, '%Y-%m-%dT%H:%i:%sZ') AS generated_at_iso,
              COUNT(pbw.timesheet_week_id) AS week_count,
              COALESCE(SUM(pbw.hours), 0) AS hours,
              COALESCE(SUM(pbw.cost_amount), 0) AS cost_amount
         FROM payment_batch pb
         LEFT JOIN payment_batch_week pbw ON pbw.batch_id = pb.id
        GROUP BY pb.id, pb.period_start, pb.period_end, pb.generated_at_utc
        ORDER BY pb.id DESC`,
    );

    return rows.map((row) => ({
      id: Number(row.id),
      periodStart: String(row.period_start) as LocalDate,
      periodEnd: String(row.period_end) as LocalDate,
      generatedAtUtc: String(row.generated_at_iso),
      weekCount: Number(row.week_count),
      // DECIMAL arithmetic comes back as a string over the driver.
      hours: Number(row.hours),
      costAmount: Number(row.cost_amount),
    }));
  } finally {
    connection.release();
  }
}

/**
 * One payment batch, as paid and as it stands now (design D2 and D2a).
 *
 * TWO round trips:
 *
 * 1. The batch's weeks, with `hours` and `cost_amount` READ FROM
 *    `payment_batch_week`. Those columns were frozen at lock time by
 *    `paymentBatches.ts`, and they — not a fresh sum — are what the batch
 *    actually paid. Re-aggregating from `time_entry` is precisely how a week
 *    reopened and edited after payment would report today's numbers as though
 *    they had been paid.
 * 2. The entry detail rows for those exact (profile, week) pairs, because
 *    EX-02's column set is entry-grain. The pairs go in as a row-constructor
 *    `IN ((?,?),(?,?),…)` built from round trip 1's OWN result — never from
 *    caller input — so this stays one round trip regardless of how many weeks
 *    the batch holds, and reads no week outside it.
 *
 * The entry-derived total is reported BESIDE the stored one, never instead of
 * it. When they disagree the week changed after payment: the week is flagged
 * `divergedSincePayment`, both numbers stay visible, and neither is quietly
 * corrected to match the other. Phase 3's risk table asks for exactly that —
 * surface the divergence rather than hide it — and it is the only reason this
 * report is worth more than a spreadsheet.
 *
 * A week can appear in TWO batches: `payment_batch_week`'s primary key is
 * `(batch_id, timesheet_week_id)`, so nothing prevents it (see
 * `WeekOutstandingRow.previouslyLockedInBatch`). This function is scoped to
 * one `batch_id`, so it reports what THIS batch paid and is unaffected.
 */
export async function runPaymentPrepReport(
  batchId: number,
  columns: string[],
  options: { includeCost: boolean },
): Promise<{ rows: ReportRow[]; summary: ReportSummary; paymentWeeks: PaymentPrepWeekTotal[] }> {
  const specs = columns.map((name) => {
    const spec = COLUMN_SQL[name];
    if (!spec) {
      throw new Error(`runPaymentPrepReport: no SQL is defined for the column '${name}'`);
    }
    return { name, spec };
  });

  const connection = await argosPool.getConnection();
  try {
    // Round trip 1 — the stored, frozen figures. `tp.display_name` is identity,
    // not role: every role and rate in the detail rows comes from
    // `te.*_snapshot` (§2.3 principle 3).
    const [weekRows] = await connection.execute<RowDataPacket[]>(
      `SELECT pbw.timesheet_week_id AS timesheet_week_id,
              pbw.submission_version_at_lock AS submission_version_at_lock,
              pbw.hours AS paid_hours,
              pbw.cost_amount AS paid_cost_amount,
              tw.profile_id AS profile_id,
              DATE_FORMAT(tw.week_start_date, '%Y-%m-%d') AS week_start,
              tw.status AS status,
              tw.submission_version AS submission_version,
              tp.display_name AS display_name
         FROM payment_batch_week pbw
         JOIN timesheet_week tw ON tw.id = pbw.timesheet_week_id
         JOIN time_profile tp ON tp.id = tw.profile_id
        WHERE pbw.batch_id = ?
        ORDER BY tp.display_name, tw.week_start_date`,
      [batchId],
    );

    if (weekRows.length === 0) {
      // Distinguish "no such batch" from "a batch that locked nothing": the
      // first is a bad request, the second is a real if unusual state.
      const [batchRows] = await connection.execute<RowDataPacket[]>(
        'SELECT id FROM payment_batch WHERE id = ?',
        [batchId],
      );
      if (batchRows.length === 0) throw new PaymentBatchNotFoundError(batchId);
      return {
        rows: [],
        summary: {
          rowCount: 0, totalHours: 0, billableHours: 0,
          totalLaborCost: options.includeCost ? 0 : null,
          totalBillableAmount: options.includeCost ? 0 : null,
          byClient: [],
        },
        paymentWeeks: [],
      };
    }

    const paymentWeeks: PaymentPrepWeekTotal[] = weekRows.map((row) => ({
      timesheetWeekId: Number(row.timesheet_week_id),
      profileId: Number(row.profile_id),
      displayName: String(row.display_name),
      weekStart: String(row.week_start) as LocalDate,
      submissionVersionAtLock: Number(row.submission_version_at_lock),
      currentSubmissionVersion: Number(row.submission_version),
      currentStatus: String(row.status) as TimesheetWeekStatus,
      paidHours: Number(row.paid_hours),
      paidCostAmount: Number(row.paid_cost_amount),
      // Filled in from round trip 2 below.
      currentHours: 0,
      currentCostAmount: 0,
      divergedSincePayment: false,
    }));

    // Round trip 2 — the entry detail. The pair list is built from round trip
    // 1's result, so the placeholders are ours and the values are parameters.
    const pairPlaceholders = paymentWeeks.map(() => '(?, ?)').join(', ');
    const pairParams: (string | number)[] = [];
    for (const week of paymentWeeks) {
      pairParams.push(week.profileId, week.weekStart);
    }

    const selected = [
      ...specs.map((entry) => entry.spec.sql),
      'te.minutes AS _minutes',
      'te.effective_billable AS _billable',
      'te.client_record_id AS _client_record_id',
      'c.name AS _client_name',
      'te.profile_id AS _profile_id',
      "DATE_FORMAT(DATE_SUB(te.local_work_date, INTERVAL WEEKDAY(te.local_work_date) DAY),"
        + " '%Y-%m-%d') AS _week_start",
      ...(options.includeCost
        ? ['ROUND(te.minutes * te.cost_rate_snapshot / 60, 2) AS _labor_cost',
          'ROUND(IF(te.effective_billable, te.minutes * te.billable_rate_snapshot / 60, 0), 2)'
            + ' AS _billable_amount']
        : []),
    ];

    const [entryRows] = await connection.execute<RowDataPacket[]>(
      `SELECT ${selected.join(', ')}
         ${ENTRY_FROM}
        WHERE (te.profile_id,
               DATE_SUB(te.local_work_date, INTERVAL WEEKDAY(te.local_work_date) DAY))
              IN (${pairPlaceholders})
        ORDER BY te.local_work_date, tp.display_name, te.id`,
      pairParams,
    );

    const weekByKey = new Map<string, PaymentPrepWeekTotal>();
    for (const week of paymentWeeks) {
      weekByKey.set(`${week.profileId}|${week.weekStart}`, week);
    }

    const rows: ReportRow[] = [];
    let totalMinutes = 0;
    let billableMinutes = 0;
    let totalLaborCost = 0;
    let totalBillableAmount = 0;
    const currentMinutesByWeek = new Map<string, number>();
    const currentCostByWeek = new Map<string, number>();

    for (const row of entryRows) {
      const reportRow: ReportRow = {};
      for (const entry of specs) {
        reportRow[entry.name] = entry.spec.map(row);
      }
      rows.push(reportRow);

      const minutes = Number(row._minutes);
      totalMinutes += minutes;
      if (Number(row._billable) === 1) billableMinutes += minutes;
      const laborCost = options.includeCost ? Number(row._labor_cost) : 0;
      totalLaborCost += laborCost;
      totalBillableAmount += options.includeCost ? Number(row._billable_amount) : 0;

      const weekKey = `${Number(row._profile_id)}|${String(row._week_start)}`;
      currentMinutesByWeek.set(weekKey, (currentMinutesByWeek.get(weekKey) ?? 0) + minutes);
      currentCostByWeek.set(weekKey, (currentCostByWeek.get(weekKey) ?? 0) + laborCost);
    }

    for (const [weekKey, minutes] of currentMinutesByWeek) {
      const week = weekByKey.get(weekKey);
      if (!week) continue;
      week.currentHours = round2(minutes / 60);
      week.currentCostAmount = round2(currentCostByWeek.get(weekKey) ?? 0);
    }

    for (const week of paymentWeeks) {
      // Either signal is enough. The version is the reliable one — a reopen
      // and resubmit increments it — and the hours comparison catches a week
      // whose total moved without the version doing so.
      week.divergedSincePayment = week.currentSubmissionVersion > week.submissionVersionAtLock
        || week.currentHours !== week.paidHours;
    }

    return {
      rows,
      summary: {
        rowCount: rows.length,
        totalHours: round2(totalMinutes / 60),
        billableHours: round2(billableMinutes / 60),
        totalLaborCost: options.includeCost ? round2(totalLaborCost) : null,
        totalBillableAmount: options.includeCost ? round2(totalBillableAmount) : null,
        byClient: [],
      },
      paymentWeeks,
    };
  } finally {
    connection.release();
  }
}
```

- [ ] **Step 2: Verify it typechecks**

Run: `pnpm --filter @argos/server exec tsc --noEmit`
Expected: PASS.

- [ ] **Step 3: Verify the suite still runs**

Run: `pnpm --filter @argos/server exec vitest run`
Expected: PASS, unchanged.

- [ ] **Step 4: Commit**

```bash
git add apps/server/src/modules/time/services/paymentPrep.ts
git commit -m "feat(time): report a payment batch at its locked figures

The batch report reads hours and cost_amount from payment_batch_week, which
paymentBatches.ts froze at lock time. Re-aggregating from time_entry is how
a week reopened and edited after payment would report today's numbers as
though they had been paid.

The entry-derived total is reported beside the stored one, never instead of
it: when the two disagree the week is flagged and both stay visible. The
detail query scopes to the batch's own (profile, week) pairs via a
row-constructor IN built from the first query's result, so it stays one
round trip and reads no week outside the batch.

A batch that exists but locked nothing returns empty; a batch that does not
exist is a 404. The two are different facts."
```

---

## Task 8: Controller handlers and routes

**Files:**
- Modify: `apps/server/src/modules/time/controller.ts`
- Modify: `apps/server/src/modules/time/routes.ts`

**Interfaces:**
- Consumes: everything from Tasks 2–7, plus the existing `requireCapabilities`, `parseLocalDateParam`, `sendWriteError`, `exportColumnsFor`.
- Produces: `timeController.getReport`, `timeController.getReportCsv`, `timeController.listPaymentBatches`.

- [ ] **Step 1: Add the imports**

At the top of `controller.ts`, alongside the existing service imports:

```ts
import { exportColumnsFor } from './services/capabilities';
import { toCsv, CSV_CONTENT_TYPE } from './services/csv';
import { MAX_RANGE_DAYS, rangeSpanDays } from './services/reportFilters';
import { ReportTooLargeError, runEntryReport } from './services/reporting';
import { runSubmissionStatusReport, runUtilizationReport } from './services/reportViews';
import {
  PaymentBatchNotFoundError, listPaymentBatches as listPaymentBatchesService,
  runPaymentPrepReport,
} from './services/paymentPrep';
```

Also add `ReportFilters`, `ReportResponse`, `ReportView` to the existing `import type { … } from '@argos/types'` line.

If `exportColumnsFor` is already imported in this file, do not add a second import — extend the existing one.

- [ ] **Step 2: Add the shared request resolver**

Add near `requireCapabilities` in `controller.ts`:

```ts
/** Every `ReportView`, for validating the path parameter. Mirrors the union in
 *  `@argos/types`; a view added there without being added here 404s rather
 *  than running with an unvalidated string. */
const REPORT_VIEWS: readonly ReportView[] = [
  'team-time', 'utilization', 'client-labor', 'payment-prep', 'paid-leave', 'submission-status',
] as const;

/** An optional positive-integer query parameter, or `undefined`. Returns
 *  `null` to mean "present but not a positive integer", which is a 400. */
function optionalPositiveInt(value: unknown): number | undefined | null {
  if (value === undefined) return undefined;
  const asNumber = Number(value);
  if (!Number.isInteger(asNumber) || asNumber <= 0) return null;
  return asNumber;
}

/**
 * Everything both report handlers need, or null after sending the error.
 *
 * BOTH `GET /reports/:view` and `GET /reports/:view/export.csv` go through
 * this, so the two cannot diverge in which capability they check, which
 * columns they grant, or how they parse a filter (invariant I2). EX-04's
 * "exports respect the same permission checks" is true because there is one
 * function that makes those checks, not two that agree today.
 *
 * The column list IS the permission decision, made BEFORE any row is read
 * (§2.2): an empty list means this caller may not run this view at all, and
 * the handler returns 403 without touching the database.
 */
function resolveReportRequest(
  req: Request,
  res: Response,
): { view: ReportView; columns: string[]; filters: ReportFilters; includeCost: boolean } | null {
  const capabilities = requireCapabilities(req, res);
  if (!capabilities) return null;

  const view = REPORT_VIEWS.find((candidate) => candidate === req.params.view);
  if (!view) {
    res.status(404).json({ success: false, error: 'No such report view' });
    return null;
  }

  // The paid-leave admin cost opt-in (design D1). `exportColumnsFor` honours it
  // only when `canViewCost` is already true, so passing it unconditionally
  // cannot widen anything.
  const optIn = req.query.includeCost === '1' || req.query.includeCost === 'true';
  const columns = exportColumnsFor(view, capabilities, { includeCost: optIn });
  if (columns.length === 0) {
    res.status(403).json({
      success: false,
      error: 'You do not have access to this report',
    });
    return null;
  }

  // Whether cost is in play is read off the GRANTED columns, never off the
  // capability directly — so the aggregates and the columns cannot disagree
  // about what this caller may see.
  const includeCost = columns.includes('labor_cost');

  const batchId = optionalPositiveInt(req.query.batchId);
  if (batchId === null) {
    res.status(400).json({ success: false, error: 'batchId must be a positive integer' });
    return null;
  }

  if (view === 'payment-prep') {
    if (batchId === undefined) {
      res.status(400).json({
        success: false,
        error: 'batchId is required: the payment-preparation report reports on one batch',
      });
      return null;
    }
    // Batch-scoped, so the date range is not consulted. `from`/`to` are filled
    // with the batch's own scope-free placeholder values rather than being made
    // optional on the type, because every other view requires them.
    return {
      view, columns, includeCost, filters: { from: '1970-01-01', to: '1970-01-01', batchId },
    };
  }

  const from = parseLocalDateParam(req.query.from);
  if (from === null) {
    res.status(400).json({ success: false, error: 'from must be a real date as YYYY-MM-DD' });
    return null;
  }
  const to = parseLocalDateParam(req.query.to);
  if (to === null) {
    res.status(400).json({ success: false, error: 'to must be a real date as YYYY-MM-DD' });
    return null;
  }
  if (from > to) {
    res.status(400).json({ success: false, error: 'from must not be after to' });
    return null;
  }
  const spanDays = rangeSpanDays(from, to);
  if (spanDays > MAX_RANGE_DAYS) {
    res.status(400).json({
      success: false,
      error: `the range from ${from} to ${to} spans ${spanDays} days; `
        + `it may not exceed ${MAX_RANGE_DAYS} days`,
    });
    return null;
  }

  const profileId = optionalPositiveInt(req.query.profileId);
  if (profileId === null) {
    res.status(400).json({ success: false, error: 'profileId must be a positive integer' });
    return null;
  }
  const clientRecordId = optionalPositiveInt(req.query.clientRecordId);
  if (clientRecordId === null) {
    res.status(400).json({ success: false, error: 'clientRecordId must be a positive integer' });
    return null;
  }
  const categoryId = optionalPositiveInt(req.query.categoryId);
  if (categoryId === null) {
    res.status(400).json({ success: false, error: 'categoryId must be a positive integer' });
    return null;
  }

  const filters: ReportFilters = { from, to };
  if (profileId !== undefined) filters.profileId = profileId;
  if (clientRecordId !== undefined) filters.clientRecordId = clientRecordId;
  if (categoryId !== undefined) filters.categoryId = categoryId;
  if (typeof req.query.role === 'string' && req.query.role !== '') filters.role = req.query.role;
  if (req.query.billable === 'true') filters.billable = true;
  if (req.query.billable === 'false') filters.billable = false;

  return { view, columns, filters, includeCost };
}

/**
 * One report, for the screen or for the CSV.
 *
 * The SAME function serves both endpoints, which is what makes the CSV
 * literally the screen's rows rather than a second query that ought to match
 * (invariant I2).
 */
async function buildReport(
  resolved: { view: ReportView; columns: string[]; filters: ReportFilters; includeCost: boolean },
): Promise<ReportResponse> {
  const { view, columns, filters, includeCost } = resolved;

  if (view === 'utilization') {
    return { view, columns, rows: await runUtilizationReport(filters), summary: null };
  }
  if (view === 'submission-status') {
    return {
      view, columns, summary: null,
      rows: await runSubmissionStatusReport(filters, { includeCost }),
    };
  }
  if (view === 'payment-prep') {
    // `resolveReportRequest` guarantees this for payment-prep.
    const batchId = filters.batchId as number;
    const result = await runPaymentPrepReport(batchId, columns, { includeCost });
    return {
      view, columns, rows: result.rows, summary: result.summary,
      paymentWeeks: result.paymentWeeks,
    };
  }

  const result = await runEntryReport(view, columns, filters, { includeCost });
  return { view, columns, rows: result.rows, summary: result.summary };
}

/** A filename that says what the file is without needing the download dialog's
 *  context. Built only from the view name and the scope, both already
 *  validated, so nothing user-supplied reaches the header. */
function reportFilename(
  resolved: { view: ReportView; filters: ReportFilters },
): string {
  if (resolved.view === 'payment-prep') {
    return `${resolved.view}-batch-${resolved.filters.batchId}.csv`;
  }
  return `${resolved.view}-${resolved.filters.from}-to-${resolved.filters.to}.csv`;
}
```

- [ ] **Step 3: Add the three handlers**

Add to the `timeController` object, after `createPaymentBatch`:

```ts
  async getReport(req: Request, res: Response): Promise<void> {
    const resolved = resolveReportRequest(req, res);
    if (!resolved) return;

    try {
      res.json({ success: true, data: await buildReport(resolved) });
    } catch (error) {
      if (error instanceof ReportTooLargeError) {
        res.status(400).json({ success: false, error: error.message });
        return;
      }
      if (error instanceof PaymentBatchNotFoundError) {
        res.status(404).json({ success: false, error: error.message });
        return;
      }
      sendWriteError(res, 'getReport', error, 'Failed to run the report');
    }
  },

  /**
   * The same report as `getReport`, serialized as CSV.
   *
   * Buffered, not streamed (parent spec §6.5): the largest plausible export is
   * a few megabytes, and the row cap refuses anything beyond that rather than
   * truncating. `Content-Length` is set from the buffer so the browser can
   * show real progress.
   */
  async getReportCsv(req: Request, res: Response): Promise<void> {
    const resolved = resolveReportRequest(req, res);
    if (!resolved) return;

    try {
      const report = await buildReport(resolved);
      // `report.columns` is the granted list, so a column this caller was
      // never given cannot appear in the header or in a row.
      const csv = toCsv(report.columns, report.rows);
      const body = Buffer.from(csv, 'utf8');
      res.setHeader('Content-Type', CSV_CONTENT_TYPE);
      res.setHeader('Content-Length', String(body.byteLength));
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${reportFilename(resolved)}"`,
      );
      res.status(200).send(body);
    } catch (error) {
      if (error instanceof ReportTooLargeError) {
        res.status(400).json({ success: false, error: error.message });
        return;
      }
      if (error instanceof PaymentBatchNotFoundError) {
        res.status(404).json({ success: false, error: error.message });
        return;
      }
      sendWriteError(res, 'getReportCsv', error, 'Failed to export the report');
    }
  },

  async listPaymentBatches(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    // Its own capability: the batch list is payment information, not team time.
    if (!capabilities.canLockPayment) {
      res.status(403).json({ success: false, error: 'Payment access required' });
      return;
    }

    try {
      res.json({ success: true, data: await listPaymentBatchesService() });
    } catch (error) {
      sendWriteError(res, 'listPaymentBatches', error, 'Failed to load payment batches');
    }
  },
```

If the existing controller names its error helper something other than `sendWriteError`, use whatever the file already uses — check the other handlers rather than introducing a new pattern.

- [ ] **Step 4: Register the routes**

Add to `routes.ts`, after the Phase 3 block:

```ts
// Phase 4 — reporting. `export.csv` is a deeper path than `/reports/:view`, so
// the two do not compete; both resolve their view through the same validated
// list in the controller. `/payment-batches` gains a GET beside its existing
// POST — the batch list is what the payment-prep view picks from.
router.get('/payment-batches', timeController.listPaymentBatches);
router.get('/reports/:view', timeController.getReport);
router.get('/reports/:view/export.csv', timeController.getReportCsv);
```

- [ ] **Step 5: Verify the gates**

```bash
pnpm --filter @argos/server exec tsc --noEmit
pnpm --filter @argos/server exec vitest run
```
Expected: both PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/server/src/modules/time/controller.ts apps/server/src/modules/time/routes.ts
git commit -m "feat(time): expose the report and CSV export endpoints

Both endpoints resolve through one function, so they cannot diverge in
which capability they check, which columns they grant, or how they parse a
filter. EX-04's 'exports respect the same permission checks' holds because
there is one place making the check rather than two that agree today.

An empty granted column list is a 403 returned before any row is read: the
column list IS the permission decision. Whether cost aggregates are
computed is read off the granted columns rather than off the capability, so
the two cannot disagree about what the caller may see."
```

---

## Task 9: The Reports screen

**Files:**
- Create: `apps/client/src/modules/time/reports/ReportTable.tsx`
- Create: `apps/client/src/modules/time/reports/ReportFilterBar.tsx`
- Create: `apps/client/src/modules/time/reports/Reports.tsx`
- Modify: `apps/client/src/modules/time/apiClient.ts`
- Modify: `apps/client/src/modules/time/module.tsx`

**Interfaces:**
- Consumes: `ReportResponse`, `ReportRow`, `ReportView`, `PaymentBatchSummary`, `TimeCapabilities` from `@argos/types`; `getJson` from `../apiClient`; the class names in `../shared/timeStyles`.
- Produces: a `Reports` default export registered as the `Reports` feature; `downloadCsv(path, filename)` on `apiClient`.

Read `apps/client/src/modules/time/submissions/SubmissionDashboard.tsx` first — it is the closest existing screen (date range, admin capability, table) and this one should look like a sibling of it, not like a new house style.

- [ ] **Step 1: Add `downloadCsv` to `apiClient.ts`**

Append to `apps/client/src/modules/time/apiClient.ts`:

```ts
/**
 * Fetch a CSV and hand it to the browser as a download.
 *
 * `unwrap` cannot serve this: it assumes the `{ success, data }` JSON envelope
 * every other endpoint returns, and a CSV body has no envelope. An error
 * response DOES still carry one, so a failure is parsed as JSON to recover the
 * server's own message — a 403 from the module gate explains itself far better
 * than the status code.
 *
 * The object URL is revoked in a `finally`, because a leaked one holds the
 * whole file in memory for the life of the page.
 */
export async function downloadCsv(path: string, filename: string): Promise<void> {
  const res = await fetch(`${env.API_URL}/api/time${path}`, { credentials: 'include' });
  if (!res.ok) {
    let message = `Export failed (${res.status})`;
    try {
      const body = await res.json() as { error?: string };
      if (body?.error) message = body.error;
    } catch {
      // A non-JSON error body leaves the status-code message in place.
    }
    throw new Error(message);
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}
```

- [ ] **Step 2: Create `ReportTable.tsx`**

```tsx
// apps/client/src/modules/time/reports/ReportTable.tsx
import type { ReportCellValue, ReportRow } from '@argos/types';

/**
 * Column names as headers a person can read.
 *
 * The underlying names are the PUBLISHED, machine-readable ones (EX-05) and
 * must not change to suit the screen — so the prettifying happens here, at the
 * last possible moment, and the CSV keeps the real names.
 */
function headerLabel(column: string): string {
  return column
    .replace(/_/g, ' ')
    .replace(/\butc\b/i, 'UTC')
    .replace(/^./, (first) => first.toUpperCase());
}

/** Columns rendered right-aligned, because they are quantities being scanned
 *  down a column rather than read across a row. */
const NUMERIC_COLUMNS = new Set([
  'duration_hours', 'total_hours', 'billable_hours', 'expected_weekly_hours',
  'paid_leave_hours', 'adjusted_expected_hours', 'utilization', 'cost_rate_snapshot',
  'labor_cost', 'billable_rate_snapshot', 'billable_amount', 'submission_version',
]);

const MONEY_COLUMNS = new Set([
  'cost_rate_snapshot', 'labor_cost', 'billable_rate_snapshot', 'billable_amount',
]);

/**
 * One cell's text.
 *
 * `utilization` is null exactly when the denominator is zero, and renders as
 * N/A rather than 0% — a week entirely consumed by paid leave is not an
 * unproductive week (design invariant I5). It is deliberately NOT capped: a
 * 130% week shows as 130%.
 */
function cellText(column: string, value: ReportCellValue): string {
  if (column === 'utilization') {
    return value === null ? 'N/A' : `${Math.round(Number(value) * 1000) / 10}%`;
  }
  if (value === null || value === undefined || value === '') return '—';
  if (MONEY_COLUMNS.has(column)) return `$${Number(value).toFixed(2)}`;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

interface ReportTableProps {
  columns: string[];
  rows: ReportRow[];
}

/**
 * The result table, driven entirely by the `columns` the server sent.
 *
 * This component knows nothing about which view it is rendering or which
 * columns a caller is entitled to. A cost column absent from `columns` is
 * absent from the table — there is no per-column capability check here to get
 * wrong, and no blank column where a withheld value would be.
 */
export default function ReportTable({ columns, rows }: ReportTableProps) {
  if (rows.length === 0) {
    return (
      <p className="px-3 py-6 text-sm text-gray-500 dark:text-gray-400">
        No time matches these filters.
      </p>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-max text-sm">
        <thead>
          <tr className="border-b border-gray-200 dark:border-gray-700">
            {columns.map((column) => (
              <th
                key={column}
                scope="col"
                className={`whitespace-nowrap px-3 py-2 text-xs font-medium text-gray-600 dark:text-gray-400 ${
                  NUMERIC_COLUMNS.has(column) ? 'text-right' : 'text-left'
                }`}
              >
                {headerLabel(column)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr
              // Report rows have no natural key — they are an aggregate of
              // several tables and two views are not even entry-grain — and
              // the list is never reordered or spliced, only replaced
              // wholesale when the filters change.
              key={index}
              className={index % 2 === 1 ? 'bg-gray-50 dark:bg-gray-800/50' : undefined}
            >
              {columns.map((column) => (
                <td
                  key={column}
                  className={`whitespace-nowrap px-3 py-1.5 text-gray-900 dark:text-gray-100 ${
                    NUMERIC_COLUMNS.has(column) ? 'text-right tabular-nums' : 'text-left'
                  }`}
                >
                  {cellText(column, row[column] ?? null)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
```

- [ ] **Step 3: Create `ReportFilterBar.tsx`**

```tsx
// apps/client/src/modules/time/reports/ReportFilterBar.tsx
import type { PaymentBatchSummary, ReportView } from '@argos/types';
import { inputClass, labelClass } from '../shared/timeStyles';

export interface ReportFilterState {
  from: string;
  to: string;
  role: string;
  billable: '' | 'true' | 'false';
  includeCost: boolean;
  batchId: number | null;
}

interface ReportFilterBarProps {
  view: ReportView;
  filters: ReportFilterState;
  onChange: (next: ReportFilterState) => void;
  /** Only supplied when the caller holds `canViewCost`; the paid-leave opt-in
   *  is not rendered at all otherwise, so it is never a control that 403s. */
  showCostToggle: boolean;
  batches: PaymentBatchSummary[];
}

/**
 * The one filter bar all six views share (parent spec §6.1).
 *
 * Which inputs are shown depends on the view: payment-prep is scoped by batch
 * rather than by date (design D2), so it shows the batch picker and hides the
 * range, and the paid-leave cost toggle appears only on that view and only for
 * a caller who could already see cost.
 */
export default function ReportFilterBar({
  view, filters, onChange, showCostToggle, batches,
}: ReportFilterBarProps) {
  const set = <K extends keyof ReportFilterState>(
    key: K, value: ReportFilterState[K],
  ) => onChange({ ...filters, [key]: value });

  const isBatchScoped = view === 'payment-prep';

  return (
    <div className="flex flex-wrap items-end gap-3 px-3 py-2">
      {isBatchScoped ? (
        <label className="min-w-56">
          <span className={labelClass}>Payment batch</span>
          <select
            className={inputClass}
            value={filters.batchId ?? ''}
            onChange={(event) => set(
              'batchId', event.target.value === '' ? null : Number(event.target.value),
            )}
          >
            <option value="">Select a batch…</option>
            {batches.map((batch) => (
              <option key={batch.id} value={batch.id}>
                {`#${batch.id} · ${batch.periodStart} to ${batch.periodEnd} · `
                  + `${batch.weekCount} weeks · ${batch.hours.toFixed(2)}h`}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <>
          <label>
            <span className={labelClass}>From</span>
            <input
              type="date" className={inputClass} value={filters.from}
              onChange={(event) => set('from', event.target.value)}
            />
          </label>
          <label>
            <span className={labelClass}>To</span>
            <input
              type="date" className={inputClass} value={filters.to}
              onChange={(event) => set('to', event.target.value)}
            />
          </label>
        </>
      )}

      {!isBatchScoped && view !== 'utilization' && view !== 'submission-status' && (
        <>
          <label>
            {/* Matched against role_snapshot, never the member's current role
                (AC-13) — the server decides that; this only carries the text. */}
            <span className={labelClass}>Role</span>
            <input
              type="text" className={inputClass} placeholder="Any role"
              value={filters.role}
              onChange={(event) => set('role', event.target.value)}
            />
          </label>
          <label>
            <span className={labelClass}>Billable</span>
            <select
              className={inputClass} value={filters.billable}
              onChange={(event) => set(
                'billable', event.target.value as ReportFilterState['billable'],
              )}
            >
              <option value="">Any</option>
              <option value="true">Billable only</option>
              <option value="false">Nonbillable only</option>
            </select>
          </label>
        </>
      )}

      {view === 'paid-leave' && showCostToggle && (
        <label className="flex items-center gap-2 pb-1 text-sm text-gray-700 dark:text-gray-300">
          <input
            type="checkbox" checked={filters.includeCost}
            className="rounded border-gray-300 text-[#346ED9] focus:ring-[#346ED9]
                       dark:border-gray-600 dark:text-[#4A88FB] dark:focus:ring-[#4A88FB]"
            onChange={(event) => set('includeCost', event.target.checked)}
          />
          Include cost columns
        </label>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Create `Reports.tsx`**

```tsx
// apps/client/src/modules/time/reports/Reports.tsx
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  PaymentBatchSummary, ReportResponse, ReportView, TimeCapabilities,
} from '@argos/types';
import { AlertTriangle, Download, FileSpreadsheet } from 'lucide-react';
import { downloadCsv, getJson } from '../apiClient';
import ReportFilterBar, { type ReportFilterState } from './ReportFilterBar';
import ReportTable from './ReportTable';
import {
  badgeClass, cardClass, primaryButtonClass, secondaryButtonClass,
} from '../shared/timeStyles';

/** Every view, with the capability that makes it visible.
 *
 *  This mirrors `exportColumnsFor`'s gate rather than replacing it: the server
 *  still refuses a view this caller may not run. Hiding it here means a member
 *  is never offered a button that 403s — enforce-by-omission carried into the
 *  UI (design §8). */
const VIEWS: { view: ReportView; label: string; needs?: keyof TimeCapabilities }[] = [
  { view: 'team-time', label: 'Team time' },
  { view: 'utilization', label: 'Utilization' },
  { view: 'client-labor', label: 'Client labor' },
  { view: 'paid-leave', label: 'Paid leave' },
  { view: 'payment-prep', label: 'Payment preparation', needs: 'canLockPayment' },
  { view: 'submission-status', label: 'Submission status', needs: 'canViewSubmissions' },
];

/** The browser's own local calendar date. Same reasoning `SubmissionDashboard`
 *  gives for its own: it only seeds the initial range, and every later change
 *  goes through explicit picker input. */
function todayLocalDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** A LocalDate shifted by whole days, using UTC purely as a calendar substrate
 *  so a DST transition cannot shift the arithmetic. Duplicated from
 *  `SubmissionDashboard.tsx` rather than imported, for the reason that file
 *  documents: the module boundary runs between these feature folders. */
function shiftDate(localDate: string, days: number): string {
  const [y, m, d] = localDate.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
}

function buildQuery(view: ReportView, filters: ReportFilterState): string {
  const params = new URLSearchParams();
  if (view === 'payment-prep') {
    if (filters.batchId !== null) params.set('batchId', String(filters.batchId));
  } else {
    params.set('from', filters.from);
    params.set('to', filters.to);
    if (filters.role !== '') params.set('role', filters.role);
    if (filters.billable !== '') params.set('billable', filters.billable);
  }
  if (view === 'paid-leave' && filters.includeCost) params.set('includeCost', '1');
  return params.toString();
}

export default function Reports() {
  const [capabilities, setCapabilities] = useState<TimeCapabilities | null>(null);
  const [view, setView] = useState<ReportView>('team-time');
  const [filters, setFilters] = useState<ReportFilterState>(() => ({
    from: shiftDate(todayLocalDate(), -27),
    to: todayLocalDate(),
    role: '',
    billable: '',
    includeCost: false,
    batchId: null,
  }));
  const [batches, setBatches] = useState<PaymentBatchSummary[]>([]);
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  // `GET /setup` is how every screen in this module learns its capabilities.
  useEffect(() => {
    getJson<{ capabilities: TimeCapabilities }>('/setup')
      .then((setup) => setCapabilities(setup.capabilities))
      .catch((cause: unknown) => setError(
        cause instanceof Error ? cause.message : 'Failed to load time module access',
      ));
  }, []);

  const availableViews = useMemo(() => (
    capabilities === null
      ? []
      : VIEWS.filter((entry) => entry.needs === undefined || capabilities[entry.needs])
  ), [capabilities]);

  // The batch list only matters to payment-prep, and only to a caller who may
  // see it. Loaded once, when that becomes true.
  useEffect(() => {
    if (capabilities?.canLockPayment !== true) return;
    getJson<PaymentBatchSummary[]>('/payment-batches')
      .then(setBatches)
      .catch(() => setBatches([]));
  }, [capabilities]);

  const load = useCallback(async () => {
    if (capabilities === null) return;
    if (view === 'payment-prep' && filters.batchId === null) {
      setReport(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setReport(await getJson<ReportResponse>(`/reports/${view}?${buildQuery(view, filters)}`));
    } catch (cause: unknown) {
      setReport(null);
      setError(cause instanceof Error ? cause.message : 'Failed to run the report');
    } finally {
      setLoading(false);
    }
  }, [capabilities, view, filters]);

  useEffect(() => { void load(); }, [load]);

  const onExport = async () => {
    setExporting(true);
    setError(null);
    try {
      const query = buildQuery(view, filters);
      const name = view === 'payment-prep'
        ? `${view}-batch-${filters.batchId}.csv`
        : `${view}-${filters.from}-to-${filters.to}.csv`;
      await downloadCsv(`/reports/${view}/export.csv?${query}`, name);
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : 'Failed to export the report');
    } finally {
      setExporting(false);
    }
  };

  const diverged = report?.paymentWeeks?.filter((week) => week.divergedSincePayment) ?? [];

  return (
    <div className="space-y-4 p-4">
      <header className="flex items-center gap-2">
        <FileSpreadsheet className="h-5 w-5 text-[#346ED9] dark:text-[#4A88FB]" />
        <h1 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Reports</h1>
      </header>

      {error !== null && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded border border-red-200 bg-red-50 px-3 py-2
                     text-sm text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className={cardClass}>
        <div className="flex flex-wrap gap-1 border-b border-gray-200 px-3 py-2
                        dark:border-gray-700">
          {availableViews.map((entry) => (
            <button
              key={entry.view}
              type="button"
              onClick={() => setView(entry.view)}
              className={entry.view === view ? primaryButtonClass : secondaryButtonClass}
              aria-current={entry.view === view ? 'page' : undefined}
            >
              {entry.label}
            </button>
          ))}
        </div>

        <ReportFilterBar
          view={view}
          filters={filters}
          onChange={setFilters}
          showCostToggle={capabilities?.canViewCost === true}
          batches={batches}
        />

        <div className="flex flex-wrap items-center justify-between gap-2 border-t
                        border-gray-200 px-3 py-2 dark:border-gray-700">
          <div className="flex flex-wrap items-center gap-3 text-sm text-gray-600
                          dark:text-gray-400">
            <span>
              {loading ? 'Running…' : `${report?.rows.length ?? 0} rows`}
            </span>
            {report?.summary && (
              <>
                <span>{`${report.summary.totalHours.toFixed(2)} h total`}</span>
                <span>{`${report.summary.billableHours.toFixed(2)} h billable`}</span>
                {/* `billable_amount`, never "revenue" (§6.4 decision 3). Null
                    means the caller may not see cost — not that it is zero. */}
                {report.summary.totalLaborCost !== null && (
                  <span>{`$${report.summary.totalLaborCost.toFixed(2)} labor cost`}</span>
                )}
                {report.summary.totalBillableAmount !== null && (
                  <span>
                    {`$${report.summary.totalBillableAmount.toFixed(2)} billable amount`}
                  </span>
                )}
              </>
            )}
          </div>
          <button
            type="button"
            className={primaryButtonClass}
            onClick={() => { void onExport(); }}
            disabled={exporting || loading || report === null}
          >
            <Download className="h-4 w-4" />
            {exporting ? 'Exporting…' : 'Export CSV'}
          </button>
        </div>
      </div>

      {diverged.length > 0 && (
        <div
          className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm
                     text-amber-900 dark:border-amber-800 dark:bg-amber-950
                     dark:text-amber-100"
        >
          <p className="font-medium">
            {`${diverged.length} week${diverged.length === 1 ? '' : 's'} changed after payment`}
          </p>
          <p className="mt-1">
            The paid figures below are what this batch actually locked. These weeks have been
            edited since, so their current totals differ — both are shown, and neither has been
            adjusted to match the other.
          </p>
          <ul className="mt-2 space-y-0.5">
            {diverged.map((week) => (
              <li key={week.timesheetWeekId}>
                <span className="font-medium">{week.displayName}</span>
                {` · week of ${week.weekStart} · paid ${week.paidHours.toFixed(2)} h `}
                {`at version ${week.submissionVersionAtLock}, now `}
                {`${week.currentHours.toFixed(2)} h at version ${week.currentSubmissionVersion}`}
                <span className={`ml-2 ${badgeClass} bg-amber-100 text-amber-900
                                 dark:bg-amber-900 dark:text-amber-100`}
                >
                  {week.currentStatus}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {report !== null && (
        <div className={cardClass}>
          <ReportTable columns={report.columns} rows={report.rows} />
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 5: Register the feature**

In `apps/client/src/modules/time/module.tsx`, add the import and the feature entry. Place Reports after Weekly Review, so the sidebar reads in workflow order — log, review, report, then the admin screens.

```tsx
import Reports from './reports/Reports';
```

```tsx
    {
      name: 'Reports',
      path: '/reports',
      component: Reports,
    },
```

- [ ] **Step 6: Confirm `/setup` really returns `capabilities`**

Run: `grep -n 'capabilities' apps/server/src/modules/time/controller.ts | grep -i setup`
and check the `TimeSetupView` type in `packages/types/src/time/index.ts`.

If the setup payload does not carry `capabilities` under that name, read how `SubmissionDashboard.tsx` obtains capabilities and copy that, rather than changing the setup endpoint. Do not modify a shared endpoint for this screen.

- [ ] **Step 7: Verify the client gates**

```bash
pnpm --filter @argos/client build
cd apps/client && npx tsc --noEmit -p tsconfig.json
```
Expected: the build passes; the typecheck reports nothing under `src/modules/time`. Pre-existing errors elsewhere in the client are not this task's concern — filter to `modules/time`. Remember `vite build` alone does not typecheck, which is why both commands run.

- [ ] **Step 8: Commit**

```bash
git add apps/client/src/modules/time/reports apps/client/src/modules/time/apiClient.ts apps/client/src/modules/time/module.tsx
git commit -m "feat(time): add the Reports screen

One screen with a view switcher and a shared filter bar, rather than six
screens with six filter bars to keep consistent. A view the caller may not
run is absent from the switcher, so a member is never offered a button that
403s — the server still refuses independently.

The table is driven entirely by the columns the server sent and knows
nothing about capabilities: a withheld cost column is absent, not blank.
Utilization renders N/A for a null, never 0%, and is not capped. A payment
batch whose weeks changed after payment shows both figures side by side.

downloadCsv exists because unwrap assumes the JSON envelope every other
endpoint returns; it still parses an error body to recover the server's own
message."
```

---

## Task 10: The `setBillabilityOverride` audit-snapshot fix

**Files:**
- Modify: `apps/server/src/modules/time/services/entryWrites.ts` (the `prior` read inside `setBillabilityOverride`, around :809)

Independent of every other task. Do it last so it lands as its own reviewable commit.

- [ ] **Step 1: Confirm the two siblings already do this**

Run: `grep -n 'forUpdate\|readEntryViewById' apps/server/src/modules/time/services/entryWrites.ts`

Expected: `updateEntry` (~:481) and `clearBillabilityOverride` (~:911) both pass `true` as the fourth argument; `setBillabilityOverride` (~:809) does not. If that is not what you find, **stop and report it** — the premise of this task is wrong and it should not be guessed at.

- [ ] **Step 2: Make the change**

In `setBillabilityOverride`, the `prior` read becomes:

```ts
    // Read with `forUpdate: true`, now that `readEntryOwner`'s `FOR UPDATE` on
    // this row is held. A PLAIN read here would use this transaction's
    // existing REPEATABLE READ view, which can predate a commit the locking
    // read has already seen — so the audit event would record a PRE-LOCK
    // snapshot as the prior value. `updateEntry` and `clearBillabilityOverride`
    // both already do this; this was the one that was missed.
    const prior = await readEntryViewById(connection, entryId, {
      includeCost: true,
      canEditOthers: capabilities.canEditOthersTime,
      ownProfileId: profile.id,
    }, true);
```

- [ ] **Step 3: Verify the gates**

```bash
pnpm --filter @argos/server exec tsc --noEmit
pnpm --filter @argos/server exec vitest run
```
Expected: both PASS.

- [ ] **Step 4: Commit**

```bash
git add apps/server/src/modules/time/services/entryWrites.ts
git commit -m "fix(time): read the override's prior value under the row lock

setBillabilityOverride read its audit snapshot with a plain read after
readEntryOwner had taken FOR UPDATE. Under REPEATABLE READ that uses the
transaction's existing read view, which can predate a commit the locking
read has already seen, so the audit event could record a pre-lock snapshot
as the prior value. updateEntry and clearBillabilityOverride already pass
forUpdate for exactly this reason; this was the one that was missed.

Affects audit fidelity only — not money, not minutes."
```

---

## Final verification

- [ ] **Run all four gates from a clean state**

```bash
pnpm --filter @argos/server exec vitest run
pnpm --filter @argos/server exec tsc --noEmit
pnpm --filter @argos/client build
cd apps/client && npx tsc --noEmit -p tsconfig.json
```

All four must pass. Record the actual output — a claim of "tests pass" without the run is not evidence.

- [ ] **Confirm no DDL and no writes were introduced**

```bash
git diff main...feature/time-tracking-phase-4 -- apps/server | grep -inE 'CREATE TABLE|ALTER TABLE|DROP TABLE|DELETE FROM|INSERT INTO|UPDATE '
```

Expected: matches only inside `entryWrites.ts` (Task 10 touched a file that legitimately contains an `UPDATE`, but added none). Nothing in `reporting.ts`, `reportViews.ts`, `paymentPrep.ts`, `csv.ts` or `reportFilters.ts`.

- [ ] **Confirm the naming rule**

```bash
git diff main...feature/time-tracking-phase-4 | grep -in 'revenue'
```

Expected: no matches. `billable_amount` is the name (§6.4 decision 3, D5).

- [ ] **Start the dev server once and load the screen**

Run `pnpm dev` from the monorepo root, open Time Tracking → Reports, and confirm each available view loads. This is the last gate before handing the walkthrough to the project owner. Do not call any `/api/jobs/` endpoint.

- [ ] **Hand off the walkthrough**

The design's §13 owner walkthrough is for the project owner to run, not for the implementer. Report what the automated gates covered and say plainly that §13 has not been run. The last three phases each shipped a defect every gate passed and the walkthrough caught.

---

## Self-Review

**Spec coverage:**

| Spec section | Task |
|---|---|
| §1 groundwork reuse | 3 (`exportColumnsFor`), 5 (`ENTRY_FROM`), 6 (`utilization.ts`, `listOutstandingWeeks`, `resolveRateFor`) |
| §2 builder + two composed views | 5, 6, 7 |
| §3 `COLUMN_SQL` projection map | 5 |
| §4 D1 paid-leave opt-in | 3 |
| §4 D2 / D2a batch-scoped payment prep | 7 |
| §4 D3 utilization denominator | 6 |
| §4 D4 refuse over the cap | 4 (`MAX_REPORT_ROWS`), 5 (enforcement), 8 (the 400) |
| §4 D5 `billable_amount` never revenue | 5, 9, final verification grep |
| §5 I1 columns before rows | 5, 8 (`resolveReportRequest` 403s before any query) |
| §5 I2 export runs the identical read | 8 (`resolveReportRequest` + `buildReport` serve both) |
| §5 I3 column names are an interface | 5 (`COLUMN_SQL` keys), 9 (`headerLabel` prettifies at render only) |
| §5 I4 week's rate row, not today's | 6 |
| §5 I5 N/A not 0% | 6 (null), 9 (`cellText`) |
| §5 I6 date substrates | 4 (`rangeSpanDays`), 5/6/7 (`DATE_FORMAT`), 9 (`shiftDate`) |
| §6 round-trip budget | 5 (1), 6 (3 / 5), 7 (2) |
| §7 surface | 8 |
| §8 client | 9 |
| §9 types | 1 |
| §10 testing | 2, 3, 4 unit tested; 5, 6, 7 by build and walkthrough |
| §11 folded-in follow-up | 10 |
| §13 owner walkthrough | Handed off, not executed |

**Placeholder scan:** no TBDs, no "add error handling", no "similar to Task N". Every code step carries the actual code.

**Type consistency:** `ReportRow`, `ReportFilters`, `ReportSummary`, `ReportResponse`, `PaymentBatchSummary`, `PaymentPrepWeekTotal` are defined once in Task 1 and used with those exact names in Tasks 5–9. `exportColumnsFor`'s third argument is `{ includeCost?: boolean }` in Task 3 and called that way in Task 8. `runEntryReport(view, columns, filters, { includeCost })` matches its call in Task 8's `buildReport`. `toCsv(columns, rows)` matches. `COLUMN_SQL` is exported by Task 5 and consumed by Task 7.

**Two known cross-task risks, flagged for the implementer rather than assumed away:**
1. Task 6 imports `mapProfileRow`, `expectedWeekStarts` and `weekEndFor`. Task 6 step 2 says to fix the import to match the real export rather than adding a new export to a shared file.
2. Task 9 assumes `GET /setup` returns `capabilities`. Task 9 step 6 verifies that before relying on it and says to copy `SubmissionDashboard`'s approach rather than change a shared endpoint.
