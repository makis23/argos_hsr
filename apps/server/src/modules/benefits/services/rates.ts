// apps/server/src/modules/benefits/services/rates.ts
import type {
  BenefitAppliedRate,
  BenefitHoursBand,
  BenefitJurisdictionFloor,
  BenefitRateRow,
} from '@argos/types';

/**
 * Choosing the rate for a week (EL-12, EL-14, PC-09).
 *
 * The rate table defines its own bands: each row carries a half-open
 * [from, to) tenure range with a null upper bound for the open-ended band. So
 * EL-14's inclusivity — exactly twelve months earns the [12, 24) rate — is a
 * property of the data rather than a comparison written in two places, and a
 * future band split is a policy version rather than a code change.
 */

/**
 * The standard rate for a benefit type, given the hours band and tenure.
 *
 * Throws rather than defaulting. EQ-05 is explicit that a missing rate must
 * never produce a default rate, a top-tier rate, or a silent zero — blank
 * joining dates silently selecting the top tier is Finding 5, and a lookup
 * fallback silently selecting zero is Finding 15. Both directions are wrong,
 * so neither is available here.
 */
export function selectStandardRate(
  rates: readonly BenefitRateRow[],
  hoursBand: BenefitHoursBand,
  tenureMonths: number,
): number {
  const matches = rates.filter(
    (row) =>
      row.hoursBand === hoursBand &&
      tenureMonths >= row.tenureFromMonths &&
      (row.tenureToMonths === null || tenureMonths < row.tenureToMonths),
  );

  if (matches.length > 1) {
    throw new Error(
      `Overlapping accrual rates for hours band ${hoursBand} at ${tenureMonths} months of tenure`,
    );
  }

  const match = matches[0];
  if (!match) {
    throw new Error(
      `No accrual rate for hours band ${hoursBand} at ${tenureMonths} months of tenure`,
    );
  }

  return match.accrualRate;
}

/**
 * Apply a jurisdiction floor, if one binds (PC-09).
 *
 * A floor only ever raises. Both the standard and the applied rate are
 * returned, with the reason, because LG-03 stores all three on the
 * transaction: a rate that differs from the table has to explain itself years
 * later without anyone re-deriving which floor was in force.
 *
 * The floor table is empty at launch, so `floor` is normally null and this is
 * an identity — the mechanism exists so the policy's "nothing here overrides
 * applicable law" clause has something behind it.
 */
export function applyJurisdictionFloor(
  standardRate: number,
  floor: BenefitJurisdictionFloor | null,
): BenefitAppliedRate {
  if (floor === null || floor.minAccrualRate <= standardRate) {
    return { standardRate, appliedRate: standardRate, floorReason: null };
  }

  return {
    standardRate,
    appliedRate: floor.minAccrualRate,
    floorReason: floor.floorReason,
  };
}
