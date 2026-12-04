// apps/client/src/modules/sem/pmax-channel-performance/components/PmaxChannelTable.tsx
import React, { useEffect, useMemo, useState } from 'react';
import { usePmaxChannel } from '../contexts/PmaxChannelContext';
import { useBaseFilters } from '@/contexts/BaseFiltersContext';
import { PMAX_NO_LABEL_SENTINEL, PmaxChannelMetricSet, PmaxChannelTableRow, PmaxConversionActionDrilldownRequest, PmaxConversionActionRow, PmaxLabelGroupRow, PmaxNetworkGroupRow } from '@argos/types';
import { fetchPmaxConversionActions } from '../lib/api';
import { exportPmaxChannelDetailCsv, exportPmaxChannelLabelCsv, exportPmaxChannelNetworkCsv } from '../lib/exportCsv';

// Planned: "top asset groups per channel" spotlight to surface the asset-group×channel data the Google Ads UI doesn't expose.

type MetricCol = keyof PmaxChannelMetricSet;
const METRIC_COLS: { id: MetricCol; name: string; format: 'number' | 'currency' | 'decimal' }[] = [
  { id: 'impressions', name: 'Impr.', format: 'number' },
  { id: 'clicks', name: 'Clicks', format: 'number' },
  { id: 'cost', name: 'Cost', format: 'currency' },
  { id: 'conversions', name: 'Conv.', format: 'decimal' },
  { id: 'conversionValue', name: 'Conv. Value', format: 'currency' },
  { id: 'roas', name: 'ROAS', format: 'decimal' },
  { id: 'cpa', name: 'CPA', format: 'currency' },
];

const NO_LABEL = 'No Label';

type BucketField = 'usingProductData' | 'usingVideo';
const BUCKET_CONFIG: Record<BucketField, { columnLabel: string; combineLabel: string }> = {
  usingProductData: { columnLabel: 'Product Data', combineLabel: 'Combine Product Data & No-Product Data Ads' },
  usingVideo: { columnLabel: 'Video', combineLabel: 'Combine Video & No-Video Ads' },
};

const BUCKET_NOTE = 'Per-action values cover this campaign × network scope; the Google Ads API cannot segment conversion actions by product-data/video usage.';

function detectBucketField(rows: PmaxChannelTableRow[]): BucketField | undefined {
  if (rows.some(r => r.usingProductData !== undefined)) return 'usingProductData';
  if (rows.some(r => r.usingVideo !== undefined)) return 'usingVideo';
  return undefined;
}

function bucketRowScope(row: { usingProductData?: boolean; usingVideo?: boolean }): Partial<PmaxConversionActionDrilldownRequest> {
  if (row.usingProductData !== undefined) return { rowUsingProductData: row.usingProductData };
  if (row.usingVideo !== undefined) return { rowUsingVideo: row.usingVideo };
  return {};
}

