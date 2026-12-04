// apps/server/src/modules/sem/weekly-recap/services/weeks.ts
import { RECAP_MATURITY_DAYS } from '@argos/types';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Parse 'YYYY-MM-DD' to a Date at UTC noon, avoiding DST edge cases. */
function parse(iso: string): Date {
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    throw new Error(`Invalid ISO date: ${iso}`);
  }
  return new Date(Date.UTC(parts[0]!, parts[1]! - 1, parts[2]!, 12, 0, 0));
}

function format(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * MS_PER_DAY);
}

/** Snap any date back to the Sunday that starts its Sun-Sat week. */
export function toSunday(dateIso: string): string {
  const d = parse(dateIso);
  return format(addDays(d, -d.getUTCDay()));
}

/** The Saturday that ends the week beginning on weekStartIso. */
export function weekEnd(weekStartIso: string): string {
  return format(addDays(parse(weekStartIso), 6));
}

/** Move a week start forward (positive) or back (negative) by whole weeks. */
export function shiftWeeks(weekStartIso: string, delta: number): string {
  return format(addDays(parse(weekStartIso), delta * 7));
}

/**
 * `count` week-start dates ending at weekStartIso inclusive, oldest first.
 * previousWeeks('2026-07-19', 3) -> ['2026-07-05', '2026-07-12', '2026-07-19']
 */
export function previousWeeks(weekStartIso: string, count: number): string[] {
  if (count < 1) return [];
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    out.push(shiftWeeks(weekStartIso, -i));
  }
  return out;
}

/**
 * The most recent Sun-Sat week that has fully finished on or before the given date.
 * If the date falls mid-week, that partial week is skipped.
 */
export function latestCompleteWeekStart(onOrBeforeIso: string): string {
  const candidate = toSunday(onOrBeforeIso);
  return weekEnd(candidate) <= onOrBeforeIso ? candidate : shiftWeeks(candidate, -1);
}

/** A week is mature once its Saturday is more than RECAP_MATURITY_DAYS days before today. */
export function isWeekMature(weekStartIso: string, todayIso: string): boolean {
  const ageDays = (parse(todayIso).getTime() - parse(weekEnd(weekStartIso)).getTime()) / MS_PER_DAY;
  return ageDays > RECAP_MATURITY_DAYS;
}
