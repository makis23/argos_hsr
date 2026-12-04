// apps/server/src/modules/benefits/services/balancesRepo.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { BenefitBalanceRow, BenefitLedgerRow, BenefitRosterLedgerRow } from '@argos/types';
import { argosPool } from '../../../config/database';
import { toBalanceRow, toLedgerRow, toRosterLedgerRow } from './balancesMappers';

/**
 * The whole roster's balances, for the admin view (LG-05, EL-17, CP-07).
 *
 * Deliberately NOT `readBalances` in a loop. That function is per-profile by
 * design and is what the individual view will read; a roster-wide figure is a
 * different query shape, and twenty-nine round trips against a pool with a
 * connection limit of five is the wrong way to get it.
 *
 * Driven from profiles CROSS JOIN benefit types rather than from the ledger,
 * so a member who has never accrued a benefit still gets a row saying so.
 * Absence and zero are different findings when you are verifying a migration,
 * and a missing row would read as neither.
 *
 * DECLINED ROWS ARE INCLUDED, DELIBERATELY. A declined negative-balance
 * request is reversed rather than deleted (NB-12): the original keeps its
 * signed value and a `reversal` row cancels it, so the pair nets to zero.
 * Excluding the original as well would remove the usage TWICE, and a declined
 * forty-hour request would show as raising the balance by forty.
 *
 * This must stay in step with `readBalances` in `ledger.ts`, which drops the
 * same filter. The two are the module's two balance readers, and a member
 * seeing one figure here and another on their own view is the failure this
 * note exists to prevent.
 */
