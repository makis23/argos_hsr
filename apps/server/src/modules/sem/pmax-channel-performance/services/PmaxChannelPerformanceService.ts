// apps/server/src/modules/sem/pmax-channel-performance/services/PmaxChannelPerformanceService.ts
import { enums } from 'google-ads-api';
import { GoogleAdsAuth } from '../../../../config/googleAdsAuth';
import env from '../../../../config/env';
import { SharedGoogleAdsService } from '../../../shared/data/GoogleAdsService';
import { dateService } from './dateService';
import {
  PmaxChannelPerformanceRequest,
  PmaxChannelPerformanceResponse,
  PmaxChannelTableRow,
  PmaxChannelChartRow,
  PmaxChannelMetricSet,
  PmaxFilterOptions,
  PmaxConversionActionDrilldownRequest,
  PmaxConversionActionRow,
  PMAX_CHANNEL_DATA_START,
  PMAX_NO_LABEL_SENTINEL,
} from '@argos/types';
import { log } from '../../../../utils/log';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const NUMERIC_RE = /^\d+$/;
const NETWORK_NAMES = new Set(
  Object.values(enums.AdNetworkType).filter((v): v is string => typeof v === 'string')
);

function escapeGaqlString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

interface AggRow {
  campaignId: string; campaignName: string;
  assetGroupId?: string; assetGroupName?: string;
  networkType: string; usingProductData?: boolean; usingVideo?: boolean;
  reportingLabels: string[];
  impressions: number; clicks: number; cost: number;
  conversions: number; conversionValue: number;
  // Unfiltered conversions from the base query, kept only to weight the
  // product_data/video recount fallback (see fetchPeriod). Never surfaced to callers.
  baseConversions: number;
}

const REPORTING_LABEL_PREFIX = 'reporting_';

// Bucketed view modes (product_data, video) share the same recount-fallback machinery: their
// bucket segment (ad_using_product_data / ad_using_video) is incompatible with
// segments.conversion_action_name at the API level (verified), so a conversion-action recount
// can't be selected per-bucket directly and instead gets distributed across buckets by weight.
const BUCKET_MODE_CONFIG = {
  product_data: { field: 'usingProductData' as const, segment: 'segments.ad_using_product_data', label: 'product data' },
  video: { field: 'usingVideo' as const, segment: 'segments.ad_using_video', label: 'video' },
};

function recountNoticeFor(mode: 'product_data' | 'video'): string {
  const { label } = BUCKET_MODE_CONFIG[mode];
  return `Conversion-action filtering cannot be combined with the ${label} split in the Google Ads API; ` +
    `recounted conversions are distributed across ${label} rows in proportion to each row's share ` +
    'of total conversions.';
}

function weightsUnavailableNoticeFor(mode: 'product_data' | 'video', accountId: string): string {
  const { label } = BUCKET_MODE_CONFIG[mode];
  const capitalized = label.charAt(0).toUpperCase() + label.slice(1);
  return `${capitalized} breakdown weights unavailable for account ${accountId}; recounted conversions were split evenly.`;
}

export class PmaxChannelPerformanceService {

  private getCustomer(googleAccountId: string) {
    return GoogleAdsAuth.getInstance().getClient().Customer({
      customer_id: googleAccountId,
      login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
      refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
    });
  }

  private validateRequest(req: PmaxChannelPerformanceRequest): void {
    if (!DATE_RE.test(req.startDate) || !DATE_RE.test(req.endDate)) {
      throw new Error('Invalid date format');
    }
    if (req.campaignIds.some(id => !NUMERIC_RE.test(id)) || req.assetGroupIds.some(id => !NUMERIC_RE.test(id))) {
      throw new Error('Campaign and asset group ids must be numeric');
    }
    if (req.networkTypes.some(n => !NETWORK_NAMES.has(n))) {
      throw new Error('Unknown network type');
    }
    if (req.viewMode !== 'asset_group' && req.viewMode !== 'product_data' && req.viewMode !== 'video') {
      throw new Error('Invalid view mode');
    }
  }

