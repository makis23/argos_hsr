// apps/server/src/modules/benefits/services/negativeApprovals.ts
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { addDays, driverDateToLocalDate } from './calendar';
import type { ApprovalRecord } from '@argos/types';

/**
 * Persisting the NB-04 request record.
 *
 * `weekPlan.ts` decides that a transaction needs approval and writes it at
 * `approval_state = 'pending'`; this is what turns that into a decidable
 * request. Without it a pending row has nothing to approve against, which is
 * the state seventeen rows are in today.
 *
 * THE TRANSACTION IDS ARE READ BACK RATHER THAN INFERRED. `writeTransactions`
 * does a bulk INSERT and returns `affectedRows`; MySQL's `insertId` is the
 * first id and the rest are sequential only under the default
 * `innodb_autoinc_lock_mode`, which is a server setting rather than a
 * guarantee. `uq_bna_txn` then makes a duplicate record impossible.
 */

type Row = Record<string, unknown>;


/** Pure: pending rows plus the projected balance into the records to insert. */
export function approvalRecordsFor(
  pendingRows: Row[],
  projectedBalanceHours: number,
): ApprovalRecord[] {
  return pendingRows.map((row) => ({
    ledgerTxnId: Number(row.id),
    profileId: Number(row.profile_id),
    categoryId: Number(row.category_id),
    weekStartDate: String(driverDateToLocalDate(row.week_start_date)),
    // Signed in the ledger, read as a magnitude in a request.
    requestedHours: Math.abs(Number(row.hours)),
    projectedBalanceHours,
  }));
}

/**
 * Create the request records for a week that has just posted.
 *
 * Takes the caller's connection: the record and the transaction it describes
 * must commit together, exactly as `ledgerWrites.ts` does.
 */
export async function writeApprovalRecords(
  connection: PoolConnection,
  profileId: number,
  weekStartDate: string,
): Promise<number> {
  const [pending] = await connection.execute<RowDataPacket[]>(
    // The outer table MUST be aliased. `benefit_negative_approval` has its own
    // `id`, so an unqualified `id` inside the subquery resolves to `a.id` and
    // the predicate silently becomes `a.ledger_txn_id = a.id` — almost never
    // true, so NOT EXISTS almost always passes, the insert then violates
    // uq_bna_txn, and because this runs inside submitWeek's transaction the
    // whole week submission fails.
    `SELECT b.id, b.profile_id, b.category_id, b.week_start_date, b.hours
       FROM benefit_ledger_transaction b
      WHERE b.profile_id = ? AND b.week_start_date = ? AND b.approval_state = 'pending'
        AND NOT EXISTS (
          SELECT 1 FROM benefit_negative_approval a WHERE a.ledger_txn_id = b.id)`,
    [profileId, weekStartDate],
  );

  if (pending.length === 0) return 0;

  // The projected balance per benefit is the running sum including the pending
  // row, which is what NB-08 shows the member and what the approver decides on.
  //
  // BOUNDED TO THE WEEK BEING DECIDED (its end date), not an all-time sum.
  // Back-dated submission is reachable, and an unbounded sum would silently
  // include transactions from weeks after this one — recording a balance that
  // never existed at the time this request was raised, which is exactly the
  // number the approver is deciding on.
  const records: ApprovalRecord[] = [];
  for (const row of pending) {
    const weekStartDate = String(driverDateToLocalDate(row.week_start_date));
    const weekEndDate = addDays(weekStartDate, 6);
    const [balance] = await connection.execute<RowDataPacket[]>(
      `SELECT COALESCE(SUM(hours), 0) AS projected
         FROM benefit_ledger_transaction
        WHERE profile_id = ? AND category_id = ? AND effective_date <= ?`,
      [Number(row.profile_id), Number(row.category_id), weekEndDate],
    );
    records.push(...approvalRecordsFor([row], Number(balance[0]?.projected ?? 0)));
  }

  const [result] = await connection.query<ResultSetHeader>(
    `INSERT INTO benefit_negative_approval
       (ledger_txn_id, profile_id, category_id, week_start_date,
        requested_hours, projected_balance_hours, decision)
     VALUES ?`,
    [
      records.map((r) => [
        r.ledgerTxnId,
        r.profileId,
        r.categoryId,
        r.weekStartDate,
        r.requestedHours,
        r.projectedBalanceHours,
        'pending',
      ]),
    ],
  );

  return result.affectedRows;
}
