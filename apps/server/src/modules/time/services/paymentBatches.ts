// apps/server/src/modules/time/services/paymentBatches.ts
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { LocalDate, PaymentBatchInput } from '@argos/types';
import { argosPool } from '../../../config/database';
import { parseLocalDateParam } from '../parseLocalDateParam';
import { writeAuditEvent } from './auditWriter';
import { weekEndFor, weekStartFor } from './weeks';
import { ConflictError, ValidationError } from './writeErrors';
import { rollbackAndRethrow } from './transactions';

/**
 * Create a payment-lock batch over a pay period (§5.5, AC-13, §13 decision 16).
 *
 * LOCK ORDER: the module's fixed order is `time_entity_config` ->
 * `timesheet_week` -> `time_profile_rate` -> `time_entry`
 * (`entryWrites.ts`'s `resolveEntryPlan`), which `weekWrites.ts` extends no
 * further because it never reaches `payment_batch`. THIS function is the one
 * that adds the next link: `timesheet_week` -> `payment_batch` ->
 * `payment_batch_week`. Phase 2's review found three separate inversions of
 * the module's lock order, each a real deadlock cycle against a concurrent
 * entry write, so the five steps below run in exactly this sequence and
 * nowhere else decides that order:
 *
 * 1. Select the qualifying weeks `FOR UPDATE OF tw` (`timesheet_week`, joined
 *    to `time_profile` only to read `is_paid_hourly`, never locked). This is
 *    what stops a member submitting an edit into a week between this read and
 *    the lock — `touchWeek` would otherwise flip a `'submitted'` row to
 *    `'resubmission_required'` concurrently with this batch treating it as
 *    still qualifying. It is also this function's FIRST read, and therefore
 *    the read that fixes this transaction's REPEATABLE READ view — see this
 *    step's own comment for why that ordering is what makes the later plain
 *    cost aggregate safe.
 * 2. `INSERT INTO payment_batch`.
 * 3. One `INSERT INTO payment_batch_week` per qualifying PAID-HOURLY week, freezing
 *    `submission_version_at_lock` from the ROW READ IN STEP 1 — never a
 *    re-read, because the version stamped here must be the version this
 *    transaction actually locked and paid against.
 * 4. `UPDATE timesheet_week` to `'payment_locked'` for exactly the ids locked
 *    in step 1 — enumerated, not a broader status predicate, so a week that
 *    slipped out of scope for any reason cannot be locked by accident.
 * 5. One `week.lock` audit event per week, carrying the batch id and the
 *    frozen version.
 *
 * SALARIED WEEKS ARE LOCK-ONLY. Every submitted week in the period is locked
 * (steps 4 and 5), so nobody's figures can change after payroll runs, but only
 * paid-hourly weeks get a `payment_batch_week` row (step 3). That table is
 * "what this batch paid" — payment prep, the batch list and the QBO bills all
 * read it — and a salaried week's rate-based cost was never paid out by it.
 *
 * Nothing here takes a `time_entity_config` or `time_profile_rate` lock, so
 * this cannot invert the first half of the module-wide order; it only
 * extends the chain at the end `weekWrites.ts` already stops at.
 */
