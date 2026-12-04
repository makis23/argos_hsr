// apps/client/src/modules/clients/portfolio-performance-over-time/lib/exportCsv.ts
import {
  PortfolioOverTimeFilters,
  PortfolioOverTimeMeta,
  PortfolioOverTimeRow,
  PortfolioOverTimeWeekSummary,
} from '@argos/types';
import { formatAccountId } from './formatAccountId';

const CLIENT_STATUS_LABELS: Record<string, string> = {
  active: 'Active clients only',
  inactive: 'Inactive clients only',
  all: 'All clients (active and inactive)',
};

const METRIC_LABELS: Record<string, string> = {
  impressions: 'Impressions',
  clicks: 'Clicks',
  conversions: 'Conversions',
  convValue: 'Conv. Value',
};

function csvEscape(value: string | number): string {
  const s = String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Empty rather than 0 or "—", so the column stays numeric in a spreadsheet. */
function numberCell(value: number | null): string {
  return value === null ? '' : String(Number(value.toFixed(4)));
}

export function exportOverTimeCsv(
  rows: PortfolioOverTimeRow[],
  weeks: PortfolioOverTimeWeekSummary[],
  meta: PortfolioOverTimeMeta,
  filters: PortfolioOverTimeFilters,
  conversionLagEnabled: boolean
): void {
  const entityLabel = filters.viewLevel === 'client' ? 'Client' : 'Website';
  const metricLabel = METRIC_LABELS[filters.metric] ?? filters.metric;

  const partialWeeks = weeks.filter((w) => w.isPartial).map((w) => w.weekStart);

  const preamble = [
    `# Portfolio Performance Over Time — Google Ads only`,
    `# Metric: ${metricLabel} | View: ${entityLabel} | ${filters.startDate} to ${filters.endDate}`,
    `# Prior year weeks are the same week shifted back 364 days`,
    `# Scope: ${CLIENT_STATUS_LABELS[filters.clientStatus] ?? filters.clientStatus}`,
    `# Conversion lag adjustment: ${conversionLagEnabled ? 'on' : 'off'}`,
    ...(partialWeeks.length > 0
      ? [`# Partial week (truncated by the end date): ${partialWeeks.join(', ')}`]
      : []),
    // The full list, not the first ten the on-screen panel shows — an exported
    // run has to carry its own caveat.
    ...(meta.failedAccounts.length > 0
      ? [
          `# ${meta.accountsFailed} of ${meta.accountsQueried} accounts failed and are missing from these totals:`,
          ...meta.failedAccounts.map(
            (a) => `#   ${a.entityName} (${formatAccountId(a.accountId)})`
          ),
        ]
      : []),
  ];

  const detailHeader = [
    entityLabel,
    'Week Start',
    'Prior Week Start',
    `${metricLabel} This Year`,
    `${metricLabel} Last Year`,
    'YoY %',
  ];

  const detailLines = rows.map((row) =>
    [
      csvEscape(row.entityName),
      row.weekStart,
      row.priorWeekStart,
      numberCell(row.currentValue),
      numberCell(row.priorValue),
      numberCell(row.yoyPercent),
    ].join(',')
  );

  const summaryHeader = [
    'Week Start',
    'Prior Week Start',
    `Portfolio ${metricLabel} This Year`,
    `Portfolio ${metricLabel} Last Year`,
    'Sum YoY %',
    'Median YoY %',
    `${entityLabel}s In Median`,
    'Partial Week',
  ];

  const summaryLines = weeks.map((week) =>
    [
      week.weekStart,
      week.priorWeekStart,
      numberCell(week.currentTotal),
      numberCell(week.priorTotal),
      numberCell(week.sumYoyPercent),
      numberCell(week.medianYoyPercent),
      week.entityCount,
      week.isPartial ? 'Yes' : 'No',
    ].join(',')
  );

  // Weekly summary first so the chart's numbers are readable without scrolling
  // past thousands of detail rows; blank line keeps the two blocks separable.
  const lines = [
    ...preamble,
    '',
    '# Weekly portfolio summary',
    summaryHeader.join(','),
    ...summaryLines,
    '',
    `# Detail by ${entityLabel.toLowerCase()} and week`,
    detailHeader.join(','),
    ...detailLines,
  ];

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `portfolio-performance-over-time_${filters.viewLevel}_${filters.metric}_${filters.startDate}_${filters.endDate}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
