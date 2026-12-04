// apps/server/src/modules/time/services/timerWrites.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type {
  EntryView, SkippedSegment, TimerSegment, TimerStartInput, TimerStopInput,
  TimerStopResult, TimerView, TimeCapabilities, TimeCategoryType, TimeProfile,
} from '@argos/types';
import { argosPool } from '../../../config/database';
import { writeAuditEvent } from './auditWriter';
import { mapTimerRow } from './entryRowMappers';
import { resolveEntityForCategory } from './entryPlan';
import { resolveEntityBillability, resolveInternalEntity } from './entityConfig';
import { resolveOwnProfile } from './profiles';
import { readWeekStatus } from './weekStatus';
import { decideWeekTouch } from './weekTouchRules';
import { decideTimerAppend, decideTimerStop } from './entryRules';
import { localDateIn, splitTimerSpan } from './timer';
import { weekStartFor } from './weeks';
import { planAndInsertEntry, updateEntryOnConnection } from './entryWrites';
import { readEntryViewById } from './entryReads';
import {
  AuthorizationError, NotFoundError, isDuplicateKeyError, ConflictError,
} from './writeErrors';
import { TimerConfirmationError } from './timerErrors';
import { decideTimerPause, decideTimerResume, effectiveEndIso } from './timerPause';
import { rollbackAndRethrow } from './transactions';

/**
 * The running timer, with both instants as EXPLICIT UTC STRINGS.
 *
 * `DATE_FORMAT` rather than letting the driver hand back a Date, and this is
 * not a stylistic choice. `config/database.ts` sets neither `timezone` nor
 * `dateStrings`, so mysql2 parses a DATETIME as if it were in the Node
 * process's local zone: a stored `03:00` UTC becomes a Date MEANING 03:00
 * local. Feeding that to `localDateIn` would put a midnight split on the wrong
 * local day everywhere the server is not UTC — the fourth distinct date
 * substrate in this module, and mixing them has already cost this repo three
 * bugs (commit 2c815e1a).
 *
 * `now_iso` comes from the DATABASE clock, not `Date.now()`, so the stop instant
 * agrees with the `occurred_at_utc` the audit insert stamps and a skewed app
 * server cannot compute a negative span.
 *
 * SUBSTRATE: ISO-8601 string with an explicit `Z`, parsed with `new Date(iso)`.
 * Never mix with the three local-component formatters in `rowMappers.ts`,
 * `weeks.ts` and `localToday.ts`.
 */
const TIMER_COLUMNS = `
         tt.profile_id, tt.client_record_id, c.name AS client_name,
         tt.category_id, tc.display_name AS category_display_name, tt.note,
         tt.target_entry_id,
         DATE_FORMAT(tt.started_at_utc, '%Y-%m-%dT%H:%i:%sZ') AS started_at_iso,
         DATE_FORMAT(tt.paused_at_utc, '%Y-%m-%dT%H:%i:%sZ') AS paused_at_iso,
         DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%dT%H:%i:%sZ') AS now_iso`;

const TIMER_FROM = `
    FROM time_timer tt
    JOIN clients c ON c.record_id = tt.client_record_id
    JOIN time_category tc ON tc.id = tt.category_id`;

/**
 * The local date an entry is filed under, or null if it is no longer there.
 *
 * Unlocked, and that is safe for what it is used for: it decides whether an
 * appending stop targets a payment-locked week, and the append itself then
 * goes through `updateEntryOnConnection`, which re-reads and re-checks the
 * entry under its own `FOR UPDATE` and its own `touchWeek`. A date that moved
 * between the two is caught there, by the staleness check that path already
 * performs, rather than here.
 *
 * Deliberately NOT a locking read: taking a `time_entry` lock at this point
 * would put it before the `timesheet_week` lock the status read below takes,
 * inverting the module's documented order.
 */
