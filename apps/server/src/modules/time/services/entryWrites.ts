// apps/server/src/modules/time/services/entryWrites.ts
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type {
  BillabilityClearInput,
  BillabilityOverrideInput,
  EntryCreateInput,
  EntryMethod,
  EntryUpdateInput,
  EntryView,
  LocalDate,
  TimeCapabilities,
  TimeCategoryType,
  TimeProfile,
  EntryWriteParams,
} from '@argos/types';
import { argosPool } from '../../../config/database';
import { writeAuditEvent } from './auditWriter';
import { mapRateRow } from './rowMappers';
import { planEntry, resolveEntityForCategory } from './entryPlan';
import { resolveEntityBillability, resolveInternalEntity } from './entityConfig';
import { resolveOwnProfile, readProfileById } from './profiles';
import { readWeekStatus, touchWeek } from './weekStatus';
import { decideWeekTouch } from './weekTouchRules';
import { weekStartFor } from './weeks';
import { readEntryOwner, readEntryViewById } from './entryReads';
import { AuthorizationError, ConflictError, NotFoundError } from './writeErrors';
import { rollbackAndRethrow } from './transactions';
import { log } from '../../../utils/log';


/** The rate columns the entry write path snapshots from. */
const RATE_SNAPSHOT_COLUMNS =
  'id, profile_id, effective_from, role_name, expected_weekly_hours, cost_rate, billable_rate';

/**
 * Resolve everything an entry needs, taking locks in the module's fixed order.
 *
 * THE LOCK ORDER IS `time_entity_config` -> `timesheet_week` ->
 * `time_profile_rate` -> `time_entry` (date range) — for `createEntry` and
 * every other caller that reaches this function before locking any
 * `time_entry` row of its own.
 *
 * `updateEntry` IS A KNOWN, ACCEPTED EXCEPTION, not a path that "follows it":
 * it takes `readEntryOwner`'s `FOR UPDATE` on `time_entry` BEFORE calling this
 * function, which then locks `time_profile_rate` — `time_entry` before
 * `time_profile_rate`, the reverse of the order stated above. This is a real,
 * fourth inversion, left in place deliberately rather than restructured,
 * because closing it is a bigger change than the fix that documented it was
 * scoped to carry. The cycle it permits is narrow: it needs the SAME profile
 * locked by `updateEntry` for two DIFFERENT weeks, on ADJACENT dates, with
 * true concurrency between the two transactions — a rate row shared across
 * both weeks is what the second lock actually contends on. `stopTimer`
 * resolves the config row ahead of time for the same reason `updateEntry`
 * does — through its own hoisted call to `resolveEntityBillability` — but does
 * not lock `time_entry` before calling here, so it carries no equivalent
 * inversion. A future path that locks a `time_entry` row before calling
 * `resolveEntryPlan` must either match `updateEntry`'s accepted exception
 * explicitly or avoid it — it must not silently assume the order above always
 * holds.
 */
async function resolveEntryPlan(
  connection: PoolConnection,
  profile: TimeProfile,
  params: EntryWriteParams,
  actorUserId: number,
) {
  // --- Non-locking reads first -------------------------------------------
  const [categoryRows] = await connection.execute<RowDataPacket[]>(
    `SELECT id, category_type, is_selectable FROM time_category WHERE id = ?`,
    [params.categoryId],
  );
  const categoryRow = categoryRows[0];
  if (!categoryRow) throw new NotFoundError(`no category with id ${params.categoryId}`);
  const categoryType = String(categoryRow.category_type) as TimeCategoryType;

  // Resolved only for a leave category, so a module entry does not pay for a
  // query it cannot use.
  const internalClientRecordId = categoryType === 'leave'
    ? await resolveInternalEntity(connection)
    : null;
  const clientRecordId = resolveEntityForCategory(
    categoryType, params.clientRecordId, internalClientRecordId,
  );

  // --- Lock order step 1: time_entity_config ------------------------------
  // May INSERT the row and write an entity_config.autocreate event.
  const entityDefaultBillable = await resolveEntityBillability(
    connection, clientRecordId, actorUserId,
  );

  // --- Lock order step 2: timesheet_week ----------------------------------
  // Rejects a payment-locked week (TS-10) and flips a submitted one (TS-06).
  // Runs before the rate and cap reads so a locked week costs the least work.
  await touchWeek(connection, profile.id, params.localWorkDate, actorUserId);

  // --- Lock order step 3: time_profile_rate -------------------------------
  // FOR UPDATE on the whole CANDIDATE SET, which is what discharges the
  // obligation stated in deleteRate's doc comment: without a matching lock
  // taken here, that delete's lock is worthless, because MySQL row locks block
  // only conflicting lockers — not an unlocked SELECT, and not an INSERT into
  // time_entry. Locking the set rather than one pre-chosen row also means a row
  // that vanished before this read simply is not in it, so the resolution
  // re-runs over what actually exists rather than snapshotting a stale rate.
  const [rateRows] = await connection.execute<RowDataPacket[]>(
    `SELECT ${RATE_SNAPSHOT_COLUMNS}
       FROM time_profile_rate
      WHERE profile_id = ? AND effective_from <= ?
        FOR UPDATE`,
    [profile.id, params.localWorkDate],
  );

  // --- Lock order step 4: time_entry, this member's rows for this date ----
  // The ROWS are selected rather than SUM(minutes), deliberately. A locking read
  // on `(profile_id, local_work_date)` takes next-key locks over that range of
  // idx_te_profile_date, and the GAP lock is the only thing that stops a
  // concurrent INSERT for the same date. An aggregate would lock the rows that
  // exist and let a new one land beside them, and both transactions would pass
  // the cap check.
  const [dayRows] = await connection.execute<RowDataPacket[]>(
    `SELECT id, minutes FROM time_entry
      WHERE profile_id = ? AND local_work_date = ?
        FOR UPDATE`,
    [profile.id, params.localWorkDate],
  );

  const existingMinutes = dayRows
    .filter((row) => Number(row.id) !== params.excludeEntryId)
    .reduce((sum, row) => sum + Number(row.minutes), 0);

  return planEntry({
    entryMethod: params.entryMethod,
    localWorkDate: params.localWorkDate,
    clientRecordId,
    categoryId: params.categoryId,
    categoryType,
    categoryIsSelectable: Boolean(categoryRow.is_selectable),
    entityDefaultBillable,
    rates: rateRows.map(mapRateRow),
    existingMinutes,
    minutes: params.minutes,
  });
}