function fmt(v: number, format: 'number' | 'currency' | 'decimal'): string {
  if (format === 'currency') return v.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
  if (format === 'decimal') return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return v.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

function pctOfCostText(cost: number, totalCost: number): string {
  return totalCost > 0 ? `${((cost / totalCost) * 100).toFixed(1)}%` : '—';
}

function pctChange(current: number, prev: number): string {
  if (prev === 0) return '—';
  const pct = ((current - prev) / prev) * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

function getPctChangeColorClass(current: number, prev: number): string {
  if (prev === 0) return 'text-text-subtitle dark:text-text-subtitle-dark';
  const isPositive = current > prev;
  const isNegative = current < prev;
  return isPositive ? 'text-brand-success dark:text-brand-success-dark' : isNegative ? 'text-brand-error dark:text-brand-error-dark' : 'text-text-subtitle dark:text-text-subtitle-dark';
}

function finalizeMetrics(impressions: number, clicks: number, cost: number, conversions: number, conversionValue: number): PmaxChannelMetricSet {
  return {
    impressions,
    clicks,
    cost,
    conversions,
    conversionValue,
    roas: cost > 0 ? conversionValue / cost : 0,
    cpa: conversions > 0 ? cost / conversions : 0,
  };
}

function sumBaseMetrics(rows: PmaxChannelTableRow[], key: 'metrics' | 'comparisonMetrics'): PmaxChannelMetricSet | undefined {
  let impressions = 0, clicks = 0, cost = 0, conversions = 0, conversionValue = 0, count = 0;
  for (const r of rows) {
    const m = key === 'metrics' ? r.metrics : r.comparisonMetrics;
    if (!m) continue;
    count++;
    impressions += m.impressions;
    clicks += m.clicks;
    cost += m.cost;
    conversions += m.conversions;
    conversionValue += m.conversionValue;
  }
  if (key === 'comparisonMetrics' && count === 0) return undefined;
  return finalizeMetrics(impressions, clicks, cost, conversions, conversionValue);
}

function computeTotalRow(rows: PmaxChannelTableRow[]): { metrics: PmaxChannelMetricSet; comparisonMetrics?: PmaxChannelMetricSet } {
  return {
    metrics: sumBaseMetrics(rows, 'metrics') ?? finalizeMetrics(0, 0, 0, 0, 0),
    comparisonMetrics: sumBaseMetrics(rows, 'comparisonMetrics'),
  };
}

interface LabelAccum {
  reportingLabel: string;
  networkType: string;
  bucketValue?: boolean;
  impressions: number; clicks: number; cost: number; conversions: number; conversionValue: number;
  cImpressions: number; cClicks: number; cCost: number; cConversions: number; cConversionValue: number;
  hasComparison: boolean;
}

function buildLabelGroups(rows: PmaxChannelTableRow[], bucketField: BucketField | undefined): PmaxLabelGroupRow[] {
  const map = new Map<string, LabelAccum>();
  for (const r of rows) {
    const labels = r.reportingLabels && r.reportingLabels.length > 0 ? r.reportingLabels : [NO_LABEL];
    const bucketValue = bucketField ? r[bucketField] : undefined;
    const bucketKeyPart = bucketField ? String(bucketValue ?? '') : '';
    for (const label of labels) {
      const key = `${label}|${r.networkType}|${bucketKeyPart}`;
      let acc = map.get(key);
      if (!acc) {
        acc = {
          reportingLabel: label,
          networkType: r.networkType,
          bucketValue,
          impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionValue: 0,
          cImpressions: 0, cClicks: 0, cCost: 0, cConversions: 0, cConversionValue: 0,
          hasComparison: false,
        };
        map.set(key, acc);
      }
      acc.impressions += r.metrics.impressions;
      acc.clicks += r.metrics.clicks;
      acc.cost += r.metrics.cost;
      acc.conversions += r.metrics.conversions;
      acc.conversionValue += r.metrics.conversionValue;
      if (r.comparisonMetrics) {
        acc.hasComparison = true;
        acc.cImpressions += r.comparisonMetrics.impressions;
        acc.cClicks += r.comparisonMetrics.clicks;
        acc.cCost += r.comparisonMetrics.cost;
        acc.cConversions += r.comparisonMetrics.conversions;
        acc.cConversionValue += r.comparisonMetrics.conversionValue;
      }
    }
  }
  return Array.from(map.values()).map(acc => ({
    reportingLabel: acc.reportingLabel,
    networkType: acc.networkType,
    ...(bucketField ? { [bucketField]: acc.bucketValue } : {}),
    metrics: finalizeMetrics(acc.impressions, acc.clicks, acc.cost, acc.conversions, acc.conversionValue),
    comparisonMetrics: acc.hasComparison
      ? finalizeMetrics(acc.cImpressions, acc.cClicks, acc.cCost, acc.cConversions, acc.cConversionValue)
      : undefined,
  }));
}

interface NetworkAccum {
  networkType: string;
  bucketValue?: boolean;
  impressions: number; clicks: number; cost: number; conversions: number; conversionValue: number;
  cImpressions: number; cClicks: number; cCost: number; cConversions: number; cConversionValue: number;
  hasComparison: boolean;
}

function buildNetworkGroups(rows: PmaxChannelTableRow[], bucketField: BucketField | undefined): PmaxNetworkGroupRow[] {
  const map = new Map<string, NetworkAccum>();
  for (const r of rows) {
    const bucketValue = bucketField ? r[bucketField] : undefined;
    const bucketKeyPart = bucketField ? String(bucketValue ?? '') : '';
    const key = `${r.networkType}|${bucketKeyPart}`;
    let acc = map.get(key);
    if (!acc) {
      acc = {
        networkType: r.networkType,
        bucketValue,
        impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionValue: 0,
        cImpressions: 0, cClicks: 0, cCost: 0, cConversions: 0, cConversionValue: 0,
        hasComparison: false,
      };
      map.set(key, acc);
    }
    acc.impressions += r.metrics.impressions;
    acc.clicks += r.metrics.clicks;
    acc.cost += r.metrics.cost;
    acc.conversions += r.metrics.conversions;
    acc.conversionValue += r.metrics.conversionValue;
    if (r.comparisonMetrics) {
      acc.hasComparison = true;
      acc.cImpressions += r.comparisonMetrics.impressions;
      acc.cClicks += r.comparisonMetrics.clicks;
      acc.cCost += r.comparisonMetrics.cost;
      acc.cConversions += r.comparisonMetrics.conversions;
      acc.cConversionValue += r.comparisonMetrics.conversionValue;
    }
  }
  return Array.from(map.values()).map(acc => ({
    networkType: acc.networkType,
    ...(bucketField ? { [bucketField]: acc.bucketValue } : {}),
    metrics: finalizeMetrics(acc.impressions, acc.clicks, acc.cost, acc.conversions, acc.conversionValue),
    comparisonMetrics: acc.hasComparison
      ? finalizeMetrics(acc.cImpressions, acc.cClicks, acc.cCost, acc.cConversions, acc.cConversionValue)
      : undefined,
  }));
}

interface CombineAccum {
  row: PmaxChannelTableRow;
  impressions: number; clicks: number; cost: number; conversions: number; conversionValue: number;
  cImpressions: number; cClicks: number; cCost: number; cConversions: number; cConversionValue: number;
  hasComparison: boolean;
}

function combineBucketRows(rows: PmaxChannelTableRow[], bucketField: BucketField): PmaxChannelTableRow[] {
  const map = new Map<string, CombineAccum>();
  for (const r of rows) {
    const key = `${r.campaignId}|${r.assetGroupId ?? ''}|${r.networkType}`;
    let acc = map.get(key);
    if (!acc) {
      acc = {
        row: r,
        impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionValue: 0,
        cImpressions: 0, cClicks: 0, cCost: 0, cConversions: 0, cConversionValue: 0,
        hasComparison: false,
      };
      map.set(key, acc);
    }
    acc.impressions += r.metrics.impressions;
    acc.clicks += r.metrics.clicks;
    acc.cost += r.metrics.cost;
    acc.conversions += r.metrics.conversions;
    acc.conversionValue += r.metrics.conversionValue;
    if (r.comparisonMetrics) {
      acc.hasComparison = true;
      acc.cImpressions += r.comparisonMetrics.impressions;
      acc.cClicks += r.comparisonMetrics.clicks;
      acc.cCost += r.comparisonMetrics.cost;
      acc.cConversions += r.comparisonMetrics.conversions;
      acc.cConversionValue += r.comparisonMetrics.conversionValue;
    }
  }
  return Array.from(map.values()).map(acc => ({
    ...acc.row,
    [bucketField]: undefined,
    metrics: finalizeMetrics(acc.impressions, acc.clicks, acc.cost, acc.conversions, acc.conversionValue),
    comparisonMetrics: acc.hasComparison
      ? finalizeMetrics(acc.cImpressions, acc.cClicks, acc.cCost, acc.cConversions, acc.cConversionValue)
      : undefined,
  }));
}

type DetailSortKey = 'campaignName' | 'assetGroupName' | 'networkType' | MetricCol | 'pctOfCost';
type LabelSortKey = 'reportingLabel' | 'networkType' | MetricCol | 'pctOfCost';
type NetworkSortKey = 'networkType' | MetricCol | 'pctOfCost';

function sortValue<T extends { metrics: PmaxChannelMetricSet }>(row: T, key: string): string | number {
  if (key === 'pctOfCost') return row.metrics.cost;
  if (METRIC_COLS.some(m => m.id === key)) return row.metrics[key as MetricCol];
  return String((row as Record<string, unknown>)[key] ?? '');
}

const PmaxChannelTable: React.FC = () => {
  const { state, dispatch } = usePmaxChannel();
  const { state: baseState } = useBaseFilters();
  const groupBy = state.tableGroupBy;
  const combineBucket = state.tableCombineBuckets;
  const [detailSortKey, setDetailSortKey] = useState<DetailSortKey>('cost');
  const [labelSortKey, setLabelSortKey] = useState<LabelSortKey>('cost');
  const [networkSortKey, setNetworkSortKey] = useState<NetworkSortKey>('cost');
  const [sortDesc, setSortDesc] = useState(true);

  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [drilldownRows, setDrilldownRows] = useState<PmaxConversionActionRow[] | null>(null);
  const [drilldownLoading, setDrilldownLoading] = useState(false);
  const [drilldownError, setDrilldownError] = useState<string | null>(null);

  const rows = state.data?.tableRows ?? [];
  const hasComparison = rows.some(r => r.comparisonMetrics);
  const hasAssetGroup = rows.some(r => r.assetGroupId !== undefined);
  const bucketField = detectBucketField(rows);
  const combineActive = combineBucket && bucketField !== undefined;
  const effectiveBucketField = combineActive ? undefined : bucketField;
  const bucketConfig = bucketField ? BUCKET_CONFIG[bucketField] : undefined;

  const effectiveRows = useMemo(
    () => (combineActive && bucketField ? combineBucketRows(rows, bucketField) : rows),
    [rows, combineActive, bucketField]
  );

  useEffect(() => {
    setSortDesc(true);
    setExpandedKey(null);
  }, [groupBy]);

  const totalRow = useMemo(() => computeTotalRow(rows), [rows]);
  const totalCost = totalRow.metrics.cost;
  const labelGroups = useMemo(
    () => buildLabelGroups(effectiveRows, effectiveBucketField),
    [effectiveRows, effectiveBucketField]
  );
  const networkGroups = useMemo(
    () => buildNetworkGroups(effectiveRows, effectiveBucketField),
    [effectiveRows, effectiveBucketField]
  );

  const sortedDetail = useMemo(() => {
    const copy = [...effectiveRows];
    copy.sort((a, b) => {
      const av = sortValue(a, detailSortKey);
      const bv = sortValue(b, detailSortKey);
      const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv));
      return sortDesc ? -cmp : cmp;
    });
    return copy;
  }, [effectiveRows, detailSortKey, sortDesc]);

  const sortedLabels = useMemo(() => {
    const copy = [...labelGroups];
    copy.sort((a, b) => {
      const av = sortValue(a, labelSortKey);
      const bv = sortValue(b, labelSortKey);
      const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv));
      return sortDesc ? -cmp : cmp;
    });
    return copy;
  }, [labelGroups, labelSortKey, sortDesc]);

  const sortedNetworks = useMemo(() => {
    const copy = [...networkGroups];
    copy.sort((a, b) => {
      const av = sortValue(a, networkSortKey);
      const bv = sortValue(b, networkSortKey);
      const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv));
      return sortDesc ? -cmp : cmp;
    });
    return copy;
  }, [networkGroups, networkSortKey, sortDesc]);

  const onSortDetail = (key: DetailSortKey) => {
    if (key === detailSortKey) setSortDesc(d => !d);
    else { setDetailSortKey(key); setSortDesc(true); }
  };

  const onSortLabel = (key: LabelSortKey) => {
    if (key === labelSortKey) setSortDesc(d => !d);
    else { setLabelSortKey(key); setSortDesc(true); }
  };

  const onSortNetwork = (key: NetworkSortKey) => {
    if (key === networkSortKey) setSortDesc(d => !d);
    else { setNetworkSortKey(key); setSortDesc(true); }
  };

  const buildDrilldownRequest = (rowScope: Partial<PmaxConversionActionDrilldownRequest>): PmaxConversionActionDrilldownRequest | null => {
    const req = state.lastRequest;
    if (!req) return null;
    return {
      clientId: req.clientId,
      websiteId: req.websiteId,
      startDate: req.startDate,
      endDate: req.endDate,
      campaignIds: req.campaignIds,
      assetGroupIds: req.assetGroupIds,
      networkTypes: req.networkTypes,
      productData: req.productData,
      videoData: req.videoData,
      viewMode: req.viewMode,
      conversionActions: req.conversionActions,
      reportingLabels: req.reportingLabels,
      ...rowScope,
    };
  };

  const toggleExpand = (key: string, rowScope: Partial<PmaxConversionActionDrilldownRequest>) => {
    if (expandedKey === key) {
      setExpandedKey(null);
      setDrilldownRows(null);
      setDrilldownError(null);
      return;
    }
    const request = buildDrilldownRequest(rowScope);
    if (!request) return;
    setExpandedKey(key);
    setDrilldownRows(null);
    setDrilldownError(null);
    setDrilldownLoading(true);
    fetchPmaxConversionActions(request)
      .then(data => setDrilldownRows(data))
      .catch(err => setDrilldownError(err instanceof Error ? err.message : 'Failed to load conversion action breakdown'))
      .finally(() => setDrilldownLoading(false));
  };

  if (rows.length === 0) {
    return (
      <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
        No rows to display. Run the report to load PMax channel data (Google Ads only).
      </p>
    );
  }

  const th = 'px-3 py-2 text-left text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark cursor-pointer select-none whitespace-nowrap';
  const td = 'px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark whitespace-nowrap';
  const totalTd = `${td} font-semibold border-b-2 border-border dark:border-border-dark`;

  const renderMetricHeaders = (sortKey: string, onSort: (key: never) => void) => (
    <>
      {METRIC_COLS.map(m => (
        <React.Fragment key={m.id}>
          <th className={`${th} text-right`} onClick={() => onSort(m.id as never)}>
            {m.name}{sortKey === m.id ? (sortDesc ? ' ▼' : ' ▲') : ''}
          </th>
          {m.id === 'cost' && (
            <th className={`${th} text-right`} onClick={() => onSort('pctOfCost' as never)}>
              % of Cost{sortKey === 'pctOfCost' ? (sortDesc ? ' ▼' : ' ▲') : ''}
            </th>
          )}
        </React.Fragment>
      ))}
    </>
  );

  const renderMetricCell = (metrics: PmaxChannelMetricSet, comparisonMetrics?: PmaxChannelMetricSet, cellClass = td) => (
    <>
      {METRIC_COLS.map(m => (
        <React.Fragment key={m.id}>
          <td className={`${cellClass} text-right`}>
            <div>{fmt(metrics[m.id], m.format)}</div>
            {comparisonMetrics && (
              <div className="text-xs text-text-subtitle dark:text-text-subtitle-dark">
                {fmt(comparisonMetrics[m.id], m.format)} (
                <span className={getPctChangeColorClass(metrics[m.id], comparisonMetrics[m.id])}>
                  {pctChange(metrics[m.id], comparisonMetrics[m.id])}
                </span>
                )
              </div>
            )}
          </td>
          {m.id === 'cost' && (
            <td className={`${cellClass} text-right`}>{pctOfCostText(metrics.cost, totalCost)}</td>
          )}
        </React.Fragment>
      ))}
    </>
  );

  const renderExpandCell = (key: string, rowScope: Partial<PmaxConversionActionDrilldownRequest>, networkType: string) => {
    const drillable = state.lastRequest !== null && networkType !== 'Unknown';
    return (
      <td className={td}>
        {drillable && (
          <button
            type="button"
            onClick={() => toggleExpand(key, rowScope)}
            aria-label={expandedKey === key ? 'Collapse conversion action breakdown' : 'Expand conversion action breakdown'}
            className="text-text-subtitle dark:text-text-subtitle-dark hover:text-text-primary dark:hover:text-text-primary-dark"
          >
            {expandedKey === key ? '▾' : '▸'}
          </button>
        )}
      </td>
    );
  };

  const renderDrilldownSubRow = (key: string, colSpan: number, showBucketNote: boolean) => {
    if (expandedKey !== key) return null;
    return (
      <tr key={`${key}-drilldown`} className="border-b border-border dark:border-border-dark bg-container-grey dark:bg-ui-sidebar-dark">
        <td colSpan={colSpan} className="px-3 py-3">
          {drilldownLoading && (
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark">Loading conversion action breakdown…</p>
          )}
          {!drilldownLoading && drilldownError && (
            <p className="text-body-sm text-red-600 dark:text-red-400">{drilldownError}</p>
          )}
          {!drilldownLoading && !drilldownError && drilldownRows && (
            <>
              {showBucketNote && (
                <p className="mb-2 text-xs text-text-subtitle dark:text-text-subtitle-dark">{BUCKET_NOTE}</p>
              )}
              {drilldownRows.length === 0 ? (
                <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark">No conversion action data for this row.</p>
              ) : (
                <table className="min-w-full border-collapse">
                  <thead>
                    <tr className="border-b border-border dark:border-border-dark">
                      <th className={`${th} cursor-default`}>Conversion Action</th>
                      <th className={`${th} text-right cursor-default`}>Conversions</th>
                      <th className={`${th} text-right cursor-default`}>Conv. Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {drilldownRows.map(a => (
                      <tr key={a.conversionActionName}>
                        <td className={td}>{a.conversionActionName}</td>
                        <td className={`${td} text-right`}>{fmt(a.conversions, 'decimal')}</td>
                        <td className={`${td} text-right`}>{fmt(a.conversionValue, 'currency')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
        </td>
      </tr>
    );
  };

  const handleExport = () => {
    if (groupBy === 'label') {
      exportPmaxChannelLabelCsv(sortedLabels, totalRow, baseState.startDate, baseState.endDate, hasComparison);
    } else if (groupBy === 'network') {
      exportPmaxChannelNetworkCsv(sortedNetworks, totalRow, baseState.startDate, baseState.endDate, hasComparison);
    } else {
      exportPmaxChannelDetailCsv(sortedDetail, totalRow, baseState.startDate, baseState.endDate, hasComparison);
    }
  };

  return (
    <div className="font-inter">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark">
          Detail — Google Ads Performance Max only
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          <label
            className={`flex items-center gap-1.5 text-body-sm ${bucketField
              ? 'text-text-primary dark:text-text-primary-dark cursor-pointer'
              : 'text-text-subtitle dark:text-text-subtitle-dark cursor-not-allowed opacity-60'}`}
          >
            <input
              type="checkbox"
              checked={combineBucket}
              disabled={!bucketField}
              onChange={e => dispatch({ type: 'SET_TABLE_COMBINE_BUCKETS', payload: e.target.checked })}
              className="rounded border-border dark:border-border-dark accent-[#346ED9]"
            />
            {bucketConfig?.combineLabel ?? BUCKET_CONFIG.usingProductData.combineLabel}
          </label>
          <div className="flex items-center gap-2" role="group" aria-label="Table grouping">
            {([
              { id: 'label', name: 'By Reporting Label' },
              { id: 'network', name: 'By Network Type' },
              { id: 'detail', name: 'Detail' },
            ] as { id: 'label' | 'network' | 'detail'; name: string }[]).map(mode => (
              <button
                key={mode.id}
                type="button"
                onClick={() => dispatch({ type: 'SET_TABLE_GROUP_BY', payload: mode.id })}
                className={`rounded-md px-3 py-1.5 text-body-sm border ${groupBy === mode.id
                  ? 'bg-[#346ED9] text-white border-[#346ED9]'
                  : 'border-border dark:border-border-dark text-text-primary dark:text-text-primary-dark'}`}
              >
                {mode.name}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={handleExport}
            className="rounded-md border border-border dark:border-border-dark px-3 py-1.5 text-body-sm text-text-primary dark:text-text-primary-dark"
          >
            Export CSV
          </button>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full border-collapse">
          {groupBy === 'label' ? (
            <>
              <thead>
                <tr className="border-b border-border dark:border-border-dark">
                  <th className={`${th} cursor-default`}></th>
                  <th className={th} onClick={() => onSortLabel('reportingLabel')}>
                    Reporting Label{labelSortKey === 'reportingLabel' ? (sortDesc ? ' ▼' : ' ▲') : ''}
                  </th>
                  <th className={th} onClick={() => onSortLabel('networkType')}>
                    Network{labelSortKey === 'networkType' ? (sortDesc ? ' ▼' : ' ▲') : ''}
                  </th>
                  {effectiveBucketField && <th className={th}>{BUCKET_CONFIG[effectiveBucketField].columnLabel}</th>}
                  {renderMetricHeaders(labelSortKey, onSortLabel as (key: never) => void)}
                </tr>
              </thead>
              <tbody>
                <tr className="bg-container-grey dark:bg-ui-sidebar-dark">
                  <td className={totalTd}></td>
                  <td className={totalTd}>Total</td>
                  <td className={totalTd}></td>
                  {effectiveBucketField && <td className={totalTd}></td>}
                  {renderMetricCell(totalRow.metrics, totalRow.comparisonMetrics, totalTd)}
                </tr>
                {sortedLabels.map(g => {
                  const key = `${g.reportingLabel}|${g.networkType}|${effectiveBucketField ? g[effectiveBucketField] ?? '' : ''}`;
                  const rowScope: Partial<PmaxConversionActionDrilldownRequest> = {
                    rowReportingLabel: g.reportingLabel === NO_LABEL ? PMAX_NO_LABEL_SENTINEL : g.reportingLabel,
                    rowNetworkType: g.networkType,
                    ...bucketRowScope(g),
                  };
                  const colSpan = 3 + (effectiveBucketField ? 1 : 0) + METRIC_COLS.length + 1;
                  return (
                    <React.Fragment key={key}>
                      <tr className="border-b border-border dark:border-border-dark">
                        {renderExpandCell(key, rowScope, g.networkType)}
                        <td className={td} title={g.reportingLabel}>{g.reportingLabel}</td>
                        <td className={td}>{g.networkType}</td>
                        {effectiveBucketField && <td className={td}>{g[effectiveBucketField] ? 'Yes' : 'No'}</td>}
                        {renderMetricCell(g.metrics, g.comparisonMetrics)}
                      </tr>
                      {renderDrilldownSubRow(key, colSpan, 'rowUsingProductData' in rowScope || 'rowUsingVideo' in rowScope)}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </>
          ) : groupBy === 'network' ? (
            <>
              <thead>
                <tr className="border-b border-border dark:border-border-dark">
                  <th className={`${th} cursor-default`}></th>
                  <th className={th} onClick={() => onSortNetwork('networkType')}>
                    Network{networkSortKey === 'networkType' ? (sortDesc ? ' ▼' : ' ▲') : ''}
                  </th>
                  {effectiveBucketField && <th className={th}>{BUCKET_CONFIG[effectiveBucketField].columnLabel}</th>}
                  {renderMetricHeaders(networkSortKey, onSortNetwork as (key: never) => void)}
                </tr>
              </thead>
              <tbody>
                <tr className="bg-container-grey dark:bg-ui-sidebar-dark">
                  <td className={totalTd}></td>
                  <td className={totalTd}>Total</td>
                  {effectiveBucketField && <td className={totalTd}></td>}
                  {renderMetricCell(totalRow.metrics, totalRow.comparisonMetrics, totalTd)}
                </tr>
                {sortedNetworks.map(g => {
                  const key = `${g.networkType}|${effectiveBucketField ? g[effectiveBucketField] ?? '' : ''}`;
                  const rowScope: Partial<PmaxConversionActionDrilldownRequest> = {
                    rowNetworkType: g.networkType,
                    ...bucketRowScope(g),
                  };
                  const colSpan = 2 + (effectiveBucketField ? 1 : 0) + METRIC_COLS.length + 1;
                  return (
                    <React.Fragment key={key}>
                      <tr className="border-b border-border dark:border-border-dark">
                        {renderExpandCell(key, rowScope, g.networkType)}
                        <td className={td}>{g.networkType}</td>
                        {effectiveBucketField && <td className={td}>{g[effectiveBucketField] ? 'Yes' : 'No'}</td>}
                        {renderMetricCell(g.metrics, g.comparisonMetrics)}
                      </tr>
                      {renderDrilldownSubRow(key, colSpan, 'rowUsingProductData' in rowScope || 'rowUsingVideo' in rowScope)}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </>
          ) : (
            <>
              <thead>
                <tr className="border-b border-border dark:border-border-dark">
                  <th className={`${th} cursor-default`}></th>
                  <th className={th} onClick={() => onSortDetail('campaignName')}>Campaign</th>
                  {hasAssetGroup && <th className={th} onClick={() => onSortDetail('assetGroupName')}>Asset Group</th>}
                  <th className={th} onClick={() => onSortDetail('networkType')}>Network</th>
                  {effectiveBucketField && <th className={th}>{BUCKET_CONFIG[effectiveBucketField].columnLabel}</th>}
                  {renderMetricHeaders(detailSortKey, onSortDetail as (key: never) => void)}
                </tr>
              </thead>
              <tbody>
                <tr className="bg-container-grey dark:bg-ui-sidebar-dark">
                  <td className={totalTd}></td>
                  <td className={totalTd}>Total</td>
                  {hasAssetGroup && <td className={totalTd}></td>}
                  <td className={totalTd}></td>
                  {effectiveBucketField && <td className={totalTd}></td>}
                  {renderMetricCell(totalRow.metrics, totalRow.comparisonMetrics, totalTd)}
                </tr>
                {sortedDetail.map(r => {
                  const key = `${r.campaignId}|${r.assetGroupId ?? ''}|${r.networkType}|${effectiveBucketField ? r[effectiveBucketField] ?? '' : ''}`;
                  const rowScope: Partial<PmaxConversionActionDrilldownRequest> = {
                    rowCampaignId: r.campaignId,
                    rowAssetGroupId: r.assetGroupId,
                    rowNetworkType: r.networkType,
                    ...bucketRowScope(r),
                  };
                  const colSpan = 3 + (hasAssetGroup ? 1 : 0) + (effectiveBucketField ? 1 : 0) + METRIC_COLS.length + 1;
                  return (
                    <React.Fragment key={key}>
                      <tr className="border-b border-border dark:border-border-dark">
                        {renderExpandCell(key, rowScope, r.networkType)}
                        <td className={td}>{r.campaignName}</td>
                        {hasAssetGroup && <td className={td}>{r.assetGroupName}</td>}
                        <td className={td}>{r.networkType}</td>
                        {effectiveBucketField && <td className={td}>{r[effectiveBucketField] ? 'Yes' : 'No'}</td>}
                        {renderMetricCell(r.metrics, r.comparisonMetrics)}
                      </tr>
                      {renderDrilldownSubRow(key, colSpan, 'rowUsingProductData' in rowScope || 'rowUsingVideo' in rowScope)}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </>
          )}
        </table>
      </div>
    </div>
  );
};

export default PmaxChannelTable;
