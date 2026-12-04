// apps/server/src/modules/time/services/weekWrites.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type {
  ForceSubmitWeekInput, LocalDate, TimeCapabilities, TimesheetWeekStatus,
  WeekReopenInput, WeekView,
} from '@argos/types';
import { argosPool } from '../../../config/database';
import { writeAuditEvent } from './auditWriter';
import { runWeeklyAccrual } from '../../benefits/services/weeklyAccrual';
import { drainIfPending } from '../../benefits/services/cascadeRunner';
import { validateClear } from './entryRules';
import { resolveOwnProfile, readProfileById } from './profiles';
import { readWeek } from './weekReads';
import { readWeekStatus } from './weekStatus';
import { decideForceSubmit, decideWeekTouch } from './weekTouchRules';
import { weekStartFor, weekEndFor } from './weeks';
import { ConflictError, NotFoundError } from './writeErrors';
import { rollbackAndRethrow } from './transactions';
import { stopRunningTimerOnConnection } from './timerWrites';

/**
 * Submit one profile's week (TS-03..TS-07).
 *
 * LOCK ORDER: the module's fixed order is `time_entity_config` ->
 * `timesheet_week` -> `time_profile_rate` -> `time_entry` (see
 * `entryWrites.ts`'s `resolveEntryPlan`). This function locks and writes
 * `timesheet_week`, reads `time_timer`, and then — via `runWeeklyAccrual`
 * below — reads `time_entry` and `time_profile` and writes the `benefit_*`
 * tables. That EXTENDS the order to `... -> time_entry -> benefit_*` rather
 * than inverting it: the benefits work happens strictly after
 * `timesheet_week` is written, and nothing anywhere else in the module
 * reaches a benefit table, so no other path can take those locks first.
 *
 * Submission is the FIRST thing in the module to CREATE a `timesheet_week`
 * row: `'open'` is the absence of one, so there is nothing to update the
 * first time a member submits. The upsert below is what makes a concurrent
 * double-submit safe — `uq_tw_profile_week` is the concurrency control, and
 * `submission_version = submission_version + 1` increments IN SQL rather
 * than in JavaScript, because a read-then-increment-then-write from Node
 * would race: two concurrent submissions could both read the same version
 * and both write version+1, and the unique key does nothing to stop that —
 * it only stops a duplicate INSERT, not a lost UPDATE. Doing the increment
 * in the UPDATE clause itself means MySQL serialises the two writers via the
 * row lock the upsert already takes, so the second one truly sees the
 * first's result.
 *
 * Refuses a payment-locked week via `decideWeekTouch`, the module's single
 * expression of which statuses forbid a write — not by comparing the status
 * string to `'payment_locked'` by hand, so a future status that should also
 * block a submission is covered without this function having to change.
 *
 * Refuses while a timer is running (TS-04): one extra read, before anything
 * is written, so a member is never left having submitted a week whose
 * elapsed timer segment then lands after the fact. This is a PLAIN read at
 * this transaction's own snapshot, so it is best-effort, not a guarantee: it
 * can miss a timer started after the snapshot was taken, or refuse on one
 * already stopped. Both are benign — a member who hits the refusal can just
 * retry — so a locking read was not judged worth taking here.
 */