/**
 * Plan and insert one entry on an open transaction, returning its id.
 *
 * Exported because the timer stop calls it once per midnight-split segment
 * (TM-06) — the parent spec's §4.2 "one write path" requirement means manual
 * entry and timer stop must not have separate validation and snapshot
 * resolution, and this is that single path.
 *
 * `effective_billable` is set from the plan, which always equals
 * `derived_billable` here. An override can only arrive through its own
 * endpoint, which is what makes BL-04's mandatory reason impossible to bypass
 * by smuggling a flag onto a create.
 */
export async function planAndInsertEntry(
  connection: PoolConnection,
  profile: TimeProfile,
  params: EntryWriteParams,
  actorUserId: number,
): Promise<number> {
  const plan = await resolveEntryPlan(connection, profile, params, actorUserId);

  const [result] = await connection.execute<ResultSetHeader>(
    `INSERT INTO time_entry
       (profile_id, client_record_id, category_id, local_work_date, minutes, note,
        entry_method, role_snapshot, cost_rate_snapshot, billable_rate_snapshot,
        derived_billable, effective_billable, started_at_utc, ended_at_utc,
        source_system, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'argos', ?)`,
    [
      profile.id,
      plan.clientRecordId,
      params.categoryId,
      params.localWorkDate,
      plan.minutes,
      params.note,
      params.entryMethod,
      plan.roleSnapshot,
      plan.costRateSnapshot,
      plan.billableRateSnapshot,
      plan.derivedBillable ? 1 : 0,
      plan.effectiveBillable ? 1 : 0,
      params.startedAtUtc ?? null,
      params.endedAtUtc ?? null,
      actorUserId,
    ],
  );

  if (plan.exceedsDailyCap) {
    // Saved and flagged rather than rejected, because the elapsed time is real
    // (§13 decision 3). The flag itself is derived at read time from the day's
    // total, so nothing is stored here — this line only makes the breach
    // visible in the server log at the moment it happens.
    log.warn('time', `entry ${result.insertId} puts profile ${profile.id} at `
        + `${plan.totalMinutesForDate} minutes on ${params.localWorkDate}, over the 24-hour cap`);
  }

  // The audit event lives HERE rather than in each caller, so a new caller of
  // this write path cannot forget it — which is the point of there being one
  // write path at all (spec §4.2 step 6). The timer stop was the first caller to
  // prove that necessary: it called this function per midnight-split segment and
  // wrote no creating event for any of them.
  //
  // Always read with cost included, whatever the ACTING caller may see: the trail
  // is the record of what happened, and dropping the snapshotted rates because
  // this actor lacks canViewCost would make the event useless for the audit it
  // exists for. `canEditOthers: false` and the owner's own profile id are passed
  // because this payload's `canEdit` and `weekStatus` are incidental to the view
  // shape — they describe an actor's permissions at a moment, not a property of
  // the entry, and a reader of the trail should not take them for one.
  const forAudit = await readEntryViewById(connection, result.insertId, {
    includeCost: true,
    canEditOthers: false,
    ownProfileId: profile.id,
  });

  await writeAuditEvent(connection, {
    actorUserId,
    action: 'entry.create',
    recordType: 'time_entry',
    recordId: result.insertId,
    priorValue: null,
    newValue: forAudit as unknown as Record<string, unknown>,
    reason: null,
  });

  return result.insertId;
}

/**
 * Create one entry from the daily log (AC-1).
 *
 * The profile is resolved server-side and the caller's `profile_id` is never
 * read from the body — TE-01 links every entry to the authenticated member, and
 * parent spec §7 gives this endpoint no `canEditOthersTime` alternative.
 */
