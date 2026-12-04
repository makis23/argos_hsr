// apps/server/src/modules/time/services/entryPlan.ts
import type { EntryPlan, EntryPlanInput, TimeCategoryType } from '@argos/types';
import { resolveRateFor } from './rates';
import { deriveBillable } from './billability';
import { checkDailyCap } from './validation';
import { ValidationError } from './writeErrors';

/**
 * Which entity an entry actually lands on.
 *
 * Selecting a paid-leave category assigns the internal StatBid entity rather
 * than prompting (parent spec §13 decision 12): TE-02 requires an entity on
 * every entry, and leave does not belong to a client. The server does the
 * coercion so the rule holds however the endpoint is reached — the UI locking
 * its dropdown to StatBid is a courtesy, not the enforcement.
 *
 * This is separate from `planEntry` because it has to run FIRST: which
 * `time_entity_config` row the caller reads depends on which entity wins, and
 * `planEntry` receives that config already resolved.
 *
 * A missing internal entity is a `ValidationError` rather than a thrown
 * assertion because it is actionable — BA-12 creates the StatBid client row —
 * and the member deserves to be told that rather than "something went wrong".
 */
export function resolveEntityForCategory(
  categoryType: TimeCategoryType,
  requestedClientRecordId: number,
  internalClientRecordId: number | null,
): number {
  if (categoryType !== 'leave') return requestedClientRecordId;

  if (internalClientRecordId === null) {
    throw new ValidationError(
      'Paid leave is recorded against StatBid, and no StatBid entity is configured yet. '
        + 'An admin must create it before leave can be logged.',
    );
  }
  return internalClientRecordId;
}

/**
 * Everything an entry becomes, decided in one place.
 *
 * Pure: it receives what the caller has already read and locked, so the rules
 * are testable while the transaction that applies them is not. Importing only
 * `rates.ts`, `billability.ts`, `validation.ts` and `writeErrors.ts` keeps
 * `config/database` out of the import graph — `config/env.ts` calls
 * `process.exit(1)` at import time and would kill the vitest run.
 *
 * Week status is deliberately NOT an input. `touchWeek` throws on a
 * payment-locked week before this runs, and the timer-stop path filters locked
 * dates out before planning, so this function can never see one.
 */
export function planEntry(input: EntryPlanInput): EntryPlan {
  // AC-15: enforced here, not only by leaving the option out of the dropdown.
  // `unclassified_legacy` exists for historical reporting and must never be
  // chosen for new time, and an API caller does not go through the dropdown.
  if (!input.categoryIsSelectable) {
    throw new ValidationError('that category cannot be selected for new time');
  }

  // The rate effective for the WORK date, not for today (§13 decision 5), so a
  // backdated entry prices correctly. Null is a hard error: an entry with no
  // resolvable cost rate must not exist, and substituting a default would put a
  // number nobody chose into labor-cost reporting.
  const rate = resolveRateFor(input.rates, input.localWorkDate);
  if (rate === null) {
    throw new ValidationError(
      `no rate is effective on ${input.localWorkDate} for this team member — `
        + 'an admin must add one with an earlier effective date',
    );
  }

  const derivedBillable = deriveBillable(input.categoryType, input.entityDefaultBillable);

  const cap = checkDailyCap(input.existingMinutes, input.minutes);

  // The same breach is handled differently depending on how the time arrived
  // (§13 decision 3). A manual entry is rejected because the member can simply
  // type a different number. A timer stop is saved and flagged, because the
  // elapsed time is real and refusing it would discard tracked work with no
  // recourse. An import follows the timer: the hours already happened.
  if (!cap.withinCap && input.entryMethod === 'manual') {
    const overage = cap.overageMinutes === 1 ? '1 minute' : `${cap.overageMinutes} minutes`;
    throw new ValidationError(
      `This would put ${input.localWorkDate} ${overage} over the 24-hour daily limit`,
    );
  }

  return {
    clientRecordId: input.clientRecordId,
    minutes: input.minutes,
    roleSnapshot: rate.roleName,
    costRateSnapshot: rate.costRate,
    billableRateSnapshot: rate.billableRate,
    derivedBillable,
    // At creation the effective value IS the derived one. An override only ever
    // arrives through its own endpoint, which is what keeps BL-04's "reason
    // required" impossible to bypass by including a flag on a create.
    effectiveBillable: derivedBillable,
    exceedsDailyCap: !cap.withinCap,
    totalMinutesForDate: cap.totalMinutes,
  };
}
