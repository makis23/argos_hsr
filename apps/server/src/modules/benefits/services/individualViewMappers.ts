// apps/server/src/modules/benefits/services/individualViewMappers.ts
import type {
  BenefitCode,
  BenefitHoursBand,
  BenefitMyBalance,
  BenefitMyExplanation,
  BenefitUnpostedLeaveRow,
  MyBalanceInput,
} from '@argos/types';
import { driverDateToLocalDate } from './calendar';

/**
 * The individual view's arithmetic (§14).
 *
 * Pure and separated from the repository for the reason Technical Design §8
 * gives: the composed paths reach `config/database` and are verified against
 * dev, so anything that can be a value-in-value-out function should be, and
 * the two approximations MV-06 and MV-08 ask for are exactly where a quiet
 * error would be believed.
 *
 * On rounding: hours are never rounded here. Balances are `DECIMAL(12,4)` and
 * displayed at two places, and a figure rounded on the way out would stop
 * matching the ledger printed directly beneath it. Only the derived day and
 * rate figures round, because both are labelled approximate.
 */

type Row = Record<string, unknown>;

/**
 * Every benefit type, in the order the view lists them.
 *
 * Fixed here rather than read from whatever the ledger happens to contain:
 * MV-01 puts all four at the top of the view, and a member who has never
 * accrued VPTO still needs to see that it is zero rather than see no card.
 */
const BENEFIT_ORDER: readonly BenefitCode[] = ['pto', 'vpto', 'mhd', 'safe_sick'];

/**
 * Two places, rounding half AWAY FROM ZERO.
 *
 * `Math.round` breaks ties toward +Infinity, so -5.885 would round to -5.88
 * while 5.885 rounds to 5.89. Four people hold negative balances, and a day
 * figure that rounds differently depending on its sign is a support question
 * waiting to happen.
 */
function round2(value: number): number {
  return (Math.sign(value) * Math.round(Math.abs(value) * 100)) / 100;
}

/**
 * The length of an approximate day (MV-08).
 *
 * Derived from the shared trailing weekly average of EL-17 over five, never
 * from a constant. Null rather than a defaulted eight where no tier exists:
 * MV-08 derives days from the stored average or not at all, and a defaulted
 * day length would present an invented figure as a calculated one.
 */
export function approxDayHours(trailingAverage: number | null): number | null {
  if (trailingAverage === null || trailingAverage <= 0) return null;
  return trailingAverage / 5;
}

/** Hours as approximate days, to two places (MV-08). Sign is preserved. */
export function hoursToDays(hours: number, dayHours: number | null): number | null {
  if (dayHours === null || dayHours <= 0) return null;
  return round2(hours / dayHours);
}

/**
 * Roughly what a week at the current pace earns (MV-06).
 *
 * The trailing average is the pace, matching MV-08's denominator, so the two
 * approximations on the view agree with each other. Technical Design §1 notes
 * `expected_weekly_hours` is arguably the better figure for someone whose
 * recent weeks were unrepresentative, and records that switching is a one-line
 * change in one service. This is that line.
 */
export function ratePerWeek(
  appliedRate: number | null,
  trailingAverage: number | null,
): number | null {
  if (appliedRate === null || trailingAverage === null) return null;
  return appliedRate * trailingAverage;
}

/** One unposted-leave row, with the DECIMAL a SUM returns coerced (§5.4). */
export function toUnpostedLeaveRow(row: Row): BenefitUnpostedLeaveRow {
  return {
    benefitCode: row.code as BenefitCode,
    hours: Number(row.hours),
  };
}

/** The latest `benefit_weekly_tier` row as MV-05 presents it. */
export function toExplanation(row: Row | undefined): BenefitMyExplanation {
  if (row === undefined) {
    return {
      trailingAverage: null,
      hoursBand: null,
      tenureMonths: null,
      policyVersionId: null,
      latestWeek: null,
      approxDayHours: null,
    };
  }

  const trailingAverage = Number(row.trailing_avg_rounded);

  return {
    trailingAverage,
    hoursBand: row.hours_band as BenefitHoursBand,
    // Null where the original start date is missing (MD-03): the tier row
    // still records the average so holidays work, while accrual is blocked by
    // an exception rather than by a defaulted tenure.
    tenureMonths: row.tenure_months === null ? null : Number(row.tenure_months),
    policyVersionId: Number(row.policy_version_id),
    latestWeek: driverDateToLocalDate(row.week_start_date),
    approxDayHours: approxDayHours(trailingAverage),
  };
}


/**
 * The four balance cards at the top of the individual view (MV-01 to MV-08).
 *
 * THE TWO SUBTRACTIONS ARE SEPARATE AND BOTH APPLY. `readBalances` already
 * puts pending negative-balance usage into projected and leaves it out of
 * confirmed (MV-02, NB-08). Unposted leave is a second, independent reduction
 * on top of that: those hours have no ledger row at all yet, so nothing has
 * counted them. Folding the two together — or treating one as the other —
 * either double-counts a pending request or loses the open week.
 */
export function buildMyBalances(input: MyBalanceInput): BenefitMyBalance[] {
  const dayHours = approxDayHours(input.trailingAverage);

  return BENEFIT_ORDER.map((benefitCode) => {
    const confirmed = input.confirmed[benefitCode] ?? 0;
    const unpostedHours = input.unposted[benefitCode] ?? 0;
    // Signed here rather than at the call site so the field reads the way it
    // behaves: it is a reduction, and the view prints it as one.
    const unpostedUsage = -unpostedHours;
    const projected = (input.projected[benefitCode] ?? 0) + unpostedUsage;
    const appliedRate = input.appliedRates[benefitCode] ?? null;

    return {
      benefitCode,
      confirmed,
      projected,
      unpostedUsage,
      forfeited: input.forfeited[benefitCode] ?? 0,
      confirmedDays: hoursToDays(confirmed, dayHours),
      projectedDays: hoursToDays(projected, dayHours),
      appliedRate,
      ratePerWeek: ratePerWeek(appliedRate, input.trailingAverage),
    };
  });
}
