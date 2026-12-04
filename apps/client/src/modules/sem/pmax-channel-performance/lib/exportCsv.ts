// apps/client/src/modules/sem/pmax-channel-performance/lib/exportCsv.ts
import { PmaxChannelMetricSet, PmaxChannelTableRow, PmaxLabelGroupRow, PmaxNetworkGroupRow } from '@argos/types';



const METRIC_COLS = ['impressions', 'clicks', 'cost', 'conversions', 'conversionValue', 'roas', 'cpa'] as const;
const COST_COL_INDEX = METRIC_COLS.indexOf('cost');
const METRIC_HEADER = [...METRIC_COLS.slice(0, COST_COL_INDEX + 1), '% of Cost', ...METRIC_COLS.slice(COST_COL_INDEX + 1)];

function metricRowValues(metrics: PmaxChannelMetricSet, totalCost: number): (string | number)[] {
  const values: (string | number)[] = METRIC_COLS.map(c => metrics[c]);
  values.splice(COST_COL_INDEX + 1, 0, pctOfCostText(metrics.cost, totalCost));
  return values;
}

type BucketField = 'usingProductData' | 'usingVideo';
const BUCKET_COLUMN_LABELS: Record<BucketField, string> = {
  usingProductData: 'Using Product Data',
  usingVideo: 'Using Video',
};

function detectBucketField(rows: { usingProductData?: boolean; usingVideo?: boolean }[]): BucketField | undefined {
  if (rows.some(r => r.usingProductData !== undefined)) return 'usingProductData';
  if (rows.some(r => r.usingVideo !== undefined)) return 'usingVideo';
  return undefined;
}

function bucketText(value: boolean | undefined): string {
  return value === undefined ? '' : value ? 'Yes' : 'No';
}

function csvEscape(v: string | number | boolean): string {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function pctOfCostText(cost: number, totalCost: number): string {
  return totalCost > 0 ? `${((cost / totalCost) * 100).toFixed(1)}%` : '—';
}

export function exportPmaxChannelDetailCsv(
  rows: PmaxChannelTableRow[],
  totalRow: { metrics: PmaxChannelMetricSet; comparisonMetrics?: PmaxChannelMetricSet },
  startDate: string,
  endDate: string,
  showComparison: boolean
): void {
  const hasAssetGroup = rows.some(r => r.assetGroupId !== undefined);
  const bucketField = detectBucketField(rows);
  const totalCost = totalRow.metrics.cost;
  const header = [
    'Campaign',
    ...(hasAssetGroup ? ['Asset Group'] : []),
    'Network Type',
    ...(bucketField ? [BUCKET_COLUMN_LABELS[bucketField]] : []),
    ...METRIC_HEADER,
    ...(showComparison ? METRIC_COLS.map(c => `comparison_${c}`) : []),
  ];
  const toLine = (
    label: string,
    assetGroup: string,
    networkType: string,
    bucketValue: string,
    metrics: PmaxChannelMetricSet,
    comparisonMetrics?: PmaxChannelMetricSet
  ) => [
    csvEscape(label),
    ...(hasAssetGroup ? [csvEscape(assetGroup)] : []),
    csvEscape(networkType),
    ...(bucketField ? [csvEscape(bucketValue)] : []),
    ...metricRowValues(metrics, totalCost),
    ...(showComparison ? METRIC_COLS.map(c => comparisonMetrics?.[c] ?? '') : []),
  ].join(',');

  const lines = [
    `# PMax Channel Performance — Google Ads only (Microsoft Ads not included), ${startDate} to ${endDate}`,
    header.join(','),
    toLine('Total', '', '', '', totalRow.metrics, totalRow.comparisonMetrics),
    ...rows.map(r => toLine(
      r.campaignName,
      r.assetGroupName ?? '',
      r.networkType,
      bucketText(bucketField ? r[bucketField] : undefined),
      r.metrics,
      r.comparisonMetrics
    )),
  ];
  downloadCsv(lines, startDate, endDate);
}

export function exportPmaxChannelLabelCsv(
  rows: PmaxLabelGroupRow[],
  totalRow: { metrics: PmaxChannelMetricSet; comparisonMetrics?: PmaxChannelMetricSet },
  startDate: string,
  endDate: string,
  showComparison: boolean
): void {
  const bucketField = detectBucketField(rows);
  const totalCost = totalRow.metrics.cost;
  const header = [
    'Reporting Label',
    'Network Type',
    ...(bucketField ? [BUCKET_COLUMN_LABELS[bucketField]] : []),
    ...METRIC_HEADER,
    ...(showComparison ? METRIC_COLS.map(c => `comparison_${c}`) : []),
  ];
  const toLine = (
    label: string,
    networkType: string,
    bucketValue: string,
    metrics: PmaxChannelMetricSet,
    comparisonMetrics?: PmaxChannelMetricSet
  ) => [
    csvEscape(label),
    csvEscape(networkType),
    ...(bucketField ? [csvEscape(bucketValue)] : []),
    ...metricRowValues(metrics, totalCost),
    ...(showComparison ? METRIC_COLS.map(c => comparisonMetrics?.[c] ?? '') : []),
  ].join(',');

  const lines = [
    `# PMax Channel Performance — Google Ads only (Microsoft Ads not included), ${startDate} to ${endDate}`,
    header.join(','),
    toLine('Total', '', '', totalRow.metrics, totalRow.comparisonMetrics),
    ...rows.map(r => toLine(
      r.reportingLabel,
      r.networkType,
      bucketText(bucketField ? r[bucketField] : undefined),
      r.metrics,
      r.comparisonMetrics
    )),
  ];
  downloadCsv(lines, startDate, endDate);
}

export function exportPmaxChannelNetworkCsv(
  rows: PmaxNetworkGroupRow[],
  totalRow: { metrics: PmaxChannelMetricSet; comparisonMetrics?: PmaxChannelMetricSet },
  startDate: string,
  endDate: string,
  showComparison: boolean
): void {
  const bucketField = detectBucketField(rows);
  const totalCost = totalRow.metrics.cost;
  const header = [
    'Network Type',
    ...(bucketField ? [BUCKET_COLUMN_LABELS[bucketField]] : []),
    ...METRIC_HEADER,
    ...(showComparison ? METRIC_COLS.map(c => `comparison_${c}`) : []),
  ];
  const toLine = (
    networkType: string,
    bucketValue: string,
    metrics: PmaxChannelMetricSet,
    comparisonMetrics?: PmaxChannelMetricSet
  ) => [
    csvEscape(networkType),
    ...(bucketField ? [csvEscape(bucketValue)] : []),
    ...metricRowValues(metrics, totalCost),
    ...(showComparison ? METRIC_COLS.map(c => comparisonMetrics?.[c] ?? '') : []),
  ].join(',');

  const lines = [
    `# PMax Channel Performance — Google Ads only (Microsoft Ads not included), ${startDate} to ${endDate}`,
    header.join(','),
    toLine('Total', '', totalRow.metrics, totalRow.comparisonMetrics),
    ...rows.map(r => toLine(
      r.networkType,
      bucketText(bucketField ? r[bucketField] : undefined),
      r.metrics,
      r.comparisonMetrics
    )),
  ];
  downloadCsv(lines, startDate, endDate);
}

function downloadCsv(lines: string[], startDate: string, endDate: string): void {
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `pmax-channel-performance-google-ads_${startDate}_${endDate}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