export async function submitWeek(
  weekStart: LocalDate,
  actorUserId: number,
  capabilities: TimeCapabilities,
): Promise<WeekView> {
  const start = weekStartFor(weekStart);

  const connection = await argosPool.getConnection();
  // Declared outside the try so the post-commit response read below (Fix 1b)
  // can use it without needing anything but `return` inside the try after
  // `connection.commit()`. TypeScript can see every path that reaches past
  // the try/catch/finally without throwing has assigned this, because the
  // catch block always returns.
  let profileId!: number;
  try {
    await connection.beginTransaction();

    const profile = await resolveOwnProfile(connection, actorUserId);
    profileId = profile.id;

    // TS-04: refuse while a timer runs, before anything is written.
    const [timerRows] = await connection.execute<RowDataPacket[]>(
      `SELECT 1 FROM time_timer WHERE profile_id = ?`,
      [profile.id],
    );
    if (timerRows.length > 0) {
      throw new ConflictError(
        'A timer is running for this profile. Stop it before submitting this week.',
      );
    }

    // Reuses the shared verdict rather than comparing to 'payment_locked' by
    // hand — see weekTouchRules.ts's doc comment.
    const priorWeekStatus = await readWeekStatus(connection, profile.id, start);
    if (decideWeekTouch(priorWeekStatus.status) === 'reject') {
      throw new ConflictError(
        `the week of ${start} is locked for payment and cannot be submitted. `
          + 'An admin can reopen it with a reason.',
      );
    }

    // THE ONLY WRITE ON THIS PATH. `ON DUPLICATE KEY UPDATE` with the
    // increment done in SQL — see this function's doc comment for why a
    // read-then-write from JavaScript would race.
    await connection.execute(
      `INSERT INTO timesheet_week
           (profile_id, week_start_date, status, submission_version, submitted_at_utc)
         VALUES (?, ?, 'submitted', 1, UTC_TIMESTAMP())
         ON DUPLICATE KEY UPDATE
           status = 'submitted',
           submission_version = submission_version + 1,
           submitted_at_utc = UTC_TIMESTAMP()`,
      [profile.id, start],
    );

    // Read back on THIS connection/transaction, which sees its own
    // just-written row even before commit. This is the authoritative id and
    // version for the audit event below — the increment happened in SQL, so
    // there is no JS-side value to compute it from.
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT id, submission_version FROM timesheet_week
        WHERE profile_id = ? AND week_start_date = ?`,
      [profile.id, start],
    );
    const row = rows[0];
    if (!row) throw new Error('submitWeek: the upsert produced no row to read back');
    const timesheetWeekId = Number(row.id);
    const submissionVersion = Number(row.submission_version);

    // TS-07: prior submissions survive NOWHERE else — `submission_version`
    // just overwrote the only stored copy of the prior one — so this event
    // must carry enough to reconstruct what was submitted: the version, the
    // week's total minutes, and the exception flags as they stood.
    //
    // Read through `readWeek` rather than re-deriving its rate/entry/exception
    // logic here, passing THIS transaction's own connection (`existing`)
    // rather than letting `readWeek` acquire a second one. `readWeek` reads
    // `timesheet_week` twice and `time_timer`, both of which this claim
    // matters for: run on this connection, the read sees this transaction's
    // own uncommitted upsert above — which is exactly why the audit payload
    // below is correct (it reports the row this transaction just wrote, not
    // whatever was committed before it). Acquiring a second pooled connection
    // here instead — which is what this call used to do — would nest a pool
    // wait inside an open transaction; see `readWeek`'s own doc comment for
    // why that can wedge the whole module. `includeCost` and `canEditOthers`
    // are fixed here rather than taken from `capabilities`, matching
    // `entryWrites.ts`'s audit reads: the trail records what happened
    // regardless of what THIS actor can see, so it must be complete.
    const forAudit = await readWeek(profile.id, start, {
      includeCost: true,
      canEditOthers: true,
      ownUserId: actorUserId,
    }, connection);

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'week.submit',
      recordType: 'timesheet_week',
      recordId: timesheetWeekId,
      priorValue: { status: priorWeekStatus.status },
      newValue: {
        status: 'submitted',
        submissionVersion,
        totalMinutes: forAudit.totalMinutes,
        exceptions: forAudit.exceptions,
      },
      reason: null,
    });

    // AC-01: submission is the authoritative posting event for benefits, and
    // this runs on THIS transaction so the two succeed or fail together. A
    // week that submitted but did not accrue is the failure mode EQ-03 exists
    // to catch, and it should not be reachable.
    //
    // Deliberately NOT wrapped in its own try/catch. A benefits failure is a
    // real failure of the submission: the alternative is a member who believes
    // they submitted while their balance quietly did not move, which is the
    // class of silent divergence this module was built to end.
    //
    // Resubmission does not re-post. `runWeeklyAccrual` sees the week already
    // has transactions and queues it for the CO-16 correction cascade instead,
    // because CO-05 wants a correction to arrive as a System Adjustment and
    // `uq_blt_accrual` would refuse a second accrual anyway.
    await runWeeklyAccrual(connection, {
      profileId: profile.id,
      weekStartDate: start,
      weekEndDate: weekEndFor(start),
      timesheetWeekId,
      submissionVersion,
      actorUserId,
    });

    await connection.commit();
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }

  // Read AFTER commit AND after this connection is released — deliberately
  // outside the try/catch/finally above. `commit()` is now the LAST thing the
  // try does before falling out of the block: nothing else in this module is
  // allowed to run after `connection.commit()` inside its own `try`, because a
  // throw there would hit `catch` and call `rollbackAndRethrow` on a
  // transaction that already committed — reporting a failed submission for one
  // that in fact succeeded, and a caller's retry would increment
  // `submission_version` again for nothing. This read is shaped by the
  // caller's own capabilities, unlike `forAudit` above (a fixed, cost-included
  // view taken for the trail, not for this particular caller).

  // CO-16, and out here for the same reason the read is. `runWeeklyAccrual`
  // above does not re-post a week that already has transactions — it enqueues
  // it — so for a RESUBMISSION the correction is still outstanding at this
  // point. Draining here is what makes a corrected timesheet actually reach
  // the ledger; without it a deleted leave entry keeps subtracting hours until
  // somebody runs the admin drain by hand.
  //
  // AFTER the commit and AFTER `connection.release()`, never inside the
  // transaction: the cascade takes a connection per row, and acquiring one
  // while this function still held an open transaction is the permanent-hang
  // mode `weekReads.ts` documents against a pool this small.
  //
  // Awaited rather than left to run on its own, so the week this returns —
  // and the balances the member reloads onto — already reflect the correction
  // they just submitted. `drainIfPending` does not throw and returns after one
  // indexed lookup when the queue is empty, which is every ordinary submission.
  await drainIfPending();

  return await readWeek(profileId, start, {
    includeCost: capabilities.canViewCost,
    canEditOthers: capabilities.canEditOthersTime,
    ownUserId: actorUserId,
  });
}

/**
 * The body of `reopenWeek`, on a connection the caller owns.
 *
 * Extracted so the benefits module's NB-12 decline can post its reversal and
 * reopen the week in ONE transaction. `reopenWeek` acquires its own
 * connection, and acquiring a second connection inside an open transaction is
 * the permanent-hang mode `weekReads.ts` documents against a pool with a
 * connection limit of ten.
 *
 * Behaviour is identical to `reopenWeek`; only the transaction boundary moves
 * to the caller. Capability enforcement remains the caller's job.
 */
export async function reopenWeekOnConnection(
  connection: PoolConnection,
  timesheetWeekId: number,
  input: WeekReopenInput,
  actorUserId: number,
): Promise<void> {
  const { reason } = validateClear(input);

  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT id, status, submission_version, reopened_reason
       FROM timesheet_week
      WHERE id = ?
        FOR UPDATE`,
    [timesheetWeekId],
  );
  const row = rows[0];
  if (!row) throw new NotFoundError(`no timesheet week with id ${timesheetWeekId}`);

  const priorStatus = String(row.status) as TimesheetWeekStatus;
  const priorReopenedReason = row.reopened_reason === null ? null : String(row.reopened_reason);
  const submissionVersion = Number(row.submission_version);

  // The only write. `submission_version` is left exactly as it is — reopen
  // is not a new submission, and the whole point of `payment_batch_week
  // .submission_version_at_lock` is that it stays comparable to whatever
  // version this row carries after a reopen and any subsequent edits.
  await connection.execute(
    `UPDATE timesheet_week SET status = 'submitted', reopened_reason = ? WHERE id = ?`,
    [reason, timesheetWeekId],
  );

  await writeAuditEvent(connection, {
    actorUserId,
    action: 'week.reopen',
    recordType: 'timesheet_week',
    recordId: timesheetWeekId,
    priorValue: {
      status: priorStatus,
      submissionVersion,
      reopenedReason: priorReopenedReason,
    },
    newValue: {
      status: 'submitted',
      submissionVersion,
      reopenedReason: reason,
    },
    // The second use of `time_audit_event.reason` in the module, after
    // Phase 2's billability override — populated because a PERSON chose to
    // reopen this week and the trail should say why.
    reason,
  });
}

