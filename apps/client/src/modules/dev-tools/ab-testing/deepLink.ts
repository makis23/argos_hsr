// apps/client/src/modules/dev-tools/ab-testing/deepLink.ts
import type { TestDraft } from '@argos/types/src/ab-testing';
import { INITIAL_DRAFT } from './saveDraft';
import type { SynthesisSplitLinkParams } from '@argos/types';

const TS_LOOKBACK_MONTHS = 24;
const AUTO_NAME_PREFIX = 'Auto ·';

export interface SynthesisTimeSeriesLinkParams {
  websiteId: number;
  websiteName: string;
  clientName?: string;
  treatmentDate: string;
  dataSource?: 'ga4' | 'google_ads';
  lookbackMonths?: number;
  forecastEnabled?: boolean;
  /** Google Ads segment when dataSource is google_ads. */
  googleAdsSegment?: 'whole_account' | 'product' | 'non_product_search';
  /**
   * Device / brand / campaign-type cuts the proposal is about. The A/B tool has accepted these
   * since the segmentation work, but the link never carried them, so a proposal about 26 campaigns
   * arrived as a whole-account check.
   */
  segmentAxes?: import('@argos/types').AbSegmentAxes | null;
  /** Metric the verdict is judged on. Omitted leaves the tool's own default for the source. */
  primaryMetric?: string | null;
  supportingMetrics?: string[] | null;
  /** Effect size worth detecting, in percent. Omitted leaves the setup screen's own estimate. */
  targetLiftPct?: number | null;
  /**
   * Last day to measure. The synthesis plan sets this to the day before the next intervention:
   * without it the check runs to today, and a January treatment date measured 234 days on
   * Dungarees — the spend step, its wind-down and the quiet months after, averaged together.
   */
  endDate?: string;
  /** Marks draft as auto-origin (name prefix + origin query). */
  origin?: 'auto' | 'manual';
  testName?: string;
}

/**
 * Names a test after the tool that produced it.
 *
 * A saved test called "Synthesis · 2026-01-18" says nothing about what was run, and a list of them
 * is unreadable a month later. The tool name comes first because it is the thing that decides how
 * the result may be read at all: a seasonal check is an observation, a holdout is a cause.
 */
export function autoTimeSeriesName(treatmentDate: string, segmentLabel?: string): string {
  return `Seasonal check · ${treatmentDate}${segmentLabel ? ` · ${segmentLabel}` : ''}`;
}

export function autoSplitName(channelLabel: string, startDate: string): string {
  return `Holdout · ${channelLabel} · from ${startDate}`;
}

/** Build A/B Testing URL — lands on Configuration with date + forecast pre-filled. */
export function buildTimeSeriesDeepLink(params: SynthesisTimeSeriesLinkParams): string {
  const q = new URLSearchParams({
    ts: '1',
    websiteId: String(params.websiteId),
    website: params.websiteName,
    treatmentDate: params.treatmentDate,
    dataSource: params.dataSource ?? 'google_ads',
    lookback: String(params.lookbackMonths ?? TS_LOOKBACK_MONTHS),
    forecast: params.forecastEnabled === false ? '0' : '1',
  });
  if (params.endDate) q.set('endDate', params.endDate);
  if (params.clientName) q.set('client', params.clientName);
  if (params.googleAdsSegment) q.set('segment', params.googleAdsSegment);
  if (params.segmentAxes && Object.keys(params.segmentAxes).length > 0) {
    q.set('axes', JSON.stringify(params.segmentAxes));
  }
  if (params.primaryMetric) q.set('primaryMetric', params.primaryMetric);
  if (params.supportingMetrics?.length) q.set('supporting', params.supportingMetrics.join(','));
  if (params.targetLiftPct != null) q.set('targetLift', String(params.targetLiftPct));
  if (params.origin === 'auto') q.set('origin', 'auto');
  if (params.testName) q.set('testName', params.testName);
  else if (params.origin === 'auto') {
    const seg =
      params.googleAdsSegment === 'product'
        ? 'product'
        : params.googleAdsSegment === 'non_product_search'
          ? 'search'
          : 'all-ads';
    q.set('testName', `${AUTO_NAME_PREFIX}${params.treatmentDate} · ${seg}`);
  }
  return `/testing/ab-testing?${q.toString()}`;
}

