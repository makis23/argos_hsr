// apps/server/src/modules/dev-tools/ab-testing/campaignTouchContrast.ts
/**
 * Retrospective touched vs untouched campaign contrast around a treatment date.
 * Touched = material change-history edits that week; untouched = spent/CV campaigns not touched.
 * DiD-ish association only — Tier C/D, never A/B.
 */
import type { RowDataPacket } from 'mysql2';
import type {
  CampaignTouchContrastRequest,
  CampaignTouchContrastResult,
  CampaignTouchEditSample,
  CampaignTouchPeriodMetrics,
  CampaignTouchPoolSummary,
  CampaignTouchRow,
} from '@argos/types';
import { argosPool } from '../../../config/database';
import { resolveCampaignId } from '../revenue-synthesis/campaignId';
import { isMaterialChange, SQL_AND_NOT_BULK_ADS_USER } from './changeHistoryFilters';
import { googleAdsTimeSeriesService } from './googleAdsTimeSeries';

const DEFAULT_BEFORE_DAYS = 28;
const DEFAULT_AFTER_DAYS = 28;
const MAX_EDIT_SAMPLES = 5;

/**
 * Control-pool gates. The touched pool already had a dollar floor; the left-alone side had only
 * "is it non-empty", which let a two-campaign, $21/day control stand as a comparison group against
 * $52,486/day of edited spend and print "+1029% vs −39%" as though it meant something.
 */
const MIN_CONTROL_CAMPAIGNS = 3;
/**
 * Each pool must hold at least this share of the two pools' before-period CV.
 *
 * Applied to both sides, because the comparison fails the same way whichever one is the sliver.
 * The original check only looked at the control: Dungarees' 2026-02-08 week was refused because
 * the left-alone pool held 0.0% of before-period conversion value. Outdoor Research's 2026-05-31
 * week is the mirror and was not refused -- 39 edited campaigns worth $873/day against 36
 * left-alone worth $30,359/day, so the edited side held 2.8% -- and the card printed "edited
 * campaigns fell more (-63%) than left-alone (-32%)" as a finding about how the account is
 * managed. A -63% move on $873/day is a dormant tail wobbling, and the reader has no way to see
 * that from the percentages alone.
 */
const MIN_POOL_SHARE_OF_BEFORE_CV = 0.1;

