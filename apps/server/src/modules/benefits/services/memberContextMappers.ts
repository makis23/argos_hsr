// apps/server/src/modules/benefits/services/memberContextMappers.ts
import { COUNTRIES_REQUIRING_REGION } from '@argos/types';
import type { BenefitMemberContextRow, BenefitPaymentRail } from '@argos/types';
import { driverDateToLocalDate } from './calendar';

/**
 * Profile rows into what the admin screen shows (MD-02, MD-04, MD-05, MD-08).
 *
 * Pure, so the completeness rules are testable without a connection — the same
 * split `policyMappers.ts` uses.
 */

type Row = Record<string, unknown>;

/** The fields accrual needs, in the order the screen lists them. */
interface Completeness {
  originalStartDate: string | null;
  workCountry: string | null;
  workRegion: string | null;
  paymentRail: BenefitPaymentRail | null;
  coachProfileId: number | null;
}

/**
 * Which required fields are still absent.
 *
 * A DIFFERENT QUESTION FROM VALIDATION. A record with every field null is
 * perfectly valid — MD-03 makes a missing start date a blocking exception
 * rather than a validation error, so the screen has to be able to save a
 * partial record and still say what is outstanding. These are the same
 * conditions EQ-02 raises as exceptions, shown before they get that far.
 */
export function missingForAccrual(context: Completeness): string[] {
  const missing: string[] = [];

  if (context.originalStartDate === null) missing.push('originalStartDate');

  if (context.workCountry === null) {
    missing.push('workCountry');
  } else if (
    context.workRegion === null &&
    (COUNTRIES_REQUIRING_REGION as readonly string[]).includes(context.workCountry)
  ) {
    // MD-04: country, plus state or province for the United States. A country
    // with no subdivision list is complete without one.
    missing.push('workRegion');
  }

  if (context.paymentRail === null) missing.push('paymentRail');
  if (context.coachProfileId === null) missing.push('coachProfileId');

  return missing;
}

export function toMemberContextRow(row: Row): BenefitMemberContextRow {
  const context: Completeness = {
    originalStartDate: driverDateToLocalDate(row.original_start_date),
    workCountry: (row.work_country as string | null) ?? null,
    workRegion: (row.work_region as string | null) ?? null,
    paymentRail: (row.payment_rail as BenefitPaymentRail | null) ?? null,
    coachProfileId: row.coach_profile_id === null ? null : Number(row.coach_profile_id),
  };

  return {
    profileId: Number(row.id),
    displayName: String(row.display_name),
    isActive: Number(row.is_active) === 1,
    ...context,
    coachDisplayName: (row.coach_display_name as string | null) ?? null,
    missing: missingForAccrual(context),
  };
}