  // Both ad_using_product_data and ad_using_video are incompatible with the asset_group resource
  // (verified), so each view mode has its own FROM resource and applicable filters.
  // forConversionRecount omits the bucket filter: segments.ad_using_product_data /
  // segments.ad_using_video cannot be combined with segments.conversion_action_name (verified
  // incompatible, see fetchPeriod's bucketed-mode recount branch).
  private buildWhere(
    req: Pick<PmaxChannelPerformanceRequest, 'campaignIds' | 'networkTypes' | 'viewMode' | 'assetGroupIds' | 'productData' | 'videoData'>,
    startDate: string,
    endDate: string,
    forConversionRecount = false,
    campaignIdsOverride?: string[]
  ): string {
    const where = [
      `campaign.advertising_channel_type = 'PERFORMANCE_MAX'`,
      `segments.date BETWEEN '${startDate}' AND '${endDate}'`,
    ];
    const campaignIds = campaignIdsOverride ?? req.campaignIds;
    if (campaignIds.length > 0) where.push(`campaign.id IN (${campaignIds.join(',')})`);
    if (req.networkTypes.length > 0) where.push(`segments.ad_network_type IN (${req.networkTypes.map(n => `'${n}'`).join(', ')})`);
    if (req.viewMode === 'asset_group') {
      if (req.assetGroupIds.length > 0) where.push(`asset_group.id IN (${req.assetGroupIds.join(',')})`);
    } else if (!forConversionRecount) {
      if (req.viewMode === 'video') {
        if (req.videoData === 'video') where.push(`segments.ad_using_video = true`);
        if (req.videoData === 'no_video') where.push(`segments.ad_using_video = false`);
      } else {
        if (req.productData === 'product_data') where.push(`segments.ad_using_product_data = true`);
        if (req.productData === 'no_product_data') where.push(`segments.ad_using_product_data = false`);
      }
    }
    return where.join('\n        AND ');
  }

  // excludeBucketSegment drops the mode's bucket segment (ad_using_product_data / ad_using_video)
  // from the SELECT list — required for the bucketed-mode conversion recount query (see fetchPeriod).
  private selectAndFrom(req: Pick<PmaxChannelPerformanceRequest, 'viewMode'>, extraSegments: string, metricsList: string, excludeBucketSegment = false): string {
    if (req.viewMode === 'asset_group') {
      return `SELECT campaign.id, campaign.name, asset_group.id, asset_group.name,
          segments.date, segments.ad_network_type,${extraSegments}
          ${metricsList}
        FROM asset_group`;
    }
    const bucketSegment = req.viewMode === 'video' ? BUCKET_MODE_CONFIG.video.segment : BUCKET_MODE_CONFIG.product_data.segment;
    return `SELECT campaign.id, campaign.name,
          segments.date, segments.ad_network_type${excludeBucketSegment ? '' : `, ${bucketSegment}`},${extraSegments}
          ${metricsList}
        FROM campaign`;
  }

  private decodeNetwork(raw: any): string {
    if (raw === undefined || raw === null) return 'Unknown';
    return (enums.AdNetworkType[raw as number] as string) ?? String(raw);
  }

  private rowKey(r: { campaignId: string; assetGroupId?: string; networkType: string; usingProductData?: boolean; usingVideo?: boolean }): string {
    const pd = r.usingProductData === undefined ? '' : r.usingProductData ? '1' : '0';
    const vid = r.usingVideo === undefined ? '' : r.usingVideo ? '1' : '0';
    return `${r.campaignId}|${r.assetGroupId ?? ''}|${r.networkType}|${pd}|${vid}`;
  }

  // Reporting-label convention (see SharedGoogleAdsService.fetchRegularCampaignDataWithLabels /
  // PivotDataTransformService): campaign.labels holds label resource names, translated via a
  // per-account `SELECT label.id, label.name FROM label` map, then stripped of the `reporting_`
  // prefix. Only `reporting_` labels are surfaced; other labels are ignored.
  private async fetchAccountCampaignLabels(customer: any): Promise<Map<string, string[]>> {
    const labelIdToName = new Map<string, string>();
    const labelResults = await customer.query(`SELECT label.id, label.name FROM label`);
    for (const r of labelResults) {
      if (r.label) labelIdToName.set(String(r.label.id), r.label.name);
    }

    const campaignResults = await customer.query(`
      SELECT campaign.id, campaign.labels
      FROM campaign
      WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'`);

    const campaignLabels = new Map<string, string[]>();
    for (const r of campaignResults) {
      const campaignId = String(r.campaign?.id ?? '');
      const resourceNames: string[] = r.campaign?.labels ?? [];
      const stripped = resourceNames
        .map(resource => labelIdToName.get(resource.split('/').pop()!) ?? '')
        .filter(name => name.startsWith(REPORTING_LABEL_PREFIX))
        .map(name => name.replace(REPORTING_LABEL_PREFIX, ''));
      campaignLabels.set(campaignId, stripped);
    }
    return campaignLabels;
  }

