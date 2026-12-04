// apps/server/src/modules/time/services/rowMappers.ts
import type { RowDataPacket } from 'mysql2/promise';
import type {
  LocalDate, ProfileRateView, TimeCategory, TimeCategoryType, TimeProfile, TimeProfileRate,
} from '@argos/types';

/**
 * A DATE column as a LocalDate string.
 *
 * mysql2 returns a DATE column as a JS Date at LOCAL midnight, because
 * config/database.ts sets neither `timezone` nor `dateStrings`. Formatting via
 * toISOString() would render the UTC instant and shift the calendar date back
 * a day in positive-UTC-offset timezones — the same bug documented in
 * apps/server/src/modules/sem/weekly-recap/services/SnapshotRepository.ts.
 * Build from local components instead.
 *
 * SUBSTRATE: local-midnight Date, formatted from local components. This is the
 * formatter for driver output. Do NOT copy it for a UTC-anchored Date built
 * with `Date.UTC` — `services/weeks.ts` has the formatter for those, and
 * `localToday.ts` has the one for `new Date()`. Mixing them shifts the calendar
 * day by one (commit 2c815e1a).
 *
 * The string path is validated rather than passed through: `LocalDate` is a bare
 * `string` alias, so a value carrying a time component — from a driver change or
 * a column-type change — would otherwise flow untouched into `resolveRateFor`'s
 * lexical comparison (services/rates.ts) and silently select the wrong rate.
 */
function toLocalDate(value: unknown): LocalDate | null {
  if (value === null || value === undefined) return null;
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

export function mapCategoryRow(row: RowDataPacket): TimeCategory {
  return {
    id: Number(row.id),
    code: String(row.code),
    displayName: String(row.display_name),
    categoryType: String(row.category_type) as TimeCategoryType,
    systemArea: row.system_area === null ? null : String(row.system_area),
    isSelectable: Boolean(row.is_selectable),
    displayOrder: Number(row.display_order),
  };
}

export function mapProfileRow(row: RowDataPacket): TimeProfile {
  return {
    id: Number(row.id),
    userId: row.user_id === null ? null : Number(row.user_id),
    displayName: String(row.display_name),
    timezone: String(row.timezone),
    isPaidHourly: Boolean(row.is_paid_hourly),
    isActive: Boolean(row.is_active),
    trackingStartDate: toLocalDate(row.tracking_start_date),
  };
}

export function mapRateRow(row: RowDataPacket): TimeProfileRate {
  const effectiveFrom = toLocalDate(row.effective_from);
  if (effectiveFrom === null) {
    throw new Error('time_profile_rate.effective_from must not be null');
  }
  return {
    id: Number(row.id),
    profileId: Number(row.profile_id),
    effectiveFrom,
    roleName: String(row.role_name),
    expectedWeeklyHours: toNumber(row.expected_weekly_hours),
    costRate: toNumber(row.cost_rate),
    billableRate: toNumber(row.billable_rate),
  };
}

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
    if (row.cost_rate === undefined || row.billable_rate === undefined) {
      // toNumber(undefined) is NaN, which serialises to `null` — silently
      // wrong rather than loudly wrong. This can only happen if includeCost
      // disagrees with the columns actually selected (see rateColumnsFor in
      // rateColumns.ts), so treat it as a caller bug, not a data gap.
      throw new Error(
        'mapRateViewRow: includeCost is true but row is missing cost_rate/billable_rate '
          + '— the flag disagrees with the selected columns',
      );
    }
    view.costRate = toNumber(row.cost_rate);
    view.billableRate = toNumber(row.billable_rate);
  }

  return view;
}
