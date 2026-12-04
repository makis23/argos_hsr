// apps/server/src/modules/admin/usage/services/featuresRepo.ts
//
// The Features tab: what each feature is worth, plus the three lists that are
// the actionable part — dormant features, quick exits, and routes whose slug
// resolves to no feature row.

import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import argosPool from '../../../../config/database';
import {
  USAGE_DORMANT_DAYS,
  USAGE_QUICK_EXIT_SECONDS,
  type UsageDateRange,
  type UsageDormantFeature,
  type UsageFeatureReport,
  type UsageFeatureSummary,
  type UsageQuickExitFeature,
  type UsageUnmappedRoute,
} from '@argos/types';
import { companyDayRangeToUtc, parseUtcDateTime, toUtcDateTimeLiteral } from './dates';

const SECONDS_PER_HOUR = 3600;
const MILLISECONDS_PER_DAY = 24 * 3600 * 1000;

function toHours(seconds: number): number {
  return Math.round((seconds / SECONDS_PER_HOUR) * 10) / 10;
}

interface SummaryRow extends RowDataPacket {
  feature_slug: string;
  feature_name: string | null;
  module_slug: string | null;
  module_name: string | null;
  users: number;
  secs: number;
  first_at: string;
  last_at: string;
}

interface ReturnRow extends RowDataPacket {
  feature_slug: string;
  users_total: number;
  users_returning: number;
}

/**
 * Return rate per feature, over all stored data rather than the selected range:
 * a rate measured inside a seven-day window would have almost nobody able to
 * return within it.
 *
 * Weeks are ISO weeks in UTC. A person whose only two visits fall either side
 * of a week boundary within a few hours of local midnight can be classified
 * either way; at week granularity that error is not worth a timezone join.
 */
async function fetchReturnRates(c: PoolConnection): Promise<Map<string, number>> {
  const [rows] = await c.execute<ReturnRow[]>(
    `SELECT feature_slug,
            COUNT(*) AS users_total,
            SUM(CASE WHEN weeks >= 2 THEN 1 ELSE 0 END) AS users_returning
       FROM (
         SELECT feature_slug,
                user_id,
                COUNT(DISTINCT YEARWEEK(started_at, 3)) AS weeks
           FROM usage_interval
          WHERE active_secs > 0
          GROUP BY feature_slug, user_id
       ) per_user
      GROUP BY feature_slug`,
  );

  const out = new Map<string, number>();
  for (const row of rows) {
    const total = Number(row.users_total);
    if (total > 0) out.set(row.feature_slug, Number(row.users_returning) / total);
  }
  return out;
}

async function fetchSpanDays(c: PoolConnection): Promise<number> {
  const [rows] = await c.execute<RowDataPacket[]>(
    `SELECT CAST(MIN(started_at) AS CHAR) AS first_at,
            CAST(MAX(started_at) AS CHAR) AS last_at
       FROM usage_interval`,
  );
  const first = rows[0]?.first_at as string | null | undefined;
  const last = rows[0]?.last_at as string | null | undefined;
  if (!first || !last) return 0;
  return (parseUtcDateTime(last).getTime() - parseUtcDateTime(first).getTime()) / MILLISECONDS_PER_DAY;
}

async function fetchSummaries(
  c: PoolConnection,
  start: Date,
  end: Date,
): Promise<SummaryRow[]> {
  // Range-bounded users and hours, but all-time first and last seen: "first
  // seen" inside a seven-day window would just be the start of the window.
  const [rows] = await c.execute<SummaryRow[]>(
    `SELECT ui.feature_slug,
            f.name AS feature_name,
            m.slug AS module_slug,
            m.name AS module_name,
            COUNT(DISTINCT CASE WHEN ui.started_at >= ? AND ui.started_at < ?
                                 AND ui.active_secs > 0 THEN ui.user_id END) AS users,
            COALESCE(SUM(CASE WHEN ui.started_at >= ? AND ui.started_at < ?
                              THEN ui.active_secs ELSE 0 END), 0) AS secs,
            CAST(MIN(ui.started_at) AS CHAR) AS first_at,
            CAST(MAX(ui.started_at) AS CHAR) AS last_at
       FROM usage_interval ui
       LEFT JOIN feature f ON f.slug = ui.feature_slug
       LEFT JOIN module m ON m.id = f.module_id
      GROUP BY ui.feature_slug, f.name, m.slug, m.name
      ORDER BY secs DESC`,
    [
      toUtcDateTimeLiteral(start),
      toUtcDateTimeLiteral(end),
      toUtcDateTimeLiteral(start),
      toUtcDateTimeLiteral(end),
    ],
  );
  return rows;
}

/**
 * Features with no activity in the dormant window.
 *
 * Driven from the `feature` table, not from stored intervals, so a feature that
 * has never been opened at all appears. That is the case most worth seeing.
 */