export async function createEntry(
  input: EntryCreateInput,
  actorUserId: number,
  capabilities: TimeCapabilities,
): Promise<EntryView> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const profile = await resolveOwnProfile(connection, actorUserId);

    const entryId = await planAndInsertEntry(connection, profile, {
      entryMethod: 'manual',
      localWorkDate: input.localWorkDate,
      clientRecordId: input.clientRecordId,
      categoryId: input.categoryId,
      minutes: input.minutes,
      note: input.note,
    }, actorUserId);

    // Read back through the same view the daily log uses. The creating audit
    // event is no longer written here — `planAndInsertEntry` writes it itself,
    // as part of the one write path (spec §4.2 step 6).
    const created = await readEntryViewById(connection, entryId, {
      includeCost: capabilities.canViewCost,
      canEditOthers: capabilities.canEditOthersTime,
      ownProfileId: profile.id,
    });

    await connection.commit();
    return created;
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}

/**
 * Who may change an entry (TE-08).
 *
 * A member may edit or delete their own; an admin holding
 * `canEditOthersTime` may edit anyone's. Returns nothing and throws, so a
 * caller cannot accidentally use the result as a boolean and invert it.
 *
 * A `NotFoundError` rather than a 403 for someone else's entry would leak
 * less, but every team member can already READ all time (TE-03, AC-6), so the
 * entry's existence is not a secret and naming the real reason is more useful.
 */
function assertMayEditEntry(
  entryProfileId: number,
  ownProfileId: number,
  capabilities: TimeCapabilities,
): void {
  if (entryProfileId === ownProfileId) return;
  if (capabilities.canEditOthersTime) return;
  throw new AuthorizationError('you may only change your own time entries');
}

/**
 * The entry's owner and date, WITHOUT a row lock.
 *
 * Deliberately unlocked, and read before `touchWeek`, so this path takes
 * `timesheet_week` before `time_entry` and therefore follows the same lock
 * order as `createEntry` (see `resolveEntryPlan`). Locking the entry row first —
 * which is the obvious way to write this — inverts that order and forms a
 * deadlock cycle with a concurrent create for the same member and date: the
 * create holds the week and waits on the entry-range gap lock, while this path
 * holds the entry row and waits on the week.
 *
 * The cost of reading unlocked is that the date can change under us between
 * here and the locking read below, which is why the caller re-checks it.
 *
 * The client and category are read here too, unlocked, so `updateEntry` can
 * resolve the `time_entity_config` row before any `time_entry` row is locked.
 * `deleteEntry` and the two billability-override functions ignore these two
 * fields — they never touch `time_entity_config` or `time_profile_rate`, so
 * they have no inversion to avoid.
 */
