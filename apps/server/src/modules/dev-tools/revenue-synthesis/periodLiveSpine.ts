// apps/server/src/modules/dev-tools/revenue-synthesis/periodLiveSpine.ts
/**
 * Production period spine — roster + weekly Ads from argosPool (like SEM / Portfolio).
 * No local JSON refresh files.
 */
import type { RowDataPacket } from 'mysql2';
import { argosPool } from '../../../config/database';
import type { SynthesisPeriodClient, SynthesisPeriodDataFlag, LiveMatrixRow } from '@argos/types';
import { SQL_AND_NOT_BULK_ADS_USER } from './changeHistoryFilters';

export const PERIOD_WINDOW_WEEKS = 52;
const MIN_RECAP = 4;
const MIN_CHANGES = 1;
const MIN_RECAP_IDEAL = 10;
const MIN_CHANGES_IDEAL = 10;


function asDateStr(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string') return v.slice(0, 10);
  if (v instanceof Date) {
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, '0');
    const d = String(v.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(v).slice(0, 10);
}

function sundayOf(d = new Date()): string {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - x.getDay());
  return asDateStr(x);
}

/** Oldest → newest Sunday week_starts, length n (ending at most recent Sunday). */
export function weeksBack(n: number, endSunday?: string): string[] {
  const out: string[] = [];
  const sun = new Date((endSunday || sundayOf()) + 'T12:00:00');
  for (let i = n - 1; i >= 0; i--) {
    const w = new Date(sun);
    w.setDate(w.getDate() - i * 7);
    out.push(asDateStr(w));
  }
  return out;
}

function addDays(iso: string, days: number): string {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + days);
  return asDateStr(d);
}

function round(n: number | null | undefined, d = 2): number | null {
  if (n == null || Number.isNaN(Number(n))) return null;
  const p = 10 ** d;
  return Math.round(Number(n) * p) / p;
}

/** Prior-year Sunday week: same weekday as input (calendar year−1 drifts off Sunday). */
function shiftYear(iso: string): string {
  return addDays(iso, -52 * 7);
}

function buildSiteFlags(input: {
  clientStatus: string;
  hasActiveAds: boolean;
  adsEnd: string | null;
  recapWeeksInWindow: number;
  changesInWindow: number;
  windowWeeks: number;
}): { flags: SynthesisPeriodDataFlag[]; flagNotes: string[]; panelReady: boolean } {
  const flags: SynthesisPeriodDataFlag[] = [];
  const notes: string[] = [];
  const w = input.windowWeeks;

  if (input.clientStatus !== 'Active') {
    flags.push('inactive_client');
    notes.push(`Client status is ${input.clientStatus}, not Active`);
  }
  if (!input.hasActiveAds || input.adsEnd != null) {
    flags.push('inactive_ads');
    notes.push(input.adsEnd ? 'Website ads_end is set' : 'No active Google Ads account on file');
  }
  if (input.recapWeeksInWindow < MIN_RECAP) {
    flags.push('sparse_recap');
    notes.push(
      `Only ${input.recapWeeksInWindow} weekly recap weeks in ${w}-week window (need ${MIN_RECAP}+)`,
    );
  } else if (input.recapWeeksInWindow < MIN_RECAP_IDEAL) {
    flags.push('partial_recap');
    notes.push(
      `${input.recapWeeksInWindow} recap weeks — below ideal ${MIN_RECAP_IDEAL} for stable weekly SEM trends`,
    );
  }
  if (input.changesInWindow < MIN_CHANGES) {
    flags.push('sparse_changes');
    notes.push(
      `Only ${input.changesInWindow} change-history rows in window (need ${MIN_CHANGES}+)`,
    );
  } else if (input.changesInWindow < MIN_CHANGES_IDEAL) {
    flags.push('partial_changes');
    notes.push(`${input.changesInWindow} change-history rows — below ideal ${MIN_CHANGES_IDEAL}`);
  }

  const recapPct = w > 0 ? input.recapWeeksInWindow / w : 0;
  if (recapPct > 0 && recapPct < 0.25 && !flags.includes('sparse_recap')) {
    flags.push('sparse_recap');
    notes.push(`Recap covers ${Math.round(recapPct * 100)}% of weeks — very thin Ads weekly desk`);
  }

  const blocking = new Set(['inactive_client', 'inactive_ads', 'sparse_recap', 'sparse_changes']);
  const panelReady =
    input.clientStatus === 'Active' &&
    input.hasActiveAds &&
    input.adsEnd == null &&
    input.recapWeeksInWindow >= MIN_RECAP &&
    input.changesInWindow >= MIN_CHANGES &&
    !flags.some((f) => blocking.has(f));

  return { flags, flagNotes: notes, panelReady };
}

