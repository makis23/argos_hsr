// apps/server/src/modules/benefits/services/memberContext.ts
import {
  BENEFIT_PAYMENT_RAILS,
  COUNTRIES_REQUIRING_REGION,
  COUNTRY_SUBDIVISIONS,
  ISO_COUNTRIES,
} from '@argos/types';
import type {
  BenefitMemberContext,
  BenefitMemberContextResult,
  BenefitPaymentRail,
} from '@argos/types';
import { parseLocalDate } from './calendar';

/**
 * Validating the member master data the admin screen sets (MD-02, MD-04,
 * MD-05, MD-08).
 *
 * ENFORCED HERE, NOT IN THE DROPDOWN. The select offers the right options as a
 * convenience, but PM-03 requires the check server-side and an API caller
 * never sees a select. Both sides read the same lists from `@argos/types`, so
 * they cannot drift.
 *
 * Returns every problem rather than throwing on the first, because this backs
 * a form and the person filling it in should see all of it at once.
 */

interface Options {
  /** The profile being edited, so a coach can be rejected as themselves. */
  profileId: number;
  /** Today as a LocalDate. Injected so the future-date rule is testable. */
  today: string;
}

type Errors = { field: string; message: string }[];

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;

function readNullableString(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  return typeof value === 'string' ? value : undefined;
}

/**
 * A date that is well-formed AND exists in the calendar.
 *
 * '2026-02-30' parses as a shape and would otherwise be stored, producing a
 * tenure figure nobody could reproduce. Findings 18 through 21 were all date
 * handling, so this is worth being strict about: the round-trip check catches
 * every impossible day, including 29 February in a non-leap year.
 */
function isRealDate(value: string): boolean {
  if (!LOCAL_DATE.test(value)) return false;

  const { year, month, day } = parseLocalDate(value);
  if (month < 1 || month > 12 || day < 1) return false;

  const asDate = new Date(Date.UTC(year, month - 1, day));
  return (
    asDate.getUTCFullYear() === year &&
    asDate.getUTCMonth() === month - 1 &&
    asDate.getUTCDate() === day
  );
}

export function validateMemberContext(
  input: unknown,
  options: Options,
): BenefitMemberContextResult {
  const errors: Errors = [];
  const raw = (input ?? {}) as Record<string, unknown>;

  // --- MD-02: original start date -----------------------------------------
  let originalStartDate: string | null = null;
  const rawDate = readNullableString(raw.originalStartDate);
  if (rawDate === undefined) {
    errors.push({ field: 'originalStartDate', message: 'Start date must be a date.' });
  } else if (rawDate !== null) {
    if (!isRealDate(rawDate)) {
      errors.push({
        field: 'originalStartDate',
        message: 'Start date must be a real calendar date in YYYY-MM-DD form.',
      });
    } else if (rawDate > options.today) {
      // Tenure would be negative, and EL-13 has no meaning for that.
      errors.push({ field: 'originalStartDate', message: 'Start date cannot be in the future.' });
    } else {
      originalStartDate = rawDate;
    }
  }

  // --- MD-05: payment rail ------------------------------------------------
  let paymentRail: BenefitPaymentRail | null = null;
  const rawRail = readNullableString(raw.paymentRail);
  if (rawRail === undefined || (rawRail !== null && !isRail(rawRail))) {
    errors.push({
      field: 'paymentRail',
      message: `Payment rail must be one of: ${BENEFIT_PAYMENT_RAILS.join(', ')}.`,
    });
  } else if (rawRail !== null) {
    paymentRail = rawRail;
  }

  // --- MD-04: jurisdiction ------------------------------------------------
  let workCountry: string | null = null;
  // Whether the country could be judged at all. When one was supplied and
  // rejected, the region cannot be evaluated — there is no subdivision list to
  // check it against — so the region check is skipped rather than adding a
  // second, misleading error about a field the person did fill in.
  let countryEvaluable = true;
  const rawCountry = readNullableString(raw.workCountry);
  if (rawCountry === undefined) {
    errors.push({ field: 'workCountry', message: 'Country must be an ISO 3166-1 alpha-2 code.' });
    countryEvaluable = false;
  } else if (rawCountry !== null) {
    // Normalise rather than reject: 'us' is unambiguous, and PC-09 matches the
    // stored value exactly, so it has to be stored uppercase.
    const upper = rawCountry.toUpperCase();
    if (!(upper in ISO_COUNTRIES)) {
      errors.push({
        field: 'workCountry',
        message: 'Country must be an ISO 3166-1 alpha-2 code, such as US.',
      });
      countryEvaluable = false;
    } else {
      workCountry = upper;
    }
  }

  let workRegion: string | null = null;
  const rawRegion = readNullableString(raw.workRegion);
  if (rawRegion === undefined) {
    errors.push({ field: 'workRegion', message: 'Region must be a subdivision code.' });
  } else if (!countryEvaluable) {
    // Nothing to say about the region until the country is valid.
  } else {
    const subdivisions = workCountry === null ? undefined : COUNTRY_SUBDIVISIONS[workCountry];
    const upper = rawRegion === null ? null : rawRegion.toUpperCase();

    if (upper !== null && workCountry === null) {
      errors.push({ field: 'workRegion', message: 'Choose a country before a region.' });
    } else if (upper !== null && subdivisions === undefined) {
      // Free text here would create a region no jurisdiction floor could ever
      // match. A country-wide floor is what a null region means (PC-09).
      errors.push({
        field: 'workRegion',
        message: `${workCountry} has no subdivision list; leave the region unset.`,
      });
    } else if (upper !== null && !(upper in subdivisions!)) {
      errors.push({ field: 'workRegion', message: `Not a known subdivision of ${workCountry}.` });
    } else if (
      upper === null &&
      workCountry !== null &&
      (COUNTRIES_REQUIRING_REGION as readonly string[]).includes(workCountry)
    ) {
      errors.push({ field: 'workRegion', message: `A state or province is required for ${workCountry}.` });
    } else {
      workRegion = upper;
    }
  }

  // --- MD-08: coach of record ---------------------------------------------
  // Blanks and literal 'N/A' text are not valid values — Finding 26 found both
  // in the workbook, which is why this is an id and never a name.
  let coachProfileId: number | null = null;
  const rawCoach = raw.coachProfileId;
  if (rawCoach !== null && rawCoach !== undefined) {
    if (typeof rawCoach !== 'number' || !Number.isInteger(rawCoach) || rawCoach < 1) {
      errors.push({ field: 'coachProfileId', message: 'Choose a coach from the list.' });
    } else if (rawCoach === options.profileId) {
      // The database enforces this too, via chk_tp_coach_not_self. Catching it
      // here turns a constraint violation into a field-level message.
      errors.push({ field: 'coachProfileId', message: 'A team member cannot be their own coach.' });
    } else {
      coachProfileId = rawCoach;
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  const value: BenefitMemberContext = {
    originalStartDate,
    paymentRail,
    workCountry,
    workRegion,
    coachProfileId,
  };
  return { ok: true, value };
}

function isRail(value: string): value is BenefitPaymentRail {
  return (BENEFIT_PAYMENT_RAILS as readonly string[]).includes(value);
}