async function readEntryLocationUnlocked(
  connection: PoolConnection,
  entryId: number,
): Promise<{
  profileId: number;
  localWorkDate: LocalDate;
  clientRecordId: number;
  categoryId: number;
}> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT profile_id, local_work_date, client_record_id, category_id
       FROM time_entry WHERE id = ?`,
    [entryId],
  );

  const row = rows[0];
  if (!row) throw new NotFoundError(`no time entry with id ${entryId}`);

  const rawDate = row.local_work_date;
  const localWorkDate = rawDate instanceof Date
    ? `${rawDate.getFullYear()}-${String(rawDate.getMonth() + 1).padStart(2, '0')}-${String(rawDate.getDate()).padStart(2, '0')}`
    : String(rawDate);

  return {
    profileId: Number(row.profile_id),
    localWorkDate,
    clientRecordId: Number(row.client_record_id),
    categoryId: Number(row.category_id),
  };
}

/**
 * Edit one entry (TE-08).
 *
 * Three things happen here that a naive update would get wrong.
 *
 * 1. BOTH weeks are touched when the date moves. Either could be payment-locked
 *    and both change, so skipping the old one would let time leave a locked week.
 *    They are touched in date order, matching the module's rule that a path
 *    holding two locks of the same kind takes them in a deterministic order.
 *
 * 2. Billability is ALWAYS re-derived, because it derives from the client and
 *    category rather than from the rate table — parent spec §4.6's snapshot
 *    freeze does not cover it. Moving an entry from a billable client to
 *    StatBid must change it.
 *
 * 3. The rate re-resolves ONLY when the date changes (amendment A in the Phase 2
 *    design). §4.6 says edits never re-resolve snapshots and §13 decision 5 says
 *    the rate is the one effective for `local_work_date`; those agree until the
 *    date moves, and the amendment resolves it in favour of the snapshot always
 *    matching the date it sits on.
 *
 * An existing override is cleared when the client or category changed (§13
 * decision 32): the override was a judgment about a combination this entry no
 * longer has, and a surviving reason would describe an entity that is not there.
 *
 * A timer entry's `started_at_utc`/`ended_at_utc` are deliberately left alone
 * here even when `minutes` changes: that interval is what the timer actually
 * observed, and rewriting it to match an edited duration would fabricate an
 * observation that never happened.
 *
 * Everything the edit does once a profile and an open transaction already
 * exist — split out of `updateEntry` so an APPENDING TIMER's stop can grow an
 * entry inside its OWN transaction, rather than nesting a second pooled
 * connection inside an open one (see `readWeek`'s doc comment for how that can
 * wedge the whole pool). Exactly the extraction
 * `stopRunningTimerOnConnection` already is, for the same reason.
 *
 * Pure extraction, no behaviour change: `updateEntry` below is now a thin
 * wrapper — own connection, resolve the caller's own profile, delegate here,
 * commit — and this is its former body from the location read onward.
 *
 * `extras` is the one addition, and both of its fields exist for the append.
 *
 * `reasonOverride`: the audit reason was computed here and was null unless an
 * override had been cleared. An append needs to say why the minutes moved.
 *
 * `addMinutes`: minutes to ADD to whatever the entry currently holds, instead
 * of `patch.minutes` replacing it. This is not a convenience — it is the only
 * safe way to append. Reading the entry's minutes in the caller and passing
 * `prior + span` as an absolute value is a LOST UPDATE: the read would happen
 * outside this function's `FOR UPDATE` on the row, so a concurrent edit
 * committed in between would be silently overwritten. The same hazard
 * `priorView`'s own doc comment below describes, and it changes what a payment
 * batch pays. Resolved here instead, against the locked `priorView`.
 */
export async function updateEntryOnConnection(
  connection: PoolConnection,
  profile: TimeProfile,
  entryId: number,
  patch: EntryUpdateInput,
  actorUserId: number,
  capabilities: TimeCapabilities,
  extras: { reasonOverride?: string | null; addMinutes?: number } = {},
): Promise<EntryView> {
  const reasonOverride = extras.reasonOverride ?? null;
  // Unlocked first, so this path takes `timesheet_week` before `time_entry`
  // — see `readEntryLocationUnlocked`'s doc comment for the deadlock this
  // avoids.
  const unlocked = await readEntryLocationUnlocked(connection, entryId);
  assertMayEditEntry(unlocked.profileId, profile.id, capabilities);

  // Lock order: `time_entity_config` must be taken BEFORE `time_entry`, and the
  // authoritative entry read below takes an entry-row lock — so the config row
  // is resolved here, from the unlocked read, rather than later inside
  // `resolveEntryPlan`. Without this the sequence is week -> entry -> config,
  // which cycles against a concurrent `createEntry` for the same client whose
  // config row does not exist yet: that transaction holds the config insert and
  // waits on this one's week or entry-range lock, while this one holds those and
  // waits on the config insert. `stopTimer` hoists the same call for the same
  // reason.
  //
  // The target entity is derived the same way `resolveEntryPlan` will derive it,
  // through the same pure `resolveEntityForCategory`, so the two cannot disagree
  // about which row to read. The staleness check after the locking read below is
  // what makes reading these values unlocked safe.
  const targetCategoryId = patch.categoryId ?? unlocked.categoryId;
  const [targetCategoryRows] = await connection.execute<RowDataPacket[]>(
    `SELECT category_type FROM time_category WHERE id = ?`,
    [targetCategoryId],
  );
  const targetCategoryRow = targetCategoryRows[0];
  if (!targetCategoryRow) throw new NotFoundError(`no category with id ${targetCategoryId}`);
  const targetCategoryType = String(targetCategoryRow.category_type) as TimeCategoryType;

  const targetClientRecordId = resolveEntityForCategory(
    targetCategoryType,
    patch.clientRecordId ?? unlocked.clientRecordId,
    targetCategoryType === 'leave' ? await resolveInternalEntity(connection) : null,
  );
  await resolveEntityBillability(connection, targetClientRecordId, actorUserId);

  // Which week(s) to touch is decided from the UNLOCKED date read
  // (`unlocked.localWorkDate`), not from the authoritative entry view taken
  // further down — `touchWeek` must run, and `timesheet_week` must be
  // locked, before any `time_entry` row is locked (see
  // `readEntryLocationUnlocked`'s doc comment), so this decision is
  // necessarily best-effort. The staleness check right after the locking
  // read below is what catches it having picked the wrong week.
  const nextDateUnlocked = patch.localWorkDate ?? unlocked.localWorkDate;
  const dateMayHaveChanged = nextDateUnlocked !== unlocked.localWorkDate;
  const weeksToTouch = dateMayHaveChanged
    ? [unlocked.localWorkDate, nextDateUnlocked].sort()
    : [unlocked.localWorkDate];
  for (const date of weeksToTouch) {
    await touchWeek(connection, unlocked.profileId, date, actorUserId);
  }

  // The authoritative, locked read — now that the week lock(s) are held.
  const owner = await readEntryOwner(connection, entryId);

  // The location read above was unlocked, so the entry's date could have moved
  // between it and the lock we now hold — in which case we touched the wrong
  // week and the right one is still untouched. Re-touching it here would take
  // `timesheet_week` AFTER `time_entry` and reintroduce exactly the deadlock
  // cycle this ordering exists to avoid, so refuse instead. It is a 409
  // because a retry will succeed: the second attempt reads the new date.
  if (weekStartFor(owner.localWorkDate) !== weekStartFor(unlocked.localWorkDate)) {
    throw new ConflictError(
      'This entry was changed by someone else while you were saving. Try again.',
    );
  }

  // The authoritative entry view, read AFTER the staleness assertion above,
  // now that `readEntryOwner`'s `FOR UPDATE` on this row is held. A PLAIN
  // read here — which is what this used to be — returns the view fixed
  // BEFORE that lock: InnoDB's consistent-read view is unaffected by locks
  // this transaction holds, so a plain SELECT can still describe a row
  // version a concurrent writer already replaced and committed. Every field
  // below that defaults from `priorView` when the patch omits it —
  // `nextClient`, `nextCategory`, `nextMinutes`, `nextNote` — would then
  // silently REVERT that concurrent edit rather than build on top of it: a
  // lost update on `minutes` changes what a payment batch pays. `forUpdate:
  // true` makes this the same locked row `readEntryOwner` just confirmed.
  const priorView = await readEntryViewById(connection, entryId, {
    includeCost: true,
    canEditOthers: capabilities.canEditOthersTime,
    ownProfileId: profile.id,
  }, true);

  const nextDate = patch.localWorkDate ?? priorView.localWorkDate;
  const nextClient = patch.clientRecordId ?? priorView.clientRecordId;
  const nextCategory = patch.categoryId ?? priorView.categoryId;
  // `addMinutes` is resolved HERE, against the row `readEntryOwner` has locked
  // and `priorView` re-read under that lock — see the doc comment above for
  // why an append cannot pre-compute this in its caller.
  const nextMinutes = extras.addMinutes !== undefined
    ? priorView.minutes + extras.addMinutes
    : (patch.minutes ?? priorView.minutes);
  const nextNote = 'note' in patch ? (patch.note ?? null) : priorView.note;

  const dateChanged = nextDate !== priorView.localWorkDate;

  // The client and category used to resolve the config row above were read
  // UNLOCKED. Unlike the date, there is deliberately no re-check of them here.
  // If either moved under us before the entry-row lock was taken, the config
  // row resolved (and possibly created) above is not the row `resolveEntryPlan`
  // will read below — which would then take `time_entity_config` AFTER
  // `time_entry`, reintroducing the inversion this hoist exists to prevent. The
  // consequence is an InnoDB deadlock and a rolled-back transaction, not a
  // corrupted one: a retryable failure like the date check above throws
  // on purpose.
  //
  // The window needs two things at once: a concurrent client-or-category
  // change on THIS entry, and the newly targeted client having no
  // `time_entity_config` row yet. Phase 1's seeder gave all 102 clients a row,
  // so only a client added since that seeder last ran can qualify.
  //
  // Catching it here isn't possible with a plain read, for the same MVCC reason
  // `resolveEntityBillability` documents in `entityConfig.ts`: a plain SELECT
  // sees the transaction's snapshot, not the latest committed row, so it cannot
  // detect a concurrent change the way `readEntryOwner`'s `FOR UPDATE` read
  // does for the date. Detecting it would mean extending `readEntryOwner` to
  // also return the client and category under `FOR UPDATE` — and that function
  // is shared by four call sites. Leaving this window open rather than
  // extending a shared function to close it is a deliberate, owner-approved
  // choice, not an oversight.

  // The full resolution runs against the entry's OWNER, not the actor: an
  // admin editing someone else's time must snapshot that person's rate, not
  // their own.
  const ownerProfile: TimeProfile = owner.profileId === profile.id
    ? profile
    : await readProfileById(connection, owner.profileId);

  const plan = await resolveEntryPlan(connection, ownerProfile, {
    entryMethod: priorView.entryMethod,
    localWorkDate: nextDate,
    clientRecordId: nextClient,
    categoryId: nextCategory,
    minutes: nextMinutes,
    note: nextNote,
    excludeEntryId: entryId,
  }, actorUserId);

  // Compared AFTER resolution, against plan.clientRecordId rather than the
  // requested id: a leave category coerces the entity to StatBid, so a caller
  // echoing back the original client id on an unrelated edit would otherwise
  // read as an entity change and clear an admin's override for nothing.
  const entityChanged = plan.clientRecordId !== priorView.clientRecordId
    || nextCategory !== priorView.categoryId;

  // Amendment A: the rate snapshot moves only with the date. Otherwise the
  // frozen values stay exactly as they were, even though `plan` recomputed
  // them — recomputing is unavoidable because the plan also produces the
  // billability and the cap verdict.
  const roleSnapshot = dateChanged ? plan.roleSnapshot : priorView.roleSnapshot;
  const costRate = dateChanged ? plan.costRateSnapshot : priorView.costRateSnapshot;
  const billableRate = dateChanged ? plan.billableRateSnapshot : priorView.billableRateSnapshot;
  if (costRate === undefined || billableRate === undefined) {
    // priorView was read with includeCost: true, so these are always present.
    throw new Error('prior entry view is missing its cost snapshots');
  }

  // The override survives a minutes/note/date-only edit and is cleared by an
  // entity or category change.
  const clearOverride = entityChanged && priorView.isOverridden;
  const effectiveBillable = clearOverride || !priorView.isOverridden
    ? plan.derivedBillable
    : priorView.effectiveBillable;

  await connection.execute(
    `UPDATE time_entry
        SET client_record_id = ?, category_id = ?, local_work_date = ?, minutes = ?,
            note = ?, role_snapshot = ?, cost_rate_snapshot = ?, billable_rate_snapshot = ?,
            derived_billable = ?, effective_billable = ?,
            billability_override_reason = CASE WHEN ? THEN NULL ELSE billability_override_reason END,
            billability_override_by = CASE WHEN ? THEN NULL ELSE billability_override_by END,
            billability_override_at = CASE WHEN ? THEN NULL ELSE billability_override_at END
      WHERE id = ?`,
    [
      plan.clientRecordId, nextCategory, nextDate, plan.minutes, nextNote,
      roleSnapshot, costRate, billableRate,
      plan.derivedBillable ? 1 : 0, effectiveBillable ? 1 : 0,
      clearOverride ? 1 : 0, clearOverride ? 1 : 0, clearOverride ? 1 : 0,
      entryId,
    ],
  );

  if (plan.exceedsDailyCap) {
    // Same server-log trace `planAndInsertEntry` leaves on a create — without
    // this, editing a timer or import entry over the 24-hour cap would leave
    // no trace at all, since a manual entry over the cap is rejected earlier
    // by `planEntry` and never reaches here.
    log.warn('time', `entry ${entryId} update puts profile ${owner.profileId} at `
        + `${plan.totalMinutesForDate} minutes on ${nextDate}, over the 24-hour cap`);
  }

  // What the caller gets back, shaped to their capability.
  const updated = await readEntryViewById(connection, entryId, {
    includeCost: capabilities.canViewCost,
    canEditOthers: capabilities.canEditOthersTime,
    ownProfileId: profile.id,
  });

  // The audit payload always carries cost, whatever this actor may see: the
  // trail is the record of what happened, and dropping the snapshotted rates
  // because this caller lacks canViewCost would make the event useless for
  // the audit it exists for. The ternary means a cost-capable caller pays for
  // no second query.
  const updatedForAudit = capabilities.canViewCost
    ? updated
    : await readEntryViewById(connection, entryId, {
      includeCost: true,
      canEditOthers: capabilities.canEditOthersTime,
      ownProfileId: profile.id,
    });

  await writeAuditEvent(connection, {
    actorUserId,
    action: 'entry.update',
    recordType: 'time_entry',
    recordId: entryId,
    priorValue: priorView as unknown as Record<string, unknown>,
    newValue: updatedForAudit as unknown as Record<string, unknown>,
    // The one place an entry.update carries a reason: the override was
    // dropped as a consequence of the edit, and the trail should say so
    // rather than leaving a reader to infer it from two billability values.
    //
    // The cleared override still WINS over `reasonOverride`. An appending
    // timer supplies the latter to say why the minutes moved, but a dropped
    // override is a consequence the member did not ask for and is the more
    // important thing for a reader of this event to see.
    reason: clearOverride
      ? 'billability override cleared because the entity or category changed'
      : reasonOverride,
  });

  // No commit and no release: both belong to whoever opened the transaction.
  // `updateEntry` below does it for an ordinary edit; the timer stop does it
  // for an append, after its own writes have joined this one.
  return updated;
}