  private finalizeMetrics(m: Omit<PmaxChannelMetricSet, 'roas' | 'cpa'>): PmaxChannelMetricSet {
    return {
      ...m,
      roas: m.cost > 0 ? m.conversionValue / m.cost : 0,
      cpa: m.conversions > 0 ? m.cost / m.conversions : 0,
    };
  }

  /**
   * Runs the base + (optional) conversion-recount queries for one period across all accounts.
   * Returns aggregated rows keyed campaign x assetGroup x network x productData, plus
   * date-level chart rows, plus notices for per-account failures.
   */
  private async fetchPeriod(
    req: PmaxChannelPerformanceRequest,
    accounts: any[],
    startDate: string,
    endDate: string,
    collectChartRows: boolean,
    campaignLabelsByAccount: Map<string, Map<string, string[]>>
  ): Promise<{ rows: Map<string, AggRow>; chartMap: Map<string, PmaxChannelChartRow>; notices: string[] }> {
    const rows = new Map<string, AggRow>();
    const chartMap = new Map<string, PmaxChannelChartRow>();
    const notices: string[] = [];
    const recount = req.conversionActions.length > 0;
    // Bucketed modes (product_data, video) share the recount-fallback machinery: their bucket
    // segment can't combine with segments.conversion_action_name, so the recount is queried at
    // campaign x network granularity and distributed across that mode's buckets afterward.
    const bucketMode: 'product_data' | 'video' | null =
      req.viewMode === 'product_data' || req.viewMode === 'video' ? req.viewMode : null;
    const isBucketRecount = recount && bucketMode !== null;
    const bucketField = bucketMode ? BUCKET_MODE_CONFIG[bucketMode].field : null;
    const bucketFilterValue = bucketMode === 'video' ? req.videoData : bucketMode === 'product_data' ? req.productData : 'all';
    const bucketFilterActive = isBucketRecount && bucketFilterValue !== 'all';
    const convByCampaignNetwork = new Map<string, { conversions: number; conversionValue: number }>();
    // Unfiltered per-bucket conversions per campaign x network (`gKey|0/1`), only collected when a
    // bucket filter is active: the filtered base rows then cover a single bucket, so
    // they cannot weight the recount split on their own.
    const bucketWeights = new Map<string, number>();
    // Base conversions per chart bucket (date|networkType|0/1), used the same way as
    // AggRow.baseConversions: weights the recount split across a date's buckets
    // when no bucket filter is active.
    const chartBucketBaseConversions = new Map<string, number>();
    const pendingConvChartEntries: { date: string; networkType: string; gKey: string; conversions: number; conversionValue: number }[] = [];

    // When recounting, conversion totals start at zero and are filled from the second query.
    for (const account of accounts) {
      const accountLabels = campaignLabelsByAccount.get(account.googleAccountId) ?? new Map<string, string[]>();

      let effectiveCampaignIds = req.campaignIds;
      if (req.reportingLabels.length > 0) {
        const selected = new Set(req.reportingLabels);
        const matched = [...accountLabels.entries()]
          .filter(([, labels]) => labels.some(l => selected.has(l)))
          .map(([campaignId]) => campaignId);
        effectiveCampaignIds = req.campaignIds.length > 0
          ? matched.filter(id => req.campaignIds.includes(id))
          : matched;
        if (effectiveCampaignIds.length === 0) continue; // no matching campaigns for this account
      }

      const customer = this.getCustomer(account.googleAccountId);
      const where = this.buildWhere(req, startDate, endDate, false, effectiveCampaignIds);

      const baseQuery = `
        ${this.selectAndFrom(req, '', `metrics.impressions, metrics.clicks, metrics.cost_micros,
          metrics.conversions, metrics.conversions_value`)}
        WHERE ${where}`;

      let baseResults: any[];
      try {
        baseResults = await customer.query(baseQuery);
      } catch (error: any) {
        log.error('PmaxChannel', `Base query failed for account ${account.googleAccountId}:`, error);
        notices.push(`Data for account ${account.googleAccountId} could not be loaded.`);
        continue;
      }

      for (const r of baseResults) {
        const networkType = this.decodeNetwork(r.segments?.ad_network_type);
        const campaignId = String(r.campaign?.id ?? '');
        const base = {
          campaignId,
          campaignName: r.campaign?.name ?? '',
          networkType,
          ...(req.viewMode === 'asset_group'
            ? { assetGroupId: String(r.asset_group?.id ?? ''), assetGroupName: r.asset_group?.name ?? '' }
            : req.viewMode === 'video'
              ? { usingVideo: r.segments?.ad_using_video === true }
              : { usingProductData: r.segments?.ad_using_product_data === true }),
        };
        const key = this.rowKey(base);
        const agg = rows.get(key) ?? {
          ...base,
          reportingLabels: accountLabels.get(campaignId) ?? [],
          impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionValue: 0, baseConversions: 0,
        };
        agg.impressions += Number(r.metrics?.impressions || 0);
        agg.clicks += Number(r.metrics?.clicks || 0);
        agg.cost += Number(r.metrics?.cost_micros || 0) / 1_000_000;
        agg.baseConversions += Number(r.metrics?.conversions || 0);
        if (!recount) {
          agg.conversions += Number(r.metrics?.conversions || 0);
          agg.conversionValue += Number(r.metrics?.conversions_value || 0);
        }
        rows.set(key, agg);

        if (collectChartRows) {
          const date = r.segments?.date ?? '';
          const bucketValue = bucketField
            ? (base as { usingProductData?: boolean; usingVideo?: boolean })[bucketField] === true
            : undefined;
          const chartKey = bucketMode
            ? `${date}|${networkType}|${bucketValue ? '1' : '0'}`
            : `${date}|${networkType}`;
          const c = chartMap.get(chartKey) ?? {
            date, networkType, impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionValue: 0,
            ...(bucketField ? { [bucketField]: bucketValue } : {}),
          };
          c.impressions += Number(r.metrics?.impressions || 0);
          c.clicks += Number(r.metrics?.clicks || 0);
          c.cost += Number(r.metrics?.cost_micros || 0) / 1_000_000;
          if (!recount) {
            c.conversions += Number(r.metrics?.conversions || 0);
            c.conversionValue += Number(r.metrics?.conversions_value || 0);
          }
          chartMap.set(chartKey, c);

          if (bucketMode) {
            chartBucketBaseConversions.set(chartKey, (chartBucketBaseConversions.get(chartKey) ?? 0) + Number(r.metrics?.conversions || 0));
          }
        }
      }

      if (recount) {
        // Conversion recount: conversions/value for the selected actions only.
        // Verified: conversion_action_name is selectable FROM asset_group (Task 2 check (c)).
        // Verified incompatible for bucketed modes: segments.conversion_action_name and each
        // bucket segment (ad_using_product_data / ad_using_video) may NOT be selected/filtered
        // together FROM campaign (probe (h) for product_data; round-4 probe (iii) for video —
        // GAQL rejects the pair in both cases). In a bucketed mode this query drops the bucket
        // segment from SELECT/WHERE, keys the recount on campaign x network only, and the totals
        // are distributed across that key's bucket rows after the account loop, weighted by each
        // bucket's unfiltered conversions.
        const actionList = req.conversionActions.map(a => `'${escapeGaqlString(a)}'`).join(', ');
        const convWhere = this.buildWhere(req, startDate, endDate, isBucketRecount, effectiveCampaignIds);
        const convQuery = `
          ${this.selectAndFrom(req, ' segments.conversion_action_name,', 'metrics.conversions, metrics.conversions_value', isBucketRecount)}
          WHERE ${convWhere}
            AND segments.conversion_action_name IN (${actionList})`;

        let convResults: any[];
        try {
          convResults = await customer.query(convQuery);
        } catch (error: any) {
          log.error('PmaxChannel', `Conversion query failed for account ${account.googleAccountId}:`, error);
          notices.push(`Conversion breakdown for account ${account.googleAccountId} could not be loaded.`);
          continue;
        }

        if (isBucketRecount && bucketMode) {
          for (const r of convResults) {
            const networkType = this.decodeNetwork(r.segments?.ad_network_type);
            const gKey = `${String(r.campaign?.id ?? '')}|${networkType}`;
            const c = convByCampaignNetwork.get(gKey) ?? { conversions: 0, conversionValue: 0 };
            const conversions = Number(r.metrics?.conversions || 0);
            const conversionValue = Number(r.metrics?.conversions_value || 0);
            c.conversions += conversions;
            c.conversionValue += conversionValue;
            convByCampaignNetwork.set(gKey, c);

            if (collectChartRows) {
              pendingConvChartEntries.push({ date: r.segments?.date ?? '', networkType, gKey, conversions, conversionValue });
            }
          }

          if (bucketFilterActive) {
            const bucketSegment = BUCKET_MODE_CONFIG[bucketMode].segment;
            const weightsQuery = `
              SELECT campaign.id, segments.ad_network_type, ${bucketSegment}, metrics.conversions
              FROM campaign
              WHERE ${this.buildWhere(req, startDate, endDate, true, effectiveCampaignIds)}`;
            try {
              const weightResults: any[] = await customer.query(weightsQuery);
              for (const r of weightResults) {
                const gKey = `${String(r.campaign?.id ?? '')}|${this.decodeNetwork(r.segments?.ad_network_type)}`;
                const bucketRaw = bucketMode === 'video' ? r.segments?.ad_using_video : r.segments?.ad_using_product_data;
                const wKey = `${gKey}|${bucketRaw === true ? '1' : '0'}`;
                bucketWeights.set(wKey, (bucketWeights.get(wKey) ?? 0) + Number(r.metrics?.conversions || 0));
              }
            } catch (error: any) {
              log.error('PmaxChannel', `Recount weights query failed for account ${account.googleAccountId}:`, error);
              notices.push(weightsUnavailableNoticeFor(bucketMode, account.googleAccountId));
            }
          }
        } else {
          for (const r of convResults) {
            const networkType = this.decodeNetwork(r.segments?.ad_network_type);
            const key = this.rowKey({
              campaignId: String(r.campaign?.id ?? ''),
              networkType,
              assetGroupId: String(r.asset_group?.id ?? ''),
            });
            const agg = rows.get(key);
            if (agg) {
              agg.conversions += Number(r.metrics?.conversions || 0);
              agg.conversionValue += Number(r.metrics?.conversions_value || 0);
            }
            if (collectChartRows) {
              const chartKey = `${r.segments?.date ?? ''}|${networkType}`;
              const c = chartMap.get(chartKey);
              if (c) {
                c.conversions += Number(r.metrics?.conversions || 0);
                c.conversionValue += Number(r.metrics?.conversions_value || 0);
              }
            }
          }
        }
      }
    }

    if (isBucketRecount && bucketMode && bucketField && convByCampaignNetwork.size > 0) {
      notices.push(recountNoticeFor(bucketMode));

      const bucketShare = (gKey: string, bucketValue: boolean): number => {
        const own = bucketWeights.get(`${gKey}|${bucketValue ? '1' : '0'}`) ?? 0;
        const total = (bucketWeights.get(`${gKey}|1`) ?? 0) + (bucketWeights.get(`${gKey}|0`) ?? 0);
        return total > 0 ? own / total : 0.5;
      };

      const groups = new Map<string, AggRow[]>();
      for (const agg of rows.values()) {
        const gKey = `${agg.campaignId}|${agg.networkType}`;
        const arr = groups.get(gKey) ?? [];
        arr.push(agg);
        groups.set(gKey, arr);
      }
      for (const [gKey, aggRows] of groups) {
        const conv = convByCampaignNetwork.get(gKey);
        if (!conv) continue;
        const totalWeight = aggRows.reduce((sum, a) => sum + a.baseConversions, 0);
        for (const a of aggRows) {
          const share = bucketFilterActive
            ? bucketShare(gKey, a[bucketField] === true)
            : totalWeight > 0 ? a.baseConversions / totalWeight : 1 / aggRows.length;
          a.conversions += conv.conversions * share;
          a.conversionValue += conv.conversionValue * share;
        }
      }

      // Each pendingConvChartEntry covers a date x network combined total (the recount query
      // can't select the bucket segment), so it's split across that date's bucket
      // chart buckets using the same weighting as the table rows above.
      for (const e of pendingConvChartEntries) {
        const buckets = [
          { key: `${e.date}|${e.networkType}|1`, bucketValue: true },
          { key: `${e.date}|${e.networkType}|0`, bucketValue: false },
        ].filter(b => chartMap.has(b.key));
        if (buckets.length === 0) continue;

        const totalWeight = buckets.reduce((sum, b) => sum + (chartBucketBaseConversions.get(b.key) ?? 0), 0);
        for (const b of buckets) {
          const c = chartMap.get(b.key)!;
          const share = bucketFilterActive
            ? bucketShare(e.gKey, b.bucketValue)
            : totalWeight > 0
              ? (chartBucketBaseConversions.get(b.key) ?? 0) / totalWeight
              : 1 / buckets.length;
          c.conversions += e.conversions * share;
          c.conversionValue += e.conversionValue * share;
        }
      }
    }

    return { rows, chartMap, notices };
  }