/** Parse ?ts=1 query into a runnable draft; null if params incomplete. */
export function draftFromTimeSeriesDeepLink(search: URLSearchParams): TestDraft | null {
  if (search.get('ts') !== '1') return null;
  const websiteId = Number(search.get('websiteId'));
  const treatmentDate = search.get('treatmentDate') ?? '';
  if (!websiteId || !treatmentDate) return null;

  const dataSource = search.get('dataSource') === 'google_ads' ? 'google_ads' : 'ga4';
  const lookback = Number(search.get('lookback') ?? TS_LOOKBACK_MONTHS);
  const originAuto = search.get('origin') === 'auto';
  const segmentRaw = search.get('segment') || 'whole_account';
  const googleAdsSegment =
    segmentRaw === 'product' || segmentRaw === 'non_product_search' ? segmentRaw : 'whole_account';

  const defaultAutoName = `${AUTO_NAME_PREFIX}${treatmentDate} · ${
    googleAdsSegment === 'product'
      ? 'product'
      : googleAdsSegment === 'non_product_search'
        ? 'search'
        : 'all-ads'
  }`;

  return {
    ...INITIAL_DRAFT,
    testType: 'time_series',
    websiteId,
    website: search.get('website') ?? '',
    client: search.get('client') ?? '',
    testName:
      search.get('testName') || (originAuto ? defaultAutoName : autoTimeSeriesName(treatmentDate)),
    treatmentDate,
    dataSource,
    beforeLookbackMonths: Number.isFinite(lookback) && lookback > 0 ? lookback : TS_LOOKBACK_MONTHS,
    forecastEnabled: search.get('forecast') !== '0',
    tsSegmentFilterType: dataSource === 'google_ads' ? 'google_ads_segment' : 'none',
    tsSegmentFilterValue: dataSource === 'google_ads' ? googleAdsSegment : '',
    tsEndDate: search.get('endDate') ?? '',
    // The cuts and the metric the proposal was about. A malformed axes blob is ignored rather
    // than thrown: a broken link should still open a runnable draft.
    segmentAxes: (() => {
      const raw = search.get('axes');
      if (!raw) return INITIAL_DRAFT.segmentAxes;
      try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : INITIAL_DRAFT.segmentAxes;
      } catch {
        return INITIAL_DRAFT.segmentAxes;
      }
    })(),
    primaryMetric: search.get('primaryMetric') || undefined,
    supportingMetrics: search.get('supporting')?.split(',').filter(Boolean) ?? undefined,
    targetLiftPct: (() => {
      const v = Number(search.get('targetLift'));
      return Number.isFinite(v) && v > 0 ? v : undefined;
    })(),
  };
}


/** Build A/B Testing URL for a proposed holdout — lands on Configuration pre-filled. */
export function buildSplitDeepLink(params: SynthesisSplitLinkParams): string {
  const q = new URLSearchParams({
    split: '1',
    websiteId: String(params.websiteId),
    website: params.websiteName,
    testType: params.testType ?? 'geo',
    channelFilter: params.channelFilter,
    startDate: params.startDate,
  });
  if (params.clientName) q.set('client', params.clientName);
  if (params.expectedEffectCeilingPct != null) {
    q.set('ceilingPct', String(params.expectedEffectCeilingPct));
  }
  if (params.targetLiftPct != null) q.set('targetLift', String(params.targetLiftPct));
  q.set('testName', params.testName || autoSplitName(params.channelFilter, params.startDate));
  return `/testing/ab-testing?${q.toString()}`;
}

/** Parse ?split=1 query into a runnable draft; null if params incomplete. */
export function draftFromSplitDeepLink(search: URLSearchParams): TestDraft | null {
  if (search.get('split') !== '1') return null;
  const websiteId = Number(search.get('websiteId'));
  const channelFilter = search.get('channelFilter') ?? '';
  const startDate = search.get('startDate') ?? '';
  if (!websiteId || !channelFilter || !startDate) return null;

  const testType = search.get('testType') === 'product' ? 'product' : 'geo';
  // The plan sizes this: half the channel's revenue share, floored at 3%. The ceiling assumes the
  // channel is fully incremental, which it never is, and a target set at the ceiling sizes the
  // test for an effect that cannot happen. The analyst still confirms it in the wizard — this only
  // replaces a 10% default that is wrong more often than not.
  const sized = Number(search.get('targetLift'));
  const ceiling = Number(search.get('ceilingPct'));
  const targetLift =
    Number.isFinite(sized) && sized > 0
      ? sized
      : Number.isFinite(ceiling) && ceiling > 0
        ? Math.max(3, Math.round((ceiling / 2) * 10) / 10)
        : INITIAL_DRAFT.targetLift;

  return {
    ...INITIAL_DRAFT,
    testType,
    websiteId,
    website: search.get('website') ?? '',
    client: search.get('client') ?? '',
    testName: search.get('testName') || autoSplitName(channelFilter, startDate),
    dataSource: 'ga4',
    channelFilter,
    splitMetric: 'revenue',
    startDate,
    targetLift,
  };
}

export function isAutoOriginTestName(name: string | null | undefined): boolean {
  return Boolean(name && String(name).startsWith(AUTO_NAME_PREFIX));
}