/**
 * Edit one entry, owning the connection and the transaction.
 *
 * Thin wrapper around `updateEntryOnConnection` — resolves the CALLER's own
 * profile, which is the one thing a self-service edit does that an appending
 * timer's stop does not, and delegates the rest. Same shape as `stopTimer`
 * around `stopRunningTimerOnConnection`.
 */
export async function updateEntry(
  entryId: number,
  patch: EntryUpdateInput,
  actorUserId: number,
  capabilities: TimeCapabilities,
): Promise<EntryView> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const profile = await resolveOwnProfile(connection, actorUserId);
    const updated = await updateEntryOnConnection(
      connection, profile, entryId, patch, actorUserId, capabilities,
    );

    await connection.commit();
    return updated;
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}

/**
 * Delete one entry (TE-08).
 *
 * Hard delete — there is no `deleted_at`, because a soft-delete column would add
 * `AND deleted_at IS NULL` to every query in the module forever and omitting it
 * once would silently corrupt a report (§13 decision 15). That makes this audit
 * event's `prior_value` the ONLY surviving record of the row, so it is read with
 * cost included regardless of the actor's own permissions and captures the full
 * view.
 */
export async function deleteEntry(
  entryId: number,
  actorUserId: number,
  capabilities: TimeCapabilities,
): Promise<void> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const profile = await resolveOwnProfile(connection, actorUserId);

    // Unlocked first, so this path takes `timesheet_week` before `time_entry`
    // — see `readEntryLocationUnlocked`'s doc comment for the deadlock this
    // avoids.
    const unlocked = await readEntryLocationUnlocked(connection, entryId);
    assertMayEditEntry(unlocked.profileId, profile.id, capabilities);

    await touchWeek(connection, unlocked.profileId, unlocked.localWorkDate, actorUserId);

    // The authoritative, locked read — now that the week lock is held.
    const owner = await readEntryOwner(connection, entryId);

    // The location read above was unlocked, so the entry's date could have
    // moved between it and the lock we now hold, in which case we touched the
    // wrong week. Re-touching here would take `timesheet_week` after
    // `time_entry` and reintroduce the deadlock this ordering avoids, so
    // refuse instead — a retry will succeed, reading the new date.
    if (weekStartFor(owner.localWorkDate) !== weekStartFor(unlocked.localWorkDate)) {
      throw new ConflictError(
        'This entry was changed by someone else while you were saving. Try again.',
      );
    }

    // The authoritative prior view, read AFTER the staleness assertion above,
    // now that `readEntryOwner`'s `FOR UPDATE` on this row is held. A PLAIN
    // read here would return the view fixed BEFORE that lock — InnoDB's
    // consistent-read view is unaffected by locks this transaction holds, so
    // it can still describe a row version a concurrent writer already
    // replaced. `prior_value` on the audit event is the ONLY surviving record
    // of this row once the DELETE below runs (there is no `deleted_at`), so a
    // stale one here would record content that was never actually deleted.
    // `forUpdate: true` makes this the same locked row `readEntryOwner` just
    // confirmed.
    const prior = await readEntryViewById(connection, entryId, {
      includeCost: true,
      canEditOthers: capabilities.canEditOthersTime,
      ownProfileId: profile.id,
    }, true);

    await connection.execute(`DELETE FROM time_entry WHERE id = ?`, [entryId]);

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'entry.delete',
      recordType: 'time_entry',
      recordId: entryId,
      priorValue: prior as unknown as Record<string, unknown>,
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
 * Refuse an override on a payment-locked week, without flipping a submitted one.
 *
 * AMENDMENT B to the parent spec. §4.6 says every mutation calls `touchWeek`,
 * which would also move a submitted week to `resubmission_required`. This path
 * deliberately does not, for two reasons:
 *
 * - §5.5 excludes resubmission-required weeks from payment preparation, so
 *   flipping would let an admin's billability correction silently pull a week
 *   out of payroll and delay someone's pay.
 * - Submission is the member's acknowledgement that HOURS AND LEAVE are
 *   complete (Requirements §6). An override changes neither, so there is
 *   nothing for the member to re-acknowledge.
 *
 * The payment lock still applies: a locked week's figures were used to pay
 * someone, and changing what they billed after the fact is exactly what TS-10
 * exists to prevent.
 */
