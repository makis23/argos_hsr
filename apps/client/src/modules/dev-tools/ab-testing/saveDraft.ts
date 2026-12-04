// apps/client/src/modules/dev-tools/ab-testing/saveDraft.ts
import type { TestDraft, TestRow, AbTestListItem } from '@argos/types/src/ab-testing';

// Canonical empty wizard draft. Shared so both AbTestingPage and the list can build drafts
// from the same baseline.
export const INITIAL_DRAFT: TestDraft = {
  client: '',
  website: '',
  websiteId: null,
  testType: '',
  testName: '',
  dataSource: 'ga4',
  granularity: 'state',
  productListType: 'full',
  productIds: [],
  country: 'US',
  channelFilter: 'sitewide',
  splitMetric: 'revenue',
  numGroups: 2,
  holdout: 0,
  targetLift: 10,
  slackDays: ['mon'],
  slackChannel: '_alerts_uat',
  treatmentDate: '',
  beforeLookbackMonths: 3,
  forecastEnabled: false,
  tsSegmentFilterType: 'none',
  tsSegmentFilterValue: '',
  tsEndDate: '',
  segmentAxes: {},
};

/**
 * Measured-through date the wizard actually configured.
 *
 * The plan is per-metric (`tsMetricEndDates`); `tsEndDate` is derived as the latest of those when
 * dates are typed in by hand. The settle scan fills the map and used to leave `tsEndDate` blank,
 * so launch pinned nothing and View Report widened to today. Prefer the map; fall back to the
 * single field for older drafts that only had that.
 */
export function configuredTsEndDate(
  draft: Pick<TestDraft, 'tsEndDate' | 'tsMetricEndDates'>,
): string {
  const fromMetrics = Object.values(draft.tsMetricEndDates ?? {})
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean)
    .sort();
  if (fromMetrics.length) return fromMetrics[fromMetrics.length - 1]!;
  return (draft.tsEndDate || '').trim();
}

// Rebuild a runnable draft for a launched time-series test from its persisted list row.
// Dates come from ab_tests (treatment → start_date, measured-through → end_date) so View Report
// keeps the window that was launched, not "through today".
export function draftFromTimeSeriesRow(item: AbTestListItem): TestDraft {
  const primaryMetric = item.primaryMetric ?? undefined;
  // Prefer what launch stored. Legacy rows have null → primary only (empty supporting). The old
  // fallback that invented every metric for the source is what made a one-metric live test reopen
  // as a full multi-metric report with the same end date stamped on each.
  const supportingMetrics = Array.isArray(item.supportingMetrics) ? item.supportingMetrics : [];
  const reportMetrics = primaryMetric
    ? [primaryMetric, ...supportingMetrics.filter((m) => m !== primaryMetric)]
    : supportingMetrics;
  const tsEndDate = item.tsEndDate ?? '';
  const storedEnds = item.tsMetricEndDates ?? undefined;
  // Seed only the metrics this report will show. Spreading end_date onto every source metric was
  // what made unchosen metrics appear measured-through the date given to the one that was chosen.
  const tsMetricEndDates =
    storedEnds && Object.keys(storedEnds).length > 0
      ? storedEnds
      : tsEndDate && reportMetrics.length
        ? Object.fromEntries(reportMetrics.map((m) => [m, tsEndDate]))
        : undefined;
  return {
    ...INITIAL_DRAFT,
    testType: 'time_series',
    client: item.clientName ?? '',
    website: item.websiteName,
    websiteId: item.websiteId,
    testName: item.name,
    dataSource: item.dataSource || INITIAL_DRAFT.dataSource,
    treatmentDate: item.treatmentDate ?? '',
    beforeLookbackMonths: item.lookbackMonths ?? 12,
    forecastEnabled: !!item.forecastEnabled,
    tsSegmentFilterType:
      item.dataSource === 'google_ads'
        ? 'google_ads_segment'
        : item.channelValue
          ? 'channel'
          : 'none',
    tsSegmentFilterValue:
      item.dataSource === 'google_ads'
        ? item.channelValue || 'whole_account'
        : (item.channelValue ?? ''),
    tsEndDate,
    tsMetricEndDates,
    // Without this a relaunched test quietly widened: the cuts were applied when it was created
    // and then dropped, so re-running a Mobile-only test measured every device.
    segmentAxes: item.segmentAxes ?? INITIAL_DRAFT.segmentAxes,
    dbTestId: item.id,
    tsSelectedPeriods: item.beforePeriods ?? undefined,
    // What the test was set up to be judged on. Reopening without these rebuilt the draft with
    // the source default, so a test set up on CTR could be re-read on revenue.
    primaryMetric,
    supportingMetrics,
    // Tests launched before the setup screen asked for it stored a literal 0, which is not a
    // target — undefined lets the report fall back rather than treat 0 as a real choice.
    targetLiftPct:
      item.targetLiftPct != null && item.targetLiftPct > 0 ? item.targetLiftPct : undefined,
  };
}

// Display label for the test list from the draft's internal testType.
export function draftTypeLabel(testType: string | undefined): string {
  return testType === 'geo'
    ? 'Geo'
    : testType === 'product'
      ? 'Product'
      : testType === 'time_series'
        ? 'Time Series'
        : '';
}

// Build a Draft TestRow from the current wizard draft — shared by every wizard page's
// "Save as Draft" so the behaviour is identical everywhere.
export function buildDraftTest(testDraft: TestDraft): TestRow {
  return {
    id: Date.now(),
    name: testDraft.testName || 'Untitled Test',
    client: testDraft.client || '',
    website: testDraft.website || '',
    type: draftTypeLabel(testDraft.testType),
    status: 'Draft',
    startDate: null,
    endDate: null,
    draft: { ...testDraft },
  };
}
