// apps/client/src/modules/sem/sem-budgets/components/BudgetOverviewTable.tsx
import React, { useState } from 'react';
import { Download, ChevronDown, ChevronUp } from 'lucide-react';
import type { BudgetData, SiteBreakdown, ComparisonMode } from '@argos/types';

interface Props {
  data: BudgetData;
  months: string[];
  mode: ComparisonMode;
  onModeChange: (mode: ComparisonMode) => void;
  websiteName?: string;
  clientName?: string;
  hideEmptyRows: boolean;
  onHideEmptyRowsChange: (hide: boolean) => void;
  hideTotals: boolean;
  onHideTotalsChange: (hide: boolean) => void;
}

/** One site's monthly arrays as lookup maps, which is what buildRows works in. */
const byMonth = (entries: Array<{ month: string; amount?: number; cost?: number }>): Record<string, number> => {
  const map: Record<string, number> = {};
  entries.forEach(e => { map[e.month] = e.amount ?? e.cost ?? 0; });
  return map;
};

const siteMaps = (site: SiteBreakdown) => ({
  sGTop: byMonth(site.budgets.google),
  sMsTop: byMonth(site.budgets.microsoft),
  sGCost: byMonth(site.costs.google),
  sMsCost: byMonth(site.costs.microsoft),
  sGLastYear: byMonth(site.lastYearCosts.google),
  sMsLastYear: byMonth(site.lastYearCosts.microsoft)
});

const fmt = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);

const formatMonth = (m: string) => {
  const [year, month] = m.split('-');
  const date = new Date(Number(year), Number(month) - 1, 1);
  return date.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
};

interface RowDef {
  label: string;
  className: string;
  getValue: (m: string) => number;
  getTotal: () => number;
  showZeroAs: string;
  isTotal: boolean;
}

