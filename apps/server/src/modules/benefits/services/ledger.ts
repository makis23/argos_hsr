// apps/server/src/modules/benefits/services/ledger.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { BenefitCode, LocalDate, BenefitBalances } from '@argos/types';

/**
 * Reading balances back out of the ledger (LG-05, LG-06, RP-04, RP-05).
 *
 * BALANCES ARE ALWAYS A SUM OVER TRANSACTIONS. LG-05 permits a cached current
 * balance for performance but is explicit that it must stay reproducible from
 * the ledger and must never become an independent source of truth — so there
 * is no cache here, and anything that wants one has to rebuild it from this.
 *
 * The confirmed and projected split is MV-02 and NB-08: a pending
 * negative-balance transaction moves the projected balance but not the
 * confirmed one, and the team member sees both.
 */


/**
 * Balances per benefit type, optionally as at a historical date.
 *
 * `asOf` filters on effective_date, which the writer sets to the week end —
 * so an as-of balance means "after the last week that ended on or before this
 * date". RP-05 requires that a historical figure use the transactions
 * effective then and never today's, which is what makes AS-34 reproducible.
 *
 * DECLINED ROWS ARE INCLUDED, DELIBERATELY. A declined request is reversed
 * rather than deleted (NB-12): the original keeps its signed value and a
 * `reversal` row cancels it. Excluding the original as well would remove the
 * usage twice and a declined forty-hour request would RAISE the balance by
 * forty. LG-05 makes a balance a sum over transactions and LG-06 wants an
 * identical replay; a sum with a hidden "except these rows" rule is neither.
 */
export async function readBalances(
  connection: PoolConnection,
  profileId: number,
  asOf?: LocalDate,
): Promise<BenefitBalances> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT tc.code,
            SUM(CASE WHEN blt.approval_state <> 'pending' THEN blt.hours ELSE 0 END) AS confirmed,
            SUM(blt.hours) AS projected
       FROM benefit_ledger_transaction blt
       JOIN time_category tc ON tc.id = blt.category_id
      WHERE blt.profile_id = ?
        AND (? IS NULL OR blt.effective_date <= ?)
      GROUP BY tc.code`,
    [profileId, asOf ?? null, asOf ?? null],
  );

  const confirmed: Record<string, number> = {};
  const projected: Record<string, number> = {};

  for (const row of rows) {
    // DECIMAL arrives as a string, and SUM of DECIMAL is a string too. Left
    // uncoerced these would concatenate rather than add downstream.
    confirmed[row.code as string] = Number(row.confirmed);
    projected[row.code as string] = Number(row.projected);
  }

  return { confirmed, projected };
}

/**
 * Every transaction for one team member and week, in replay order.
 *
 * LG-06 requires that a historical balance replays identically including the
 * order of transactions within a week, which is what the intra-week sequence
 * is for — so this is the order the individual view's ledger (MV-04) and any
 * reconciliation both read in.
 */
export async function readWeekTransactions(
  connection: PoolConnection,
  profileId: number,
  weekStartDate: LocalDate,
  code?: BenefitCode,
): Promise<RowDataPacket[]> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT blt.*, tc.code
       FROM benefit_ledger_transaction blt
       JOIN time_category tc ON tc.id = blt.category_id
      WHERE blt.profile_id = ?
        AND blt.week_start_date = ?
        AND (? IS NULL OR tc.code = ?)
      ORDER BY tc.code, blt.intra_week_sequence`,
    [profileId, weekStartDate, code ?? null, code ?? null],
  );

  return rows;
}