export function defaultPeriodWindow(weeks = PERIOD_WINDOW_WEEKS): { from: string; to: string } {
  const starts = weeksBack(weeks);
  return { from: starts[0]!, to: starts[starts.length - 1]! };
}

/** Website picker — all GA4 sites from argosPool (soft flags; none dropped for sparse recap). */
export async function listLivePeriodClients(
  windowWeeks = PERIOD_WINDOW_WEEKS,
): Promise<SynthesisPeriodClient[]> {
  const weekStarts = weeksBack(windowWeeks);
  const winFrom = weekStarts[0]!;
  const winTo = weekStarts[weekStarts.length - 1]!;
  const winToExclusive = addDays(winTo, 7);

  const connection = await argosPool.getConnection();
  try {
    const [candidates] = await connection.query<RowDataPacket[]>(
      `SELECT
         w.id AS website_id,
         w.name AS website_name,
         w.ga4,
         w.ads_end,
         c.id AS client_id_str,
         c.name AS client_name,
         c.status AS client_status,
         ga.id AS google_ads_id,
         CASE WHEN ga.id IS NOT NULL AND (w.ads_end IS NULL) THEN 1 ELSE 0 END AS has_active_ads
       FROM websites w
       JOIN clients c ON CAST(c.id AS UNSIGNED) = w.client_id
       LEFT JOIN google_accounts ga ON ga.site_id = w.id AND ga.end_date IS NULL
       WHERE w.ga4 IS NOT NULL
         AND w.ga4 <> ''
       ORDER BY w.id`,
    );

    if (!candidates.length) return [];

    const websiteIds = candidates.map((r) => Number(r.website_id));
    const ph = websiteIds.map(() => '?').join(',');

    const [recapCounts] = await connection.query<RowDataPacket[]>(
      `SELECT website_id, COUNT(DISTINCT week_start) AS weeks
       FROM sem_weekly_recap_snapshots
       WHERE website_id IN (${ph})
         AND week_start >= ? AND week_start <= ?
       GROUP BY website_id`,
      [...websiteIds, winFrom, winTo],
    );
    const recapMap = new Map(
      (recapCounts as RowDataPacket[]).map((r) => [Number(r.website_id), Number(r.weeks) || 0]),
    );

    const [chgCounts] = await connection.query<RowDataPacket[]>(
      `SELECT website_id, COUNT(*) AS cnt
       FROM google_ads_change_history
       WHERE website_id IN (${ph})
         AND change_date_time >= ? AND change_date_time < ?
         ${SQL_AND_NOT_BULK_ADS_USER}
       GROUP BY website_id`,
      [...websiteIds, winFrom, winToExclusive],
    );
    const chgMap = new Map(
      (chgCounts as RowDataPacket[]).map((r) => [Number(r.website_id), Number(r.cnt) || 0]),
    );

    return (candidates as RowDataPacket[])
      .map((c) => {
        const websiteId = Number(c.website_id);
        const recapWeeks = recapMap.get(websiteId) || 0;
        const changes = chgMap.get(websiteId) || 0;
        const clientStatus = String(c.client_status ?? 'Unknown');
        const hasActiveAds = Boolean(c.has_active_ads);
        const adsEnd = c.ads_end != null ? asDateStr(c.ads_end) : null;
        const { flags, flagNotes, panelReady } = buildSiteFlags({
          clientStatus,
          hasActiveAds,
          adsEnd,
          recapWeeksInWindow: recapWeeks,
          changesInWindow: changes,
          windowWeeks,
        });
        const websiteName = String(c.website_name ?? '');
        const clientName = String(c.client_name ?? websiteName);
        return {
          websiteId,
          websiteName,
          clientName,
          clientId: (c.client_id_str as string | number | null) ?? null,
          clientStatus,
          ga4Property: String(c.ga4).replace(/^properties\//, ''),
          matrixWeeks: windowWeeks,
          weeksWithGa4: 0,
          weeksWithAds: recapWeeks,
          recapWeeksInWindow: recapWeeks,
          changesInWindow: changes,
          panelReady,
          flags,
          flagNotes,
          defaultWindow: { from: winFrom, to: winTo },
        } satisfies SynthesisPeriodClient;
      })
      .sort((a, b) => {
        if (a.panelReady !== b.panelReady) return a.panelReady ? -1 : 1;
        return a.clientName.localeCompare(b.clientName);
      });
  } finally {
    connection.release();
  }
}

/** One site from the live roster (or null if no GA4 property). */
export async function getLivePeriodClient(
  websiteId: number,
  windowWeeks = PERIOD_WINDOW_WEEKS,
): Promise<SynthesisPeriodClient | null> {
  const weekStarts = weeksBack(windowWeeks);
  const winFrom = weekStarts[0]!;
  const winTo = weekStarts[weekStarts.length - 1]!;
  const winToExclusive = addDays(winTo, 7);

  const connection = await argosPool.getConnection();
  try {
    const [candidates] = await connection.execute<RowDataPacket[]>(
      `SELECT
         w.id AS website_id,
         w.name AS website_name,
         w.ga4,
         w.ads_end,
         c.id AS client_id_str,
         c.name AS client_name,
         c.status AS client_status,
         ga.id AS google_ads_id,
         CASE WHEN ga.id IS NOT NULL AND (w.ads_end IS NULL) THEN 1 ELSE 0 END AS has_active_ads
       FROM websites w
       JOIN clients c ON CAST(c.id AS UNSIGNED) = w.client_id
       LEFT JOIN google_accounts ga ON ga.site_id = w.id AND ga.end_date IS NULL
       WHERE w.id = ?
         AND w.ga4 IS NOT NULL
         AND w.ga4 <> ''
       LIMIT 1`,
      [websiteId],
    );
    const c = candidates[0];
    if (!c) return null;

    const [recapCounts] = await connection.execute<RowDataPacket[]>(
      `SELECT COUNT(DISTINCT week_start) AS weeks
       FROM sem_weekly_recap_snapshots
       WHERE website_id = ?
         AND week_start >= ? AND week_start <= ?`,
      [websiteId, winFrom, winTo],
    );
    const [chgCounts] = await connection.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt
       FROM google_ads_change_history
       WHERE website_id = ?
         AND change_date_time >= ? AND change_date_time < ?
         ${SQL_AND_NOT_BULK_ADS_USER}`,
      [websiteId, winFrom, winToExclusive],
    );

    const recapWeeks = Number(recapCounts[0]?.weeks) || 0;
    const changes = Number(chgCounts[0]?.cnt) || 0;
    const clientStatus = String(c.client_status ?? 'Unknown');
    const hasActiveAds = Boolean(c.has_active_ads);
    const adsEnd = c.ads_end != null ? asDateStr(c.ads_end) : null;
    const { flags, flagNotes, panelReady } = buildSiteFlags({
      clientStatus,
      hasActiveAds,
      adsEnd,
      recapWeeksInWindow: recapWeeks,
      changesInWindow: changes,
      windowWeeks,
    });
    const websiteName = String(c.website_name ?? '');
    const clientName = String(c.client_name ?? websiteName);
    return {
      websiteId,
      websiteName,
      clientName,
      clientId: (c.client_id_str as string | number | null) ?? null,
      clientStatus,
      ga4Property: String(c.ga4).replace(/^properties\//, ''),
      matrixWeeks: windowWeeks,
      weeksWithGa4: 0,
      weeksWithAds: recapWeeks,
      recapWeeksInWindow: recapWeeks,
      changesInWindow: changes,
      panelReady,
      flags,
      flagNotes,
      defaultWindow: { from: winFrom, to: winTo },
    };
  } finally {
    connection.release();
  }
}

/**
 * Sunday Ads weeks for one site from sem_weekly_recap_snapshots (+ YoY vs LY week).
 * Always returns a full Sunday spine for [from, to] so period UI can open without cache files.
 */
export async function loadLiveMatrixRows(
  websiteId: number,
  from: string,
  to: string,
): Promise<LiveMatrixRow[]> {
  const fromSun = from;
  const toSun = to;
  const lookbackFrom = addDays(fromSun, -(52 + 4) * 7);

  const connection = await argosPool.getConnection();
  try {
    const [recapRows] = await connection.execute<RowDataPacket[]>(
      `SELECT DATE_FORMAT(week_start, '%Y-%m-%d') AS week_start,
              cost, conversion_value, conversions, clicks
       FROM sem_weekly_recap_snapshots
       WHERE website_id = ?
         AND week_start >= ?
         AND week_start <= ?
       ORDER BY week_start ASC`,
      [websiteId, lookbackFrom, toSun],
    );

    const byWeek = new Map<
      string,
      { cost: number; cv: number; conversions: number; clicks: number }
    >();
    for (const r of recapRows) {
      const w = asDateStr(r.week_start);
      byWeek.set(w, {
        cost: Number(r.cost) || 0,
        cv: Number(r.conversion_value) || 0,
        conversions: Number(r.conversions) || 0,
        clicks: Number(r.clicks) || 0,
      });
    }

    // Build inclusive Sunday list from from→to
    const weeks: string[] = [];
    const cursor = new Date(fromSun + 'T12:00:00');
    const end = new Date(toSun + 'T12:00:00');
    // snap cursor to Sunday if needed
    cursor.setDate(cursor.getDate() - cursor.getDay());
    while (cursor <= end) {
      weeks.push(asDateStr(cursor));
      cursor.setDate(cursor.getDate() + 7);
    }

    return weeks.map((week_start) => {
      const rec = byWeek.get(week_start);
      const ly = byWeek.get(shiftYear(week_start));
      const adsCv = rec ? rec.cv : null;
      const adsCost = rec ? rec.cost : null;
      const adsClicks = rec ? rec.clicks : null;
      const adsConv = rec ? rec.conversions : null;
      const lyCv = ly ? ly.cv : null;
      const adsCvDelta = adsCv != null && lyCv != null ? round(adsCv - lyCv, 2) : null;
      const adsCvYoy =
        adsCv != null && lyCv != null && lyCv > 0 ? round(((adsCv - lyCv) / lyCv) * 100, 2) : null;
      const cvr =
        adsClicks != null && adsClicks > 0 && adsConv != null
          ? round(adsConv / adsClicks, 4)
          : null;

      return {
        website_id: websiteId,
        week_start,
        ads_cv: adsCv != null ? round(adsCv, 2) : null,
        ads_cost: adsCost != null ? round(adsCost, 2) : null,
        ads_clicks: adsClicks,
        ads_cvr: cvr,
        ads_cv_yoy_pct: adsCvYoy,
        ads_cv_delta: adsCvDelta,
        ga4_revenue: null,
        ga4_revenue_yoy_pct: null,
        ga4_revenue_delta: null,
      };
    });
  } finally {
    connection.release();
  }
}
