// apps/server/src/modules/benefits/services/accrual.ts
import type { BenefitCreditInput, BenefitCreditResult } from '@argos/types';

/**
 * The accrual arithmetic: gross earned, and the split into net credited and
 * cap forfeited (AC-05 to AC-09, CP-02 to CP-06).
 *
 * PRECISION (AC-09). Hours are derived from stored integer minutes as an exact
 * decimal, accrual is rounded half up to four decimal places at the point the
 * transaction is written, and balances are the sum of stored transaction
 * values. A displayed value — two decimals — is never the source for a
 * subsequent calculation.
 */

/** Round half up to four decimals. Accrual figures are never negative. */
function round4(value: number): number {
  return Math.round((value + Number.EPSILON) * 10000) / 10000;
}

/**
 * Gross accrual earned for a week: eligible worked hours × the effective rate
 * (AC-05).
 *
 * Takes minutes rather than hours because minutes are the unit of storage in
 * the time module (parent ME-04) and a fractional hour should not exist
 * anywhere between the entry and this multiplication.
 */
export function grossAccrualHours(workedMinutes: number, rate: number): number {
  if (workedMinutes < 0) throw new Error('Worked minutes cannot be negative');
  if (rate < 0) throw new Error('Accrual rate cannot be negative');

  return round4((workedMinutes / 60) * rate);
}

/**
 * Split gross accrual into what can be credited and what is forfeited at the
 * ceiling (AC-06, AC-07, CP-02, CP-05).
 *
 * ORDERING IS THE CALLER'S. AC-04 computes headroom only after every other
 * transaction for that week has posted — usage, system adjustments, manual
 * adjustments — so `balanceHours` is whatever the balance has become by the
 * time accrual runs. That reversal is the whole point: under the v0.1 ordering
 * someone at 159.50 who worked 40 hours and took a day off in the same week
 * received 0.50 and forfeited 1.50, while the same person taking the day the
 * following week kept the full 2.00. A ceiling meant to encourage taking time
 * off should not penalise taking it in the week it was earned.
 *
 * A null maximum is No Cap (CP-06) — an explicit value, never a large
 * placeholder such as 99,999,999, which is what Finding 27 found stored
 * against S&S.
 *
 * An above-maximum balance is left exactly as it is: CP-10 imports those as
 * they stand, with no truncation and no clawback, because maximum balances
 * were never enforced in the legacy workbook and cutting them at migration
 * would reduce balances team members have already been shown.
 */
export function creditWithHeadroom(input: BenefitCreditInput): BenefitCreditResult {
  const { gross, balanceHours, maxBalanceHours } = input;

  const headroom =
    maxBalanceHours === null ? Number.POSITIVE_INFINITY : Math.max(0, maxBalanceHours - balanceHours);

  const netCreditedHours = round4(Math.min(gross, headroom));
  // Derived from the rounded net so that gross always equals net plus
  // forfeited exactly — AC-07 stores all three, and they have to reconcile.
  const capForfeitedHours = round4(gross - netCreditedHours);
  const endingBalanceHours = round4(balanceHours + netCreditedHours);

  return {
    netCreditedHours,
    capForfeitedHours,
    endingBalanceHours,
    hitMaxBalance: maxBalanceHours !== null && endingBalanceHours >= maxBalanceHours,
  };
}
