// apps/server/src/modules/sem/weekly-recap/services/SnapshotService.ts
import { AdPlatformFilters, RECAP_CHART_WEEKS, SnapshotRow } from '@argos/types';
import { PivotDataFetchService } from '../../pivot-tables/services/PivotDataFetchService';
import { fetchImpressionShare } from './ImpressionShareService';
import { upsertMany } from './SnapshotRepository';
import { isWeekMature, previousWeeks, toSunday, weekEnd } from './weeks';
import { log } from '../../../../utils/log';

const fetchService = new PivotDataFetchService();

interface WeekTotals {
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionValue: number;
}

function zeroTotals(): WeekTotals {
  return { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionValue: 0 };
}

/** True when a campaign row belongs to "All StatBid Campaigns". */
function isStatBidRow(row: any): boolean {
  const labels: unknown = row?.labels;
  return Array.isArray(labels) && labels.some(
    (label) => typeof label === 'string' && label.startsWith('reporting_')
  );
}

/**
 * Aggregate the given weeks into snapshot rows. One Ads fetch spans the whole
 * contiguous range, then rows are bucketed by their week.
 */
export async function buildWeeks(
  websiteId: string,
  clientId: string | undefined,
  weekStarts: string[]
): Promise<SnapshotRow[]> {
  if (weekStarts.length === 0) return [];

  const sorted = [...weekStarts].sort();
  const rangeStart = sorted[0]!;
  const rangeEnd = weekEnd(sorted[sorted.length - 1]!);

  const filter: AdPlatformFilters = {
    websiteId,
    clientId,
    startDate: rangeStart,
    endDate: rangeEnd,
    // fetchAdPlatformData always retrieves both platforms; this field is inert but
    // required by the type, and PivotTableService sets it the same way.
    platform: 'google',
    comparison: 'year',
    metrics: ['impressions', 'clicks', 'cost', 'conversions', 'conversionValue'],
    adFormats: [],
    labels: [],
    rollingAverage: null,
  };

  const [rows, impressionShare] = await Promise.all([
    fetchService.fetchAdPlatformData(filter, ['labels']),
    fetchImpressionShare(websiteId, clientId, sorted),
  ]);

  const wanted = new Set(sorted);
  const totals = new Map<string, WeekTotals>();
  for (const week of sorted) totals.set(week, zeroTotals());

  for (const row of rows) {
    if (!isStatBidRow(row)) continue;
    const date = row?.date;
    if (!date) continue;

    const week = toSunday(String(date));
    if (!wanted.has(week)) continue;

    const bucket = totals.get(week)!;
    bucket.impressions += Number(row?.impressions ?? 0);
    bucket.clicks += Number(row?.clicks ?? 0);
    bucket.cost += Number(row?.cost ?? 0);
    bucket.conversions += Number(row?.conversions ?? 0);
    bucket.conversionValue += Number(row?.conversionValue ?? 0);
  }

  const numericWebsiteId = Number(websiteId);
  if (!Number.isFinite(numericWebsiteId)) {
    throw new Error(`websiteId must be numeric to snapshot; received "${websiteId}"`);
  }

  // Absence must stay absence. The upstream fetch swallows failures — PivotDimensionalDataService
  // catches and returns [] both per-platform and at the outer level — so a Google token or quota
  // failure is indistinguishable from a genuinely dark week once a zero row is emitted. Emitting
  // one is unsafe: ensureSnapshots would overwrite up to 8 previously-correct weeks with zeros,
  // RecapService.toPoints would mark them hasData: true and feed a fabricated collapse into the
  // SPC window as a real observation, and a zero written during a backfill lands on a mature week
  // that ensureSnapshots will never revisit — permanently wrong. A genuinely dark week for an
  // active account is rare, and rendering it as a visible gap is honest; persisting a fabricated
  // zero is not. So a week with no evidence of activity at all is dropped, never written.
  const dropped: string[] = [];
  const rowsOut: SnapshotRow[] = [];

  for (const week of sorted) {
    const t = totals.get(week)!;
    if (t.impressions === 0 && t.clicks === 0 && t.cost === 0) {
      dropped.push(week);
      continue;
    }
    const is = impressionShare.get(week);
    rowsOut.push({
      websiteId: numericWebsiteId,
      weekStart: week,
      impressions: t.impressions,
      clicks: t.clicks,
      cost: t.cost,
      conversions: t.conversions,
      conversionValue: t.conversionValue,
      searchImprShare: is?.searchImprShare ?? null,
      searchLostIsRank: is?.searchLostIsRank ?? null,
      searchLostIsBudget: is?.searchLostIsBudget ?? null,
    });
  }

  if (dropped.length > 0) {
    log.warn('WeeklyRecap', `Website ${websiteId}: no impressions, clicks or cost returned for ` +
      `${dropped.length} week(s) — ${dropped.join(', ')}. Not writing snapshot rows for them: ` +
      `an Ads fetch failure is swallowed upstream and would be indistinguishable from a real ` +
      `zero, so these weeks stay absent (a visible gap) rather than being persisted as zeros.`);
  }

  return rowsOut;
}

/**
 * Refresh every week that has not yet matured, up to and including throughWeek.
 * Mature weeks are left alone so stored history stops moving once it settles.
 * Idempotent: calling it twice for the same week is harmless.
 */
export async function ensureSnapshots(
  websiteId: string,
  clientId: string | undefined,
  throughWeek: string,
  todayIso: string
): Promise<number> {
  // The maturity window is 35 days, so at most six weeks can be immature.
  const candidates = previousWeeks(throughWeek, 8).filter(
    (week) => !isWeekMature(week, todayIso)
  );
  if (candidates.length === 0) return 0;

  const rows = await buildWeeks(websiteId, clientId, candidates);
  return upsertMany(rows);
}

/**
 * Seed history from the Ads API. Writes chartWeeks of chart window plus the 52
 * preceding weeks that CV YOY reads from, so every charted week has a prior-year row.
 */
export async function backfillWeeks(
  websiteId: string,
  clientId: string | undefined,
  throughWeek: string,
  chartWeeks: number = RECAP_CHART_WEEKS
): Promise<{ weeksWritten: number; from: string; to: string }> {
  const total = chartWeeks + 52;
  const weeks = previousWeeks(throughWeek, total);

  // Chunk the Ads fetch so a single request never spans years of daily data.
  const CHUNK = 13;
  let written = 0;
  for (let i = 0; i < weeks.length; i += CHUNK) {
    const chunk = weeks.slice(i, i + CHUNK);
    const rows = await buildWeeks(websiteId, clientId, chunk);
    written += await upsertMany(rows);
    log.info('WeeklyRecap', `Backfilled ${chunk[0]} .. ${chunk[chunk.length - 1]} (${written}/${total} weeks)`);
  }

  return { weeksWritten: written, from: weeks[0]!, to: throughWeek };
}
