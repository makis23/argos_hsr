// apps/server/src/modules/benefits/services/negativeApprovalsRepo.ts
import type { RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import type { BenefitDeclinedNotice, BenefitPendingApproval } from '@argos/types';
import { argosPool } from '../../../config/database';
import { toPendingApproval } from './negativeApprovalMappers';
import { buildReversal } from './reversal';
import { driverDateToLocalDate } from './calendar';
import { MAX_AUDIT_REASON_LENGTH } from '../../time/services/audit';
import { reopenWeekOnConnection } from '../../time/services/weekWrites';
import { resolveOwnProfile } from '../../time/services/profiles';

const REOPEN_REASON_PREFIX = 'Negative-balance request declined: ';

/**
 * Thrown when an approval is no longer 'pending' by the time its FOR UPDATE
 * row lands (F6). A real race between two admins deciding the same request —
 * the controller reports it as 409 Conflict rather than 500, and needs a way
 * to tell it apart from every other failure.
 */
export class AlreadyDecidedError extends Error {}

/**
 * Undecided negative-balance requests, oldest week first (NB-06).
 *
 * `idx_bna_open (decision, week_start_date)` exists for exactly this read.
 * Oldest first because an undecided request is a balance nobody can trust,
 * and the oldest one has been untrustworthy longest.
 *
 * EVERY CONTEXT FIGURE IS FETCHED HERE RATHER THAN PER ROW. `projected_balance_hours`
 * is the balance as it stood at the end of the request's week — right for the
 * audit record and wrong for the decision, since the backfilled requests were
 * up to eight months old before anyone opened them. The correlated subqueries
 * below add what an approver actually needs: the balance now, the member's
 * other undecided requests, the pace the balance recovers at, and the leave
 * dates behind the request.
 *
 * Correlated subqueries are affordable because this list is small by nature —
 * a queue that grows large is a process failure, not a scaling problem. One
 * round trip matters more: an authenticated request carries a fixed
 * middleware cost, so a per-row context endpoint would pay it per request.
 */
export async function readPendingApprovals(): Promise<BenefitPendingApproval[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT a.id, a.profile_id, p.display_name, tc.code,
              a.week_start_date, b.effective_date,
              a.requested_hours, a.projected_balance_hours,

              -- The balance TODAY. Decided rows only, then everything —
              -- the same split readBalances makes, so the queue and the
              -- member's own view cannot disagree (MV-02, NB-08).
              (SELECT COALESCE(SUM(CASE WHEN y.approval_state <> 'pending'
                                        THEN y.hours ELSE 0 END), 0)
                 FROM benefit_ledger_transaction y
                WHERE y.profile_id = a.profile_id
                  AND y.category_id = a.category_id)              AS current_confirmed,
              (SELECT COALESCE(SUM(y.hours), 0)
                 FROM benefit_ledger_transaction y
                WHERE y.profile_id = a.profile_id
                  AND y.category_id = a.category_id)              AS current_projected,

              -- Other undecided requests for the same member and benefit.
              (SELECT COUNT(*)
                 FROM benefit_negative_approval o
                WHERE o.profile_id = a.profile_id
                  AND o.category_id = a.category_id
                  AND o.decision = 'pending'
                  AND o.id <> a.id)                               AS other_pending_count,
              (SELECT COALESCE(SUM(o.requested_hours), 0)
                 FROM benefit_negative_approval o
                WHERE o.profile_id = a.profile_id
                  AND o.category_id = a.category_id
                  AND o.decision = 'pending'
                  AND o.id <> a.id)                               AS other_pending_hours,

              -- How fast it recovers: the applied rate, and the stored tier
              -- average EL-17 makes every consumer read rather than recompute.
              (SELECT x.applied_accrual_rate
                 FROM benefit_ledger_transaction x
                WHERE x.profile_id = a.profile_id
                  AND x.category_id = a.category_id
                  AND x.txn_type = 'accrual'
                ORDER BY x.week_start_date DESC LIMIT 1)          AS applied_rate,
              (SELECT t.trailing_avg_rounded
                 FROM benefit_weekly_tier t
                WHERE t.profile_id = a.profile_id
                ORDER BY t.week_start_date DESC LIMIT 1)          AS trailing_average,

              -- The leave dates behind the request. RECONSTRUCTED by member,
              -- benefit and week, because source_time_entry_id is null on
              -- every ledger row — nothing has ever populated it. Right in
              -- the ordinary case, but an inference rather than the link, and
              -- the UI says so.
              -- DATE_FORMAT, not the raw column: the driver returns DATE as a
              -- JS Date, and GROUP_CONCAT would stringify it as "Mon Jul 20".
              (SELECT GROUP_CONCAT(DISTINCT DATE_FORMAT(te.local_work_date, '%Y-%m-%d')
                                   ORDER BY te.local_work_date)
                 FROM time_entry te
                WHERE te.profile_id = a.profile_id
                  AND te.category_id = a.category_id
                  AND te.local_work_date BETWEEN a.week_start_date
                                             AND a.week_start_date + INTERVAL 6 DAY)
                                                                  AS entry_dates
         FROM benefit_negative_approval a
         JOIN time_profile p ON p.id = a.profile_id
         JOIN time_category tc ON tc.id = a.category_id
         JOIN benefit_ledger_transaction b ON b.id = a.ledger_txn_id
        WHERE a.decision = 'pending'
        ORDER BY a.week_start_date, p.display_name`,
    );

    return rows.map(toPendingApproval);
  } finally {
    connection.release();
  }
}

/**
 * Approve a request (NB-06, NB-07, NB-09).
 *
 * No ledger row is written. `readBalances` sums `approval_state <> 'pending'`
 * into the confirmed balance, so flipping the state is what moves the amount
 * from projected into confirmed — and NB-09's "the confirmed balance may be
 * negative" is then simply what the sum produces.
 *
 * ENQUEUES A CASCADE, UNLIKE DECLINE. `readOpeningBalances` (weekInputs.ts)
 * excludes `pending` rows from every later week's opening balance on purpose
 * (MV-02, NB-08: headroom must not move while a request is undecided).
 * Flipping this row to 'approved' means that exclusion no longer applies, so
 * every week after this one that already posted was planned against an
 * opening balance that omitted this amount — the cap/headroom inputs (AC-04,
 * CP-02) for those weeks are now stale and nothing else corrects them. Decline
 * does not have this problem: the original and its reversal net to zero in
 * the same week, so no later week's opening balance changes.
 */
export async function approveRequest(
  approvalId: number,
  reason: string,
  actorUserId: number,
): Promise<void> {
  const trimmed = reason.trim();
  if (trimmed === '') throw new Error('An approval requires a reason (NB-07)');

  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT id, ledger_txn_id, decision, profile_id, week_start_date
         FROM benefit_negative_approval
        WHERE id = ? FOR UPDATE`,
      [approvalId],
    );
    const row = rows[0];
    if (!row) throw new Error(`No approval with id ${approvalId}`);
    if (String(row.decision) !== 'pending') {
      throw new AlreadyDecidedError(`Approval ${approvalId} is already ${String(row.decision)}`);
    }

    await connection.execute(
      `UPDATE benefit_negative_approval
          SET decision = 'approved', decision_reason = ?, decided_by = ?,
              decided_at = UTC_TIMESTAMP()
        WHERE id = ?`,
      [trimmed, actorUserId, approvalId],
    );

    await connection.execute(
      `UPDATE benefit_ledger_transaction SET approval_state = 'approved' WHERE id = ?`,
      [Number(row.ledger_txn_id)],
    );

    const weekStartDate = driverDateToLocalDate(row.week_start_date);
    await connection.execute(
      `INSERT IGNORE INTO benefit_cascade_queue
         (profile_id, week_start_date, trigger_week_start, trigger_reason)
       VALUES (?, ?, ?, 'manual')`,
      [Number(row.profile_id), weekStartDate, weekStartDate],
    );

    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

/**
 * Decline a request (NB-12).
 *
 * Reverses rather than deletes: the original keeps its signed value, a
 * `reversal` row cancels it, and the two net to zero. That is why
 * `readBalances` no longer excludes declined rows — excluding the original as
 * well would remove the usage twice.
 *
 * The week reopen runs on THIS connection through `reopenWeekOnConnection`.
 * Calling the wrapper would acquire a second connection inside this open
 * transaction, which is the permanent-hang mode against a ten-connection pool.
 *
 * LOCK ORDER: this function's `FOR UPDATE` join takes
 * `benefit_negative_approval` -> `benefit_ledger_transaction` -> `timesheet_week`,
 * which is the reverse of `weekWrites.ts`'s fixed `timesheet_week -> ... ->
 * benefit_*` order — `submitWeek` locks `timesheet_week` first. A decline
 * racing a submit for the same profile and week can therefore deadlock. That
 * is tolerated rather than fixed: InnoDB detects the cycle and rolls one side
 * back cleanly (unlike acquiring a second pool connection inside an open
 * transaction, which wedges permanently), and the caller of the losing side
 * simply sees an ordinary error.
 */
export async function declineRequest(
  approvalId: number,
  reason: string,
  actorUserId: number,
): Promise<void> {
  const trimmed = reason.trim();
  if (trimmed === '') throw new Error('A decline requires a reason (NB-12)');

  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT a.id, a.decision, a.profile_id, a.category_id, a.week_start_date,
              b.id AS txn_id, b.hours, b.effective_date,
              w.id AS timesheet_week_id
         FROM benefit_negative_approval a
         JOIN benefit_ledger_transaction b ON b.id = a.ledger_txn_id
         LEFT JOIN timesheet_week w
                ON w.profile_id = a.profile_id AND w.week_start_date = a.week_start_date
        WHERE a.id = ? FOR UPDATE`,
      [approvalId],
    );
    const row = rows[0];
    if (!row) throw new Error(`No approval with id ${approvalId}`);
    if (String(row.decision) !== 'pending') {
      throw new AlreadyDecidedError(`Approval ${approvalId} is already ${String(row.decision)}`);
    }

    const weekStartDate = String(driverDateToLocalDate(row.week_start_date));

    // Reversals get a reserved band starting at 900. cascadeRunner.ts's
    // nextCorrectionSequences scopes its own MAX to txn_type =
    // 'system_adjustment', so it cannot see this row — without a disjoint
    // band a reversal could land on the slot the next cascade run computes
    // and then fail uq_blt_sequence on every later run.
    const [seq] = await connection.execute<RowDataPacket[]>(
      `SELECT GREATEST(COALESCE(MAX(intra_week_sequence), 0), 899) + 1 AS next
         FROM benefit_ledger_transaction
        WHERE profile_id = ? AND category_id = ? AND week_start_date = ?`,
      [Number(row.profile_id), Number(row.category_id), weekStartDate],
    );

    const reversal = buildReversal(
      {
        originalTxnId: Number(row.txn_id),
        profileId: Number(row.profile_id),
        categoryId: Number(row.category_id),
        hours: Number(row.hours),
        effectiveDate: String(driverDateToLocalDate(row.effective_date)),
        weekStartDate,
        reason: trimmed,
        actorUserId,
        postedAtUtc: new Date().toISOString().slice(0, 19).replace('T', ' '),
      },
      Number(seq[0]?.next ?? 900),
    );

    const [inserted] = await connection.execute<ResultSetHeader>(
      `INSERT INTO benefit_ledger_transaction
         (profile_id, category_id, txn_type, effective_date, week_start_date,
          intra_week_sequence, hours, reverses_txn_id, adjustment_reason,
          actor_user_id, posted_at)
       VALUES (?, ?, 'reversal', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        reversal.profileId,
        reversal.categoryId,
        reversal.effectiveDate,
        reversal.weekStartDate,
        reversal.intraWeekSequence,
        reversal.hours,
        reversal.reversesTxnId,
        reversal.adjustmentReason,
        reversal.actorUserId,
        reversal.postedAt,
      ],
    );

    await connection.execute(
      `UPDATE benefit_ledger_transaction SET approval_state = 'declined' WHERE id = ?`,
      [Number(row.txn_id)],
    );

    await connection.execute(
      `UPDATE benefit_negative_approval
          SET decision = 'declined', decision_reason = ?, decided_by = ?,
              decided_at = UTC_TIMESTAMP(), reversal_txn_id = ?
        WHERE id = ?`,
      [trimmed, actorUserId, inserted.insertId, approvalId],
    );

    // NB-12: this stamps `reopened_reason` and records an audit event. It does
    // not itself make the entry editable — edits are rejected only when a week
    // is `payment_locked`, and this week is already `submitted`, having just
    // accrued, so the reopen changes nothing about editability here. It only
    // does real work when the week was `payment_locked`. For the common case
    // it is the member-facing notice, not the status, that prompts the member
    // to fix the entry. Absent only if the week row was never created, which
    // the cutover makes unlikely but which must not fail the decline.
    if (row.timesheet_week_id !== null) {
      // `decision_reason` is VARCHAR(500) and accepts a reason up to that
      // length, but the reopen reason carries this prefix too — truncate so
      // the combination cannot exceed `reopenWeekOnConnection`'s own cap and
      // fail the reopen (and roll back the whole decline) on a long-but-valid
      // decision reason.
      const reopenReason = (REOPEN_REASON_PREFIX + trimmed).slice(0, MAX_AUDIT_REASON_LENGTH);
      await reopenWeekOnConnection(
        connection,
        Number(row.timesheet_week_id),
        { reason: reopenReason },
        actorUserId,
      );
    }

    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

/**
 * A member's own declined requests for one week (NB-12).
 *
 * Takes the USER id and resolves the profile itself, so no caller can ask for
 * somebody else's declines by passing a profile id. A team member must see
 * their own decline without holding any admin capability, which is why this
 * route is not capability-gated — so the identity has to come from the session
 * and nowhere else.
 *
 * A user with no profile, or an inactive one, has no notice to show rather
 * than an error: `resolveOwnProfile` throws `ConflictError` for both, and a
 * day view must not break because benefits could not identify the caller.
 */
export async function readDeclinedForWeek(
  userId: number,
  weekStartDate: string,
): Promise<BenefitDeclinedNotice[]> {
  const connection = await argosPool.getConnection();
  try {
    let profileId: number;
    try {
      profileId = (await resolveOwnProfile(connection, userId)).id;
    } catch {
      return [];
    }

    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT tc.code, a.requested_hours, a.week_start_date, a.decision_reason, a.decided_at
         FROM benefit_negative_approval a
         JOIN time_category tc ON tc.id = a.category_id
        WHERE a.profile_id = ? AND a.week_start_date = ? AND a.decision = 'declined'
        ORDER BY a.decided_at DESC`,
      [profileId, weekStartDate],
    );

    return rows.map((row) => ({
      benefitCode: String(row.code) as BenefitDeclinedNotice['benefitCode'],
      hours: Number(row.requested_hours),
      weekStartDate: String(driverDateToLocalDate(row.week_start_date)),
      reason: String(row.decision_reason ?? ''),
      // decided_at is a DATETIME, not a DATE: mysql2 returns it as a JS Date
      // too, but driverDateToLocalDate would truncate it to a calendar day
      // and drop the time. toISOString() is fine here — there is no "local
      // midnight" boundary to cross for a timestamp, only for a DATE column
      // read at local midnight.
      decidedAt: row.decided_at instanceof Date ? row.decided_at.toISOString() : String(row.decided_at ?? ''),
    }));
  } finally {
    connection.release();
  }
}
