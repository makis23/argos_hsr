// apps/server/src/modules/time/services/entryRowMappers.ts
import type { RowDataPacket } from 'mysql2/promise';
import type {
  EntryMethod, EntryView, LocalDate, RecentCombo, TimeCategoryType,
  TimerView, TimesheetWeekStatus,
} from '@argos/types';
// A single entry longer than this is flagged for review (TE-10). Mirrors
// LONG_ENTRY_MINUTES in validation.ts, imported rather than restated.
import { isLongEntry } from './validation';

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
 * Duplicated from `rowMappers.ts` rather than imported because the two
 * functions have different contracts, not merely different files:
 * `rowMappers.ts`'s `toLocalDate` accepts null and returns `LocalDate | null`
 * for nullable columns like `time_profile.tracking_start_date`, while this one
 * is non-nullable because `time_entry.local_work_date` is `NOT NULL` — callers
 * here should never have to null-check a value the schema guarantees exists.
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
    // Read from the row like every other column rather than passed in, so a
    // caller cannot forget it and hand back a paused timer that reads running.
    pausedAtUtc: row.paused_at_iso == null ? null : String(row.paused_at_iso),
    elapsedMinutes,
    // `== null` rather than `=== null`: the column is nullable and the FK is
    // ON DELETE SET NULL, so the driver's null for a target whose entry has
    // since been deleted has to read as "no target" here too.
    targetEntryId: row.target_entry_id == null ? null : Number(row.target_entry_id),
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
