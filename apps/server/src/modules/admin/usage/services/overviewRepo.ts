// apps/server/src/modules/admin/usage/services/overviewRepo.ts
//
// The Overview tab: headline totals, the adoption table, and the trend chart.
//
// Day bucketing is done in JavaScript, not SQL. MySQL's CONVERT_TZ needs the
// timezone tables loaded, and a fixed hour offset is wrong twice a year. So the
// trend query aggregates to whole UTC hours — DST changes land on the hour, so
// mapping an hour to a company-timezone date is exact — and the result is a few
// thousand rows rather than the hundreds of thousands the raw table holds.

import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import argosPool from '../../../../config/database';
import type {
  UsageDateRange,
  UsageModuleAdoption,
  UsageOverview,
  UsageOverviewTotals,
  UsageTrendPoint,
} from '@argos/types';
import {
  addDays,
  companyDate,
  companyDayRangeToUtc,
  eachDay,
  parseUtcDateTime,
  toUtcDateTimeLiteral,
} from './dates';

const SECONDS_PER_HOUR = 3600;

/** Days of history the trend is compared against. */
const COMPARISON_WINDOW_DAYS = 28;

function toHours(seconds: number): number {
  return Math.round((seconds / SECONDS_PER_HOUR) * 10) / 10;
}

interface ModuleRow extends RowDataPacket {
  id: number;
  slug: string;
  name: string;
}

async function fetchModules(c: PoolConnection): Promise<ModuleRow[]> {
  const [rows] = await c.execute<ModuleRow[]>('SELECT id, slug, name FROM module ORDER BY name');
  return rows;
}

/**
 * People holding access to each module.
 *
 * `module_user_rel` carries a row for every user and every module, with the
 * grant in `permission_access`. Counting rows without that filter reports the
 * whole roster for every module.
 */
async function fetchAccessCounts(c: PoolConnection): Promise<Map<number, number>> {
  const [rows] = await c.execute<RowDataPacket[]>(
    `SELECT module_id, COUNT(*) AS people
       FROM module_user_rel
      WHERE permission_access = 1
      GROUP BY module_id`,
  );
  return new Map(rows.map((r) => [Number(r.module_id), Number(r.people)]));
}

async function fetchSecondsByModule(
  c: PoolConnection,
  start: Date,
  end: Date,
): Promise<Map<number, number>> {
  const [rows] = await c.execute<RowDataPacket[]>(
    `SELECT f.module_id AS module_id, COALESCE(SUM(ui.active_secs), 0) AS secs
       FROM usage_interval ui
       JOIN feature f ON f.slug = ui.feature_slug
      WHERE ui.started_at >= ? AND ui.started_at < ?
      GROUP BY f.module_id`,
    [toUtcDateTimeLiteral(start), toUtcDateTimeLiteral(end)],
  );
  return new Map(rows.map((r) => [Number(r.module_id), Number(r.secs)]));
}

async function fetchUsersByModule(
  c: PoolConnection,
  start: Date,
  end: Date,
): Promise<Map<number, number>> {
  const [rows] = await c.execute<RowDataPacket[]>(
    `SELECT f.module_id AS module_id, COUNT(DISTINCT ui.user_id) AS people
       FROM usage_interval ui
       JOIN feature f ON f.slug = ui.feature_slug
      WHERE ui.started_at >= ? AND ui.started_at < ? AND ui.active_secs > 0
      GROUP BY f.module_id`,
    [toUtcDateTimeLiteral(start), toUtcDateTimeLiteral(end)],
  );
  return new Map(rows.map((r) => [Number(r.module_id), Number(r.people)]));
}

async function fetchTotals(
  c: PoolConnection,
  start: Date,
  end: Date,
  modulesTotal: number,
): Promise<UsageOverviewTotals> {
  const bounds = [toUtcDateTimeLiteral(start), toUtcDateTimeLiteral(end)];

  const [headline] = await c.execute<RowDataPacket[]>(
    `SELECT COUNT(DISTINCT user_id) AS people, COALESCE(SUM(active_secs), 0) AS secs
       FROM usage_interval
      WHERE started_at >= ? AND started_at < ? AND active_secs > 0`,
    bounds,
  );
  const [used] = await c.execute<RowDataPacket[]>(
    `SELECT COUNT(DISTINCT f.module_id) AS modules
       FROM usage_interval ui
       JOIN feature f ON f.slug = ui.feature_slug
      WHERE ui.started_at >= ? AND ui.started_at < ? AND ui.active_secs > 0`,
    bounds,
  );

  return {
    activePeople: Number(headline[0]?.people ?? 0),
    activeHours: toHours(Number(headline[0]?.secs ?? 0)),
    modulesUsed: Number(used[0]?.modules ?? 0),
    modulesTotal,
  };
}

interface HourRow extends RowDataPacket {
  utc_hour: string;
  module_slug: string | null;
  secs: number;
}

/**
 * Active seconds per whole UTC hour per module, which the caller folds into
 * company-timezone days.
 */