async function readEntryLocalDate(
  connection: PoolConnection,
  entryId: number,
): Promise<string | null> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT DATE_FORMAT(local_work_date, '%Y-%m-%d') AS local_work_date
       FROM time_entry WHERE id = ?`,
    [entryId],
  );
  const row = rows[0];
  return row ? String(row.local_work_date) : null;
}

/** A UTC ISO string as the naive UTC DATETIME the column stores. */
function isoToMysqlDateTime(iso: string): string {
  return iso.replace('T', ' ').replace('Z', '');
}

/**
 * Whole minutes elapsed, for DISPLAY.
 *
 * Floored, so a timer running 90 seconds reads as 1 minute rather than 2. The
 * WRITE path uses `spanMinutesFor` below instead, which rounds — the two
 * differ deliberately, and conflating them would make the number the member
 * watched disagree with the entry they got.
 */
function elapsedMinutesFor(startUtc: Date, endUtc: Date): number {
  return Math.max(0, Math.floor((endUtc.getTime() - startUtc.getTime()) / 60_000));
}

/**
 * Whole minutes elapsed, for the WRITE.
 *
 * Must match `splitTimerSpan`'s own computation exactly — `Math.max(1,
 * Math.round(...))` — because `decideTimerStop` is asked about this number and
 * the split then produces segments from the same span. If the two disagreed at
 * a boundary, a stop could be told it needs confirmation and then split into
 * segments totalling a different number of minutes.
 */
function spanMinutesFor(startUtc: Date, endUtc: Date): number {
  const deltaMs = endUtc.getTime() - startUtc.getTime();
  if (deltaMs <= 0) return 0;
  return Math.max(1, Math.round(deltaMs / 60_000));
}

async function readTimerOnConnection(
  connection: PoolConnection,
  profileId: number,
  forUpdate: boolean,
): Promise<RowDataPacket | null> {
  // FOR UPDATE OF tt, not a bare FOR UPDATE: the bare form would also lock the
  // joined `clients` and `time_category` rows, which are shared across the whole
  // application and are not part of this module's lock order.
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT ${TIMER_COLUMNS} ${TIMER_FROM}
      WHERE tt.profile_id = ?${forUpdate ? ' FOR UPDATE OF tt' : ''}`,
    [profileId],
  );
  return rows[0] ?? null;
}

/** `paused_at_utc` off a timer row as an explicit-Z ISO string, or null while
 *  the timer is running. `== null` catches the driver's null for the column. */
function pausedIsoOf(row: RowDataPacket): string | null {
  return row.paused_at_iso == null ? null : String(row.paused_at_iso);
}

/**
 * The instant a timer row's span ends — the pause if it is paused, otherwise
 * the database's `now`.
 *
 * Every caller below that used to parse `row.now_iso` directly goes through
 * this instead. That one substitution is all of pause on the read and stop
 * paths: `elapsedMinutesFor`, `spanMinutesFor` and `splitTimerSpan` are
 * unchanged and simply receive an earlier end.
 */
function effectiveEndOf(row: RowDataPacket): Date {
  return new Date(effectiveEndIso(String(row.now_iso), pausedIsoOf(row)));
}

/** A timer row as its view, with elapsed frozen while it is paused. */
function timerViewOf(row: RowDataPacket): TimerView {
  return mapTimerRow(
    row,
    elapsedMinutesFor(new Date(String(row.started_at_iso)), effectiveEndOf(row)),
  );
}

/**
 * The caller's running timer, or null (TM-03).
 *
 * Joins through `time_profile` on `user_id` rather than resolving the profile
 * first, so a user with no profile gets a plain null instead of an error: a
 * missing timer and a missing profile both mean "nothing is running", and this
 * is a read that should degrade rather than fail.
 *
 * No polling is needed to keep this fresh. The timer is server state and the
 * client renders elapsed time from `startedAtUtc` locally, which is the whole
 * of TM-03 — it survives navigation, browser closure and a later login because
 * there is nothing client-side to survive.
 */