  public async getReportData(reqIn: PmaxChannelPerformanceRequest): Promise<PmaxChannelPerformanceResponse> {
    // Tolerate the client not yet sending reportingLabels/videoData during the frontend rollout.
    const req: PmaxChannelPerformanceRequest = {
      ...reqIn,
      reportingLabels: reqIn.reportingLabels ?? [],
      videoData: reqIn.videoData ?? 'all',
    };
    this.validateRequest(req);
    const notices: string[] = [];

    if (req.startDate < PMAX_CHANNEL_DATA_START) {
      notices.push(`Channel-level data is only available from ${PMAX_CHANNEL_DATA_START}. Earlier dates return no channel breakdown.`);
    }

    const accounts = await SharedGoogleAdsService.getInstance().getGoogleAdsAccounts(req.websiteId, req.clientId);
    if (!accounts || accounts.length === 0) {
      return { tableRows: [], chartRows: [], notices: ['No Google Ads accounts found for this selection.'] };
    }

    const campaignLabelsByAccount = new Map<string, Map<string, string[]>>();
    for (const account of accounts) {
      try {
        const customer = this.getCustomer(account.googleAccountId);
        campaignLabelsByAccount.set(account.googleAccountId, await this.fetchAccountCampaignLabels(customer));
      } catch (error: any) {
        log.error('PmaxChannel', `Reporting-label lookup failed for account ${account.googleAccountId}:`, error);
        notices.push(`Reporting labels for account ${account.googleAccountId} could not be loaded.`);
        campaignLabelsByAccount.set(account.googleAccountId, new Map());
      }
    }

    const current = await this.fetchPeriod(req, accounts, req.startDate, req.endDate, true, campaignLabelsByAccount);
    notices.push(...current.notices);

    let comparisonRows: Map<string, AggRow> | null = null;
    if (req.showComparison) {
      const { comparisonDates } = dateService.calculateComparisonDates(req.startDate, req.endDate, req.comparison);
      if (comparisonDates.startDate < PMAX_CHANNEL_DATA_START) {
        notices.push(`The comparison period starts before ${PMAX_CHANNEL_DATA_START}; comparison values may be empty.`);
      }
      const cmp = await this.fetchPeriod(req, accounts, comparisonDates.startDate, comparisonDates.endDate, false, campaignLabelsByAccount);
      notices.push(...cmp.notices);
      comparisonRows = cmp.rows;
    }

    const tableRows: PmaxChannelTableRow[] = [...current.rows.values()].map(agg => {
      const { impressions, clicks, cost, conversions, conversionValue, baseConversions, ...ids } = agg;
      const row: PmaxChannelTableRow = {
        ...ids,
        metrics: this.finalizeMetrics({ impressions, clicks, cost, conversions, conversionValue }),
      };
      if (comparisonRows) {
        const cmp = comparisonRows.get(this.rowKey(agg));
        row.comparisonMetrics = this.finalizeMetrics({
          impressions: cmp?.impressions ?? 0,
          clicks: cmp?.clicks ?? 0,
          cost: cmp?.cost ?? 0,
          conversions: cmp?.conversions ?? 0,
          conversionValue: cmp?.conversionValue ?? 0,
        });
      }
      return row;
    });

    const chartRows = [...current.chartMap.values()].sort((a, b) => a.date.localeCompare(b.date));
    return { tableRows, chartRows, notices: [...new Set(notices)] };
  }

