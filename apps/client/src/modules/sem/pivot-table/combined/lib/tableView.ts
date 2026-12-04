// apps/client/src/modules/sem/pivot-table/combined/lib/tableView.ts
import {
  COMBINED_ATTRIBUTE_LABELS,
  CombinedColumnFilters,
  CombinedMode,
  CombinedNumericFilter,
  CombinedReportRow,
  CombinedSort,
  CombinedSortKey,
} from '@argos/types';

/**
 * Sorting and filtering for the results table.
 *
 * Pure functions over rows. They never touch report.totals: the whole-account figures describe
 * the account, not the current view, and must not move when someone filters.
 */

/** Human-readable column labels, used by the sort UI and by the CSV's self-describing header. */
export const COMBINED_COLUMN_LABELS: Record<CombinedSortKey, string> = {
  attributeValue: 'Value',
  productCost: 'Product cost',
  productRevenue: 'Product revenue',
  campaignCost: 'Campaign cost',
  campaignRevenue: 'Campaign revenue',
  totalCost: 'Total cost',
  totalRevenue: 'Total revenue',
  totalCos: 'Total COS',
  coverage: 'Coverage',
};

export interface CombinedRowTotals {
  cost: number;
  revenue: number;
  /** cost / revenue, or null when there is no revenue to divide by. */
  cos: number | null;
}

/**
 * The spend and revenue genuinely attributable to one attribute value.
 *
 * Always product plus the NON-PRODUCT residual, never the full campaign figure — the full figure
 * already contains the product spend beside it, so adding the two would double count. That makes
 * this identical in both modes: in net mode it equals the two visible columns, and in full mode
 * it deliberately does not.
 *
 * COS is null rather than 0 when there is no revenue. Zero would render as 0%, which reads as
 * perfect efficiency when it actually means the spend returned nothing.
 */
export function rowTotals(row: CombinedReportRow): CombinedRowTotals {
  const cost = row.product.cost + row.campaignResidual.cost;
  const revenue = row.product.conversionValue + row.campaignResidual.conversionValue;
  return { cost, revenue, cos: revenue === 0 ? null : cost / revenue };
}

/**
 * The numeric value a sort key reads from a row.
 *
 * The campaign columns follow the mode, so sorting orders by the figures actually displayed
 * rather than by a column the reader cannot see.
 */
export function rowValue(
  row: CombinedReportRow,
  key: CombinedSortKey,
  mode: CombinedMode,
): number | null {
  const campaignSide = mode === 'net' ? row.campaignResidual : row.campaignFull;
  switch (key) {
    case 'productCost':
      return row.product.cost;
    case 'productRevenue':
      return row.product.conversionValue;
    case 'campaignCost':
      return campaignSide.cost;
    case 'campaignRevenue':
      return campaignSide.conversionValue;
    case 'totalCost':
      return rowTotals(row).cost;
    case 'totalRevenue':
      return rowTotals(row).revenue;
    case 'totalCos':
      return rowTotals(row).cos;
    case 'coverage':
      return row.coverage;
    case 'attributeValue':
      return null;
  }
}

function matchesNumeric(value: number | null, filter: CombinedNumericFilter): boolean {
  // A row with no coverage (no matched campaigns) cannot satisfy a numeric test. Excluding it
  // is the honest answer: "coverage >= 50%" should not quietly include rows with no coverage.
  if (value === null) return false;
  const { operator, value1, value2 } = filter;
  if (value1 === null || value1 === undefined) return true;

  switch (operator) {
    case '=':
      return value === value1;
    case '>':
      return value > value1;
    case '<':
      return value < value1;
    case '>=':
      return value >= value1;
    case '<=':
      return value <= value1;
    case 'between': {
      if (value2 === null || value2 === undefined) return true;
      const low = Math.min(value1, value2);
      const high = Math.max(value1, value2);
      return value >= low && value <= high;
    }
    default:
      return true;
  }
}

const NUMERIC_KEYS: Exclude<CombinedSortKey, 'attributeValue'>[] = [
  'productCost',
  'productRevenue',
  'campaignCost',
  'campaignRevenue',
  'totalCost',
  'totalRevenue',
  'totalCos',
  'coverage',
];

