// apps/client/src/modules/sem/pivot-table/combined/components/exportCombinedCsv.ts
import {
  COMBINED_ATTRIBUTE_LABELS,
  CombinedColumnFilters,
  CombinedMode,
  CombinedReportResponse,
  CombinedReportRow,
  CombinedSort,
} from '@argos/types';
import { describeView, hasActiveFilters, rowTotals } from '../lib/tableView';

const escape = (value: string | number): string => {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/**
 * Exports what is on screen, in the order it is on screen.
 *
 * The active mode goes in the header AND the filename, because a reader opening this file a week
 * later has no toggle in front of them and net and full mean different things. For the same
 * reason a filtered export says so in both places: a file holding three of twenty-four values
 * would otherwise read as the whole report.
 *
 * The account footer lines stay whole-account, matching the split on screen — the subset is the
 * rows, never the account.
 */
export function exportCombinedCsv(
  report: CombinedReportResponse,
  mode: CombinedMode,
  rows: CombinedReportRow[],
  filters: CombinedColumnFilters,
  sort: CombinedSort,
): void {
  const campaignLabel = mode === 'net' ? 'Campaign (net, non-product)' : 'Campaign (full)';
  const filtering = hasActiveFilters(filters);
  const viewLines = describeView(
    filters,
    sort,
    mode,
    rows.length,
    report.rows.length,
    report.attribute,
  );

  const header = [
    COMBINED_ATTRIBUTE_LABELS[report.attribute],
    'Product cost',
    'Product conversions',
    'Product revenue',
    `${campaignLabel} cost`,
    `${campaignLabel} conversions`,
    `${campaignLabel} revenue`,
    'Total cost',
    'Total revenue',
    'Total COS',
    'Coverage',
  ];

  const pick = (row: CombinedReportResponse['rows'][number]) =>
    mode === 'net' ? row.campaignResidual : row.campaignFull;

  const lines = [
    ...viewLines.map((line) => `# ${escape(line)}`),
    header.map(escape).join(','),
    ...rows.map((row) => {
      // Always product + non-product residual, in both modes. Adding product to the FULL campaign
      // figure would double count, since the full figure already contains it.
      const rowTotal = rowTotals(row);
      return [
        row.attributeValue,
        row.product.cost.toFixed(2),
        row.product.conversions.toFixed(2),
        row.product.conversionValue.toFixed(2),
        pick(row).cost.toFixed(2),
        pick(row).conversions.toFixed(2),
        pick(row).conversionValue.toFixed(2),
        rowTotal.cost.toFixed(2),
        rowTotal.revenue.toFixed(2),
        rowTotal.cos === null ? '' : rowTotal.cos.toFixed(4),
        row.coverage === null ? '' : row.coverage.toFixed(4),
      ]
        .map(escape)
        .join(',');
    }),
    '',
    // Two cells, like every row above. Building `label,value` as one string and escaping the
    // whole thing quotes the comma and renders the pair as a single merged cell.
    ['Ambiguous campaigns (non-product residual only)', report.ambiguous.subtotal.cost.toFixed(2)]
      .map(escape)
      .join(','),
    ['Unmatched campaigns (non-product residual only)', report.unmatched.subtotal.cost.toFixed(2)]
      .map(escape)
      .join(','),
    // Whole-account, never the filtered subset. Someone reconciling this file against Google Ads
    // needs the account figure, and a filtered total sitting here would look like one.
    ['Account total (all values, unaffected by filters)', report.totals.accountTotal.cost.toFixed(2)]
      .map(escape)
      .join(','),
  ];

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `combined-products-campaigns_${report.attribute}_${report.startDate}_${report.endDate}_${mode}${
    filtering ? '_filtered' : ''
  }.csv`;
  link.click();
  URL.revokeObjectURL(url);
}
