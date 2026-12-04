// apps/server/src/modules/benefits/services/policyMappers.ts
import type {
  BenefitCode,
  BenefitHolidayPolicy,
  BenefitHoursBand,
  BenefitJurisdictionFloor,
  BenefitRateRow,
  BenefitWeekPolicy,
  Row,
  BenefitPolicyRowSet,
} from '@argos/types';

/**
 * Policy rows into the shape the calculation core consumes (PC-02, PC-09).
 *
 * WHY THIS EXISTS AT ALL: the pool sets neither `decimalNumbers` nor a
 * `typeCast`, so mysql2 returns DECIMAL as a STRING. A rate left as '0.0500'
 * survives multiplication by coincidence — JavaScript coerces for `*` — and
 * then misbehaves in exactly the places that matter, because `'9.00' >=
 * '30.00'` is true as a string comparison. Every numeric field is coerced
 * here, once, at the boundary.
 *
 * Kept separate from the repository so it can be tested without a database,
 * following `modules/time`'s split between `rowMappers.ts` and the services
 * that query.
 */



const CODES: readonly BenefitCode[] = ['pto', 'vpto', 'mhd', 'safe_sick'];

function toNumber(value: unknown): number {
  return typeof value === 'number' ? value : Number(value);
}

/** Null stays null: Number(null) is 0, which would turn [0, ∞) into [0, 0). */
function toNullableNumber(value: unknown): number | null {
  return value === null || value === undefined ? null : toNumber(value);
}

function toBoolean(value: unknown): boolean {
  return toNumber(value) === 1;
}

/**
 * The floor that applies to one benefit in one jurisdiction, or null.
 *
 * A row with a null region covers the whole country; one naming a region
 * covers that region only and is the more specific match. An unknown
 * jurisdiction matches nothing, which is why MD-04 can call jurisdiction
 * non-blocking while the table is empty and EQ-06 turns it blocking the moment
 * a floor exists.
 */
function floorFor(
  floors: Row[],
  code: BenefitCode,
  jurisdiction: BenefitPolicyRowSet['jurisdiction'],
): BenefitJurisdictionFloor | null {
  if (jurisdiction.country === null) return null;

  const candidates = floors.filter(
    (f) => f.code === code && f.work_country === jurisdiction.country,
  );

  const match =
    candidates.find((f) => f.work_region !== null && f.work_region === jurisdiction.region) ??
    candidates.find((f) => f.work_region === null);

  if (!match) return null;

  return {
    minAccrualRate: toNumber(match.min_accrual_rate),
    floorReason: String(match.floor_reason),
  };
}

export function toWeekPolicy(rows: BenefitPolicyRowSet): BenefitWeekPolicy {
  const policyVersionId = toNumber(rows.version.id);
  const benefits = {} as BenefitWeekPolicy['benefits'];

  for (const code of CODES) {
    const settings = rows.benefits.find((b) => b.code === code);
    if (!settings) {
      // A version missing a benefit type is a data fault. Defaulting it would
      // either invent a ceiling or invent an exemption, and EQ-05 forbids
      // both kinds of silent default.
      throw new Error(`Policy version ${policyVersionId} has no settings for ${code}`);
    }

    const rates: BenefitRateRow[] = rows.rates
      .filter((r) => r.code === code)
      .map((r) => ({
        hoursBand: r.hours_band as BenefitHoursBand,
        tenureFromMonths: toNumber(r.tenure_from_months),
        tenureToMonths: toNullableNumber(r.tenure_to_months),
        accrualRate: toNumber(r.accrual_rate),
      }));

    if (rates.length === 0) {
      throw new Error(`Policy version ${policyVersionId} has no rates for ${code}`);
    }

    benefits[code] = {
      isExemptFromEligibility: toBoolean(settings.is_exempt_from_eligibility),
      // CP-06: No Cap is the flag plus a null maximum. The database CHECK
      // makes the pair impossible to store inconsistently, so reading the
      // maximum alone is enough here.
      maxBalanceHours: toBoolean(settings.is_no_cap)
        ? null
        : toNullableNumber(settings.max_balance_hours),
      // NB-03 headroom. NOT NULL with a default of 0 in the schema, so a
      // policy version written before the column existed reads as the
      // original rule rather than as an absent value the engine must guess at.
      negativeAllowanceHours: toNumber(settings.negative_allowance_hours),
      rates,
      floor: floorFor(rows.floors, code, rows.jurisdiction),
    };
  }

  return {
    policyVersionId,
    workedHoursThreshold: toNumber(rows.version.eligibility_worked_hours),
    tenureMonthsThreshold: toNumber(rows.version.eligibility_tenure_months),
    trailingWindowWeeks: toNumber(rows.version.trailing_window_weeks),
    hoursBandBoundary: toNumber(rows.version.hours_band_boundary),
    benefits,
  };
}

/**
 * The holiday half of a policy version (HD-03, HD-04, HD-05).
 *
 * Reuses `hours_band_boundary` rather than carrying a second copy of 30.00, so
 * moving the accrual boundary moves the full-day holiday tier with it.
 */
export function toHolidayPolicy(version: Row): BenefitHolidayPolicy {
  return {
    eligibilityMinAverage: toNumber(version.holiday_eligibility_min_avg),
    hoursBandBoundary: toNumber(version.hours_band_boundary),
    hoursAtOrAboveBoundary: toNumber(version.floating_hours_at_or_above_boundary),
    hoursBelowBoundary: toNumber(version.floating_hours_below_boundary),
  };
}