/**
 * Reopen a submitted or payment-locked week (TS-10, TS-11).
 *
 * LOCK ORDER: as with `submitWeek`, this function touches only
 * `timesheet_week` — it locks and writes that table and nothing else — so it
 * cannot invert the module's fixed `time_entity_config` -> `timesheet_week`
 * -> `time_profile_rate` -> `time_entry` order.
 *
 * Capability enforcement is the CALLER's job: only an admin holding
 * `canLockPayment` may reach this, enforced at the route in a later task.
 * This function does not re-check it.
 *
 * Deliberately touches `payment_batch_week` NOT AT ALL. Its
 * `submission_version_at_lock` is the frozen record of what a payment batch
 * actually paid against; if a reopen changed or cleared it, "what did we pay
 * this person for" would stop being answerable the moment someone reopened a
 * locked week to make a correction — which defeats the entire reason that
 * column exists. TS-11's guidance (record adjustments in the next period,
 * not by rewriting a paid one) is carried in the reopen dialog's copy, not
 * enforced here — the schema cannot enforce it and this function does not
 * try to.
 *
 * The reason is required, reusing `entryRules.ts`'s `validateClear` rather
 * than a second reason validator: `WeekReopenInput` and `BillabilityClearInput`
 * are both exactly `{ reason: string }`, and the trim/non-empty/500-char rule
 * is the same rule either way.
 */