export async function readRosterBalances(
  includeInactive: boolean = false,
): Promise<BenefitBalanceRow[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT p.id                AS profile_id,
              p.display_name      AS display_name,
              tc.code             AS code,

              SUM(CASE WHEN b.txn_type = 'opening_balance' THEN b.hours ELSE 0 END) AS opening,
              SUM(CASE WHEN b.txn_type = 'accrual'         THEN b.hours ELSE 0 END) AS accrued,
              SUM(CASE WHEN b.txn_type IN ('usage','substituted_usage')
                       THEN b.hours ELSE 0 END)                                     AS used,
              SUM(CASE WHEN b.txn_type IN ('system_adjustment','manual_adjustment')
                       THEN b.hours ELSE 0 END)                                     AS adjustments,

              -- MV-02 and NB-08: a usage row awaiting a negative-balance
              -- decision moves projected but not confirmed, so the two
              -- disagreeing is exactly where the pending approvals are.
              SUM(CASE WHEN b.approval_state <> 'pending' THEN b.hours ELSE 0 END)  AS confirmed,
              SUM(b.hours)                                                          AS projected,
              SUM(COALESCE(b.cap_forfeited_hours, 0))                               AS forfeited,

              (SELECT a.applied_accrual_rate
                 FROM benefit_ledger_transaction a
                WHERE a.profile_id = p.id AND a.category_id = tc.id
                  AND a.txn_type = 'accrual'
                ORDER BY a.week_start_date DESC LIMIT 1)                            AS applied_rate,
              (SELECT a.standard_accrual_rate
                 FROM benefit_ledger_transaction a
                WHERE a.profile_id = p.id AND a.category_id = tc.id
                  AND a.txn_type = 'accrual'
                ORDER BY a.week_start_date DESC LIMIT 1)                            AS standard_rate,

              -- EL-17: every consumer reads the stored tier rather than
              -- recomputing, so the figure here is the one the engine decided on.
              (SELECT t.tenure_months FROM benefit_weekly_tier t
                WHERE t.profile_id = p.id
                ORDER BY t.week_start_date DESC LIMIT 1)                            AS tenure_months,
              (SELECT t.hours_band FROM benefit_weekly_tier t
                WHERE t.profile_id = p.id
                ORDER BY t.week_start_date DESC LIMIT 1)                            AS hours_band,
              (SELECT t.trailing_avg_rounded FROM benefit_weekly_tier t
                WHERE t.profile_id = p.id
                ORDER BY t.week_start_date DESC LIMIT 1)                            AS trailing_average,
              (SELECT t.week_start_date FROM benefit_weekly_tier t
                WHERE t.profile_id = p.id
                ORDER BY t.week_start_date DESC LIMIT 1)                            AS latest_week

         FROM time_profile p
         CROSS JOIN time_category tc
         LEFT JOIN benefit_ledger_transaction b
                ON b.profile_id = p.id
               AND b.category_id = tc.id
        -- Active only unless the caller asks otherwise. The screen never
        -- does; the export offers it, because a departed member's balance is
        -- exactly what a final-pay question is about. Parameterised rather
        -- than concatenated so the two shapes stay one prepared statement.
        WHERE (? OR p.is_active = 1)
          AND tc.category_type = 'leave'
          -- HD-01: holidays have no ledger and no balance.
          AND tc.code <> 'paid_holiday'
        GROUP BY p.id, p.display_name, tc.id, tc.code, tc.display_order
        ORDER BY p.display_name, tc.display_order`,
      [includeInactive ? 1 : 0],
    );

    return rows.map(toBalanceRow);
  } finally {
    connection.release();
  }
}

/**
 * One team member's whole ledger, newest week first (LG-06).
 *
 * The drill-down behind a roster row. Ordered by week and then intra-week
 * sequence so the replay order LG-06 requires is what an admin reads, just
 * presented newest-first because a verification question is almost always
 * about the recent end.
 */
export async function readProfileLedger(profileId: number): Promise<BenefitLedgerRow[]> {
  const connection = await argosPool.getConnection();
  try {
    return await readProfileLedgerOnConnection(connection, profileId);
  } finally {
    connection.release();
  }
}

/**
 * The same read on a caller's connection, for MV-04.
 *
 * A pure extraction, the way `reopenWeekOnConnection` was extracted for NB-12
 * (Technical Design §3.4): `readProfileLedger` keeps its signature and every
 * existing caller is untouched. The individual view composes several reads
 * behind one request and must not take a second connection to do it — the
 * pool's limit is five, and a handler that grabs two is how a small pool
 * deadlocks under ordinary load.
 */
export async function readProfileLedgerOnConnection(
  connection: PoolConnection,
  profileId: number,
): Promise<BenefitLedgerRow[]> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT b.id, tc.code, b.txn_type, b.effective_date, b.week_start_date,
            b.intra_week_sequence, b.hours, b.approval_state,
            b.gross_accrual_hours, b.cap_forfeited_hours,
            b.applied_accrual_rate, b.adjustment_reason
       FROM benefit_ledger_transaction b
       JOIN time_category tc ON tc.id = b.category_id
      WHERE b.profile_id = ?
      ORDER BY b.week_start_date DESC, b.intra_week_sequence DESC`,
    [profileId],
  );

  return rows.map(toLedgerRow);
}

/**
 * Every transaction for every team member, for the roster export (LG-06).
 *
 * The same columns `readProfileLedgerOnConnection` selects, joined to
 * `time_profile` so each row names its owner, and without the profile filter.
 * Not that function in a loop, for the reason `readRosterBalances` gives: the
 * pool's connection limit is five, and a per-profile round trip across the
 * roster is the wrong shape for a whole-file read.
 *
 * ORDERED OLDEST WEEK FIRST, unlike the drill-down. The panel leads with the
 * recent end because a verification question is usually about it; a file is
 * read from the top and rebuilt by replaying it, and LG-06's replay order is
 * week then intra-week sequence.
 */
export async function readRosterLedger(
  includeInactive: boolean = false,
): Promise<BenefitRosterLedgerRow[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT b.id, p.id AS profile_id, p.display_name, tc.code,
              b.txn_type, b.effective_date, b.week_start_date,
              b.intra_week_sequence, b.hours, b.approval_state,
              b.gross_accrual_hours, b.cap_forfeited_hours,
              b.applied_accrual_rate, b.adjustment_reason
         FROM benefit_ledger_transaction b
         JOIN time_profile p ON p.id = b.profile_id
         JOIN time_category tc ON tc.id = b.category_id
        WHERE (? OR p.is_active = 1)
        ORDER BY p.display_name, b.week_start_date, b.intra_week_sequence`,
      [includeInactive ? 1 : 0],
    );

    return rows.map(toRosterLedgerRow);
  } finally {
    connection.release();
  }
}
