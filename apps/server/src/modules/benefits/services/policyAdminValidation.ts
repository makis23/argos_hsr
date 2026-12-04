// apps/server/src/modules/benefits/services/policyAdminValidation.ts
import type {
  BenefitPolicyRateRow,
  BenefitPolicyWriteRequest,
  PolicyFieldError,
} from '@argos/types';

/**
 * Every policy write rule checkable without a connection (PC-02, PC-03, PC-09).
 *
 * Split from the repository for the reason the module already splits
 * `policyMappers` from `policyRepo`: the rules are where the subtle failures
 * live, and they are testable without a database.
 *
 * MOST OF THESE MIRROR A DATABASE CONSTRAINT, AND ONE DOES NOT. `chk_bpv_monday`,
 * `chk_bpv_window`, `chk_bpv_proportion`, `chk_bpb_cap`, `chk_bjf_rate` and
 * `uq_bjf_jurisdiction` all enforce themselves, so a gap here produces a 500
 * where a form should have shown a field error — bad, but not corrupting.
 *
 * The band rule is the exception. Nothing in the schema ties a version's
 * tenure bands to its predecessor's, so if this file does not check it, a
 * request that moves a band is accepted and every later accrual quietly uses
 * the new structure. That is the one rule here that is load-bearing rather
 * than merely helpful.
 *
 * Returns errors rather than throwing, so the controller can hand the client
 * the same per-field shape `BenefitsValidationError` already unpacks.
 */

/** A `[from, to)` band, identified rather than described. */
interface BandTuple {
  categoryId: number;
  hoursBand: string;
  tenureFromMonths: number;
  tenureToMonths: number | null;
}

/**
 * True only for a Monday (PC-03).
 *
 * Parses the parts and builds a UTC date. A local-midnight `Date` put through
 * `toISOString()` shifts back a day west of UTC — the mistake `rowMappers.ts`
 * documents and `policyVersion.ts` repeats the warning about — and
 * `new Date('2027-01-04')` is parsed as UTC while `new Date(2027, 0, 4)` is
 * local, so mixing them is how that bug returns.
 */
export function isMonday(date: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (match === null) return false;

  // Indexed access is checked in this project, so the regex groups are read
  // through the match rather than destructured — a split-and-destructure
  // leaves each part `number | undefined` and Number.isInteger does not
  // narrow it.
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12 || day < 1 || day > 31) return false;

  return new Date(Date.UTC(year, month - 1, day)).getUTCDay() === 1;
}

/**
 * A band's identity as a string.
 *
 * The open-ended upper bound becomes `*` rather than an empty string, so
 * `[0, ∞)` cannot collide with `[0, 12)` — S&S and MHD use the open band and
 * PTO does not, and a collision would let one stand in for the other.
 */
export function bandTupleKey(row: BandTuple): string {
  return [
    row.categoryId,
    row.hoursBand,
    row.tenureFromMonths,
    row.tenureToMonths ?? '*',
  ].join(':');
}

/** The floor unique key, mirroring `uq_bjf_jurisdiction`'s generated column. */
function floorKey(row: {
  categoryId: number;
  workCountry: string;
  workRegion: string | null;
}): string {
  return [row.categoryId, row.workCountry, row.workRegion ?? '*'].join(':');
}

/**
 * Every problem with a write request, or an empty array.
 *
 * `sourceRates` are the rate rows of the version being cloned — or, on a
 * replace, of the version being edited. Either way they define the band
 * structure the submission must match.
 *
 * Collects everything rather than returning the first failure: the form shows
 * field errors, and one at a time would make an admin submit five times to
 * find five mistakes.
 */
