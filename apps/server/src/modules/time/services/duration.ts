// apps/server/src/modules/time/services/duration.ts

/**
 * Duration conversions.
 *
 * Minutes are the unit of storage (ME-04). Decimal hours exist only at the
 * edges — the CSV export produces them, and the Harvest import consumes them.
 * Nothing in between should handle a fractional hour.
 */

const MINUTES_PER_DAY = 24 * 60;

/**
 * Combine an hours-and-minutes entry from the daily log into stored minutes.
 *
 * Minutes above 59 are allowed on purpose: someone typing "0h 90m" means 90
 * minutes, and rejecting that would be pedantry rather than validation.
 */
export function toMinutes(hours: number, minutes: number): number {
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) {
    throw new Error('Duration must be whole hours and minutes');
  }

  const total = hours * 60 + minutes;

  if (total <= 0) {
    throw new Error('Duration must be greater than zero');
  }
  if (total > MINUTES_PER_DAY) {
    throw new Error('Duration cannot exceed 24 hours');
  }
  return total;
}

/**
 * Stored minutes as decimal hours, for display and CSV export.
 *
 * Rounded to two places, matching the precision Harvest itself used, so
 * exported figures reconcile against the historical data they sit beside.
 */
export function toDecimalHours(minutes: number): number {
  return Math.round((minutes / 60) * 100) / 100;
}

/**
 * A Harvest decimal-hours value as stored minutes.
 *
 * Harvest records hours to two decimal places, so most values land exactly on
 * a minute and the rest are a rounding artefact of a clean duration — 0.67
 * meaning 40 minutes, for example.
 *
 * Throws rather than coercing. A silently zeroed or negative duration in a
 * one-shot 26,000-hour migration is far worse than a loud failure on the row
 * that caused it.
 */
export function harvestHoursToMinutes(hours: number): number {
  if (!Number.isFinite(hours)) {
    throw new Error('Harvest hours must be a finite number');
  }
  if (hours <= 0) {
    throw new Error('Harvest hours must be greater than zero');
  }
  if (hours > 24) {
    throw new Error('Harvest hours cannot exceed 24');
  }

  // Round up rather than to zero, so a sub-minute entry still records the work.
  return Math.max(1, Math.round(hours * 60));
}
