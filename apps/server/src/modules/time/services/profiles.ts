// apps/server/src/modules/time/services/profiles.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { LocalDate, ProfileWithRate, TimeProfile } from '@argos/types';
import { argosPool } from '../../../config/database';
import { mapProfileRow, mapRateViewRow } from './rowMappers';
import { rateColumnsFor } from './rateColumns';
import { pickLatestRateRow } from './rateSelection';
import { ConflictError, NotFoundError, ValidationError } from './writeErrors';
import { writeAuditEvent } from './auditWriter';
import { rollbackAndRethrow } from './transactions';

/**
 * Profiles with the rate effective on `asOf`.
 *
 * `options.includeCost` chooses the column list before any row is read, which
 * is what spec §2.2 means by "enforced by omission". The list is assembled from
 * two module-level constants and a boolean — no request value reaches the SQL
 * string, so this is not value interpolation.
 *
 * The "greatest effective_from at or before `asOf`" rule filters to
 * `effective_from <= ?` in SQL, then picks each profile's winning row with
 * `pickLatestRateRow` (rateSelection.ts) rather than by calling
 * `resolveRateFor` (services/rates.ts). That function's signature takes
 * `TimeProfileRate[]` with `costRate` and `billableRate` required, which a
 * cost-omitted view cannot satisfy. Widening that signature was rejected
 * because it would ripple into every other caller of `resolveRateFor` across
 * Phases 2-4 to accommodate this one Phase 1b view. This is a deliberate
 * second expression of the same rule — if the rule ever changes, both
 * `pickLatestRateRow` and `resolveRateFor` must change together.
 */
export async function listProfiles(
  asOf: LocalDate,
  options: { includeCost: boolean },
): Promise<ProfileWithRate[]> {
  const columns = rateColumnsFor(options.includeCost);

  const connection = await argosPool.getConnection();
  try {
    const [profileRows] = await connection.execute<RowDataPacket[]>(
      `SELECT id, user_id, display_name, timezone, is_paid_hourly,
              is_active, tracking_start_date
         FROM time_profile
        ORDER BY is_active DESC, display_name`,
    );

    const [rateRows] = await connection.execute<RowDataPacket[]>(
      `SELECT ${columns.join(', ')}
         FROM time_profile_rate
        WHERE effective_from <= ?
        ORDER BY profile_id, effective_from`,
      [asOf],
    );

    return profileRows.map((profileRow) => {
      const profile = mapProfileRow(profileRow);
      const chosen = pickLatestRateRow(rateRows, profile.id);
      return {
        profile,
        effectiveRate: chosen === null ? null : mapRateViewRow(chosen, options.includeCost),
      };
    });
  } finally {
    connection.release();
  }
}

/**
 * The profile for a user id, or null when there is none.
 *
 * The lenient half of `resolveOwnProfile`. A read that should degrade rather
 * than fail — the running timer, which is simply absent for someone with no
 * profile — uses this; anything about to WRITE uses `resolveOwnProfile`, which
 * turns the same absence into a message naming the fix.
 */
export async function findProfileByUserId(
  connection: PoolConnection,
  userId: number,
): Promise<TimeProfile | null> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT id, user_id, display_name, timezone, is_paid_hourly,
            is_active, tracking_start_date
       FROM time_profile WHERE user_id = ?`,
    [userId],
  );

  const row = rows[0];
  if (!row) return null;

  return mapProfileRow(row);
}

/**
 * The caller's own time profile.
 *
 * `profile_id` is never accepted from a request body. Parent spec §7 gives
 * `POST /entries` the bare `access` capability with no `canEditOthersTime`
 * alternative, and TE-01 links every entry to the *authenticated* team member,
 * so the only profile an entry can be created against is the one resolved here.
 * Admin-on-behalf work happens through PATCH and DELETE, where the spec puts it.
 *
 * Both failures are `ConflictError` (409) rather than 403 or 404: the caller is
 * authenticated and permitted, and the state that forbids the write is
 * fixable by an admin — so the message names the fix.
 *
 * Takes the caller's connection so it runs inside their transaction and cannot
 * observe a profile that a concurrent deactivation has since changed.
 */
export async function resolveOwnProfile(
  connection: PoolConnection,
  userId: number,
): Promise<TimeProfile> {
  const profile = await findProfileByUserId(connection, userId);
  if (!profile) {
    throw new ConflictError(
      'You do not have a time profile yet, so time cannot be recorded against you. '
        + 'An admin can create one under Time Tracking > Profiles.',
    );
  }

  if (!profile.isActive) {
    throw new ConflictError(
      'Your time profile is inactive, so new time cannot be recorded. '
        + 'An admin can reactivate it under Time Tracking > Profiles.',
    );
  }
  return profile;
}

/**
 * One profile by id, for an admin acting on someone else's entry.
 *
 * Separate from `resolveOwnProfile` because the two failures mean different
 * things: no profile for the CALLER is a fixable state (`ConflictError`), while
 * a missing profile for an id read off an existing entry row is a broken foreign
 * key (`NotFoundError`). An inactive profile is returned rather than refused —
 * an admin must be able to correct a departed member's history (HM-01).
 */
export async function readProfileById(
  connection: PoolConnection,
  profileId: number,
): Promise<TimeProfile> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT id, user_id, display_name, timezone, is_paid_hourly,
            is_active, tracking_start_date
       FROM time_profile WHERE id = ?`,
    [profileId],
  );

  const row = rows[0];
  if (!row) throw new NotFoundError(`no time profile with id ${profileId}`);
  return mapProfileRow(row);
}

/**
 * Set the caller's OWN profile timezone.
 *
 * Self-service on purpose: correcting your own zone is not an administrative act,
 * and requiring `canManageProfiles` would mean every distributed team member had
 * to ask an admin before they could log a single correct day. The profile is
 * resolved from the session, so there is no id to supply and no one else's row to
 * reach.
 *
 * Validation is delegated to the platform rather than a hand-kept list: an
 * unknown IANA zone makes `Intl.DateTimeFormat` throw, which is a better check
 * than any array this module could maintain.
 *
 * Audited as `profile.update` with the prior and new zone, because it changes
 * which Monday-to-Sunday week the member's future hours land in — and entries
 * already written keep the local dates they were recorded under, so the trail is
 * the only thing that explains a discontinuity in someone's weeks.
 */
export async function updateOwnTimezone(
  userId: number,
  timezone: string,
  actorUserId: number,
): Promise<TimeProfile> {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: timezone });
  } catch {
    throw new ValidationError(`${timezone} is not a recognised IANA timezone`);
  }

  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const prior = await resolveOwnProfile(connection, userId);

    await connection.execute(
      `UPDATE time_profile SET timezone = ? WHERE id = ?`,
      [timezone, prior.id],
    );

    const updated = await readProfileById(connection, prior.id);

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'profile.update',
      recordType: 'time_profile',
      recordId: prior.id,
      priorValue: { timezone: prior.timezone },
      newValue: { timezone: updated.timezone },
      reason: 'timezone corrected by the team member from their browser',
    });

    await connection.commit();
    return updated;
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}