function asDateStr(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string') return v.slice(0, 10);
  if (v instanceof Date) {
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, '0');
    const d = String(v.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(v).slice(0, 10).replace('T', ' ').slice(0, 10);
}

function sundayOf(isoDate: string): string {
  const d = new Date(`${isoDate.slice(0, 10)}T12:00:00`);
  d.setDate(d.getDate() - d.getDay());
  return asDateStr(d);
}

function addDays(isoDate: string, n: number): string {
  const d = new Date(`${isoDate.slice(0, 10)}T12:00:00`);
  d.setDate(d.getDate() + n);
  return asDateStr(d);
}

function emptyMetrics(days: number): CampaignTouchPeriodMetrics {
  return {
    days,
    activeDays: 0,
    convValue: 0,
    conversions: 0,
    cost: 0,
    clicks: 0,
    convValuePerDay: 0,
    conversionsPerDay: 0,
    costPerDay: 0,
    clicksPerDay: 0,
  };
}

function finalizeMetrics(
  days: number,
  totals: {
    convValue: number;
    conversions: number;
    cost: number;
    clicks: number;
    activeDays: number;
  },
): CampaignTouchPeriodMetrics {
  const d = Math.max(1, days);
  return {
    days,
    activeDays: totals.activeDays,
    convValue: totals.convValue,
    conversions: totals.conversions,
    cost: totals.cost,
    clicks: totals.clicks,
    convValuePerDay: totals.convValue / d,
    conversionsPerDay: totals.conversions / d,
    costPerDay: totals.cost / d,
    clicksPerDay: totals.clicks / d,
  };
}

function pctChange(beforePerDay: number, afterPerDay: number): number | null {
  if (!Number.isFinite(beforePerDay) || beforePerDay === 0) return null;
  return ((afterPerDay - beforePerDay) / Math.abs(beforePerDay)) * 100;
}

function poolRows(
  rows: CampaignTouchRow[],
  beforeDays: number,
  afterDays: number,
): CampaignTouchPoolSummary {
  const beforeAcc = { convValue: 0, conversions: 0, cost: 0, clicks: 0, activeDays: 0 };
  const afterAcc = { convValue: 0, conversions: 0, cost: 0, clicks: 0, activeDays: 0 };
  for (const r of rows) {
    beforeAcc.convValue += r.before.convValue;
    beforeAcc.conversions += r.before.conversions;
    beforeAcc.cost += r.before.cost;
    beforeAcc.clicks += r.before.clicks;
    beforeAcc.activeDays += r.before.activeDays;
    afterAcc.convValue += r.after.convValue;
    afterAcc.conversions += r.after.conversions;
    afterAcc.cost += r.after.cost;
    afterAcc.clicks += r.after.clicks;
    afterAcc.activeDays += r.after.activeDays;
  }
  const before = finalizeMetrics(beforeDays, beforeAcc);
  const after = finalizeMetrics(afterDays, afterAcc);
  return {
    campaignCount: rows.length,
    before,
    after,
    rawConvValuePct: pctChange(before.convValuePerDay, after.convValuePerDay),
    rawCostPct: pctChange(before.costPerDay, after.costPerDay),
  };
}

type GrainDay = Awaited<
  ReturnType<typeof googleAdsTimeSeriesService.fetchCampaignGrainDaily>
>[number];

function aggregateCampaignWindow(
  days: GrainDay[],
  beforeStart: string,
  beforeEnd: string,
  afterStart: string,
  afterEnd: string,
  beforeDays: number,
  afterDays: number,
): Map<
  string,
  {
    campaignName: string;
    channelType: string;
    before: CampaignTouchPeriodMetrics;
    after: CampaignTouchPeriodMetrics;
  }
> {
  type Acc = {
    campaignName: string;
    channelType: string;
    before: {
      convValue: number;
      conversions: number;
      cost: number;
      clicks: number;
      activeDays: number;
    };
    after: {
      convValue: number;
      conversions: number;
      cost: number;
      clicks: number;
      activeDays: number;
    };
  };
  const map = new Map<string, Acc>();

  for (const row of days) {
    let acc = map.get(row.campaignId);
    if (!acc) {
      acc = {
        campaignName: row.campaignName,
        channelType: row.channelType,
        before: { convValue: 0, conversions: 0, cost: 0, clicks: 0, activeDays: 0 },
        after: { convValue: 0, conversions: 0, cost: 0, clicks: 0, activeDays: 0 },
      };
      map.set(row.campaignId, acc);
    }
    if (row.campaignName) acc.campaignName = row.campaignName;
    if (row.channelType) acc.channelType = row.channelType;

    const active = row.cost > 0 || row.convValue > 0;
    if (row.date >= beforeStart && row.date <= beforeEnd) {
      acc.before.convValue += row.convValue;
      acc.before.conversions += row.conversions;
      acc.before.cost += row.cost;
      acc.before.clicks += row.clicks;
      if (active) acc.before.activeDays += 1;
    } else if (row.date >= afterStart && row.date <= afterEnd) {
      acc.after.convValue += row.convValue;
      acc.after.conversions += row.conversions;
      acc.after.cost += row.cost;
      acc.after.clicks += row.clicks;
      if (active) acc.after.activeDays += 1;
    }
  }

  const out = new Map<
    string,
    {
      campaignName: string;
      channelType: string;
      before: CampaignTouchPeriodMetrics;
      after: CampaignTouchPeriodMetrics;
    }
  >();
  for (const [id, acc] of map) {
    out.set(id, {
      campaignName: acc.campaignName,
      channelType: acc.channelType,
      before: finalizeMetrics(beforeDays, acc.before),
      after: finalizeMetrics(afterDays, acc.after),
    });
  }
  return out;
}

/**
 * How far back our Ads edit history actually goes for this site. Everything before it is a blind
 * spot, so a before window reaching into it cannot support an "untouched" label.
 */
async function fetchChangeHistoryStart(websiteId: number): Promise<string | null> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT MIN(change_date_time) AS earliest
       FROM google_ads_change_history
       WHERE website_id = ?`,
      [websiteId],
    );
    const earliest = rows[0]?.earliest;
    return earliest ? asDateStr(earliest) : null;
  } finally {
    connection.release();
  }
}

export async function runCampaignTouchContrast(
  req: CampaignTouchContrastRequest,
): Promise<CampaignTouchContrastResult> {
  const websiteId = Number(req.websiteId);
  const treatmentDate = String(req.treatmentDate || '').slice(0, 10);
  if (!websiteId || !/^\d{4}-\d{2}-\d{2}$/.test(treatmentDate)) {
    throw new Error('websiteId and treatmentDate (YYYY-MM-DD) are required');
  }

  const beforeDays = Math.min(90, Math.max(7, Number(req.beforeDays) || DEFAULT_BEFORE_DAYS));
  const afterDays = Math.min(90, Math.max(7, Number(req.afterDays) || DEFAULT_AFTER_DAYS));
  const weekStart = (
    req.weekStart && /^\d{4}-\d{2}-\d{2}$/.test(req.weekStart)
      ? req.weekStart
      : sundayOf(treatmentDate)
  ).slice(0, 10);
  const weekEndExclusive = addDays(weekStart, 7);

  const beforeEnd = addDays(treatmentDate, -1);
  const beforeStart = addDays(treatmentDate, -beforeDays);
  const afterStart = treatmentDate;
  const afterEnd = addDays(treatmentDate, afterDays - 1);

  // Clamp afterEnd to yesterday (Ads lag)
  const yesterday = asDateStr(new Date(Date.now() - 86400000));
  const afterEndClamped = afterEnd > yesterday ? yesterday : afterEnd;
  const effectiveAfterDays = Math.max(
    1,
    Math.round(
      (new Date(`${afterEndClamped}T12:00:00`).getTime() -
        new Date(`${afterStart}T12:00:00`).getTime()) /
        86400000,
    ) + 1,
  );

  type TouchedAcc = {
    campaignName: string | null;
    channelType: string | null;
    editCount: number;
    edits: CampaignTouchEditSample[];
  };
  const touchedMap = new Map<string, TouchedAcc>();
  let unresolvedEditCount = 0;

  const changeHistoryStart = await fetchChangeHistoryStart(websiteId);

  const connection = await argosPool.getConnection();
  try {
    const [colRows] = await connection.execute<RowDataPacket[]>(
      `SELECT COLUMN_NAME
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'google_ads_change_history'
         AND COLUMN_NAME IN ('campaign_id', 'campaign_name', 'channel_type')`,
    );
    const cols = new Set(colRows.map((r) => String(r.COLUMN_NAME)));
    const campaignIdSel = cols.has('campaign_id') ? 'ch.campaign_id' : 'NULL';
    const campaignNameSel = cols.has('campaign_name') ? 'ch.campaign_name' : 'NULL';
    const channelTypeSel = cols.has('channel_type') ? 'ch.channel_type' : 'NULL';
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT DATE_FORMAT(ch.change_date_time, '%Y-%m-%d %H:%i:%s') AS change_date_time,
              ch.user_email, ch.operation_type, ch.resource_type,
              ch.change_description, ch.resource_id, ch.resource_name,
              ${campaignIdSel} AS campaign_id,
              ${campaignNameSel} AS campaign_name,
              ${channelTypeSel} AS channel_type
       FROM google_ads_change_history ch
       WHERE ch.website_id = ?
         AND ch.change_date_time >= ?
         AND ch.change_date_time < ?
         ${SQL_AND_NOT_BULK_ADS_USER}
       ORDER BY ch.change_date_time`,
      [websiteId, weekStart, weekEndExclusive],
    );

    for (const r of rows) {
      const operationType = String(r.operation_type || '');
      const resourceType = String(r.resource_type || '');
      const description = String(r.change_description || '');
      if (!isMaterialChange({ operationType, resourceType, description })) continue;

      const campaignId = resolveCampaignId({
        campaign_id: r.campaign_id,
        resource_type: resourceType,
        resource_id: r.resource_id,
        resource_name: r.resource_name,
        change_description: description,
      });

      if (!campaignId) {
        unresolvedEditCount += 1;
        continue;
      }

      let acc = touchedMap.get(campaignId);
      if (!acc) {
        acc = {
          campaignName: r.campaign_name != null ? String(r.campaign_name) : null,
          channelType: r.channel_type != null ? String(r.channel_type) : null,
          editCount: 0,
          edits: [],
        };
        touchedMap.set(campaignId, acc);
      }
      acc.editCount += 1;
      if (r.campaign_name) acc.campaignName = String(r.campaign_name);
      if (r.channel_type) acc.channelType = String(r.channel_type);
      if (acc.edits.length < MAX_EDIT_SAMPLES) {
        acc.edits.push({
          changeDateTime: String(r.change_date_time || ''),
          userEmail: r.user_email != null ? String(r.user_email) : null,
          operationType,
          resourceType,
          description: description.slice(0, 220),
        });
      }
    }
  } finally {
    connection.release();
  }

  const grain = await googleAdsTimeSeriesService.fetchCampaignGrainDaily(
    String(websiteId),
    beforeStart,
    afterEndClamped,
  );
  const metricsByCampaign = aggregateCampaignWindow(
    grain,
    beforeStart,
    beforeEnd,
    afterStart,
    afterEndClamped,
    beforeDays,
    effectiveAfterDays,
  );

  const touched: CampaignTouchRow[] = [];
  const untouched: CampaignTouchRow[] = [];

  for (const [campaignId, touch] of touchedMap) {
    const m = metricsByCampaign.get(campaignId);
    const before = m?.before ?? emptyMetrics(beforeDays);
    const after = m?.after ?? emptyMetrics(effectiveAfterDays);
    touched.push({
      campaignId,
      campaignName: touch.campaignName ?? m?.campaignName ?? null,
      channelType: touch.channelType ?? m?.channelType ?? null,
      group: 'touched',
      materialEditCount: touch.editCount,
      sampleEdits: touch.edits,
      before,
      after,
      rawConvValuePct: pctChange(before.convValuePerDay, after.convValuePerDay),
      rawCostPct: pctChange(before.costPerDay, after.costPerDay),
    });
  }

  for (const [campaignId, m] of metricsByCampaign) {
    if (touchedMap.has(campaignId)) continue;
    const hadActivity =
      m.before.cost > 0 || m.before.convValue > 0 || m.after.cost > 0 || m.after.convValue > 0;
    if (!hadActivity) continue;
    untouched.push({
      campaignId,
      campaignName: m.campaignName || null,
      channelType: m.channelType || null,
      group: 'untouched',
      materialEditCount: 0,
      sampleEdits: [],
      before: m.before,
      after: m.after,
      rawConvValuePct: pctChange(m.before.convValuePerDay, m.after.convValuePerDay),
      rawCostPct: pctChange(m.before.costPerDay, m.after.costPerDay),
    });
  }

  // Rank by before CV so the biggest controls surface first
  const byBeforeCv = (a: CampaignTouchRow, b: CampaignTouchRow) =>
    b.before.convValue - a.before.convValue;
  touched.sort(byBeforeCv);
  untouched.sort(byBeforeCv);

  const touchedPool = poolRows(touched, beforeDays, effectiveAfterDays);
  const untouchedPool = poolRows(untouched, beforeDays, effectiveAfterDays);

  const resolvedEditCount = touched.reduce((s, r) => s + r.materialEditCount, 0);
  const refuseReasons: string[] = [];

  if (effectiveAfterDays < 14) {
    refuseReasons.push(
      `After window is only ${effectiveAfterDays} day(s) — need at least 14 for a usable contrast.`,
    );
  }
  if (touched.length === 0) {
    refuseReasons.push('No mapped touched campaigns for this week.');
  } else if (touchedPool.before.convValuePerDay < 1) {
    refuseReasons.push(
      'Touched pool had ~$0 conversion value before the date — raw % and DiD are not meaningful.',
    );
  }
  if (unresolvedEditCount >= 20 && unresolvedEditCount > Math.max(5, resolvedEditCount * 2)) {
    refuseReasons.push(
      `Unresolved edits (${unresolvedEditCount}) swamp mapped ones (${resolvedEditCount}) — touched set is incomplete.`,
    );
  }
  if (untouched.length === 0 && touched.length > 0) {
    refuseReasons.push('No untouched control campaigns with activity in this window.');
  }

  // Same dollar floor the touched pool gets. A control running on pocket change swings by
  // hundreds of percent on its own and the DiD inherits all of it.
  if (untouched.length > 0 && untouchedPool.before.convValuePerDay < 1) {
    refuseReasons.push(
      'Left-alone pool had ~$0 conversion value before the date — its % move is noise, not a control.',
    );
  }
  if (untouched.length > 0 && untouched.length < MIN_CONTROL_CAMPAIGNS) {
    refuseReasons.push(
      `Only ${untouched.length} left-alone campaign(s) — need at least ${MIN_CONTROL_CAMPAIGNS} for a contrast.`,
    );
  }

  // Size, not just count. Either pool being a sliver of the account breaks the contrast: with no
  // meaningful control there is nothing to compare against, and with no meaningful treated set
  // there is nothing whose change is worth reporting.
  const beforeCvBothPools = touchedPool.before.convValue + untouchedPool.before.convValue;
  const controlShareOfBeforeCv =
    beforeCvBothPools > 0 ? untouchedPool.before.convValue / beforeCvBothPools : null;
  const touchedShareOfBeforeCv =
    beforeCvBothPools > 0 ? touchedPool.before.convValue / beforeCvBothPools : null;
  if (
    untouched.length > 0 &&
    controlShareOfBeforeCv != null &&
    controlShareOfBeforeCv < MIN_POOL_SHARE_OF_BEFORE_CV
  ) {
    refuseReasons.push(
      `Left-alone campaigns held ${(100 * controlShareOfBeforeCv).toFixed(1)}% of before-period conversion value — ` +
        `nearly everything was edited, so there is no control to compare against.`,
    );
  }
  if (
    touched.length > 0 &&
    touchedShareOfBeforeCv != null &&
    touchedShareOfBeforeCv < MIN_POOL_SHARE_OF_BEFORE_CV
  ) {
    refuseReasons.push(
      `Edited campaigns held ${(100 * touchedShareOfBeforeCv).toFixed(1)}% of before-period conversion value — ` +
        `the edits that week touched a small tail of the account, so their % move says nothing about how ` +
        `the account was managed.`,
    );
  }

  // Coverage: if the before window predates our edit history, "left alone" only means "not edited
  // during that week" — earlier edits to the same campaigns are invisible to us.
  if (changeHistoryStart && beforeStart < changeHistoryStart) {
    refuseReasons.push(
      `Before window starts ${beforeStart} but our Ads edit history for this site starts ${changeHistoryStart} — ` +
        `campaigns counted as left alone may have been edited before we were watching.`,
    );
  }

  const usable = refuseReasons.length === 0;

  let didConvValuePct: number | null =
    touchedPool.rawConvValuePct != null && untouchedPool.rawConvValuePct != null
      ? touchedPool.rawConvValuePct - untouchedPool.rawConvValuePct
      : null;
  let didCostPct: number | null =
    touchedPool.rawCostPct != null && untouchedPool.rawCostPct != null
      ? touchedPool.rawCostPct - untouchedPool.rawCostPct
      : null;

  if (!usable) {
    didConvValuePct = null;
    didCostPct = null;
  }

  const notes: string[] = [...refuseReasons];
  if (unresolvedEditCount > 0) {
    notes.push(
      `${unresolvedEditCount} material edit(s) had no campaign id — they are not in the touched set.`,
    );
  }
  if (afterEndClamped < afterEnd) {
    notes.push(`After window ends ${afterEndClamped} (Ads data lag vs requested ${afterEnd}).`);
  }
  if (usable) {
    notes.push(
      'Not a randomized split. Label is association only (tier C when both sides have a before baseline, else D). Do not treat as Tier A or forecast Tier B.',
    );
  } else {
    notes.push(
      'Discard this contrast — fix campaign-id coverage or pick an older week with a fuller after window.',
    );
  }

  const bothHaveBefore =
    touchedPool.before.convValuePerDay > 0 && untouchedPool.before.convValuePerDay > 0;
  const causalityTier: CampaignTouchContrastResult['causalityTier'] =
    usable && touched.length > 0 && untouched.length > 0 && bothHaveBefore ? 'C' : 'D';

  return {
    websiteId,
    treatmentDate,
    weekStart,
    weekEndExclusive,
    beforeStart,
    beforeEnd,
    afterStart,
    afterEnd: afterEndClamped,
    beforeDays,
    afterDays: effectiveAfterDays,
    touched,
    untouched,
    unresolvedEditCount,
    touchedPool,
    untouchedPool,
    didConvValuePct,
    didCostPct,
    causalityTier,
    usable,
    refuseReasons,
    changeHistoryStart,
    controlShareOfBeforeCv:
      controlShareOfBeforeCv != null ? Math.round(controlShareOfBeforeCv * 1000) / 1000 : null,
    touchedShareOfBeforeCv:
      touchedShareOfBeforeCv != null ? Math.round(touchedShareOfBeforeCv * 1000) / 1000 : null,
    notes,
  };
}
