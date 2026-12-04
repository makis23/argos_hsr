// apps/server/src/modules/benefits/services/tenure.ts
import type { LocalDate } from '@argos/types';
import { lastDayOfMonth, parseLocalDate } from './calendar';

/**
 * Tenure in whole completed calendar months (EL-13).
 *
 * Deliberately NOT days divided by an average month length. That formula
 * reaches twelve months roughly five days early and would disagree with every
 * historical figure the legacy workbook produced, which is half of what made
 * MSCO Finding 2 hard to reconcile.
 */

/**
 * Whole completed calendar months from `startDate` to `governingDate`.
 *
 * EL-15 anchors tenure to the week end date, so callers pass the Sunday of the
 * week being calculated rather than today. Passing today is what produced
 * Finding 2's daily drift, and nothing in this module should do it.
 *
 * Where the anchor day does not exist in the target month, the completion date
 * clamps to the last day of that month: a 31 January start completes one month
 * on 28 February (AS-11). The clamp applies to the target month only and never
 * moves the anchor, so the same start completes two months on 31 March.
 */
export function completedMonths(startDate: LocalDate, governingDate: LocalDate): number {
  const start = parseLocalDate(startDate);
  const governing = parseLocalDate(governingDate);

  if (
    governing.year < start.year ||
    (governing.year === start.year && governing.month < start.month) ||
    (governing.year === start.year &&
      governing.month === start.month &&
      governing.day < start.day)
  ) {
    return 0;
  }

  const elapsed = (governing.year - start.year) * 12 + (governing.month - start.month);
  const completionDay = Math.min(start.day, lastDayOfMonth(governing.year, governing.month));

  return governing.day < completionDay ? elapsed - 1 : elapsed;
}