export function validatePolicyWrite(
  request: BenefitPolicyWriteRequest,
  sourceRates: readonly BenefitPolicyRateRow[],
): PolicyFieldError[] {
  const errors: PolicyFieldError[] = [];

  if (!isMonday(request.effectiveFrom)) {
    errors.push({
      field: 'effectiveFrom',
      message: 'Policy changes take effect on a Monday.',
    });
  }

  if (!Number.isInteger(request.trailingWindowWeeks) || request.trailingWindowWeeks < 1) {
    errors.push({
      field: 'trailingWindowWeeks',
      message: 'The trailing window must be at least one week.',
    });
  }

  if (request.approachingMaxProportion <= 0 || request.approachingMaxProportion > 1) {
    errors.push({
      field: 'approachingMaxProportion',
      message: 'The approaching-maximum notice must be above 0 and at most 1.',
    });
  }

  if (request.eligibilityWorkedHours < 0) {
    errors.push({
      field: 'eligibilityWorkedHours',
      message: 'The eligibility threshold cannot be negative.',
    });
  }

  if (request.hoursBandBoundary <= 0) {
    errors.push({
      field: 'hoursBandBoundary',
      message: 'The hours-band boundary must be above zero.',
    });
  }

  // chk_bpb_cap, per benefit. Reported against the benefit's own field so the
  // form can mark the row rather than the section.
  for (const benefit of request.benefits) {
    const field = `benefits.${benefit.benefitCode}.maxBalanceHours`;

    if (benefit.isNoCap && benefit.maxBalanceHours !== null) {
      errors.push({
        field,
        message: 'No Cap cannot carry a maximum balance. Clear the figure or uncheck No Cap.',
      });
    }
    if (!benefit.isNoCap && (benefit.maxBalanceHours === null || benefit.maxBalanceHours <= 0)) {
      errors.push({
        field,
        message: 'Set a maximum balance above zero, or check No Cap.',
      });
    }

    // chk_bpb_negative_allowance. Held as a positive magnitude, so a negative
    // figure here is someone writing the headroom the way the balance reads
    // rather than the way the policy states it — rejected with a message that
    // says which, because the database CHECK alone would only say "constraint
    // violated" and the form could not mark the field.
    const allowanceField = `benefits.${benefit.benefitCode}.negativeAllowanceHours`;
    const allowance = benefit.negativeAllowanceHours;

    if (!Number.isFinite(allowance) || allowance < 0) {
      errors.push({
        field: allowanceField,
        message:
          'Enter the negative allowance as a positive number of hours, or 0 for none.',
      });
    }
  }

  // The load-bearing rule. Compared as multisets so a missing row fails as
  // loudly as a moved or added one.
  const submitted = request.rates.map(bandTupleKey).sort();
  const expected = sourceRates.map(bandTupleKey).sort();

  if (submitted.length !== expected.length || submitted.some((key, i) => key !== expected[i])) {
    errors.push({
      field: 'rates',
      message:
        'The tenure and hours bands must match the version this was based on. '
        + 'Changing the band structure is not done here.',
    });
  }

  if (request.rates.some((rate) => rate.accrualRate < 0)) {
    errors.push({
      field: 'rates',
      message: 'An accrual rate cannot be negative.',
    });
  }

  const seenFloors = new Set<string>();
  for (const floor of request.floors) {
    if (floor.workCountry.length !== 2) {
      errors.push({
        field: 'floors',
        message: `"${floor.workCountry}" is not a two-letter country code.`,
      });
    }
    if (floor.floorReason.trim() === '') {
      errors.push({
        field: 'floors',
        message: 'Every jurisdiction floor needs a reason. It is stored on each transaction it changes.',
      });
    }
    if (floor.minAccrualRate < 0) {
      errors.push({
        field: 'floors',
        message: 'A floor rate cannot be negative.',
      });
    }

    const key = floorKey(floor);
    if (seenFloors.has(key)) {
      errors.push({
        field: 'floors',
        message:
          `There is more than one floor for ${floor.benefitCode} in `
          + `${floor.workCountry}${floor.workRegion === null ? '' : `-${floor.workRegion}`}.`,
      });
    }
    seenFloors.add(key);
  }

  return errors;
}

/** The header fields that must arrive as finite numbers. */
const NUMERIC_FIELDS = [
  'eligibilityWorkedHours',
  'eligibilityTenureMonths',
  'trailingWindowWeeks',
  'hoursBandBoundary',
  'approachingMaxProportion',
  'holidayEligibilityMinAvg',
  'floatingEntitlementCount',
  'floatingHoursAtOrAboveBoundary',
  'floatingHoursBelowBoundary',
] as const;

/**
 * Is this request body even the right shape?
 *
 * `validatePolicyWrite` takes a typed request and trusts it — it calls
 * `.map` on the arrays. A controller that hands it `req.body` unchecked turns
 * a malformed POST into a TypeError and a 500, where the client deserves a
 * 400. This is the guard that runs first, and it exists because Express hands
 * over whatever was sent.
 *
 * Deliberately shallow. It checks that the fields are present and of the right
 * kind, not that their values are sensible — that is `validatePolicyWrite`'s
 * job, and duplicating it here would give two places to fix a rule.
 */
export function checkWriteShape(body: unknown): PolicyFieldError[] {
  if (typeof body !== 'object' || body === null) {
    return [{ field: 'body', message: 'Expected a policy version object.' }];
  }

  const errors: PolicyFieldError[] = [];
  const b = body as Record<string, unknown>;

  if (!Number.isInteger(b.sourceVersionId) || Number(b.sourceVersionId) < 1) {
    errors.push({
      field: 'sourceVersionId',
      message: 'Which version this is based on is missing.',
    });
  }

  if (typeof b.effectiveFrom !== 'string') {
    errors.push({ field: 'effectiveFrom', message: 'An effective date is required.' });
  }

  if (b.note !== null && b.note !== undefined && typeof b.note !== 'string') {
    errors.push({ field: 'note', message: 'The note must be text.' });
  }

  for (const field of NUMERIC_FIELDS) {
    if (typeof b[field] !== 'number' || !Number.isFinite(b[field])) {
      errors.push({ field, message: 'A number is required.' });
    }
  }

  // `benefits` and `rates` must be non-empty: a version with no settings or no
  // rates would satisfy every CHECK constraint and accrue nothing for
  // everybody, which is the quietest possible way to break the module.
  for (const field of ['benefits', 'rates'] as const) {
    if (!Array.isArray(b[field]) || (b[field] as unknown[]).length === 0) {
      errors.push({ field, message: `At least one ${field.slice(0, -1)} row is required.` });
    }
  }

  // Floors may legitimately be empty — PC-09 starts with none.
  if (!Array.isArray(b.floors)) {
    errors.push({ field: 'floors', message: 'Expected a list of jurisdiction floors.' });
  }

  return errors;
}
