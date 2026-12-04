// apps/server/src/modules/admin/usage/services/peopleRepo.ts
//
// The People tab. The day is the primary unit; a day opens into work sessions.
//
// The summary is aggregated in SQL because it covers everyone. The drill-down
// pulls one person's raw intervals and groups them in JavaScript, because a
// work session boundary depends on the gap between consecutive rows, which SQL
// cannot express without a window function over the whole table.

import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import argosPool from '../../../../config/database';
import type {
  UsageDateRange,
  UsageModuleSlice,
  UsagePersonDetail,
  UsagePersonSummary,
  UsageWorkSession,
} from '@argos/types';
import { companyDayRangeToUtc, parseUtcDateTime, toUtcDateTimeLiteral } from './dates';
import { rollUpDays, workSessionsForDay, type UsageIntervalRow } from './sessionize';

const SECONDS_PER_HOUR = 3600;

/** Shown for a feature that resolves to no module, or to no feature at all. */
const UNASSIGNED_MODULE = 'Unassigned';

function toHours(seconds: number): number {
  return Math.round((seconds / SECONDS_PER_HOUR) * 10) / 10;
}

interface PersonRow extends RowDataPacket {
  id: number;
  email: string;
  name: string | null;
  profile_picture: string | null;
  last_at: string | null;
  secs: number;
}

interface PersonModuleRow extends RowDataPacket {
  user_id: number;
  module_slug: string | null;
  module_name: string | null;
  secs: number;
}

export async function getPeople(range: UsageDateRange): Promise<UsagePersonSummary[]> {
  const { start, end } = companyDayRangeToUtc(range.startDate, range.endDate);
  const bounds = [toUtcDateTimeLiteral(start), toUtcDateTimeLiteral(end)];

  const connection: PoolConnection = await argosPool.getConnection();
  try {
    const [people] = await connection.execute<PersonRow[]>(
      `SELECT u.id,
              u.email,
              u.name,
              u.profile_picture,
              CAST(MAX(ui.started_at) AS CHAR) AS last_at,
              COALESCE(SUM(ui.active_secs), 0) AS secs
         FROM user u
         JOIN usage_interval ui ON ui.user_id = u.id
        WHERE ui.started_at >= ? AND ui.started_at < ?
        GROUP BY u.id
       HAVING secs > 0
        ORDER BY secs DESC`,
      bounds,
    );

    // LEFT JOIN throughout: an interval whose slug matches no feature still
    // counts towards the person's time, under Unassigned. Dropping it would
    // make the module breakdown disagree with the headline total.
    const [moduleRows] = await connection.execute<PersonModuleRow[]>(
      `SELECT ui.user_id,
              m.slug AS module_slug,
              m.name AS module_name,
              COALESCE(SUM(ui.active_secs), 0) AS secs
         FROM usage_interval ui
         LEFT JOIN feature f ON f.slug = ui.feature_slug
         LEFT JOIN module m ON m.id = f.module_id
        WHERE ui.started_at >= ? AND ui.started_at < ? AND ui.active_secs > 0
        GROUP BY ui.user_id, m.id`,
      bounds,
    );

    const modulesByUser = new Map<number, UsageModuleSlice[]>();
    for (const row of moduleRows) {
      const list = modulesByUser.get(Number(row.user_id)) ?? [];
      list.push({
        moduleSlug: row.module_slug,
        moduleName: row.module_name ?? UNASSIGNED_MODULE,
        minutes: Math.round(Number(row.secs) / 60),
      });
      modulesByUser.set(Number(row.user_id), list);
    }

    return people.map((p) => ({
      userId: Number(p.id),
      email: p.email,
      name: p.name,
      profilePicture: p.profile_picture,
      lastActiveAt: p.last_at ? parseUtcDateTime(p.last_at).toISOString() : null,
      activeHours: toHours(Number(p.secs)),
      modules: (modulesByUser.get(Number(p.id)) ?? [])
        .filter((m) => m.minutes > 0)
        .sort((a, b) => b.minutes - a.minutes),
    }));
  } finally {
    connection.release();
  }
}

interface RawIntervalRow extends RowDataPacket {
  feature_slug: string;
  feature_name: string | null;
  module_slug: string | null;
  module_name: string | null;
  started_at: string;
  ended_at: string;
  active_secs: number;
  idle_secs: number;
}

/**
 * One person's intervals over a range, decorated with whatever they resolve to.
 *
 * Datetimes are selected with CAST(... AS CHAR) and parsed as UTC. `argosPool`
 * sets no timezone option, so letting mysql2 build the Date would read a UTC
 * column in the host's zone and shift every boundary.
 */
async function fetchIntervals(
  connection: PoolConnection,
  userId: number,
  start: Date,
  end: Date,
): Promise<UsageIntervalRow[]> {
  const [rows] = await connection.execute<RawIntervalRow[]>(
    `SELECT ui.feature_slug,
            f.name AS feature_name,
            m.slug AS module_slug,
            m.name AS module_name,
            CAST(ui.started_at AS CHAR) AS started_at,
            CAST(ui.ended_at AS CHAR) AS ended_at,
            ui.active_secs,
            ui.idle_secs
       FROM usage_interval ui
       LEFT JOIN feature f ON f.slug = ui.feature_slug
       LEFT JOIN module m ON m.id = f.module_id
      WHERE ui.user_id = ? AND ui.started_at >= ? AND ui.started_at < ?
      ORDER BY ui.started_at`,
    [userId, toUtcDateTimeLiteral(start), toUtcDateTimeLiteral(end)],
  );

  return rows.map((r) => ({
    featureSlug: r.feature_slug,
    featureName: r.feature_name ?? r.feature_slug,
    moduleSlug: r.module_slug,
    moduleName: r.module_name ?? UNASSIGNED_MODULE,
    startedAt: parseUtcDateTime(r.started_at),
    endedAt: parseUtcDateTime(r.ended_at),
    activeSecs: Number(r.active_secs),
    idleSecs: Number(r.idle_secs),
  }));
}

export async function getPersonDetail(
  userId: number,
  range: UsageDateRange,
): Promise<UsagePersonDetail> {
  const { start, end } = companyDayRangeToUtc(range.startDate, range.endDate);
  const connection: PoolConnection = await argosPool.getConnection();
  try {
    const intervals = await fetchIntervals(connection, userId, start, end);
    return { userId, range, days: rollUpDays(intervals) };
  } finally {
    connection.release();
  }
}

export async function getPersonDaySessions(
  userId: number,
  date: string,
): Promise<UsageWorkSession[]> {
  // Widened by a day on each side so an interval that started late the previous
  // evening, or early the next morning, is present for the grouping to judge.
  const { start, end } = companyDayRangeToUtc(date, date);
  const widened = {
    start: new Date(start.getTime() - 24 * 3600 * 1000),
    end: new Date(end.getTime() + 24 * 3600 * 1000),
  };

  const connection: PoolConnection = await argosPool.getConnection();
  try {
    const intervals = await fetchIntervals(connection, userId, widened.start, widened.end);
    return workSessionsForDay(intervals, date);
  } finally {
    connection.release();
  }
}
