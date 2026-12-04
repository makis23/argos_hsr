// apps/server/src/modules/time/services/validation.ts

/**
 * Entry and week validation rules (TE-09, TE-10).
 *
 * These report rather than throw. The same breach is handled differently
 * depending on how the time arrived: a manual entry over the daily cap is
 * rejected, because the member can simply type a different number, while a
 * timer stop over the cap is saved and flagged, because the elapsed time is
 * real and refusing it would discard tracked work.
 */

/** A single entry longer than this is flagged for review (TE-10). */
import type { DailyCapResult } from '@argos/types';

export const LONG_ENTRY_MINUTES = 16 * 60;

/** A week beyond this multiple of expected hours is flagged for review (TE-10). */
export const HIGH_WEEK_MULTIPLIER = 1.2;

const MINUTES_PER_DAY = 24 * 60;


/**
 * Whether adding `proposedMinutes` keeps a member's local work date within the
 * 24-hour cap (TE-09).
 *
 * `existingMinutes` is the total of that member's *other* entries for the
 * date. When editing an entry, the caller excludes the entry being edited —
 * otherwise its old value is counted twice and an innocent edit looks like a
 * breach.
 *
 * The caller runs this inside the same transaction that locks those rows;
 * checking outside one lets two concurrent inserts both pass.
 */
export function checkDailyCap(existingMinutes: number, proposedMinutes: number): DailyCapResult {
  if (existingMinutes < 0 || proposedMinutes < 0) {
    throw new Error('Minutes cannot be negative');
  }

  const totalMinutes = existingMinutes + proposedMinutes;
  const withinCap = totalMinutes <= MINUTES_PER_DAY;

  return {
    withinCap,
    totalMinutes,
    overageMinutes: withinCap ? 0 : totalMinutes - MINUTES_PER_DAY,
  };
}

/** Whether a single entry is long enough to warrant review (TE-10). */
export function isLongEntry(minutes: number): boolean {
  return minutes > LONG_ENTRY_MINUTES;
}

/**
 * Whether a week's total exceeds the member's expected hours by more than the
 * review threshold (TE-10).
 *
 * Expected hours of zero yields false rather than flagging every entry: with
 * no expectation there is nothing to be over, the same reason utilization
 * renders N/A on a zero denominator.
 */
export function isHighWeek(weekMinutes: number, expectedWeeklyHours: number): boolean {
  if (expectedWeeklyHours <= 0) return false;

  return weekMinutes > expectedWeeklyHours * 60 * HIGH_WEEK_MULTIPLIER;
}