async function assertWeekAcceptsOverride(
  connection: PoolConnection,
  profileId: number,
  localWorkDate: LocalDate,
): Promise<void> {
  const weekStart = weekStartFor(localWorkDate);
  const week = await readWeekStatus(connection, profileId, weekStart);

  // Reuses the shared verdict rather than comparing to 'payment_locked' by
  // hand, so a future status that should also block a write blocks this path
  // too without anyone having to remember it.
  if (decideWeekTouch(week.status) === 'reject') {
    throw new ConflictError(
      `the week of ${weekStart} is locked for payment, so its billability cannot be changed. `
        + 'An admin can reopen it with a reason.',
    );
  }
}

/**
 * Override an entry's derived billability (BL-04, AC-5).
 *
 * The reason is mandatory and is written in BOTH places: onto the entry, where
 * a reader of the row can see it, and onto the audit event, where the trail
 * records why the change was made. This and `clearBillabilityOverride` are the
 * FIRST two events in the module to populate `time_audit_event.reason` — the
 * other actions all pass null, so the trail has so far answered who, from what
 * and to what, but never why. This is the pattern the rest of the module copies.
 *
 * `billability_override_at` comes from `UTC_TIMESTAMP()` rather than the Node
 * clock, so it agrees with the audit event's own `occurred_at_utc` and a skewed
 * app server cannot order the two inconsistently.
 *
 * Follows the same lock order as `updateEntry`/`deleteEntry`: the location read
 * is unlocked and taken before `assertWeekAcceptsOverride` locks
 * `timesheet_week`, so the authoritative, locking `readEntryOwner` (which locks
 * `time_entry`) runs last. Locking the entry first — the order the parent
 * ticket's brief originally described — inverts the module's fixed lock order
 * and forms a deadlock cycle with a concurrent `createEntry` for the same
 * member and date: the create holds the week and waits on the entry-range gap
 * lock, while this path would hold the entry row and wait on the week.
 */