  // Planned: cache these options per client+date-range (short TTL) or lazy-load per dropdown — live GAQL per account is slow for multi-account clients.
  public async getFilterOptions(clientId: string, websiteId: string, startDate: string, endDate: string): Promise<PmaxFilterOptions> {
    if (!DATE_RE.test(startDate) || !DATE_RE.test(endDate)) {
      throw new Error('Invalid date format');
    }
    const accounts = await SharedGoogleAdsService.getInstance().getGoogleAdsAccounts(websiteId, clientId);
    const campaigns = new Map<string, string>();
    const assetGroups = new Map<string, { name: string; campaignId: string }>();
    const conversionActions = new Set<string>();
    const networkTypes = new Set<string>();
    const reportingLabels = new Set<string>();

    for (const account of accounts) {
      const customer = this.getCustomer(account.googleAccountId);
      try {
        const labels = await customer.query(`SELECT label.id, label.name FROM label`);
        for (const r of labels) {
          const name: string | null | undefined = r.label?.name;
          if (name && name.startsWith(REPORTING_LABEL_PREFIX)) {
            reportingLabels.add(name.replace(REPORTING_LABEL_PREFIX, ''));
          }
        }
      } catch (error: any) {
        log.error('PmaxChannel', `Label options failed for account ${account.googleAccountId}:`, error);
      }

      try {
        const structure = await customer.query(`
          SELECT campaign.id, campaign.name, asset_group.id, asset_group.name
          FROM asset_group
          WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
            AND asset_group.status != 'REMOVED'`);
        for (const r of structure) {
          const cid = String(r.campaign?.id ?? '');
          campaigns.set(cid, r.campaign?.name ?? '');
          assetGroups.set(String(r.asset_group?.id ?? ''), { name: r.asset_group?.name ?? '', campaignId: cid });
        }

        const actions = await customer.query(`
          SELECT segments.conversion_action_name, metrics.conversions
          FROM campaign
          WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
            AND segments.date BETWEEN '${startDate}' AND '${endDate}'`);
        for (const r of actions) {
          if (r.segments?.conversion_action_name) conversionActions.add(r.segments.conversion_action_name);
        }

        const networks = await customer.query(`
          SELECT segments.ad_network_type, metrics.impressions
          FROM campaign
          WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
            AND segments.date BETWEEN '${startDate}' AND '${endDate}'`);
        for (const r of networks) {
          networkTypes.add(this.decodeNetwork(r.segments?.ad_network_type));
        }
      } catch (error: any) {
        log.error('PmaxChannel', `Filter options failed for account ${account.googleAccountId}:`, error);
      }
    }

    return {
      campaigns: [...campaigns.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
      assetGroups: [...assetGroups.entries()].map(([id, v]) => ({ id, name: v.name, campaignId: v.campaignId })).sort((a, b) => a.name.localeCompare(b.name)),
      conversionActions: [...conversionActions].sort(),
      networkTypes: [...networkTypes].sort(),
      reportingLabels: [...reportingLabels].sort(),
    };
  }

  /**
   * Conversion-action drilldown for a single table row (or the whole report, if no row
   * constraints are given). Resolves accounts + label restrictions exactly like getReportData,
   * then applies the report's own filters plus the row-scope constraints.
   *
   * Row bucket constraints (rowUsingProductData / rowUsingVideo) are NOT applied to the query:
   * segments.ad_using_product_data / segments.ad_using_video cannot combine with
   * segments.conversion_action_name (same constraint as the main recount in fetchPeriod), so
   * when a bucket-mode row is drilled into, the breakdown honestly represents the row's
   * campaign x network scope rather than the exact bucket.
   */
  public async getConversionActionBreakdown(reqIn: PmaxConversionActionDrilldownRequest): Promise<PmaxConversionActionRow[]> {
    const req: PmaxConversionActionDrilldownRequest = {
      ...reqIn,
      reportingLabels: reqIn.reportingLabels ?? [],
      videoData: reqIn.videoData ?? 'all',
    };

    if (!DATE_RE.test(req.startDate) || !DATE_RE.test(req.endDate)) {
      throw new Error('Invalid date format');
    }
    if (req.campaignIds.some(id => !NUMERIC_RE.test(id)) || req.assetGroupIds.some(id => !NUMERIC_RE.test(id))) {
      throw new Error('Campaign and asset group ids must be numeric');
    }
    if (req.networkTypes.some(n => !NETWORK_NAMES.has(n))) {
      throw new Error('Unknown network type');
    }
    if (req.viewMode !== 'asset_group' && req.viewMode !== 'product_data' && req.viewMode !== 'video') {
      throw new Error('Invalid view mode');
    }
    if (req.rowCampaignId !== undefined && !NUMERIC_RE.test(req.rowCampaignId)) {
      throw new Error('Row campaign id must be numeric');
    }
    if (req.rowAssetGroupId !== undefined && !NUMERIC_RE.test(req.rowAssetGroupId)) {
      throw new Error('Row asset group id must be numeric');
    }
    if (req.rowNetworkType !== undefined && !NETWORK_NAMES.has(req.rowNetworkType)) {
      throw new Error('Unknown row network type');
    }

    const accounts = await SharedGoogleAdsService.getInstance().getGoogleAdsAccounts(req.websiteId, req.clientId);
    if (!accounts || accounts.length === 0) return [];

    // A row's asset_group id (or a general asset_group-mode request) drives the FROM resource,
    // mirroring buildWhere/selectAndFrom's own asset_group-vs-campaign branching.
    const useAssetGroup = req.viewMode === 'asset_group' || req.rowAssetGroupId !== undefined;
    const needsLabelLookup = req.reportingLabels.length > 0 || req.rowReportingLabel !== undefined;

    const results = new Map<string, PmaxConversionActionRow>();

    for (const account of accounts) {
      let accountLabels = new Map<string, string[]>();
      if (needsLabelLookup) {
        try {
          const customer = this.getCustomer(account.googleAccountId);
          accountLabels = await this.fetchAccountCampaignLabels(customer);
        } catch (error: any) {
          log.error('PmaxChannel', `Reporting-label lookup failed for conversion-action drilldown, account ${account.googleAccountId}:`, error);
          continue;
        }
      }

      // Compose campaign-id restrictions: main campaignIds filter, then reportingLabels, then
      // rowReportingLabel, then rowCampaignId — each narrows (intersects) the running set;
      // "empty so far" means "no restriction yet", not "match nothing".
      let effectiveCampaignIds = req.campaignIds;
      if (req.reportingLabels.length > 0) {
        const selected = new Set(req.reportingLabels);
        const matched = [...accountLabels.entries()]
          .filter(([, labels]) => labels.some(l => selected.has(l)))
          .map(([campaignId]) => campaignId);
        effectiveCampaignIds = effectiveCampaignIds.length > 0
          ? matched.filter(id => effectiveCampaignIds.includes(id))
          : matched;
        if (effectiveCampaignIds.length === 0) continue;
      }
      if (req.rowReportingLabel !== undefined) {
        const matched = req.rowReportingLabel === PMAX_NO_LABEL_SENTINEL
          ? [...accountLabels.entries()]
            .filter(([, labels]) => labels.length === 0)
            .map(([campaignId]) => campaignId)
          : [...accountLabels.entries()]
            .filter(([, labels]) => labels.includes(req.rowReportingLabel!))
            .map(([campaignId]) => campaignId);
        effectiveCampaignIds = effectiveCampaignIds.length > 0
          ? effectiveCampaignIds.filter(id => matched.includes(id))
          : matched;
        if (effectiveCampaignIds.length === 0) continue;
      }
      if (req.rowCampaignId !== undefined) {
        effectiveCampaignIds = effectiveCampaignIds.length > 0
          ? effectiveCampaignIds.filter(id => id === req.rowCampaignId)
          : [req.rowCampaignId];
        if (effectiveCampaignIds.length === 0) continue;
      }

      const customer = this.getCustomer(account.googleAccountId);
      // Override viewMode to asset_group for buildWhere/selectAndFrom when this row targets an
      // asset group, even if the report's own viewMode isn't asset_group — those helpers branch
      // on FROM resource by viewMode, and asset_group.id filters only apply in that branch.
      const whereModeReq = { ...req, viewMode: useAssetGroup ? ('asset_group' as const) : req.viewMode };
      // forConversionRecount=true: this endpoint always selects conversion_action_name, so the
      // bucket filter (incompatible with it) must never be applied here, for either mode.
      let where = this.buildWhere(whereModeReq, req.startDate, req.endDate, true, effectiveCampaignIds);
      if (req.rowNetworkType !== undefined) {
        where += `\n        AND segments.ad_network_type = '${req.rowNetworkType}'`;
      }
      if (useAssetGroup && req.rowAssetGroupId !== undefined) {
        where += `\n        AND asset_group.id = ${req.rowAssetGroupId}`;
      }
      if (req.conversionActions.length > 0) {
        const actionList = req.conversionActions.map(a => `'${escapeGaqlString(a)}'`).join(', ');
        where += `\n        AND segments.conversion_action_name IN (${actionList})`;
      }

      const query = useAssetGroup
        ? `SELECT asset_group.id, segments.conversion_action_name, metrics.conversions, metrics.conversions_value
           FROM asset_group
           WHERE ${where}`
        : `SELECT campaign.id, segments.conversion_action_name, metrics.conversions, metrics.conversions_value
           FROM campaign
           WHERE ${where}`;

      let queryResults: any[];
      try {
        queryResults = await customer.query(query);
      } catch (error: any) {
        log.error('PmaxChannel', `Conversion-action drilldown query failed for account ${account.googleAccountId}:`, error);
        continue;
      }

      for (const r of queryResults) {
        const name: string | undefined = r.segments?.conversion_action_name;
        if (!name) continue;
        const row = results.get(name) ?? { conversionActionName: name, conversions: 0, conversionValue: 0 };
        row.conversions += Number(r.metrics?.conversions || 0);
        row.conversionValue += Number(r.metrics?.conversions_value || 0);
        results.set(name, row);
      }
    }

    return [...results.values()].sort((a, b) => b.conversions - a.conversions);
  }
}

export const pmaxChannelPerformanceService = new PmaxChannelPerformanceService();
