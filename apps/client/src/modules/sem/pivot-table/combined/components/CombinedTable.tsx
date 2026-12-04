// apps/client/src/modules/sem/pivot-table/combined/components/CombinedTable.tsx
import React, { useState } from 'react';
import {
  COMBINED_ATTRIBUTE_LABELS,
  CombinedMode,
  CombinedReportResponse,
  CombinedReportRow,
  CombinedSortKey,
  Operator,
} from '@argos/types';
import NumericFilter from '../../components/filters/NumericFilter';
import { useCombined } from '../contexts/CombinedContext';
import AttributeValueFilter from './AttributeValueFilter';
import { hasActiveFilters, rowTotals } from '../lib/tableView';
import { formatCurrency } from './formatCurrency';

const formatPercent = (value: number | null): string =>
  value === null ? '—' : `${(value * 100).toFixed(0)}%`;

const COVERAGE_WARNING =
  'Product spend for this value also ran in campaigns not uniquely matched to it';

interface Props {
  report: CombinedReportResponse;
  mode: CombinedMode;
  /** The rows to display: already filtered and sorted by the page. */
  rows: CombinedReportRow[];
}

export const CombinedTable: React.FC<Props> = ({ report, mode, rows }) => {
  const [expanded, setExpanded] = useState<string | null>(null);
  const { sort, toggleSort, filters, setFilter } = useCombined();
  const filtering = hasActiveFilters(filters);
  const campaignLabel = mode === 'net' ? 'Campaign — net (non-product)' : 'Campaign — full';
  // Coverage is product cost over FULL campaign cost. In net mode the campaign column shows the
  // residual, so the percentage cannot be derived from anything on screen — hide it there.
  const showCoverage = mode === 'full';
  const columnCount = showCoverage ? 9 : 8;

  /**
   * Percent columns are stored as ratios. NumericFilter only divides by 100 when the typed text
   * contains a "%", so "50" meaning 50% would arrive as 50 and match nothing. Taking the raw
   * number and dividing here makes "50" and "50%" both mean 0.5.
   */
  const percentFilter =
    (key: 'coverage' | 'totalCos') =>
    (operator: Operator, value1: number | null, value2?: number | null) =>
      setFilter(
        key,
        value1 === null
          ? undefined
          : {
              operator,
              value1: value1 / 100,
              value2: value2 === null || value2 === undefined ? value2 : value2 / 100,
            },
      );

  const { totals } = report;
  // Net mode is the mode that reconciles: the rows are disjoint, so they really do sum.
  //
  // These deliberately total EVERY row, not the visible ones. They are a term of the account
  // identity printed below, so a filter must not move them — otherwise the caption would state
  // an equation the numbers beside it do not satisfy. The visible-rows subtotal is separate.
  const allRowsCost = report.rows.reduce(
    (sum, row) => sum + row.product.cost + row.campaignResidual.cost,
    0,
  );
  const allRowsRevenue = report.rows.reduce(
    (sum, row) => sum + row.product.conversionValue + row.campaignResidual.conversionValue,
    0,
  );

  const campaignSideOf = (row: CombinedReportRow) =>
    mode === 'net' ? row.campaignResidual : row.campaignFull;
  const visibleProductCost = rows.reduce((sum, row) => sum + row.product.cost, 0);
  const visibleProductRevenue = rows.reduce((sum, row) => sum + row.product.conversionValue, 0);
  const visibleCampaignCost = rows.reduce((sum, row) => sum + campaignSideOf(row).cost, 0);
  const visibleCampaignRevenue = rows.reduce(
    (sum, row) => sum + campaignSideOf(row).conversionValue,
    0,
  );
  const visibleTotalCost = rows.reduce((sum, row) => sum + rowTotals(row).cost, 0);
  const visibleTotalRevenue = rows.reduce((sum, row) => sum + rowTotals(row).revenue, 0);
  // Ratios are computed from the summed totals, never averaged across rows.
  const visibleTotalCos = visibleTotalRevenue === 0 ? null : visibleTotalCost / visibleTotalRevenue;
  const accountCos =
    totals.accountTotal.conversionValue === 0
      ? null
      : totals.accountTotal.cost / totals.accountTotal.conversionValue;

  const sortIndicator = (key: CombinedSortKey) =>
    sort.key === key ? (sort.direction === 'asc' ? '▲' : '▼') : '';
  const ariaSort = (key: CombinedSortKey): 'ascending' | 'descending' | 'none' =>
    sort.key === key ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none';

  const SortButton: React.FC<{ column: CombinedSortKey; label: string }> = ({ column, label }) => (
    <button
      type="button"
      onClick={() => toggleSort(column)}
      className="inline-flex items-center gap-1 hover:text-gray-900 dark:hover:text-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#346ED9] rounded"
      title={`Sort by ${label}`}
    >
      <span>{label}</span>
      <span aria-hidden="true" className="text-[#346ED9]">
        {sortIndicator(column)}
      </span>
    </button>
  );

  const footerCellClass = 'py-2 text-right';
  const footerRowClass =
    'text-gray-700 dark:text-gray-300 border-t border-gray-200 dark:border-gray-700';

  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-gray-600 dark:text-gray-300 border-b border-gray-200 dark:border-gray-700">
          <th className="py-2" aria-sort={ariaSort('attributeValue')}>
            <span className="inline-flex items-center gap-1">
              <SortButton
                column="attributeValue"
                label={COMBINED_ATTRIBUTE_LABELS[report.attribute]}
              />
              <AttributeValueFilter
                columnName={COMBINED_ATTRIBUTE_LABELS[report.attribute]}
                // Every value in the report, not just the visible ones: a picker whose options
                // disappear as you narrow the table is disorienting to use.
                allValues={report.rows.map((r) => r.attributeValue)}
                selected={filters.attributeValues ?? []}
                onChange={(values) => setFilter('attributeValues', values)}
              />
            </span>
          </th>
          <th className="py-2 text-right" aria-sort={ariaSort('productCost')}>
            <span className="inline-flex items-center justify-end gap-1">
              <SortButton column="productCost" label="Product cost" />
              <NumericFilter
                columnName="Product cost"
                format="currency"
                onFilter={(operator, value1, value2) =>
                  setFilter('productCost', value1 === null ? undefined : { operator, value1, value2 })
                }
              />
            </span>
          </th>
          <th className="py-2 text-right" aria-sort={ariaSort('productRevenue')}>
            <span className="inline-flex items-center justify-end gap-1">
              <SortButton column="productRevenue" label="Product revenue" />
              <NumericFilter
                columnName="Product revenue"
                format="currency"
                onFilter={(operator, value1, value2) =>
                  setFilter(
                    'productRevenue',
                    value1 === null ? undefined : { operator, value1, value2 },
                  )
                }
              />
            </span>
          </th>
          <th className="py-2 text-right" aria-sort={ariaSort('campaignCost')}>
            <span className="inline-flex items-center justify-end gap-1">
              <SortButton column="campaignCost" label={`${campaignLabel} cost`} />
              <NumericFilter
                columnName={`${campaignLabel} cost`}
                format="currency"
                onFilter={(operator, value1, value2) =>
                  setFilter(
                    'campaignCost',
                    value1 === null ? undefined : { operator, value1, value2 },
                  )
                }
              />
            </span>
          </th>
          <th className="py-2 text-right" aria-sort={ariaSort('campaignRevenue')}>
            <span className="inline-flex items-center justify-end gap-1">
              <SortButton column="campaignRevenue" label={`${campaignLabel} revenue`} />
              <NumericFilter
                columnName={`${campaignLabel} revenue`}
                format="currency"
                onFilter={(operator, value1, value2) =>
                  setFilter(
                    'campaignRevenue',
                    value1 === null ? undefined : { operator, value1, value2 },
                  )
                }
              />
            </span>
          </th>
          <th
            className="py-2 text-right border-l border-gray-200 dark:border-gray-700"
            aria-sort={ariaSort('totalCost')}
          >
            <span className="inline-flex items-center justify-end gap-1">
              <SortButton column="totalCost" label="Total cost" />
              <NumericFilter
                columnName="Total cost"
                format="currency"
                onFilter={(operator, value1, value2) =>
                  setFilter('totalCost', value1 === null ? undefined : { operator, value1, value2 })
                }
              />
            </span>
          </th>
          <th className="py-2 text-right" aria-sort={ariaSort('totalRevenue')}>
            <span className="inline-flex items-center justify-end gap-1">
              <SortButton column="totalRevenue" label="Total revenue" />
              <NumericFilter
                columnName="Total revenue"
                format="currency"
                onFilter={(operator, value1, value2) =>
                  setFilter(
                    'totalRevenue',
                    value1 === null ? undefined : { operator, value1, value2 },
                  )
                }
              />
            </span>
          </th>
          <th className="py-2 text-right" aria-sort={ariaSort('totalCos')}>
            <span className="inline-flex items-center justify-end gap-1">
              <SortButton column="totalCos" label="Total COS" />
              {/* format="number" deliberately: see percentFilter. */}
              <NumericFilter
                columnName="Total COS %"
                format="number"
                onFilter={percentFilter('totalCos')}
              />
            </span>
          </th>
          {showCoverage && (
            <th className="py-2 text-right" aria-sort={ariaSort('coverage')}>
              <span className="inline-flex items-center justify-end gap-1">
                <SortButton column="coverage" label="Coverage" />
                <NumericFilter
                  columnName="Coverage %"
                  format="number"
                  onFilter={percentFilter('coverage')}
                />
              </span>
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 && report.rows.length > 0 && (
          <tr>
            <td
              colSpan={columnCount}
              className="py-6 text-center text-gray-500 dark:text-gray-400"
            >
              No values match the current filters. The account figures below are unchanged — they
              describe the whole account, not this view.
            </td>
          </tr>
        )}
        {rows.map((row) => {
          const campaignSide = mode === 'net' ? row.campaignResidual : row.campaignFull;
          const totalsFor = rowTotals(row);
          const isOpen = expanded === row.attributeValue;
          const toggle = () => setExpanded(isOpen ? null : row.attributeValue);

          return (
            <React.Fragment key={row.attributeValue}>
              <tr
                className="border-b border-gray-100 dark:border-gray-800 text-gray-900 dark:text-gray-100 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#346ED9]"
                onClick={toggle}
                // Expanding a row is the only way to see which campaigns back a value, so it
                // cannot be mouse-only.
                role="button"
                tabIndex={0}
                aria-expanded={isOpen}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    // Space would otherwise scroll the page instead of expanding the row.
                    event.preventDefault();
                    toggle();
                  }
                }}
              >
                <td className="py-2">
                  {row.attributeValue}
                  {row.isNoValueBucket && (
                    <span className="ml-2 text-xs text-gray-500 dark:text-gray-400">
                      products with this attribute unset — never matched to campaigns
                    </span>
                  )}
                </td>
                <td className="py-2 text-right">{formatCurrency(row.product.cost)}</td>
                <td className="py-2 text-right">{formatCurrency(row.product.conversionValue)}</td>
                <td className="py-2 text-right">{formatCurrency(campaignSide.cost)}</td>
                <td className="py-2 text-right">
                  {formatCurrency(campaignSide.conversionValue)}
                </td>
                <td className="py-2 text-right border-l border-gray-200 dark:border-gray-700">
                  {formatCurrency(totalsFor.cost)}
                </td>
                <td className="py-2 text-right">{formatCurrency(totalsFor.revenue)}</td>
                <td className="py-2 text-right">{formatPercent(totalsFor.cos)}</td>
                {showCoverage && (
                  <td className="py-2 text-right">
                    {row.coverage === null ? '—' : `${(row.coverage * 100).toFixed(0)}%`}
                    {row.coverage !== null && row.coverage > 1 && (
                      <span
                        className="ml-1 text-amber-600 dark:text-amber-400"
                        title={COVERAGE_WARNING}
                        aria-label={COVERAGE_WARNING}
                        role="img"
                      >
                        ⚠
                      </span>
                    )}
                  </td>
                )}
              </tr>

              {isOpen &&
                row.campaigns.map((campaign) => (
                  <tr
                    key={campaign.campaignId}
                    className="text-gray-600 dark:text-gray-400 bg-gray-50 dark:bg-gray-900"
                  >
                    <td className="py-1 pl-6">{campaign.campaignName}</td>
                    <td className="py-1" />
                    <td className="py-1" />
                    <td className="py-1 text-right">
                      {formatCurrency(
                        mode === 'net' ? campaign.residual.cost : campaign.full.cost,
                      )}
                    </td>
                    <td className="py-1 text-right">
                      {formatCurrency(
                        mode === 'net'
                          ? campaign.residual.conversionValue
                          : campaign.full.conversionValue,
                      )}
                    </td>
                    {/*
                      Left blank rather than repeated. The Total columns are a property of the
                      attribute value, not of one campaign inside it: a campaign has no product
                      side of its own to add to its residual.
                    */}
                    <td className="py-1 border-l border-gray-200 dark:border-gray-700" />
                    <td className="py-1" />
                    <td className="py-1" />
                    {showCoverage && <td className="py-1" />}
                  </tr>
                ))}
            </React.Fragment>
          );
        })}
      </tbody>

      {/*
        The figures the report exists to provide. Net mode shows the identity term by term so a
        reader can check the arithmetic; full mode deliberately shows two figures that do not sum,
        because full campaign totals re-include the product spend beside them.
      */}
      <tfoot>
        {/*
          Shown only while filtering, and kept out of the identity block below. These figures
          describe the visible subset; the block underneath describes the account and does not
          move when the view changes.
        */}
        {filtering && (
          <>
            <tr className="text-gray-900 dark:text-gray-100 border-t-2 border-gray-300 dark:border-gray-600">
              <td className="py-2 font-semibold">
                Visible values ({rows.length} of {report.rows.length})
              </td>
              <td className={`${footerCellClass} font-semibold`}>
                {formatCurrency(visibleProductCost)}
              </td>
              <td className={`${footerCellClass} font-semibold`}>
                {formatCurrency(visibleProductRevenue)}
              </td>
              <td className={`${footerCellClass} font-semibold`}>
                {formatCurrency(visibleCampaignCost)}
              </td>
              <td className={`${footerCellClass} font-semibold`}>
                {formatCurrency(visibleCampaignRevenue)}
              </td>
              <td
                className={`${footerCellClass} font-semibold border-l border-gray-200 dark:border-gray-700`}
              >
                {formatCurrency(visibleTotalCost)}
              </td>
              <td className={`${footerCellClass} font-semibold`}>
                {formatCurrency(visibleTotalRevenue)}
              </td>
              <td className={`${footerCellClass} font-semibold`}>
                {formatPercent(visibleTotalCos)}
              </td>
              {showCoverage && <td className="py-2" />}
            </tr>
            <tr>
              <td
                colSpan={columnCount}
                className="pt-1 pb-3 text-xs font-normal text-gray-500 dark:text-gray-400"
              >
                A subtotal of the rows shown. It is not part of the account figures below, which
                cover every value whether or not your filters hide it.
              </td>
            </tr>
          </>
        )}

        {mode === 'net' ? (
          <>
            <tr className={footerRowClass}>
              <td className="py-2">All values (product + matched residual)</td>
              <td className="py-2" />
              <td className="py-2" />
              <td className="py-2" />
              <td className="py-2" />
              <td className={`${footerCellClass} border-l border-gray-200 dark:border-gray-700`}>
                {formatCurrency(allRowsCost)}
              </td>
              <td className={footerCellClass}>{formatCurrency(allRowsRevenue)}</td>
              <td className="py-2" />
            </tr>
            <tr className="text-gray-700 dark:text-gray-300">
              <td className="py-1">+ Ambiguous campaigns (residual)</td>
              <td className="py-1" />
              <td className="py-1" />
              <td className="py-1" />
              <td className="py-1" />
              <td className="py-1 text-right border-l border-gray-200 dark:border-gray-700">
                {formatCurrency(totals.ambiguousResidual.cost)}
              </td>
              <td className="py-1 text-right">
                {formatCurrency(totals.ambiguousResidual.conversionValue)}
              </td>
              <td className="py-1" />
            </tr>
            <tr className="text-gray-700 dark:text-gray-300">
              <td className="py-1">+ Unmatched campaigns (residual)</td>
              <td className="py-1" />
              <td className="py-1" />
              <td className="py-1" />
              <td className="py-1" />
              <td className="py-1 text-right border-l border-gray-200 dark:border-gray-700">
                {formatCurrency(totals.unmatchedResidual.cost)}
              </td>
              <td className="py-1 text-right">
                {formatCurrency(totals.unmatchedResidual.conversionValue)}
              </td>
              <td className="py-1" />
            </tr>
            {/*
              Gated on either component. A campaign excluded from Q2 by the cost > 0 filter can
              still carry product conversion value, giving cost 0 with revenue above it. Gating on
              cost alone drops the term from the footer while the revenue column still needs it,
              and the caption below would then print an identity the numbers on screen do not
              satisfy, with nothing to explain the gap.
            */}
            {(totals.unattributedProduct.cost > 0 ||
              totals.unattributedProduct.conversionValue > 0) && (
              <tr className="text-gray-700 dark:text-gray-300">
                <td className="py-1">− Unattributed product spend</td>
                <td className="py-1" />
                <td className="py-1" />
                <td className="py-1" />
                <td className="py-1" />
                <td className="py-1 text-right border-l border-gray-200 dark:border-gray-700">
                  {formatCurrency(totals.unattributedProduct.cost)}
                </td>
                <td className="py-1 text-right">
                  {formatCurrency(totals.unattributedProduct.conversionValue)}
                </td>
                <td className="py-1" />
              </tr>
            )}
            <tr className="font-semibold text-gray-900 dark:text-gray-100 border-t border-gray-200 dark:border-gray-700">
              <td className="py-2">Account total</td>
              <td className="py-2" />
              <td className="py-2" />
              <td className="py-2" />
              <td className="py-2" />
              <td className={`${footerCellClass} border-l border-gray-200 dark:border-gray-700`}>
                {formatCurrency(totals.accountTotal.cost)}
              </td>
              <td className={footerCellClass}>
                {formatCurrency(totals.accountTotal.conversionValue)}
              </td>
              <td className={footerCellClass}>{formatPercent(accountCos)}</td>
            </tr>
            <tr>
              <td
                colSpan={columnCount}
                className="pt-1 pb-3 text-xs font-normal text-gray-500 dark:text-gray-400"
              >
                all values + ambiguous + unmatched = account total + unattributed product
              </td>
            </tr>
          </>
        ) : (
          <>
            <tr className={footerRowClass}>
              <td className="py-2 font-semibold text-gray-900 dark:text-gray-100">
                Matched campaigns, full totals
              </td>
              <td className="py-2" />
              <td className="py-2" />
              <td className={`${footerCellClass} font-semibold text-gray-900 dark:text-gray-100`}>
                {formatCurrency(totals.campaignFull.cost)}
              </td>
              <td className={`${footerCellClass} font-semibold text-gray-900 dark:text-gray-100`}>
                {formatCurrency(totals.campaignFull.conversionValue)}
              </td>
              <td className="py-2 border-l border-gray-200 dark:border-gray-700" />
              <td className="py-2" />
              <td className="py-2" />
              {showCoverage && <td className="py-2" />}
            </tr>
            {/*
              The Total columns need their own line in full mode too, since they are not the sum
              of the two campaign figures above.
            */}
            <tr className={footerRowClass}>
              <td className="py-2">All values (product + matched residual)</td>
              <td className="py-2" />
              <td className="py-2" />
              <td className="py-2" />
              <td className="py-2" />
              <td className={`${footerCellClass} border-l border-gray-200 dark:border-gray-700`}>
                {formatCurrency(allRowsCost)}
              </td>
              <td className={footerCellClass}>{formatCurrency(allRowsRevenue)}</td>
              <td className="py-2" />
              {showCoverage && <td className="py-2" />}
            </tr>
            <tr className="text-gray-700 dark:text-gray-300">
              <td className="py-2">Account total, for reference</td>
              <td className="py-2" />
              <td className="py-2" />
              <td className={footerCellClass}>{formatCurrency(totals.accountTotal.cost)}</td>
              <td className={footerCellClass}>
                {formatCurrency(totals.accountTotal.conversionValue)}
              </td>
              <td className="py-2 border-l border-gray-200 dark:border-gray-700" />
              <td className="py-2" />
              <td className={footerCellClass}>{formatPercent(accountCos)}</td>
              {showCoverage && <td className="py-2" />}
            </tr>
            <tr>
              <td
                colSpan={columnCount}
                className="pt-1 pb-3 text-xs font-normal text-gray-500 dark:text-gray-400"
              >
                These campaign figures and the account total do not sum. Full campaign totals
                already include the product spend shown beside them, and the account total covers
                every campaign in the period, not only the uniquely matched ones. The Total columns
                are always product plus non-product residual, which is why they do not equal
                Product plus Campaign in this mode.
              </td>
            </tr>
          </>
        )}
      </tfoot>
    </table>
  );
};
