// apps/server/src/modules/benefits/services/negativeApprovalMappers.ts
import type { BenefitCode, BenefitPendingApproval } from '@argos/types';
import { driverDateToLocalDate } from './calendar';
import { ratePerWeek } from './individualViewMappers';

/** Rows into the approval queue's shape. Pure; §5.4's coercion lives here. */
export function toPendingApproval(row: Record<string, unknown>): BenefitPendingApproval {
  const appliedRate =
    row.applied_rate === null || row.applied_rate === undefined ? null : Number(row.applied_rate);
  const trailingAverage =
    row.trailing_average === null || row.trailing_average === undefined
      ? null
      : Number(row.trailing_average);

  const perWeek = ratePerWeek(appliedRate, trailingAverage);
  const currentProjected = Number(row.current_projected);

  return {
    id: Number(row.id),
    profileId: Number(row.profile_id),
    displayName: String(row.display_name),
    benefitCode: row.code as BenefitCode,
    weekStartDate: driverDateToLocalDate(row.week_start_date) ?? '',
    effectiveDate: driverDateToLocalDate(row.effective_date) ?? '',
    requestedHours: Number(row.requested_hours),
    projectedBalanceHours: Number(row.projected_balance_hours),

    currentConfirmed: Number(row.current_confirmed),
    currentProjected,

    otherPendingCount: Number(row.other_pending_count),
    otherPendingHours: Number(row.other_pending_hours),

    appliedRate,
    trailingAverage,
    // Shared with the individual view rather than reimplemented. Both screens
    // quote this figure to the same person, and two copies of the arithmetic
    // is how they start disagreeing.
    ratePerWeek: perWeek,
    weeksToRecover: weeksToRecover(currentProjected, perWeek),

    // GROUP_CONCAT returns NULL over no rows, and ''.split(',') is [''] — an
    // array holding one empty date, which renders as a stray blank entry.
    entryDates:
      typeof row.entry_dates === 'string' && row.entry_dates !== ''
        ? row.entry_dates.split(',')
        : [],
  };
}

/**
 * Whole weeks before a negative balance returns to zero, at the current pace.
 *
 * The only predicted figure on the screen, and the one an approver will lean
 * on hardest: forty hours negative means something different at 2.31 hours a
 * week than at 0.50. Rounded UP, because through the last partial week the
 * balance is still below zero and a date promised from a rounded-down figure
 * is wrong.
 *
 * Null rather than a number in the three cases where there is no answer: a
 * balance that is not negative, no rate at all, and a zero rate — VPTO
 * accrues at 0.0000 below the hours boundary, and dividing by it would render
 * as "Infinity weeks".
 */
export function weeksToRecover(
  currentProjected: number,
  ratePerWeekHours: number | null,
): number | null {
  if (currentProjected >= 0) return null;
  if (ratePerWeekHours === null || ratePerWeekHours <= 0) return null;

  return Math.ceil(-currentProjected / ratePerWeekHours);
}