/** Columns held as ratios and shown as percentages. */
export const PERCENT_KEYS: CombinedSortKey[] = ['totalCos', 'coverage'];

export function applyColumnFilters(
  rows: CombinedReportRow[],
  filters: CombinedColumnFilters,
  mode: CombinedMode,
): CombinedReportRow[] {
  const selected = filters.attributeValues;

  return rows.filter((row) => {
    // An empty selection means "not filtering", not "match nothing" — otherwise unticking the
    // last box would blank the table instead of restoring it.
    if (selected && selected.length > 0 && !selected.includes(row.attributeValue)) return false;

    return NUMERIC_KEYS.every((key) => {
      const filter = filters[key];
      if (!filter) return true;
      return matchesNumeric(rowValue(row, key, mode), filter);
    });
  });
}

export function sortRows(
  rows: CombinedReportRow[],
  sort: CombinedSort,
  mode: CombinedMode,
): CombinedReportRow[] {
  const factor = sort.direction === 'asc' ? 1 : -1;

  return [...rows].sort((a, b) => {
    if (sort.key === 'attributeValue') {
      return a.attributeValue.localeCompare(b.attributeValue) * factor;
    }
    const aValue = rowValue(a, sort.key, mode);
    const bValue = rowValue(b, sort.key, mode);
    // Rows with no value for the sorted column sink to the bottom in both directions, so
    // reversing the sort never fills the top of the table with blanks.
    if (aValue === null && bValue === null) return 0;
    if (aValue === null) return 1;
    if (bValue === null) return -1;
    return (aValue - bValue) * factor;
  });
}

export function hasActiveFilters(filters: CombinedColumnFilters): boolean {
  if (filters.attributeValues && filters.attributeValues.length > 0) return true;
  return NUMERIC_KEYS.some((key) => {
    const filter = filters[key];
    return Boolean(filter) && filter!.value1 !== null && filter!.value1 !== undefined;
  });
}

const formatNumericFilter = (
  key: CombinedSortKey,
  label: string,
  filter: CombinedNumericFilter,
): string => {
  // Percent columns are held as ratios, so describe them the way they were typed.
  const show = (value: number | null | undefined): string => {
    if (value === null || value === undefined) return '';
    return PERCENT_KEYS.includes(key) ? `${(value * 100).toFixed(0)}%` : String(value);
  };

  return filter.operator === 'between'
    ? `${label} between ${show(filter.value1)} and ${show(filter.value2)}`
    : `${label} ${filter.operator} ${show(filter.value1)}`;
};

/**
 * Plain-English lines describing the current view, for the CSV header.
 *
 * A file that carries a subset of the rows has to say so, or it reads as the whole report.
 */
export function describeView(
  filters: CombinedColumnFilters,
  sort: CombinedSort,
  mode: CombinedMode,
  shown: number,
  total: number,
  attribute: keyof typeof COMBINED_ATTRIBUTE_LABELS,
): string[] {
  const lines: string[] = [];
  const parts: string[] = [];

  const selected = filters.attributeValues;
  if (selected && selected.length > 0) {
    // Named rather than counted: a file saying "3 selected" tells a later reader nothing about
    // which three. Truncated past six so the header stays readable.
    const shown = selected.slice(0, 6).join(', ');
    const rest = selected.length > 6 ? ` and ${selected.length - 6} more` : '';
    parts.push(`${COMBINED_ATTRIBUTE_LABELS[attribute]} is one of: ${shown}${rest}`);
  }

  for (const key of NUMERIC_KEYS) {
    const filter = filters[key];
    if (filter && filter.value1 !== null && filter.value1 !== undefined) {
      parts.push(formatNumericFilter(key, COMBINED_COLUMN_LABELS[key], filter));
    }
  }

  lines.push(parts.length > 0 ? `Filtered: ${parts.join('; ')}` : 'Filtered: no');
  lines.push(
    `Sorted: ${COMBINED_COLUMN_LABELS[sort.key]}, ${
      sort.direction === 'asc' ? 'ascending' : 'descending'
    }`,
  );
  lines.push(`Campaign figures: ${mode === 'net' ? 'net (non-product)' : 'full'}`);
  lines.push(`${shown} of ${total} values shown`);
  return lines;
}