export async function reopenWeek(
  timesheetWeekId: number,
  input: WeekReopenInput,
  actorUserId: number,
): Promise<void> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();
    await reopenWeekOnConnection(connection, timesheetWeekId, input, actorUserId);
    await connection.commit();
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}

/**
 * Force-submit ANOTHER profile's week — an admin override for the case
 * `submitWeek` cannot reach (that function resolves the profile from the
 * caller's own session; this one names the target profile explicitly), used
 * to close out a week the member never submitted themselves but is confirmed
 * to be correct via some other source (design: the Submission Dashboard's
 * "Force submit" action).
 *
 * A mandatory reason, like `reopenWeek`'s — this is a decision, not a click,
 * and the trail should say why an admin closed out a week the member never
 * submitted.
 *
 * Only `'open'` and `'resubmission_required'` are eligible
 * (`decideForceSubmit`): an already-`'submitted'` week has nothing to force,
 * and a `'payment_locked'` week must be reopened first — forcing it would
 * silently downgrade a paid week's lock, which only `reopenWeek`'s explicit,
 * separately-audited action may do.
 *
 * LOCK ORDER, AND A KNOWN NARROW EXCEPTION: a running timer is stopped BEFORE
 * this function ever locks the TARGET week's `timesheet_week` row — not after
 * — so that if the timer needs to write entries, it does so in the module's
 * fixed order (`time_entity_config` -> `timesheet_week` -> `time_profile_rate`
 * -> `time_entry`, see `entryWrites.ts`'s `resolveEntryPlan`) rather than
 * taking the target week's lock first and then reaching for `entity_config`
 * out of order — the exact shape of cycle that ordering exists to prevent.
 * The residual risk this leaves, matching `resolveEntryPlan`'s own documented
 * exception for `updateEntry`: if the running timer's current date falls in a
 * DIFFERENT week than the one being force-submitted, this transaction locks
 * `time_profile_rate` (via the timer's own entry writes) and only afterward
 * locks the target week's `timesheet_week` row — the reverse of the fixed
 * order for that specific pair. A deadlock needs a concurrent transaction
 * holding the target week's lock while wanting the same `time_profile_rate`
 * row, which needs true concurrency, the same profile, two specific weeks,
 * and a rate row shared between them — narrow enough to accept rather than
 * restructure this path further.
 *
 * A `TimerConfirmationError` from the timer stop is NOT caught here — it
 * propagates, aborting the force-submit and telling the admin the timer is
 * too long-running to auto-resolve and needs attention first (per the
 * design's answer: stop the timer and submit, but refuse rather than guess
 * at an implausibly long span).
 */