const BudgetOverviewTable: React.FC<Props> = ({
  data, months, mode, onModeChange, websiteName, clientName,
  hideEmptyRows, onHideEmptyRowsChange, hideTotals, onHideTotalsChange
}) => {
  const [sitesExpanded, setSitesExpanded] = useState(false);

  const googleBudgetByMonth: Record<string, number> = {};
  data.budgets.google.forEach(b => { googleBudgetByMonth[b.month] = b.amount; });
  const msBudgetByMonth: Record<string, number> = {};
  data.budgets.microsoft.forEach(b => { msBudgetByMonth[b.month] = b.amount; });

  const googleCostByMonth: Record<string, number> = {};
  data.costs.google.forEach(c => { googleCostByMonth[c.month] = c.cost; });
  const msCostByMonth: Record<string, number> = {};
  data.costs.microsoft.forEach(c => { msCostByMonth[c.month] = c.cost; });

  const googleLastYearByMonth: Record<string, number> = {};
  data.lastYearCosts.google.forEach(c => { googleLastYearByMonth[c.month] = c.cost; });
  const msLastYearByMonth: Record<string, number> = {};
  data.lastYearCosts.microsoft.forEach(c => { msLastYearByMonth[c.month] = c.cost; });

  const googleTopByMonth = mode === 'budget' ? googleBudgetByMonth : googleLastYearByMonth;
  const msTopByMonth = mode === 'budget' ? msBudgetByMonth : msLastYearByMonth;
  const topLabel = mode === 'budget' ? 'Budget' : 'Last Year Spend';
  const topShowZeroAs = mode === 'budget' ? '—' : '$0';

  // A full-year range is 12 months + Total + the label column. At the roomy sizing below that
  // floors the table at ~1610px, which overflows the content area and scrolls the Total column
  // out of view — exactly the column a client screenshot needs. Past six months, drop to the
  // tighter scale and let the columns size to their content instead of a fixed floor.
  const compact = months.length > 6;
  const cellPad = compact ? 'px-xs py-md-1 whitespace-nowrap' : 'px-md py-md-1 whitespace-nowrap';
  const headPad = compact ? 'px-xs py-md' : 'px-md py-md';
  const labelPad = compact ? 'px-sm py-md-1' : 'px-md-2 py-md-1';
  const labelHeadPad = compact ? 'px-sm py-md' : 'px-md-2 py-md';
  const labelMinW = compact ? 'min-w-[150px]' : 'min-w-[180px]';
  const numMinW = compact ? '' : 'min-w-[110px]';

  const subtleClass = 'text-text-subtitle dark:text-text-subtitle-dark';
  const primaryClass = 'font-medium text-text-primary dark:text-text-primary-dark';
  const borderClass = 'border-t border-border dark:border-border-dark';

  const buildRows = (
    gTop: Record<string, number>,
    msTop: Record<string, number>,
    gCost: Record<string, number>,
    msCost: Record<string, number>
  ): RowDef[] => {
    const totalGTop = months.reduce((s, m) => s + (gTop[m] || 0), 0);
    const totalMsTop = months.reduce((s, m) => s + (msTop[m] || 0), 0);
    const totalTop = totalGTop + totalMsTop;
    const totalGCost = months.reduce((s, m) => s + (gCost[m] || 0), 0);
    const totalMsCost = months.reduce((s, m) => s + (msCost[m] || 0), 0);
    const totalCost = totalGCost + totalMsCost;

    return [
      { label: `Google ${topLabel}`, className: subtleClass, getValue: m => gTop[m] || 0, getTotal: () => totalGTop, showZeroAs: topShowZeroAs, isTotal: false },
      { label: `Microsoft ${topLabel}`, className: subtleClass, getValue: m => msTop[m] || 0, getTotal: () => totalMsTop, showZeroAs: topShowZeroAs, isTotal: false },
      { label: `Total ${topLabel}`, className: `${primaryClass} ${borderClass}`, getValue: m => (gTop[m] || 0) + (msTop[m] || 0), getTotal: () => totalTop, showZeroAs: topShowZeroAs, isTotal: true },
      { label: 'Google Cost', className: `${subtleClass} ${borderClass}`, getValue: m => gCost[m] || 0, getTotal: () => totalGCost, showZeroAs: '$0', isTotal: false },
      { label: 'Microsoft Cost', className: subtleClass, getValue: m => msCost[m] || 0, getTotal: () => totalMsCost, showZeroAs: '$0', isTotal: false },
      { label: 'Total Cost', className: `${primaryClass} ${borderClass}`, getValue: m => (gCost[m] || 0) + (msCost[m] || 0), getTotal: () => totalCost, showZeroAs: '$0', isTotal: true },
    ];
  };

  const aggregateRows = buildRows(googleTopByMonth, msTopByMonth, googleCostByMonth, msCostByMonth);

  // Budgets and costs are never negative, so a zero row total means every month in the row is
  // zero — that is the "Microsoft is all zeroes" case the Hide empty rows checkbox targets.
  const visibleRows = (rows: RowDef[]) =>
    rows.filter(row => {
      if (hideTotals && row.isTotal) return false;
      if (hideEmptyRows && row.getTotal() === 0) return false;
      return true;
    });

  const renderRows = (rows: RowDef[], labelIndent = '') =>
    rows.map((row, i) => (
      <tr key={i} className="border-t border-border dark:border-border-dark hover:bg-container-grey/40 dark:hover:bg-ui-sidebar-dark/40">
        <td className={`sticky left-0 z-10 bg-ui-background dark:bg-ui-background-dark whitespace-nowrap ${labelPad} ${labelIndent} ${row.className}`}>
          {row.label}
        </td>
        {months.map(m => {
          const val = row.getValue(m);
          return (
            <td key={m} className={`${cellPad} text-right tabular-nums ${row.className}`}>
              {val === 0 && row.showZeroAs !== '$0' ? row.showZeroAs : fmt(val)}
            </td>
          );
        })}
        <td className={`${cellPad} text-right tabular-nums ${row.className}`}>
          {row.getTotal() === 0 && row.showZeroAs !== '$0' ? row.showZeroAs : fmt(row.getTotal())}
        </td>
      </tr>
    ));

  const handleExport = () => {
    const clientCol = clientName || '';
    const isAll = websiteName === 'All Websites';

    const headers = ['Client', 'Site', '', ...months.map(formatMonth), 'Total'];

    const rowsToData = (rows: RowDef[], siteLabel: string) =>
      rows.map(row => [
        clientCol,
        siteLabel,
        row.label,
        ...months.map(m => row.getValue(m).toFixed(2)),
        row.getTotal().toFixed(2)
      ]);

    // Derived rows always compare against actual budget (not last-year), regardless of toggle mode
    const addDerivedRows = (
      gBudget: Record<string, number>,
      msBudget: Record<string, number>,
      gCost: Record<string, number>,
      msCost: Record<string, number>,
      siteLabel: string
    ): string[][] => {
      const totalBudgetForMonth = (m: string) => (gBudget[m] || 0) + (msBudget[m] || 0);
      const totalCostForMonth = (m: string) => (gCost[m] || 0) + (msCost[m] || 0);
      const sumBudget = months.reduce((s, m) => s + totalBudgetForMonth(m), 0);
      const sumCost = months.reduce((s, m) => s + totalCostForMonth(m), 0);
      const pct = (cost: number, budget: number) =>
        budget > 0 ? `${((cost / budget) * 100).toFixed(1)}%` : '—';
      const diff = (cost: number, budget: number) =>
        budget > 0 ? (cost - budget).toFixed(2) : '—';

      return [
        [clientCol, siteLabel, '% Budget Spent',
          ...months.map(m => pct(totalCostForMonth(m), totalBudgetForMonth(m))),
          pct(sumCost, sumBudget)
        ],
        [clientCol, siteLabel, '+/- Budget',
          ...months.map(m => diff(totalCostForMonth(m), totalBudgetForMonth(m))),
          diff(sumCost, sumBudget)
        ]
      ];
    };

    const csvRows: string[][] = [
      headers,
      ...rowsToData(visibleRows(aggregateRows), websiteName || ''),
      ...addDerivedRows(googleBudgetByMonth, msBudgetByMonth, googleCostByMonth, msCostByMonth, websiteName || '')
    ];

    // Per-site rows when All Websites is selected
    if (isAll && data.sites && data.sites.length > 0) {
      for (const site of data.sites) {
        const { sGTop, sMsTop, sGCost, sMsCost, sGLastYear, sMsLastYear } = siteMaps(site);

        const siteTopG = mode === 'budget' ? sGTop : sGLastYear;
        const siteTopMs = mode === 'budget' ? sMsTop : sMsLastYear;
        const siteRows = visibleRows(buildRows(siteTopG, siteTopMs, sGCost, sMsCost));
        csvRows.push(...rowsToData(siteRows, site.siteName));
        // Use actual budget maps (sGTop/sMsTop) for derived rows, not the mode-dependent siteTopG/siteTopMs
        csvRows.push(...addDerivedRows(sGTop, sMsTop, sGCost, sMsCost, site.siteName));
      }
    }

    const csv = csvRows
      .map(r => r.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const nameSlug = isAll && clientName
      ? clientName.toLowerCase().replace(/\s+/g, '-')
      : (websiteName ? websiteName.toLowerCase().replace(/\s+/g, '-') : 'export');
    link.download = `sem-budgets-${nameSlug}-${months[0] ?? ''}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const checkboxLabelClass = 'flex items-center gap-1.5 text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter cursor-pointer select-none';
  const checkboxInputClass = 'w-3.5 h-3.5 rounded border-border dark:border-border-dark accent-brand-primary cursor-pointer';

  const toggleBase = 'px-3 py-1 text-body-sm font-inter rounded transition-colors';
  const activeToggle = 'bg-brand-primary text-white';
  const inactiveToggle = 'text-text-subtitle dark:text-text-subtitle-dark hover:text-text-primary dark:hover:text-text-primary-dark';

  const hasSites = data.sites && data.sites.length > 0;
  // The No Site Label section is spend no site claims, not a site, so it isn't counted as one.
  const siteCount = (data.sites ?? []).filter(s => !s.isResidual).length;

  return (
    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark overflow-hidden">
      {/* Header */}
      <div className="px-md-2 py-md border-b border-border dark:border-border-dark flex items-center justify-between gap-md flex-wrap">
        <h2 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
          Budget & Cost Overview
          {websiteName ? <span className="text-text-subtitle dark:text-text-subtitle-dark font-normal"> — {websiteName}</span> : null}
        </h2>
        <div className="flex items-center gap-md flex-wrap">
          {/* Mode toggle */}
          <div className="flex items-center bg-container-grey dark:bg-ui-sidebar-dark rounded p-0.5 gap-0.5">
            <button onClick={() => onModeChange('budget')} className={`${toggleBase} ${mode === 'budget' ? activeToggle : inactiveToggle}`}>Budget</button>
            <button onClick={() => onModeChange('lastYear')} className={`${toggleBase} ${mode === 'lastYear' ? activeToggle : inactiveToggle}`}>Last Year Spend</button>
          </div>
          {/* Row visibility */}
          <div className="flex items-center gap-md">
            <label className={checkboxLabelClass}>
              <input
                type="checkbox"
                checked={hideEmptyRows}
                onChange={e => onHideEmptyRowsChange(e.target.checked)}
                className={checkboxInputClass}
              />
              Hide empty rows
            </label>
            <label className={checkboxLabelClass}>
              <input
                type="checkbox"
                checked={hideTotals}
                onChange={e => onHideTotalsChange(e.target.checked)}
                className={checkboxInputClass}
              />
              Hide totals
            </label>
          </div>
          {/* Export */}
          <button
            onClick={handleExport}
            className="flex items-center gap-1 text-body-sm text-text-subtitle dark:text-text-subtitle-dark hover:text-text-primary dark:hover:text-text-primary-dark transition-colors font-inter"
            title="Export as CSV"
          >
            <Download className="w-4 h-4" />
            Export CSV
          </button>
          {/* Site breakdown toggle */}
          {hasSites && (
            <button
              onClick={() => setSitesExpanded(e => !e)}
              className="flex items-center gap-1 text-body-sm text-text-subtitle dark:text-text-subtitle-dark hover:text-text-primary dark:hover:text-text-primary-dark transition-colors font-inter"
            >
              {sitesExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              {sitesExpanded ? 'Hide breakdown' : `Show ${siteCount} sites`}
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        <table className={`w-full font-inter ${compact ? 'text-body-xs' : 'text-body-sm'}`}>
          <thead>
            <tr className="bg-container-grey dark:bg-ui-sidebar-dark">
              <th className={`sticky left-0 z-10 bg-container-grey dark:bg-ui-sidebar-dark text-left font-medium text-text-subtitle dark:text-text-subtitle-dark ${labelHeadPad} ${labelMinW}`} />
              {months.map(m => (
                <th key={m} className={`text-right font-medium text-text-subtitle dark:text-text-subtitle-dark whitespace-nowrap ${headPad} ${numMinW}`}>
                  {formatMonth(m)}
                </th>
              ))}
              <th className={`text-right font-medium text-text-subtitle dark:text-text-subtitle-dark whitespace-nowrap ${headPad} ${numMinW}`}>Total</th>
            </tr>
          </thead>
          <tbody>
            {/* Aggregate rows */}
            {renderRows(visibleRows(aggregateRows))}

            {/* Per-site breakdown */}
            {sitesExpanded && data.sites && data.sites.map(site => {
              const { sGTop, sMsTop, sGCost, sMsCost, sGLastYear, sMsLastYear } = siteMaps(site);

              const siteTopG = mode === 'budget' ? sGTop : sGLastYear;
              const siteTopMs = mode === 'budget' ? sMsTop : sMsLastYear;
              const siteRows = visibleRows(buildRows(siteTopG, siteTopMs, sGCost, sMsCost));

              // Don't leave a site header stranded above no rows
              if (siteRows.length === 0) return null;

              return (
                <React.Fragment key={site.siteId}>
                  {/* Site header row */}
                  <tr className="border-t-2 border-border dark:border-border-dark bg-container-grey/60 dark:bg-ui-sidebar-dark/60">
                    <td
                      colSpan={months.length + 2}
                      className={`sticky left-0 py-1.5 text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wide font-inter ${compact ? 'px-sm' : 'px-md-2'}`}
                    >
                      {site.siteName}
                    </td>
                  </tr>
                  {renderRows(siteRows, 'pl-4')}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default BudgetOverviewTable;
