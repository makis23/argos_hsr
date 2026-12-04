// apps/server/src/modules/time/services/profitability/myClientsService.ts
import type { RowDataPacket } from 'mysql2/promise';
import type { AttributionContext, MyClientsInputs, MyClientsPerson, MyClientsView, RoleStint, WebsiteRole } from '@argos/types';
import { argosPool } from '../../../../config/database';
import { localDateIn } from '../timer';
import { attributeEntry } from './attribution';
import { ForecastRequestError, assertMonth } from './forecastSnapshot';
import { composeMyClients } from './myClients';

interface ProfileRow { id: number; userId: number | null; displayName: string; timezone: string; coachProfileId: number | null }

async function readProfile(where: 'user_id' | 'id', value: number): Promise<ProfileRow | null> {
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT id, user_id, display_name, timezone, coach_profile_id FROM time_profile WHERE ${where === 'id' ? 'id' : 'user_id'} = ?`,
    [value],
  );
  const r = rows[0];
  return r ? {
    id: Number(r.id), userId: r.user_id === null ? null : Number(r.user_id), displayName: String(r.display_name),
    timezone: String(r.timezone), coachProfileId: r.coach_profile_id === null ? null : Number(r.coach_profile_id),
  } : null;
}

/**
 * The people whose page the viewer may open (R4.5): themselves, the team members they coach
 * (time_profile.coach_profile_id), or every active profile with an Argos account for a Time admin.
 */
export async function listMyClientsPeople(viewerUserId: number, isAdmin: boolean): Promise<MyClientsPerson[]> {
  const viewer = await readProfile('user_id', viewerUserId);
  if (!viewer && !isAdmin) throw new ForecastRequestError('You have no time profile', 404);
  const [rows] = await argosPool.query<RowDataPacket[]>(
    isAdmin
      ? 'SELECT id, display_name FROM time_profile WHERE is_active = 1 AND user_id IS NOT NULL ORDER BY display_name'
      : 'SELECT id, display_name FROM time_profile WHERE is_active = 1 AND (id = ? OR coach_profile_id = ?) ORDER BY display_name',
    isAdmin ? [] : [viewer!.id, viewer!.id],
  );
  return rows.map((r) => ({ profileId: Number(r.id), displayName: String(r.display_name), isSelf: Number(r.id) === viewer?.id }));
}

/**
 * One person's My Clients month. The viewer may open their own, a coachee's, or (admin) anyone's.
 * Hours only: nothing read or returned here is a cost, rate or margin (R4.4).
 */
export async function buildMyClients(
  viewerUserId: number, isAdmin: boolean, profileId: number | null, monthParam: string | null,
): Promise<MyClientsView> {
  const viewer = await readProfile('user_id', viewerUserId);
  const target = profileId === null ? viewer : await readProfile('id', profileId);
  if (!target) throw new ForecastRequestError(profileId === null ? 'You have no time profile' : 'Profile not found', 404);
  const allowed = isAdmin || target.id === viewer?.id || (viewer !== null && target.coachProfileId === viewer.id);
  if (!allowed) throw new ForecastRequestError('You can only open your own page or your coachees\'', 403);

  const today = localDateIn(new Date(), target.timezone);
  const month = monthParam ?? `${today.slice(0, 7)}-01`;
  assertMonth(month);
  const [y, m] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10);

  const [entries] = await argosPool.query<RowDataPacket[]>(
    `SELECT te.client_record_id, DATE_FORMAT(te.local_work_date, '%Y-%m-%d') AS work_date, te.minutes, tc.code AS category_code
       FROM time_entry te
       JOIN time_category tc ON tc.id = te.category_id
       JOIN clients c ON c.record_id = te.client_record_id
      WHERE te.profile_id = ? AND te.local_work_date BETWEEN ? AND ?
        AND tc.category_type <> 'leave' AND c.entity_type = 'external'`,
    [target.id, month, lastDay],
  );
  const [clientRows] = await argosPool.query<RowDataPacket[]>('SELECT record_id, name FROM clients');
  const [siteRows] = await argosPool.query<RowDataPacket[]>(
    'SELECT c.record_id, w.id AS website_id FROM clients c JOIN websites w ON CAST(w.client_id AS CHAR) = c.id',
  );
  const userId = target.userId ?? -1; // a history-only profile holds no role
  const [stintRows] = await argosPool.query<RowDataPacket[]>(
    `SELECT website_id, role, user_id, split_pct, DATE_FORMAT(effective_from, '%Y-%m-%d') AS effective_from,
            DATE_FORMAT(effective_to, '%Y-%m-%d') AS effective_to
       FROM website_role_assignment
      WHERE user_id = ? AND effective_from <= ? AND (effective_to IS NULL OR effective_to > ?)`,
    [userId, lastDay, month],
  );
  const [forecastRows] = await argosPool.query<RowDataPacket[]>(
    'SELECT website_id, role, COALESCE(override_hours, calculated_hours) AS hours FROM website_role_forecast WHERE forecast_month = ?',
    [month],
  );
  const [capacityRows] = await argosPool.query<RowDataPacket[]>(
    'SELECT trailing_avg_rounded FROM benefit_weekly_tier WHERE profile_id = ? ORDER BY week_start_date DESC LIMIT 1',
    [target.id],
  );

  const websitesByClient = new Map<number, number[]>();
  for (const r of siteRows) {
    const id = Number(r.record_id);
    websitesByClient.set(id, [...(websitesByClient.get(id) ?? []), Number(r.website_id)]);
  }
  const stints: RoleStint[] = stintRows.map((r) => ({
    websiteId: Number(r.website_id), role: r.role as WebsiteRole, userId: Number(r.user_id), splitPct: Number(r.split_pct),
    effectiveFrom: String(r.effective_from), effectiveTo: r.effective_to === null ? null : String(r.effective_to),
  }));
  const forecasts = new Map(forecastRows.map((r) => [`${r.website_id}|${r.role}`, Number(r.hours)]));

  const attributed: MyClientsInputs['attributed'] = [];
  const contextFor = new Map<number, AttributionContext>();
  for (const e of entries) {
    const clientRecordId = Number(e.client_record_id);
    let ctx = contextFor.get(clientRecordId);
    if (!ctx) {
      const websiteIds = websitesByClient.get(clientRecordId) ?? [];
      // Invoice shares only decide which website Unassigned time lands on; this page totals per client.
      ctx = { websiteIds, stints: stints.filter((s) => websiteIds.includes(s.websiteId)), forecastHours: forecasts, invoiceByWebsite: new Map() };
      contextFor.set(clientRecordId, ctx);
    }
    for (const part of attributeEntry({ userId, date: String(e.work_date), minutes: Number(e.minutes), categoryCode: String(e.category_code) }, ctx)) {
      attributed.push({ clientRecordId, ...part });
    }
  }

  const view = composeMyClients({
    userId,
    month,
    today,
    clientNames: new Map(clientRows.map((r) => [Number(r.record_id), String(r.name)])),
    websitesByClient,
    stints,
    forecasts,
    attributed,
    weeklyCapacity: capacityRows[0] ? Number(capacityRows[0].trailing_avg_rounded) : null,
  });
  return { profileId: target.id, displayName: target.displayName, forecastSnapshotted: forecastRows.length > 0, ...view };
}