export async function forceSubmitWeek(
  profileId: number,
  weekStart: LocalDate,
  input: ForceSubmitWeekInput,
  actorUserId: number,
  capabilities: TimeCapabilities,
): Promise<WeekView> {
  const { reason } = validateClear(input);
  const start = weekStartFor(weekStart);

  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    // Admin-target semantics, not self-service: a missing profile here is a
    // broken reference (404), not the caller's own fixable state (409) —
    // see `readProfileById`'s own doc comment for why the two differ.
    const profile = await readProfileById(connection, profileId);

    // Stop a running timer FIRST — see this function's own doc comment for
    // why the lock order requires this before the target week is touched.
    // `NotFoundError` means nothing was running, which is fine here; any
    // other error (including `TimerConfirmationError`) aborts the whole
    // force-submit.
    try {
      await stopRunningTimerOnConnection(connection, profile, actorUserId, capabilities, {});
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
    }

    const priorWeekStatus = await readWeekStatus(connection, profile.id, start);
    const verdict = decideForceSubmit(priorWeekStatus.status);
    if (verdict === 'alreadySubmitted') {
      throw new ConflictError(`the week of ${start} is already submitted; there is nothing to force.`);
    }
    if (verdict === 'paymentLocked') {
      throw new ConflictError(
        `the week of ${start} is locked for payment and cannot be force-submitted. `
          + 'Reopen it first, then submit.',
      );
    }

    // THE ONLY WRITE to `timesheet_week` on this path — same upsert
    // `submitWeek` uses, and for the same reason: `'open'` has no row, so
    // there is nothing to update the first time.
    await connection.execute(
      `INSERT INTO timesheet_week
           (profile_id, week_start_date, status, submission_version, submitted_at_utc)
         VALUES (?, ?, 'submitted', 1, UTC_TIMESTAMP())
         ON DUPLICATE KEY UPDATE
           status = 'submitted',
           submission_version = submission_version + 1,
           submitted_at_utc = UTC_TIMESTAMP()`,
      [profile.id, start],
    );

    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT id, submission_version FROM timesheet_week
        WHERE profile_id = ? AND week_start_date = ?`,
      [profile.id, start],
    );
    const row = rows[0];
    if (!row) throw new Error('forceSubmitWeek: the upsert produced no row to read back');
    const timesheetWeekId = Number(row.id);
    const submissionVersion = Number(row.submission_version);

    // Fixed, cost-included, admin-shaped view for the audit trail — same
    // reasoning as `submitWeek`'s own `forAudit` read: the trail records what
    // happened regardless of what this actor can see.
    const forAudit = await readWeek(profile.id, start, {
      includeCost: true,
      canEditOthers: true,
      ownUserId: actorUserId,
    }, connection);

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'week.force_submit',
      recordType: 'timesheet_week',
      recordId: timesheetWeekId,
      priorValue: { status: priorWeekStatus.status },
      newValue: {
        status: 'submitted',
        submissionVersion,
        totalMinutes: forAudit.totalMinutes,
        exceptions: forAudit.exceptions,
      },
      reason,
    });

    await connection.commit();
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }

  // As in `submitWeek`, and after the commit for the same reason. This path
  // does not run the accrual engine and so enqueues nothing itself, but an
  // admin closing out a week is still a submission, and draining here means a
  // backlog left by somebody else's resubmission does not sit until the next
  // ordinary submit happens to clear it.
  await drainIfPending();

  return await readWeek(profileId, start, {
    includeCost: capabilities.canViewCost,
    canEditOthers: capabilities.canEditOthersTime,
    ownUserId: actorUserId,
  });
}
