// apps/server/src/modules/dev-tools/revenue-synthesis/ga4DailyPull.ts
/**
 * Pull GA4 daily channel + sitewide metrics into ga4_website_daily.
 * Used by CLI script and Cloud Run job.
 */
import type { RowDataPacket } from 'mysql2';
import { GoogleAuth } from 'google-auth-library';
import { BetaAnalyticsDataClient } from '@google-analytics/data';
import { argosPool } from '../../../config/database';
import env from '../../../config/env';
import { GA4_DAILY_SITEWIDE, tableExistsGa4WebsiteDaily, upsertGa4DailyRows } from './ga4DailyStore';
import type { Ga4DailyRow, Ga4DailyPullSite, Ga4DailyPullResult } from '@argos/types';
import { log } from '../../../utils/log';

function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

async function ga4Client(): Promise<BetaAnalyticsDataClient | null> {
  if (!env.GA4_CLIENT_ID || !env.GA4_REFRESH_TOKEN) return null;
  const auth = new GoogleAuth({
    credentials: {
      client_id: env.GA4_CLIENT_ID,
      client_secret: env.GA4_CLIENT_SECRET,
      refresh_token: env.GA4_REFRESH_TOKEN,
      type: 'authorized_user',
    },
    scopes: ['https://www.googleapis.com/auth/analytics.readonly'],
  });
  return new BetaAnalyticsDataClient({ auth });
}

type DayMetrics = { revenue: number; transactions: number; sessions: number };

async function fetchDailyChannelMetrics(
  client: BetaAnalyticsDataClient,
  propertyId: string,
  startDate: string,
  endDate: string,
): Promise<Map<string, Map<string, DayMetrics>>> {
  // date -> channel -> metrics
  const byDate = new Map<string, Map<string, DayMetrics>>();
  const [resp] = await client.runReport({
    property: `properties/${propertyId}`,
    dateRanges: [{ startDate, endDate }],
    dimensions: [{ name: 'date' }, { name: 'sessionDefaultChannelGroup' }],
    metrics: [{ name: 'purchaseRevenue' }, { name: 'transactions' }, { name: 'sessions' }],
    limit: 100000,
  });
  for (const r of resp.rows || []) {
    const rawDate = r.dimensionValues?.[0]?.value || '';
    const channel = r.dimensionValues?.[1]?.value || '(not set)';
    if (!/^\d{8}$/.test(rawDate)) continue;
    const reportDate = `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`;
    const metrics: DayMetrics = {
      revenue: Number(r.metricValues?.[0]?.value || 0),
      transactions: Number(r.metricValues?.[1]?.value || 0),
      sessions: Number(r.metricValues?.[2]?.value || 0),
    };
    if (!byDate.has(reportDate)) byDate.set(reportDate, new Map());
    byDate.get(reportDate)!.set(channel, metrics);
  }
  return byDate;
}

function toRows(
  websiteId: number,
  propertyId: string,
  byDate: Map<string, Map<string, DayMetrics>>,
): Ga4DailyRow[] {
  const out: Ga4DailyRow[] = [];
  for (const [reportDate, chMap] of byDate) {
    let siteRev = 0;
    let siteTxn = 0;
    let siteSess = 0;
    for (const [channel, m] of chMap) {
      out.push({
        websiteId,
        reportDate,
        channel,
        revenue: m.revenue,
        transactions: m.transactions,
        sessions: m.sessions,
        ga4PropertyId: propertyId,
      });
      siteRev += m.revenue;
      siteTxn += m.transactions;
      siteSess += m.sessions;
    }
    out.push({
      websiteId,
      reportDate,
      channel: GA4_DAILY_SITEWIDE,
      revenue: siteRev,
      transactions: siteTxn,
      sessions: siteSess,
      ga4PropertyId: propertyId,
    });
  }
  return out;
}


export async function listGa4PullSites(websiteId?: number): Promise<Ga4DailyPullSite[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = websiteId
      ? await connection.execute<RowDataPacket[]>(
          `SELECT w.id AS website_id, w.name AS website_name, w.ga4
           FROM websites w
           WHERE w.id = ? AND w.ga4 IS NOT NULL AND w.ga4 <> ''
           LIMIT 1`,
          [websiteId],
        )
      : await connection.execute<RowDataPacket[]>(
          `SELECT w.id AS website_id, w.name AS website_name, w.ga4
           FROM websites w
           JOIN clients c ON CAST(c.id AS UNSIGNED) = w.client_id
           WHERE w.ga4 IS NOT NULL AND w.ga4 <> ''
             AND c.status = 'Active'
           ORDER BY w.id`,
        );
    return (rows || []).map((r) => ({
      websiteId: Number(r.website_id),
      websiteName: String(r.website_name ?? ''),
      ga4Property: String(r.ga4).replace(/^properties\//, ''),
    }));
  } finally {
    connection.release();
  }
}


/**
 * Pull [from, to] inclusive for one or all Active GA4 sites.
 * Chunks API calls by ~30 days to stay under report size limits.
 */
export async function pullGa4WebsiteDaily(opts: {
  from: string;
  to: string;
  websiteId?: number;
  chunkDays?: number;
}): Promise<Ga4DailyPullResult> {
  const result: Ga4DailyPullResult = {
    sitesAttempted: 0,
    sitesOk: 0,
    sitesFailed: 0,
    rowsUpserted: 0,
    errors: [],
  };

  if (!(await tableExistsGa4WebsiteDaily())) {
    result.errors.push('ga4_website_daily table missing — run Ruben DDL first');
    return result;
  }

  const client = await ga4Client();
  if (!client) {
    result.errors.push('GA4 credentials missing (GA4_CLIENT_ID / GA4_REFRESH_TOKEN)');
    return result;
  }

  const sites = await listGa4PullSites(opts.websiteId);
  const chunkDays = opts.chunkDays ?? 28;

  for (const site of sites) {
    result.sitesAttempted += 1;
    if (!/^\d+$/.test(site.ga4Property)) {
      result.sitesFailed += 1;
      result.errors.push(`${site.websiteId}: invalid ga4 property ${site.ga4Property}`);
      continue;
    }
    try {
      let cursor = opts.from;
      while (cursor <= opts.to) {
        let chunkEnd = addDays(cursor, chunkDays - 1);
        if (chunkEnd > opts.to) chunkEnd = opts.to;
        const byDate = await fetchDailyChannelMetrics(client, site.ga4Property, cursor, chunkEnd);
        const rows = toRows(site.websiteId, site.ga4Property, byDate);
        result.rowsUpserted += await upsertGa4DailyRows(rows);
        cursor = addDays(chunkEnd, 1);
      }
      result.sitesOk += 1;
      log.info('ga4-daily', `ok website_id=${site.websiteId} ${site.websiteName} ${opts.from}→${opts.to}`);
    } catch (err: unknown) {
      result.sitesFailed += 1;
      const msg = err instanceof Error ? err.message : String(err);
      result.errors.push(`${site.websiteId}: ${msg}`);
      log.error('ga4-daily', `fail website_id=${site.websiteId}`, msg);
    }
  }

  return result;
}

/** Default window: last N days ending yesterday (GA4 often incomplete for today). */
export function defaultPullWindow(days = 400): { from: string; to: string } {
  const to = addDays(todayUtc(), -1);
  const from = addDays(to, -(days - 1));
  return { from, to };
}