export async function readTimer(userId: number): Promise<TimerView | null> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT ${TIMER_COLUMNS} ${TIMER_FROM}
         JOIN time_profile tp ON tp.id = tt.profile_id
        WHERE tp.user_id = ?`,
      [userId],
    );

    const row = rows[0];
    if (!row) return null;

    return timerViewOf(row);
  } finally {
    connection.release();
  }
}

/**
 * Start a timer (TM-01, TM-02, AC-2).
 *
 * The leave-to-StatBid coercion happens HERE as well as on the entry write, so
 * `time_timer.client_record_id` already holds the entity the entry will land on
 * and the stop path never re-decides. Without that, a member could start a
 * timer against a client, and the stop would silently move it — the same
 * outcome, but arrived at too late for the running timer to have displayed the
 * truth.
 *
 * TM-02 is enforced by the SCHEMA: `time_timer`'s primary key is `profile_id`,
 * so a second concurrent start raises `ER_DUP_ENTRY` and no application check
 * can be forgotten. `fk_tt_client` likewise means a nonexistent client is a
 * foreign-key violation, which `classifyWriteError` already renders as a 404.
 *
 * No audit event. The row IS the visible state and nothing is destroyed —
 * unlike `discardTimer`, whose whole purpose is to destroy it.
 *
 * `input.targetEntryId` starts an APPENDING timer, whose stop grows that entry
 * instead of writing a new one. When it is set, the client, category and note
 * are taken FROM THE ENTRY and the caller's own three fields are ignored: the
 * span is going to become part of that entry, so it cannot be filed against a
 * different client than the entry it joins. Reading them here rather than at
 * the stop means the running bar displays what the time will actually land
 * on, the same reason the leave-to-StatBid coercion happens here.
 *
 * Appending is restricted to the caller's OWN entries, even for an admin with
 * `canEditOthersTime`. A timer row is keyed by `profile_id` and its span is a
 * record of what THAT member worked; binding it to someone else's entry would
 * add one person's tracked time to another's timesheet. An admin who needs to
 * correct someone else's entry edits it directly, which is what that
 * capability is for.
 */
export async function startTimer(
  input: TimerStartInput,
  actorUserId: number,
): Promise<TimerView> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const profile = await resolveOwnProfile(connection, actorUserId);

    // An appending timer inherits the entry's own client, category and note,
    // replacing whatever the caller sent. Read BEFORE the category lookup
    // below, so that lookup validates the category actually being used.
    const targetEntryId = input.targetEntryId ?? null;
    if (targetEntryId !== null) {
      const [entryRows] = await connection.execute<RowDataPacket[]>(
        `SELECT profile_id, client_record_id, category_id, note
           FROM time_entry WHERE id = ?`,
        [targetEntryId],
      );
      const entryRow = entryRows[0];
      if (!entryRow) throw new NotFoundError(`no entry with id ${targetEntryId}`);
      if (Number(entryRow.profile_id) !== profile.id) {
        throw new AuthorizationError('you may only add timed work to your own entries');
      }
      input = {
        ...input,
        clientRecordId: Number(entryRow.client_record_id),
        categoryId: Number(entryRow.category_id),
        note: entryRow.note === null ? null : String(entryRow.note),
      };
    }

    const [categoryRows] = await connection.execute<RowDataPacket[]>(
      `SELECT id, category_type, is_selectable FROM time_category WHERE id = ?`,
      [input.categoryId],
    );
    const categoryRow = categoryRows[0];
    if (!categoryRow) throw new NotFoundError(`no category with id ${input.categoryId}`);
    if (!categoryRow.is_selectable) {
      // AC-15, checked at start as well as at the write, so a member cannot
      // spend an afternoon on a timer that refuses to stop into an entry.
      throw new ConflictError('that category cannot be selected for new time');
    }

    const categoryType = String(categoryRow.category_type) as TimeCategoryType;
    const internalClientRecordId = categoryType === 'leave'
      ? await resolveInternalEntity(connection)
      : null;
    const clientRecordId = resolveEntityForCategory(
      categoryType, input.clientRecordId, internalClientRecordId,
    );

    try {
      await connection.execute(
        `INSERT INTO time_timer
           (profile_id, client_record_id, category_id, note, started_at_utc, target_entry_id)
         VALUES (?, ?, ?, ?, UTC_TIMESTAMP(), ?)`,
        [profile.id, clientRecordId, input.categoryId, input.note, targetEntryId],
      );
    } catch (insertError) {
      // The primary key on profile_id is the only unique key this statement can
      // violate, so a duplicate here always means a timer is already running.
      // The catch is scoped to this INSERT alone, so an unrelated ER_DUP_ENTRY
      // from elsewhere is never mislabelled with this message.
      if (isDuplicateKeyError(insertError)) {
        throw new ConflictError(
          'a timer is already running. Stop or discard it before starting another.',
        );
      }
      throw insertError;
    }

    const row = await readTimerOnConnection(connection, profile.id, false);
    if (!row) throw new Error('the timer row vanished immediately after being inserted');

    const view = timerViewOf(row);

    await connection.commit();
    return view;
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}

/**
 * Discard a running timer without writing an entry (Phase 2 design decision 25).
 *
 * The escape hatch that keeps a member from ever being stuck: a mis-started
 * timer, or one so old it cannot be split, is abandoned rather than turned into
 * a junk entry that then has to be deleted.
 *
 * This DOES write an audit event, unlike start, because the row is destroyed and
 * `prior_value` becomes the only remaining trace of it — the same reasoning
 * `deleteRate` applies to its own prior value. The elapsed span is recorded
 * alongside the row, since it is the one fact a reader would otherwise have to
 * recompute from a start time whose end no longer exists.
 */
export async function discardTimer(actorUserId: number): Promise<void> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const profile = await resolveOwnProfile(connection, actorUserId);
    const row = await readTimerOnConnection(connection, profile.id, true);
    if (!row) throw new NotFoundError('no timer is running');

    const startUtc = new Date(String(row.started_at_iso));

    await connection.execute(`DELETE FROM time_timer WHERE profile_id = ?`, [profile.id]);

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'timer.discard',
      // The timer's primary key IS profile_id, so that is the record id — there
      // is no separate timer id to reference.
      recordType: 'time_timer',
      recordId: profile.id,
      priorValue: {
        profileId: profile.id,
        clientRecordId: Number(row.client_record_id),
        categoryId: Number(row.category_id),
        note: row.note === null ? null : String(row.note),
        startedAtUtc: String(row.started_at_iso),
        pausedAtUtc: pausedIsoOf(row),
        // Which entry this timer would have grown, had it been stopped. The
        // row is about to be destroyed and this is the only trace of it.
        targetEntryId: row.target_entry_id == null ? null : Number(row.target_entry_id),
        discardedAtUtc: String(row.now_iso),
        // The tracked span, which for a paused timer stops at the pause — not
        // `discardedAtUtc - startedAtUtc`. Both instants are recorded above, so
        // a reader can still see how long it sat paused.
        elapsedMinutes: elapsedMinutesFor(startUtc, effectiveEndOf(row)),
      },
      newValue: null,
      reason: null,
    });

    await connection.commit();
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}

/**
 * Pause a running timer (holds the elapsed span without recording anything).
 *
 * Stores only the instant of the pause. Elapsed time stays "end minus
 * `started_at_utc`" as it is everywhere else — `effectiveEndOf` simply hands
 * the existing arithmetic the pause instead of `now`, which is why nothing that
 * computes a span had to learn about pausing.
 *
 * `UTC_TIMESTAMP()` rather than a value computed here, for the reason
 * `TIMER_COLUMNS` documents: the DATABASE clock is the one all of this
 * module's instants come from, so a skewed app server cannot write a pause that
 * precedes the start and produce a negative span.
 *
 * Audited, unlike `startTimer`. Pause is half of a pair whose other half
 * REWRITES `started_at_utc`, so without a trail the original start instant
 * would be unrecoverable — the reasoning `discardTimer` applies to its own
 * prior value.
 */
export async function pauseTimer(actorUserId: number): Promise<TimerView> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const profile = await resolveOwnProfile(connection, actorUserId);
    const row = await readTimerOnConnection(connection, profile.id, true);
    if (!row) throw new NotFoundError('no timer is running');

    if (decideTimerPause(pausedIsoOf(row)) === 'alreadyPaused') {
      throw new ConflictError('that timer is already paused');
    }

    await connection.execute(
      `UPDATE time_timer SET paused_at_utc = UTC_TIMESTAMP() WHERE profile_id = ?`,
      [profile.id],
    );

    // Re-read rather than patching the row in memory, so the returned view
    // carries the pause instant the DATABASE stamped and the client freezes on
    // exactly the number a later reload will show.
    const paused = await readTimerOnConnection(connection, profile.id, false);
    if (!paused) throw new Error('the timer row vanished immediately after being paused');
    const view = timerViewOf(paused);

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'timer.pause',
      recordType: 'time_timer',
      recordId: profile.id,
      priorValue: { startedAtUtc: String(row.started_at_iso), pausedAtUtc: null },
      newValue: { startedAtUtc: view.startedAtUtc, pausedAtUtc: view.pausedAtUtc },
      reason: null,
    });

    await connection.commit();
    return view;
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}

/**
 * Resume a paused timer.
 *
 * PUSHES `started_at_utc` FORWARD by however long the timer sat paused, then
 * clears the pause. The elapsed span is thereby preserved across the pause
 * without an accumulator column: a timer that ran 20 minutes and sat paused for
 * an hour resumes reading 20 minutes and keeps counting.
 *
 * The shift is computed IN SQL, from `UTC_TIMESTAMP()` and the stored pause, so
 * both ends of the paused interval come from the database clock — computing it
 * here would mix in the app server's clock and could shift the start by the
 * skew between them.
 *
 * Because the start moves, a timer paused across local midnight stops into the
 * SHIFTED window rather than the two calendar days it literally spanned. The
 * total recorded is always the time worked; only the day a split falls on can
 * move, and only in that case.
 */
export async function resumeTimer(actorUserId: number): Promise<TimerView> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const profile = await resolveOwnProfile(connection, actorUserId);
    const row = await readTimerOnConnection(connection, profile.id, true);
    if (!row) throw new NotFoundError('no timer is running');

    if (decideTimerResume(pausedIsoOf(row)) === 'notPaused') {
      throw new ConflictError('that timer is not paused');
    }

    await connection.execute(
      `UPDATE time_timer
          SET started_at_utc = started_at_utc
                + INTERVAL TIMESTAMPDIFF(SECOND, paused_at_utc, UTC_TIMESTAMP()) SECOND,
              paused_at_utc = NULL
        WHERE profile_id = ?`,
      [profile.id],
    );

    const resumed = await readTimerOnConnection(connection, profile.id, false);
    if (!resumed) throw new Error('the timer row vanished immediately after being resumed');
    const view = timerViewOf(resumed);

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'timer.resume',
      recordType: 'time_timer',
      recordId: profile.id,
      // The prior start is the fact this write destroys, so it is the one that
      // has to be here — the new start is derivable from it and the pause span.
      priorValue: {
        startedAtUtc: String(row.started_at_iso),
        pausedAtUtc: pausedIsoOf(row),
        resumedAtUtc: String(resumed.now_iso),
      },
      newValue: { startedAtUtc: view.startedAtUtc, pausedAtUtc: null },
      reason: null,
    });

    await connection.commit();
    return view;
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}

/**
 * Everything a timer stop does once a profile and an open transaction already
 * exist — split out of `stopTimer` so a caller other than the timer's own
 * owner (namely `forceSubmitWeek`, an admin override) can stop someone
 * ELSE's running timer inside its OWN transaction, rather than nesting a
 * second pooled connection inside an open one — see `readWeek`'s doc comment
 * elsewhere in this module for why that can wedge the whole pool.
 *
 * Pure extraction, no behaviour change: `stopTimer` below is now a thin
 * wrapper — own connection, resolve the CALLER's own profile, delegate here,
 * commit — and this is exactly its former body from the timer read onward.
 *
 * `actorUserId` is who the audit trail attributes the stop and any entries to
 * — the timer's OWNER for a normal self-stop, the ADMIN for a forced one, so
 * `time_audit_event.actor_user_id` truthfully records who acted.
 */
export async function stopRunningTimerOnConnection(
  connection: PoolConnection,
  profile: TimeProfile,
  actorUserId: number,
  capabilities: TimeCapabilities,
  input: TimerStopInput,
): Promise<TimerStopResult> {
  const row = await readTimerOnConnection(connection, profile.id, true);
  if (!row) throw new NotFoundError('no timer is running');

  const startIso = String(row.started_at_iso);
  // The END of the span, which is the pause instant when the timer is paused
  // and the database's `now` otherwise. Stopping a paused timer therefore
  // records what was worked and not the minutes it sat paused. Everything
  // downstream — the span, the confirmation thresholds, the midnight split
  // and the entries' `ended_at_utc` — reads this and needed no change.
  const endIso = effectiveEndIso(String(row.now_iso), pausedIsoOf(row));
  const startUtc = new Date(startIso);
  const endUtc = new Date(endIso);
  const spanMinutes = spanMinutesFor(startUtc, endUtc);

  // Resolved once, up front, purely for lock ordering: this takes the
  // `time_entity_config` lock BEFORE any `timesheet_week` lock, matching the
  // order `resolveEntryPlan` documents and `createEntry` follows. Without it
  // this path takes the week first and forms a deadlock cycle with a
  // concurrent manual create for the same member.
  //
  // Hoisting is free here because a timer has exactly ONE client for all its
  // segments — `startTimer` already coerced a leave category to the internal
  // entity, so this is the final entity — and `planAndInsertEntry` will find
  // the row already present and already locked by us. It also means a missing
  // config row is created (and its autocreate event written) once rather than
  // on whichever segment happens to be first.
  await resolveEntityBillability(connection, Number(row.client_record_id), actorUserId);

  // Where this stop is going, decided before any confirmation preview is
  // built — an appending stop previews as one line on the entry's own date,
  // not as the midnight split it is not going to perform.
  const targetEntryId = row.target_entry_id == null ? null : Number(row.target_entry_id);
  const targetDate = targetEntryId === null
    ? null
    : await readEntryLocalDate(connection, targetEntryId);
  const appendVerdict = decideTimerAppend(
    targetEntryId,
    targetDate === null
      ? null
      : (await readWeekStatus(connection, profile.id, weekStartFor(targetDate))).status,
  );

  const decision = decideTimerStop(spanMinutes, input);

  if (decision.verdict === 'needsConfirm' || decision.verdict === 'tooLong') {
    const hours = Math.round((spanMinutes / 60) * 10) / 10;
    throw new TimerConfirmationError(
      decision.canConfirm
        ? `This timer has been running for ${hours} hours. Confirm to record it as it stands, `
          + 'enter the time you actually worked, or discard it.'
        : `This timer has been running for ${hours} hours, which is too long to record `
          + 'automatically. Enter the time you actually worked, or discard it.',
      spanMinutes,
      decision.canConfirm,
      // The preview is only computable below MAX_TIMER_MINUTES; above it,
      // splitTimerSpan throws, which is exactly why confirm is refused.
      decision.canConfirm
        ? (appendVerdict === 'append' && targetDate !== null
          // One line, on the entry's date: an append records the whole span
          // there whatever midnights it crossed, so showing the split would
          // preview days this stop is not going to write to.
          ? [{ localDate: targetDate, minutes: spanMinutes }]
          : splitTimerSpan(startUtc, endUtc, profile.timezone))
        : [],
    );
  }

  // ---- The appending stop -------------------------------------------------
  // One write, no midnight split: the whole span joins the entry the member
  // bound the timer to, wherever that entry sits. Handled before the segment
  // machinery below rather than as a special segment, because it shares none
  // of it — there is no split, no per-segment week decision and no insert.
  if (appendVerdict === 'append' && targetEntryId !== null && targetDate !== null) {
    const addedMinutes = decision.verdict === 'corrected' ? decision.minutes : spanMinutes;
    if (addedMinutes === null) throw new Error('a corrected stop must carry minutes');

    // `addMinutes`, never an absolute total computed here: the addition has to
    // happen under the entry's own row lock or a concurrent edit is silently
    // overwritten. See `updateEntryOnConnection`'s doc comment.
    const updated = await updateEntryOnConnection(
      connection, profile, targetEntryId, {}, actorUserId, capabilities,
      {
        addMinutes: addedMinutes,
        reasonOverride: `${addedMinutes} minutes added by a timer started at ${startIso}`,
      },
    );

    await connection.execute(`DELETE FROM time_timer WHERE profile_id = ?`, [profile.id]);

    // Recorded ALONGSIDE the `entry.update` the append just wrote. That event
    // carries the before and after entry; this one carries the timer's own
    // span, which no entry view can show — the entry's `started_at_utc` and
    // `ended_at_utc` belong to whatever first created it and are deliberately
    // left alone by an edit. The same division `timer.stop_partial` draws.
    await writeAuditEvent(connection, {
      actorUserId,
      action: 'timer.append',
      recordType: 'time_entry',
      recordId: targetEntryId,
      priorValue: {
        startedAtUtc: startIso,
        stoppedAtUtc: endIso,
        spanMinutes,
        pausedAtUtc: pausedIsoOf(row),
      },
      newValue: {
        entryId: targetEntryId,
        localWorkDate: targetDate,
        addedMinutes,
        minutesAfter: updated.minutes,
      },
      // Said plainly: the span was recorded on the entry's date, which for a
      // timer run across midnight — or on a different day entirely — is not
      // the day the work happened.
      reason: decision.verdict === 'corrected'
        ? 'member corrected the duration; recorded on the target entry'
        : 'timer span added to the target entry, on that entry\'s date',
    });

    return { entries: [updated], skipped: [], appendedToEntryId: targetEntryId };
  }

  let segments: TimerSegment[];
  if (decision.verdict === 'corrected') {
    if (decision.minutes === null) throw new Error('a corrected stop must carry minutes');
    segments = [{ localDate: localDateIn(startUtc, profile.timezone), minutes: decision.minutes }];
  } else {
    segments = splitTimerSpan(startUtc, endUtc, profile.timezone);
  }

  const startedAtUtc = isoToMysqlDateTime(startIso);
  const endedAtUtc = isoToMysqlDateTime(endIso);

  const entries: EntryView[] = [];
  const skipped: SkippedSegment[] = [];

  for (const segment of segments) {
    const weekStart = weekStartFor(segment.localDate);
    const week = await readWeekStatus(connection, profile.id, weekStart);

    // The shared verdict rather than a literal comparison to 'payment_locked',
    // so a future status that should also block a write blocks this path too.
    if (decideWeekTouch(week.status) === 'reject') {
      skipped.push({
        localDate: segment.localDate,
        minutes: segment.minutes,
        reason: `the week of ${weekStart} is locked for payment`,
      });
      continue;
    }

    const entryId = await planAndInsertEntry(connection, profile, {
      entryMethod: 'timer',
      localWorkDate: segment.localDate,
      clientRecordId: Number(row.client_record_id),
      categoryId: Number(row.category_id),
      minutes: segment.minutes,
      note: row.note === null ? null : String(row.note),
      startedAtUtc,
      endedAtUtc,
    }, actorUserId);

    entries.push(await readEntryViewById(connection, entryId, {
      includeCost: capabilities.canViewCost,
      canEditOthers: capabilities.canEditOthersTime,
      ownProfileId: profile.id,
    }));
  }

  await connection.execute(`DELETE FROM time_timer WHERE profile_id = ?`, [profile.id]);

  if (skipped.length > 0) {
    // WITHOUT THIS EVENT THE HOURS ARE GONE. The response carries `skipped`,
    // but a response is dismissible and nothing else records that tracked time
    // was dropped. This makes it recoverable from the trail.
    await writeAuditEvent(connection, {
      actorUserId,
      action: 'timer.stop_partial',
      recordType: 'time_timer',
      recordId: profile.id,
      priorValue: {
        startedAtUtc: startIso,
        stoppedAtUtc: endIso,
        spanMinutes,
        clientRecordId: Number(row.client_record_id),
        categoryId: Number(row.category_id),
      },
      newValue: { written: entries.map((entry) => entry.id), skipped },
      reason: 'segments fell in payment-locked weeks and could not be written',
    });
  }

  // `appendedToEntryId` is null even when this stop CAME from an appending
  // timer whose target had since been deleted or locked: it reports what
  // happened, not what was intended, and the client says so rather than
  // claiming an append that did not occur.
  return { entries, skipped, appendedToEntryId: null };
}

/**
 * Stop a timer and write its entries (TM-04, TM-06, AC-2, AC-3).
 *
 * ONE TRANSACTION for the whole stop. "Writes what it can" (Phase 2 design
 * decision 27) means skipping dates whose week is payment-locked, NOT committing
 * some entries and losing others — the timer delete and every entry it produced
 * commit together or not at all, which preserves the parent spec's §4.2
 * one-write-path property.
 *
 * Thin wrapper around `stopRunningTimerOnConnection` — owns the connection and
 * the transaction, resolves the CALLER's own profile (the one thing that
 * differs from a forced stop), and delegates the rest.
 */
export async function stopTimer(
  input: TimerStopInput,
  actorUserId: number,
  capabilities: TimeCapabilities,
): Promise<TimerStopResult> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const profile = await resolveOwnProfile(connection, actorUserId);
    const result = await stopRunningTimerOnConnection(connection, profile, actorUserId, capabilities, input);

    await connection.commit();
    return result;
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}