export async function setBillabilityOverride(
  entryId: number,
  input: BillabilityOverrideInput,
  actorUserId: number,
  capabilities: TimeCapabilities,
): Promise<EntryView> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const profile = await resolveOwnProfile(connection, actorUserId);

    // Unlocked first, so this path takes `timesheet_week` before `time_entry`
    // — see `readEntryLocationUnlocked`'s doc comment for the deadlock this
    // avoids.
    const unlocked = await readEntryLocationUnlocked(connection, entryId);
    await assertWeekAcceptsOverride(connection, unlocked.profileId, unlocked.localWorkDate);

    // The authoritative, locked read — now that the week lock is held.
    const owner = await readEntryOwner(connection, entryId);

    // The location read above was unlocked, so the entry's date could have moved
    // between it and the lock we now hold — in which case the week we checked is
    // not the week this entry is in. Re-checking the right one here would take
    // `timesheet_week` AFTER `time_entry` and reintroduce the deadlock cycle this
    // ordering exists to avoid, so refuse instead. A retry reads the new date.
    if (weekStartFor(owner.localWorkDate) !== weekStartFor(unlocked.localWorkDate)) {
      throw new ConflictError(
        'This entry was changed by someone else while you were saving. Try again.',
      );
    }

    // Read with `forUpdate: true`, now that `readEntryOwner`'s `FOR UPDATE` on
    // this row is held. A PLAIN read here would use this transaction's
    // existing REPEATABLE READ view, which can predate a commit the locking
    // read has already seen — so the audit event would record a PRE-LOCK
    // snapshot as the prior value. `updateEntry` and `clearBillabilityOverride`
    // both already do this; this was the one that was missed.
    const prior = await readEntryViewById(connection, entryId, {
      includeCost: true,
      canEditOthers: capabilities.canEditOthersTime,
      ownProfileId: profile.id,
    }, true);

    await connection.execute(
      `UPDATE time_entry
          SET effective_billable = ?,
              billability_override_reason = ?,
              billability_override_by = ?,
              billability_override_at = UTC_TIMESTAMP()
        WHERE id = ?`,
      [input.effectiveBillable ? 1 : 0, input.reason, actorUserId, entryId],
    );

    // Both endpoints require `canOverrideBillability`, which resolves from the
    // same admin flag as `canViewCost` — so a caller who reached here can
    // already see cost. That coupling is stated here rather than assumed: if a
    // third permission tier later separates them, this needs the same
    // cost-omitted re-read `updateEntry` does.
    const updated = await readEntryViewById(connection, entryId, {
      includeCost: true,
      canEditOthers: capabilities.canEditOthersTime,
      ownProfileId: profile.id,
    });

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'billability.override',
      recordType: 'time_entry',
      recordId: entryId,
      priorValue: prior as unknown as Record<string, unknown>,
      newValue: updated as unknown as Record<string, unknown>,
      reason: input.reason,
    });

    await connection.commit();
    return updated;
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}