async function fetchDormant(c: PoolConnection, now: Date): Promise<UsageDormantFeature[]> {
  const cutoff = new Date(now.getTime() - USAGE_DORMANT_DAYS * MILLISECONDS_PER_DAY);
  const [rows] = await c.execute<RowDataPacket[]>(
    `SELECT f.slug AS feature_slug,
            f.name AS feature_name,
            m.slug AS module_slug,
            CAST(MAX(ui.started_at) AS CHAR) AS last_at
       FROM feature f
       LEFT JOIN module m ON m.id = f.module_id
       LEFT JOIN usage_interval ui ON ui.feature_slug = f.slug AND ui.active_secs > 0
      GROUP BY f.id, f.slug, f.name, m.slug
     HAVING last_at IS NULL OR last_at < ?
      ORDER BY last_at IS NOT NULL, last_at`,
    [toUtcDateTimeLiteral(cutoff)],
  );

  return rows.map((r) => ({
    featureSlug: r.feature_slug as string,
    featureName: (r.feature_name as string) || (r.feature_slug as string),
    moduleSlug: (r.module_slug as string | null) ?? null,
    lastSeenAt: r.last_at ? parseUtcDateTime(r.last_at as string).toISOString() : null,
  }));
}

/**
 * Pages people arrive at and leave again almost immediately.
 *
 * A visit here is one stored interval. The hook flushes every two minutes, so
 * an interval whose whole span is under five seconds is a page that was closed
 * or navigated away from at once, not a slice of a longer stay.
 */
async function fetchQuickExits(
  c: PoolConnection,
  start: Date,
  end: Date,
): Promise<UsageQuickExitFeature[]> {
  const [rows] = await c.execute<RowDataPacket[]>(
    `SELECT ui.feature_slug,
            f.name AS feature_name,
            COUNT(*) AS total_visits,
            SUM(CASE WHEN (ui.active_secs + ui.idle_secs) <= ? THEN 1 ELSE 0 END) AS short_visits
       FROM usage_interval ui
       LEFT JOIN feature f ON f.slug = ui.feature_slug
      WHERE ui.started_at >= ? AND ui.started_at < ?
      GROUP BY ui.feature_slug, f.name
     HAVING short_visits > 0
      ORDER BY short_visits DESC`,
    [USAGE_QUICK_EXIT_SECONDS, toUtcDateTimeLiteral(start), toUtcDateTimeLiteral(end)],
  );

  return rows
    .map((r) => ({
      featureSlug: r.feature_slug as string,
      featureName: (r.feature_name as string) || (r.feature_slug as string),
      shortVisits: Number(r.short_visits),
      totalVisits: Number(r.total_visits),
    }))
    // One stray quick exit is noise; a majority of visits ending that way is a
    // screen worth looking at.
    .filter((r) => r.totalVisits >= 3 && r.shortVisits / r.totalVisits >= 0.5);
}

/** Slugs the browser reported that match no `feature` row. */
async function fetchUnmappedRoutes(
  c: PoolConnection,
  start: Date,
  end: Date,
): Promise<UsageUnmappedRoute[]> {
  const [rows] = await c.execute<RowDataPacket[]>(
    `SELECT ui.feature_slug,
            COUNT(*) AS visits,
            SUBSTRING_INDEX(GROUP_CONCAT(ui.path ORDER BY ui.started_at DESC), ',', 1) AS path
       FROM usage_interval ui
       LEFT JOIN feature f ON f.slug = ui.feature_slug
      WHERE f.id IS NULL AND ui.started_at >= ? AND ui.started_at < ?
      GROUP BY ui.feature_slug
      ORDER BY visits DESC`,
    [toUtcDateTimeLiteral(start), toUtcDateTimeLiteral(end)],
  );

  return rows.map((r) => ({
    featureSlug: r.feature_slug as string,
    path: (r.path as string) || '',
    visits: Number(r.visits),
  }));
}

export async function getFeatureReport(
  range: UsageDateRange,
  now: Date = new Date(),
): Promise<UsageFeatureReport> {
  const { start, end } = companyDayRangeToUtc(range.startDate, range.endDate);

  const connection: PoolConnection = await argosPool.getConnection();
  try {
    const [summaries, returnRates, spanDays, dormant, quickExits, unmappedRoutes] =
      await Promise.all([
        fetchSummaries(connection, start, end),
        fetchReturnRates(connection),
        fetchSpanDays(connection),
        fetchDormant(connection, now),
        fetchQuickExits(connection, start, end),
        fetchUnmappedRoutes(connection, start, end),
      ]);

    // Below a week of history nobody has had the chance to return, so the
    // figure would read as abandonment rather than as "too early to say".
    const returnRateIsMeaningful = spanDays >= 7;

    const features: UsageFeatureSummary[] = summaries
      .filter((r) => Number(r.secs) > 0 || Number(r.users) > 0)
      .map((r) => ({
        featureSlug: r.feature_slug,
        featureName: r.feature_name ?? r.feature_slug,
        moduleSlug: r.module_slug,
        moduleName: r.module_name,
        users: Number(r.users),
        activeHours: toHours(Number(r.secs)),
        firstSeenAt: parseUtcDateTime(r.first_at).toISOString(),
        lastSeenAt: parseUtcDateTime(r.last_at).toISOString(),
        returnRate: returnRateIsMeaningful ? returnRates.get(r.feature_slug) ?? null : null,
      }));

    return { range, features, dormant, quickExits, unmappedRoutes };
  } finally {
    connection.release();
  }
}
