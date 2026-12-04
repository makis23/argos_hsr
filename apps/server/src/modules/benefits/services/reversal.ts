// apps/server/src/modules/benefits/services/reversal.ts
import type { BenefitReversalInput, BenefitReversalRow } from '@argos/types';

/**
 * The reversal row a declined negative-balance request posts (NB-12).
 *
 * A decline reverses rather than deletes, so the original transaction stays in
 * the ledger at its signed value and this cancels it. Pure, because the sign
 * flip and the required reason are the two things worth being certain of and
 * neither needs a connection.
 *
 * Not routed through `writeTransactions`: `LEDGER_COLUMNS` has no
 * `reverses_txn_id`, and widening it for one caller would make every ledger
 * write carry a column only this one uses.
 */
export function buildReversal(
  input: BenefitReversalInput,
  nextSequence: number,
): BenefitReversalRow {
  const reason = input.reason.trim();
  if (reason === '') throw new Error('A reversal requires a reason (NB-12, chk_blt_reason)');

  return {
    profileId: input.profileId,
    categoryId: input.categoryId,
    txnType: 'reversal',
    effectiveDate: input.effectiveDate,
    weekStartDate: input.weekStartDate,
    intraWeekSequence: nextSequence,
    hours: -input.hours,
    reversesTxnId: input.originalTxnId,
    adjustmentReason: reason,
    actorUserId: input.actorUserId,
    postedAt: input.postedAtUtc,
  };
}