async function fetchHourlyByModule(
  c: PoolConnection,
  start: Date,
  end: Date,
): Promise<HourRow[]> {
  const [rows] = await c.execute<HourRow[]>(
    `SELECT DATE_FORMAT(ui.started_at, '%Y-%m-%d %H:00:00') AS utc_hour,
            m.slug AS module_slug,
            COALESCE(SUM(ui.active_secs), 0) AS secs
       FROM usage_interval ui
       JOIN feature f ON f.slug = ui.feature_slug
       JOIN module m ON m.id = f.module_id
      WHERE ui.started_at >= ? AND ui.started_at < ? AND ui.active_secs > 0
      GROUP BY utc_hour, m.slug`,
    [toUtcDateTimeLiteral(start), toUtcDateTimeLiteral(end)],
  );
  return rows;
}

function foldHoursIntoDays(rows: HourRow[], range: UsageDateRange): UsageTrendPoint[] {
  const byDate = new Map<string, Record<string, number>>();
  for (const date of eachDay(range.startDate, range.endDate)) byDate.set(date, {});

  for (const row of rows) {
    const date = companyDate(parseUtcDateTime(row.utc_hour));
    const bucket = byDate.get(date);
    if (!bucket || !row.module_slug) continue;
    bucket[row.module_slug] = (bucket[row.module_slug] ?? 0) + Number(row.secs);
  }

  return [...byDate.entries()].map(([date, secondsByModule]) => ({
    date,
    hoursByModule: Object.fromEntries(
      Object.entries(secondsByModule).map(([slug, secs]) => [slug, toHours(secs)]),
    ),
  }));
}

/**
 * Change against recent history, as a percentage.
 *
 * Compares the range's active hours per day against the mean over the 28 days
 * before it. Using a rate rather than a total keeps the comparison honest when
 * the selected range is not a week long. Null when there is no prior activity
 * to compare against, because a jump from nothing is not a percentage.
 */
function percentageChange(
  currentSeconds: number,
  currentDays: number,
  priorSeconds: number,
  priorDays: number,
): number | null {
  if (priorSeconds <= 0 || priorDays <= 0 || currentDays <= 0) return null;
  const currentRate = currentSeconds / currentDays;
  const priorRate = priorSeconds / priorDays;
  if (priorRate === 0) return null;
  return Math.round(((currentRate - priorRate) / priorRate) * 100);
}

export async function getOverview(range: UsageDateRange): Promise<UsageOverview> {
  const { start, end } = companyDayRangeToUtc(range.startDate, range.endDate);
  const rangeDays = eachDay(range.startDate, range.endDate).length;

  // The two fixed lookback windows on the adoption table, anchored to the end
  // of the selected range rather than to today, so the row agrees with the
  // range the rest of the screen is showing.
  const last7 = companyDayRangeToUtc(addDays(range.endDate, -6), range.endDate);
  const last30 = companyDayRangeToUtc(addDays(range.endDate, -29), range.endDate);
  const prior = companyDayRangeToUtc(
    addDays(range.startDate, -COMPARISON_WINDOW_DAYS),
    addDays(range.startDate, -1),
  );

  const connection: PoolConnection = await argosPool.getConnection();
  try {
    const modules = await fetchModules(connection);
    const [
      accessCounts,
      secondsInRange,
      priorSeconds,
      users7d,
      users30d,
      totals,
      hourly,
      firstRow,
    ] = await Promise.all([
      fetchAccessCounts(connection),
      fetchSecondsByModule(connection, start, end),
      fetchSecondsByModule(connection, prior.start, prior.end),
      fetchUsersByModule(connection, last7.start, last7.end),
      fetchUsersByModule(connection, last30.start, last30.end),
      fetchTotals(connection, start, end, modules.length),
      fetchHourlyByModule(connection, start, end),
      connection.execute<RowDataPacket[]>(
        'SELECT CAST(MIN(started_at) AS CHAR) AS first_at FROM usage_interval',
      ),
    ]);

    const adoption: UsageModuleAdoption[] = modules
      .map((m) => ({
        moduleSlug: m.slug,
        moduleName: m.name,
        withAccess: accessCounts.get(m.id) ?? 0,
        usedLast7Days: users7d.get(m.id) ?? 0,
        usedLast30Days: users30d.get(m.id) ?? 0,
        activeHours: toHours(secondsInRange.get(m.id) ?? 0),
        changeVsFourWeekAverage: percentageChange(
          secondsInRange.get(m.id) ?? 0,
          rangeDays,
          priorSeconds.get(m.id) ?? 0,
          COMPARISON_WINDOW_DAYS,
        ),
      }))
      .sort((a, b) => b.activeHours - a.activeHours);

    const firstAt = (firstRow[0] as RowDataPacket[])[0]?.first_at as string | null | undefined;

    return {
      range,
      totals,
      adoption,
      trend: foldHoursIntoDays(hourly, range),
      dataStartsOn: firstAt ? companyDate(parseUtcDateTime(firstAt)) : null,
    };
  } finally {
    connection.release();
  }
}
