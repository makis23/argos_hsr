// apps/server/src/modules/benefits/services/reconciliation.ts
import type { BenefitReconciliationRow, BenefitReportTransaction } from '@argos/types';

/**
 * One row of the all-team reconciliation report (RP-01, RP-02).
 *
 * The identity is
 *   Beginning + Accrued − Used + System Adjustments + Manual Adjustments
 *     + Other Ledger Movement = Ending
 *
 * Accrued means net credited. Cap Forfeited is informational and sits OUTSIDE
 * the identity, because those hours were never credited and so never moved a
 * balance. Separation Forfeited is not outside it — it moves a real balance to
 * zero — so it posts inside Other Ledger Movement and is reported separately
 * only for readability.
 *
 * Other Ledger Movement carries the transaction types that are neither accrual,
 * usage nor adjustment: Opening Balance or migration, Rehire, Termination
 * Settlement, and reversals. Without it the first period of anyone's history
 * and any period containing a separation or a rehire would fail to reconcile,
 * which is why RP-01 has the column at all.
 */

/** Round half up to four decimals, matching AC-09's stored precision. */
function round4(value: number): number {
  const scaled = value * 10000;
  return (Math.sign(scaled) * Math.round(Math.abs(scaled) + Number.EPSILON)) / 10000;
}

export function reconcile(
  beginningBalanceHours: number,
  transactions: readonly BenefitReportTransaction[],
): BenefitReconciliationRow {
  let accrued = 0;
  let capForfeited = 0;
  let used = 0;
  let systemAdjustment = 0;
  let manualAdjustment = 0;
  let other = 0;
  let separationForfeited = 0;
  let ledgerSum = 0;

  for (const t of transactions) {
    ledgerSum += t.hours;
    capForfeited += t.capForfeitedHours ?? 0;
    separationForfeited += t.separationForfeitedHours ?? 0;

    switch (t.txnType) {
      case 'accrual':
        accrued += t.hours;
        break;
      // LG-02 stores amounts signed and RP-01 presents absolute values under
      // named columns, so Used is the magnitude and the identity subtracts it.
      case 'usage':
      case 'substituted_usage':
        used += -t.hours;
        break;
      case 'system_adjustment':
        systemAdjustment += t.hours;
        break;
      case 'manual_adjustment':
        manualAdjustment += t.hours;
        break;
      case 'opening_balance':
      case 'rehire':
      case 'termination_settlement':
      case 'reversal':
        other += t.hours;
        break;
      default:
        // Deliberately not exhaustive-checked away. A type added to the ledger
        // and not mapped here would otherwise vanish from the report while the
        // balance still moved.
        break;
    }
  }

  const endingFromLedger = round4(beginningBalanceHours + ledgerSum);
  const endingFromIdentity = round4(
    beginningBalanceHours + accrued - used + systemAdjustment + manualAdjustment + other,
  );

  if (endingFromLedger !== endingFromIdentity) {
    throw new Error(
      `Reconciliation identity does not balance: ledger sum gives ${endingFromLedger}, ` +
        `the RP-02 identity gives ${endingFromIdentity}. A transaction type is unmapped.`,
    );
  }

  return {
    beginningBalanceHours: round4(beginningBalanceHours),
    accruedHours: round4(accrued),
    capForfeitedHours: round4(capForfeited),
    usedHours: round4(used),
    systemAdjustmentHours: round4(systemAdjustment),
    manualAdjustmentHours: round4(manualAdjustment),
    otherLedgerMovementHours: round4(other),
    separationForfeitedHours: round4(separationForfeited),
    endingBalanceHours: endingFromIdentity,
  };
}