export async function createPaymentBatch(
  input: PaymentBatchInput,
  actorUserId: number,
): Promise<{ batchId: number; weeks: number; salariedWeeks: number; hours: number; cost: number }> {
  // parseLocalDateParam is the module's one date validator (see its doc
  // comment) — reused here rather than writing a second one.
  const periodStart = parseLocalDateParam(input.periodStart);
  const periodEnd = parseLocalDateParam(input.periodEnd);
  if (periodStart === null) {
    throw new ValidationError(`periodStart is not a valid date: ${String(input.periodStart)}`);
  }
  if (periodEnd === null) {
    throw new ValidationError(`periodEnd is not a valid date: ${String(input.periodEnd)}`);
  }
  if (periodStart > periodEnd) {
    throw new ValidationError('periodStart must not be after periodEnd');
  }

  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    // --- Step 1: select the qualifying weeks FOR UPDATE ----------------------
    // Qualifying means status 'submitted' — never 'open' (no row exists for
    // it) and never 'resubmission_required' (§5.5) — for any profile, whose
    // Monday falls within the period. `is_paid_hourly` decides only whether
    // the week is paid (step 3), not whether it is locked.
    //
    // The paid-hourly flag is folded into this query as a JOIN rather than
    // read separately beforehand. A separate, earlier `SELECT ... FROM
    // time_profile` would be a plain read, and under REPEATABLE READ (mysql2's
    // `beginTransaction` issues a plain `START TRANSACTION`, not `WITH
    // CONSISTENT SNAPSHOT`) a transaction's consistent view is fixed by its
    // FIRST consistent read — not by `FOR UPDATE`, which always reads the
    // latest committed rows regardless of when the transaction began. Making
    // that first read a locking read here, instead of a plain read on
    // `time_profile` before it, is what lets the plain aggregate below share
    // this transaction's view safely — see that query's own comment.
    //
    // `FOR UPDATE OF tw`, not a bare `FOR UPDATE`: the bare form would also
    // lock the joined `time_profile` rows, which are shared across the whole
    // module and are not part of the lock order this function extends — the
    // same reason `timerWrites.ts` writes `FOR UPDATE OF tt` when it joins
    // `clients` and `time_category`.
    //
    // `timesheet_week` has no index on `week_start_date` alone — only
    // `PRIMARY(id)` and `uq_tw_profile_week(profile_id, week_start_date)` — so
    // `FOR UPDATE` over `week_start_date BETWEEN ? AND ?` range-scans
    // `uq_tw_profile_week` per profile and takes next-key and gap locks
    // across each profile's whole period in that index, not just the rows
    // that exist.
    const [weekRows] = await connection.execute<RowDataPacket[]>(
      `SELECT tw.id, tw.profile_id,
              DATE_FORMAT(tw.week_start_date, '%Y-%m-%d') AS week_start_date,
              tw.submission_version, tp.is_paid_hourly
         FROM timesheet_week tw
         JOIN time_profile tp ON tp.id = tw.profile_id
        WHERE tw.status = 'submitted'
          AND tw.week_start_date BETWEEN ? AND ?
          FOR UPDATE OF tw`,
      [periodStart, periodEnd],
    );

    const lockedWeeks = weekRows.map((row) => ({
      id: Number(row.id),
      profileId: Number(row.profile_id),
      weekStartDate: String(row.week_start_date) as LocalDate,
      submissionVersion: Number(row.submission_version),
      isPaidHourly: Boolean(row.is_paid_hourly),
    }));
    const paidWeeks = lockedWeeks.filter((week) => week.isPaidHourly);

    // A period with no submitted weeks must not create an empty batch: a
    // `payment_batch` row that locked nothing would be a confusing artifact
    // for whoever audits it later. A `ConflictError` names the reason instead,
    // the same way every other well-formed-but-nothing-to-do write in this
    // module refuses (e.g. `clearBillabilityOverride` on an entry with no
    // override). A period with only salaried weeks DOES create a batch: it
    // pays nothing, but it is what locked those weeks, and their `week.lock`
    // events name it.
    if (lockedWeeks.length === 0) {
      throw new ConflictError(
        `no submitted weeks fall between ${periodStart} and ${periodEnd}`,
      );
    }

    // --- Hours and cost, from the entry snapshots ----------------------------
    // SUM(minutes) and SUM(minutes * cost_rate_snapshot) / 60 — never from
    // `time_profile_rate` or a current profile (AC-13): promoting someone must
    // not restate what an earlier week cost. This is the SAME expression
    // `listOutstandingWeeks` (weekReads.ts) uses for `laborCost`, so the figure
    // Saira saw on the dashboard is the figure that gets locked. Rounded once
    // at the end in JS, not per entry — see `entryRowMappers.ts`'s `money`
    // helper for why.
    //
    // This is a PLAIN read — no `FOR UPDATE`, no `FOR SHARE` — and that is
    // safe only because of an invariant this module already holds everywhere
    // else: every entry write path takes `readWeekStatus`'s `FOR UPDATE` lock
    // on `timesheet_week` before it ever touches `time_entry` — `createEntry`,
    // `updateEntry` and `deleteEntry` via `touchWeek`, both billability-override
    // functions via `assertWeekAcceptsOverride`, and `stopTimer` directly. Step
    // 1 above already holds that same lock, on every week this aggregate can
    // possibly read, for the rest of this transaction. So no entry write for
    // any of these weeks can commit while this transaction is open, and this
    // read's plain (REPEATABLE READ) view of `time_entry` cannot disagree with
    // the version just locked in step 1. If a future entry-writing path is ever
    // added that does not take the week lock first, this stops being true and
    // this read needs revisiting.
    //
    // Paid-hourly profiles only, and skipped when there are none: an empty
    // array would expand to `IN ()`, which is a syntax error.
    const paidProfileIds = [...new Set(paidWeeks.map((week) => week.profileId))];
    const entryRangeStart = weekStartFor(periodStart);
    const entryRangeEnd = weekEndFor(periodEnd);

    let hoursRows: RowDataPacket[] = [];
    if (paidProfileIds.length > 0) {
      [hoursRows] = await connection.query<RowDataPacket[]>(
        `SELECT te.profile_id AS profile_id,
                DATE_FORMAT(
                  DATE_SUB(te.local_work_date, INTERVAL WEEKDAY(te.local_work_date) DAY),
                  '%Y-%m-%d'
                ) AS week_start,
                SUM(te.minutes) AS total_minutes,
                SUM(te.minutes * te.cost_rate_snapshot) / 60 AS raw_labor_cost
           FROM time_entry te
          WHERE te.profile_id IN (?) AND te.local_work_date BETWEEN ? AND ?
          GROUP BY te.profile_id, week_start`,
        [paidProfileIds, entryRangeStart, entryRangeEnd],
      );
    }

    const key = (profileId: number, weekStart: LocalDate): string => `${profileId}|${weekStart}`;
    const hoursByKey = new Map<string, { totalMinutes: number; laborCost: number }>();
    for (const row of hoursRows) {
      hoursByKey.set(key(Number(row.profile_id), String(row.week_start) as LocalDate), {
        totalMinutes: Number(row.total_minutes),
        // DECIMAL arithmetic in SQL still comes back as a string over the
        // driver — converted deliberately, not relied on to coerce. Rounded
        // once here, at the end, matching listOutstandingWeeks.
        laborCost: Math.round(Number(row.raw_labor_cost) * 100) / 100,
      });
    }

    // --- Step 2: INSERT INTO payment_batch -----------------------------------
    const [batchResult] = await connection.execute<ResultSetHeader>(
      `INSERT INTO payment_batch (generated_by, generated_at_utc, period_start, period_end)
       VALUES (?, UTC_TIMESTAMP(), ?, ?)`,
      [actorUserId, periodStart, periodEnd],
    );
    const batchId = batchResult.insertId;

    // --- Step 3: one payment_batch_week row per paid-hourly week -------------
    // `submission_version_at_lock` comes from the row read in step 1, never a
    // re-read: the version frozen here must be the version this transaction
    // actually locked. Salaried weeks get no row — see this function's doc
    // comment.
    let totalHours = 0;
    let totalCost = 0;
    for (const week of paidWeeks) {
      // A submitted week with no matching aggregate row (no time_entry rows at
      // all) locks at hours = 0, cost_amount = 0, silently. That is
      // deliberate: a member submitting an empty week has submitted an empty
      // week, and there is nothing here that should refuse or flag it.
      const hours = hoursByKey.get(key(week.profileId, week.weekStartDate))
        ?? { totalMinutes: 0, laborCost: 0 };
      const hoursDecimal = Math.round((hours.totalMinutes / 60) * 100) / 100;

      await connection.execute(
        `INSERT INTO payment_batch_week
             (batch_id, timesheet_week_id, submission_version_at_lock, hours, cost_amount)
           VALUES (?, ?, ?, ?, ?)`,
        [batchId, week.id, week.submissionVersion, hoursDecimal, hours.laborCost],
      );

      totalHours += hoursDecimal;
      totalCost += hours.laborCost;
    }

    // --- Step 4: lock exactly the weeks selected in step 1 -------------------
    // Enumerated ids, not a broader predicate — this UPDATE must touch exactly
    // the rows this transaction locked and froze above, nothing more.
    const weekIds = lockedWeeks.map((week) => week.id);
    const placeholders = weekIds.map(() => '?').join(', ');
    await connection.execute(
      `UPDATE timesheet_week
          SET status = 'payment_locked', payment_locked_at = UTC_TIMESTAMP(), payment_locked_by = ?
        WHERE id IN (${placeholders})`,
      [actorUserId, ...weekIds],
    );

    // --- Step 5: one week.lock audit event per week --------------------------
    for (const week of lockedWeeks) {
      await writeAuditEvent(connection, {
        actorUserId,
        action: 'week.lock',
        recordType: 'timesheet_week',
        recordId: week.id,
        priorValue: { status: 'submitted', submissionVersion: week.submissionVersion },
        newValue: {
          status: 'payment_locked',
          submissionVersion: week.submissionVersion,
          batchId,
        },
        // No reason: locking is a system consequence of running payment prep
        // over a period, not a human judgment about this particular week —
        // the same distinction `touchWeek`'s own `week.resubmit` event draws.
        // `billability.override` and `week.reopen` populate this column
        // because a PERSON chose something about that specific record; nobody
        // chose to lock THIS week over any other one qualifying week in the
        // batch.
        reason: null,
      });
    }

    await connection.commit();

    return {
      batchId,
      weeks: lockedWeeks.length,
      salariedWeeks: lockedWeeks.length - paidWeeks.length,
      hours: Math.round(totalHours * 100) / 100,
      cost: Math.round(totalCost * 100) / 100,
    };
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}