/**
 * Return an entry to its derived billability (Phase 2 design decision 33).
 *
 * The reason is mandatory here too. Without a clear path, undoing an override
 * would mean posting one whose value happens to equal the derived value, and the
 * entry would keep its override metadata forever — indistinguishable in every
 * report from a live override.
 *
 * `derived_billable` is read from the row rather than recomputed. It was
 * snapshotted at creation and re-derived on every edit, so it is already
 * correct for this entry's current client and category, and recomputing it here
 * would mean resolving the entity config again for no gain.
 *
 * Same lock order as `setBillabilityOverride` above — see that function's doc
 * comment for the deadlock this avoids.
 */
export async function clearBillabilityOverride(
  entryId: number,
  input: BillabilityClearInput,
  actorUserId: number,
  capabilities: TimeCapabilities,
): Promise<EntryView> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const profile = await resolveOwnProfile(connection, actorUserId);

    // Unlocked first, so this path takes `timesheet_week` before `time_entry`
    // — see `readEntryLocationUnlocked`'s doc comment for the deadlock this
    // avoids.
    const unlocked = await readEntryLocationUnlocked(connection, entryId);
    await assertWeekAcceptsOverride(connection, unlocked.profileId, unlocked.localWorkDate);

    // The authoritative, locked read — now that the week lock is held.
    const owner = await readEntryOwner(connection, entryId);

    // The location read above was unlocked, so the entry's date could have moved
    // between it and the lock we now hold — in which case the week we checked is
    // not the week this entry is in. Re-checking the right one here would take
    // `timesheet_week` AFTER `time_entry` and reintroduce the deadlock cycle this
    // ordering exists to avoid, so refuse instead. A retry reads the new date.
    if (weekStartFor(owner.localWorkDate) !== weekStartFor(unlocked.localWorkDate)) {
      throw new ConflictError(
        'This entry was changed by someone else while you were saving. Try again.',
      );
    }

    // Read AFTER the staleness assertion above, with `forUpdate: true` — now
    // that `readEntryOwner`'s `FOR UPDATE` on this row is held. A PLAIN read
    // here would return the view fixed BEFORE that lock: InnoDB's
    // consistent-read view is unaffected by locks this transaction holds, so
    // the `isOverridden` guard below could refuse to clear an override a
    // concurrent write just set, or clear one a concurrent write already
    // cleared — either way, acting on a version of the row this transaction
    // no longer actually holds.
    const prior = await readEntryViewById(connection, entryId, {
      includeCost: true,
      canEditOthers: capabilities.canEditOthersTime,
      ownProfileId: profile.id,
    }, true);

    if (!prior.isOverridden) {
      throw new ConflictError('this entry has no billability override to clear');
    }

    await connection.execute(
      `UPDATE time_entry
          SET effective_billable = derived_billable,
              billability_override_reason = NULL,
              billability_override_by = NULL,
              billability_override_at = NULL
        WHERE id = ?`,
      [entryId],
    );

    // Both endpoints require `canOverrideBillability`, which resolves from the
    // same admin flag as `canViewCost` — so a caller who reached here can
    // already see cost. That coupling is stated here rather than assumed: if a
    // third permission tier later separates them, this needs the same
    // cost-omitted re-read `updateEntry` does.
    const updated = await readEntryViewById(connection, entryId, {
      includeCost: true,
      canEditOthers: capabilities.canEditOthersTime,
      ownProfileId: profile.id,
    });

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'billability.clear',
      recordType: 'time_entry',
      recordId: entryId,
      priorValue: prior as unknown as Record<string, unknown>,
      newValue: updated as unknown as Record<string, unknown>,
      reason: input.reason,
    });

    await connection.commit();
    return updated;
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}
