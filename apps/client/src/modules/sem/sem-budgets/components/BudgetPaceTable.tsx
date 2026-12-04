// apps/client/src/modules/sem/sem-budgets/components/BudgetPaceTable.tsx
import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { BudgetData } from '@argos/types';

interface Props {
  data: BudgetData;
  hideEmptyRows: boolean;
  hideTotals: boolean;
}

const fmt = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);

const fmtPct = (n: number) => `${Math.round(n)}%`;

const fmtDiff = (n: number) => {
  const abs = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(Math.abs(n));
  return n >= 0 ? `+${abs}` : `-${abs}`;
};

const getPacingStatus = (ratio: number): { label: string; colorClass: string } => {
  if (ratio <= 0) return { label: '—', colorClass: 'text-text-subtitle dark:text-text-subtitle-dark' };
  if (ratio >= 0.9 && ratio <= 1.1) return { label: 'On pace', colorClass: 'text-green-600 dark:text-green-400' };
  if (ratio < 0.9) return { label: 'Under pace', colorClass: 'text-amber-600 dark:text-amber-400' };
  return { label: 'Over pace', colorClass: 'text-red-600 dark:text-red-400' };
};

const getDiffColorClass = (ratio: number): string => {
  if (ratio <= 0) return 'text-text-subtitle dark:text-text-subtitle-dark';
  if (ratio >= 0.9 && ratio <= 1.1) return 'text-green-600 dark:text-green-400';
  if (ratio < 0.9) return 'text-amber-600 dark:text-amber-400';
  return 'text-red-600 dark:text-red-400';
};

const getBarColor = (ratio: number): string => {
  if (ratio >= 0.9 && ratio <= 1.1) return 'bg-brand-primary';
  if (ratio < 0.9) return 'bg-amber-500';
  return 'bg-red-500';
};

interface PaceMetrics {
  googleBudget: number; msBudget: number; totalBudget: number;
  googleSpent: number; msSpent: number; totalSpent: number;
  googleRemaining: number; msRemaining: number; totalRemaining: number;
  googleDailyPace: number; msDailyPace: number; totalDailyPace: number;
  googleIdeal: number; msIdeal: number; totalIdeal: number;
  googlePacingRatio: number; msPacingRatio: number; totalPacingRatio: number;
  googleDiff: number; msDiff: number; totalDiff: number;
  projectedGoogle: number; projectedMs: number; projectedTotal: number;
  noBudget: boolean;
}

const computeMetrics = (
  googleBudget: number,
  msBudget: number,
  googleSpent: number,
  msSpent: number,
  daysElapsed: number,
  daysInMonth: number,
  daysRemaining: number
): PaceMetrics => {
  const totalBudget = googleBudget + msBudget;
  const totalSpent = googleSpent + msSpent;

  const googleRemaining = Math.max(0, googleBudget - googleSpent);
  const msRemaining = Math.max(0, msBudget - msSpent);
  const totalRemaining = googleRemaining + msRemaining;

  const googleDailyPace = daysRemaining > 0 ? googleRemaining / daysRemaining : 0;
  const msDailyPace = daysRemaining > 0 ? msRemaining / daysRemaining : 0;
  const totalDailyPace = googleDailyPace + msDailyPace;

  const googleIdeal = googleBudget > 0 ? (googleBudget * daysElapsed) / daysInMonth : 0;
  const msIdeal = msBudget > 0 ? (msBudget * daysElapsed) / daysInMonth : 0;
  const totalIdeal = googleIdeal + msIdeal;

  const googlePacingRatio = googleIdeal > 0 ? googleSpent / googleIdeal : 0;
  const msPacingRatio = msIdeal > 0 ? msSpent / msIdeal : 0;
  const totalPacingRatio = totalIdeal > 0 ? totalSpent / totalIdeal : 0;

  const googleDiff = googleBudget > 0 ? googleSpent - googleIdeal : 0;
  const msDiff = msBudget > 0 ? msSpent - msIdeal : 0;
  const totalDiff = totalIdeal > 0 ? totalSpent - totalIdeal : 0;

  const projectedGoogle = daysElapsed > 0 ? (googleSpent / daysElapsed) * daysInMonth : 0;
  const projectedMs = daysElapsed > 0 ? (msSpent / daysElapsed) * daysInMonth : 0;
  const projectedTotal = projectedGoogle + projectedMs;

  return {
    googleBudget, msBudget, totalBudget,
    googleSpent, msSpent, totalSpent,
    googleRemaining, msRemaining, totalRemaining,
    googleDailyPace, msDailyPace, totalDailyPace,
    googleIdeal, msIdeal, totalIdeal,
    googlePacingRatio, msPacingRatio, totalPacingRatio,
    googleDiff, msDiff, totalDiff,
    projectedGoogle, projectedMs, projectedTotal,
    noBudget: totalBudget === 0
  };
};

const BudgetPaceTable: React.FC<Props> = ({ data, hideEmptyRows, hideTotals }) => {
  const [sitesExpanded, setSitesExpanded] = useState(false);

  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const today = now.getDate();
  const daysElapsed = today;
  const daysRemaining = daysInMonth - today + 1;
  const monthName = now.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  const agg = computeMetrics(
    data.budgets.google.find(b => b.month === currentMonth)?.amount || 0,
    data.budgets.microsoft.find(b => b.month === currentMonth)?.amount || 0,
    data.costs.google.find(c => c.month === currentMonth)?.cost || 0,
    data.costs.microsoft.find(c => c.month === currentMonth)?.cost || 0,
    daysElapsed, daysInMonth, daysRemaining
  );

  const totalPacingStatus = getPacingStatus(agg.totalPacingRatio);
  const budgetFillPct = agg.totalBudget > 0 ? Math.min((agg.totalSpent / agg.totalBudget) * 100, 100) : 0;
  const idealMarkerPct = Math.min((daysElapsed / daysInMonth) * 100, 100);

  const hasSites = data.sites && data.sites.length > 0;

  // Column visibility is decided once from the aggregate so the aggregate section and every
  // expanded site section keep identical headers.
  const showGoogle = !hideEmptyRows || agg.googleBudget > 0 || agg.googleSpent > 0;
  const showMicrosoftColumn = !hideEmptyRows || agg.msBudget > 0 || agg.msSpent > 0;
  // Never let the toggles strip the table down to bare labels.
  const showTotal = !hideTotals || (!showGoogle && !showMicrosoftColumn);
  const colCount = 1 + [showGoogle, showMicrosoftColumn, showTotal].filter(Boolean).length;

  // Shared style tokens
  const tdBase = 'px-md py-md-1 text-right tabular-nums';
  const tdSub = `${tdBase} text-text-subtitle dark:text-text-subtitle-dark`;
  const tdPrimary = `${tdBase} font-medium text-text-primary dark:text-text-primary-dark`;
  const rowBase = 'border-t border-border dark:border-border-dark hover:bg-container-grey/40 dark:hover:bg-ui-sidebar-dark/40';
  const labelBase = 'px-md-2 py-md-1 text-text-primary dark:text-text-primary-dark font-medium';

  const renderPaceRows = (m: PaceMetrics, labelIndent = '') => (
    <>
      <tr className={rowBase}>
        <td className={`${labelBase} ${labelIndent}`}>Spent so far</td>
        {showGoogle && <td className={tdSub}>{fmt(m.googleSpent)}</td>}
        {showMicrosoftColumn && <td className={tdSub}>{fmt(m.msSpent)}</td>}
        {showTotal && <td className={tdPrimary}>{fmt(m.totalSpent)}</td>}
      </tr>
      <tr className={rowBase}>
        <td className={`${labelBase} ${labelIndent}`}>Budget remaining</td>
        {showGoogle && <td className={tdSub}>{m.noBudget ? '—' : fmt(m.googleRemaining)}</td>}
        {showMicrosoftColumn && <td className={tdSub}>{m.noBudget ? '—' : fmt(m.msRemaining)}</td>}
        {showTotal && <td className={tdPrimary}>{m.noBudget ? '—' : fmt(m.totalRemaining)}</td>}
      </tr>
      <tr className={rowBase}>
        <td className={`${labelBase} ${labelIndent}`}>
          Required daily spend
          {!labelIndent && (
            <span className="ml-2 text-body-xs text-text-caption dark:text-text-subtitle-dark font-normal">
              ({daysRemaining} day{daysRemaining !== 1 ? 's' : ''} remaining)
            </span>
          )}
        </td>
        {showGoogle && <td className={tdSub}>{m.noBudget ? '—' : fmt(m.googleDailyPace)}</td>}
        {showMicrosoftColumn && <td className={tdSub}>{m.noBudget ? '—' : fmt(m.msDailyPace)}</td>}
        {showTotal && <td className={tdPrimary}>{m.noBudget ? '—' : fmt(m.totalDailyPace)}</td>}
      </tr>
      {!m.noBudget && (
        <tr className={rowBase}>
          <td className={`${labelBase} ${labelIndent}`}>Pacing</td>
          {showGoogle && (
            <td className={tdSub}>
              {m.googleBudget > 0 ? (
                <span className={getPacingStatus(m.googlePacingRatio).colorClass}>
                  {fmtPct(m.googlePacingRatio * 100)}
                  <span className="ml-1 text-body-xs">({getPacingStatus(m.googlePacingRatio).label})</span>
                </span>
              ) : '—'}
            </td>
          )}
          {showMicrosoftColumn && (
            <td className={tdSub}>
              {m.msBudget > 0 ? (
                <span className={getPacingStatus(m.msPacingRatio).colorClass}>
                  {fmtPct(m.msPacingRatio * 100)}
                  <span className="ml-1 text-body-xs">({getPacingStatus(m.msPacingRatio).label})</span>
                </span>
              ) : '—'}
            </td>
          )}
          {showTotal && (
            <td className={`${tdBase} font-medium`}>
              <span className={totalPacingStatus.colorClass}>
                {fmtPct(m.totalPacingRatio * 100)}
                <span className="ml-1 text-body-xs font-normal">({getPacingStatus(m.totalPacingRatio).label})</span>
              </span>
            </td>
          )}
        </tr>
      )}
      {!m.noBudget && (
        <tr className={rowBase}>
          <td className={`${labelBase} ${labelIndent}`}>
            Ahead / Behind
            <span className="ml-2 text-body-xs text-text-caption dark:text-text-subtitle-dark font-normal">(vs ideal pace today)</span>
          </td>
          {showGoogle && (
            <td className={tdSub}>
              {m.googleBudget > 0 ? (
                <span className={getDiffColorClass(m.googlePacingRatio)}>{fmtDiff(m.googleDiff)}</span>
              ) : '—'}
            </td>
          )}
          {showMicrosoftColumn && (
            <td className={tdSub}>
              {m.msBudget > 0 ? (
                <span className={getDiffColorClass(m.msPacingRatio)}>{fmtDiff(m.msDiff)}</span>
              ) : '—'}
            </td>
          )}
          {showTotal && (
            <td className={tdPrimary}>
              <span className={getDiffColorClass(m.totalPacingRatio)}>{fmtDiff(m.totalDiff)}</span>
            </td>
          )}
        </tr>
      )}
      <tr className={rowBase}>
        <td className={`${labelBase} ${labelIndent}`}>
          Projected month-end
          {!labelIndent && (
            <span className="ml-2 text-body-xs text-text-caption dark:text-text-subtitle-dark font-normal">(at current pace)</span>
          )}
        </td>
        {showGoogle && <td className={tdSub}>{fmt(m.projectedGoogle)}</td>}
        {showMicrosoftColumn && <td className={tdSub}>{fmt(m.projectedMs)}</td>}
        {showTotal && <td className={tdPrimary}>{fmt(m.projectedTotal)}</td>}
      </tr>
    </>
  );

  return (
    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark overflow-hidden">
      {/* Header */}
      <div className="px-md-2 py-md border-b border-border dark:border-border-dark flex items-center justify-between gap-md flex-wrap">
        <div className="flex items-baseline gap-md">
          <h2 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
            Current Month Pace
          </h2>
          <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
            {monthName}
            {agg.totalBudget > 0 && ` · Budget: ${fmt(agg.totalBudget)}`}
          </span>
        </div>
        {hasSites && (
          <button
            onClick={() => setSitesExpanded(e => !e)}
            className="flex items-center gap-1 text-body-sm text-text-subtitle dark:text-text-subtitle-dark hover:text-text-primary dark:hover:text-text-primary-dark transition-colors font-inter"
          >
            {sitesExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            {sitesExpanded ? 'Hide breakdown' : `Show ${data.sites!.length} sites`}
          </button>
        )}
      </div>

      {/* Visual progress bar (aggregate only) */}
      {!agg.noBudget && (
        <div className="px-md-2 py-md border-b border-border dark:border-border-dark">
          <div className="flex items-center justify-between text-body-xs font-inter mb-1.5">
            <span className="text-text-subtitle dark:text-text-subtitle-dark">
              {fmt(agg.totalSpent)} spent of {fmt(agg.totalBudget)}
            </span>
            <span className={totalPacingStatus.colorClass}>
              {fmtPct(agg.totalPacingRatio * 100)} paced &mdash; {totalPacingStatus.label}
            </span>
          </div>
          <div className="relative h-2.5 bg-container-grey dark:bg-ui-sidebar-dark rounded-full">
            <div
              className={`absolute left-0 top-0 h-full rounded-full ${getBarColor(agg.totalPacingRatio)}`}
              style={{ width: `${budgetFillPct}%` }}
            />
            <div
              className="absolute top-[-4px] bottom-[-4px] w-px bg-text-subtitle dark:bg-text-subtitle-dark opacity-50"
              style={{ left: `${idealMarkerPct}%` }}
              title={`Ideal pace today: ${fmt(agg.totalIdeal)}`}
            />
          </div>
          <div className="flex justify-between text-body-xs text-text-caption dark:text-text-subtitle-dark mt-1.5 font-inter">
            <span>Day {today} of {daysInMonth}</span>
            <span>{daysRemaining} day{daysRemaining !== 1 ? 's' : ''} remaining</span>
          </div>
        </div>
      )}

      {agg.noBudget && (
        <div className="px-md-2 py-md text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
          No budget set for {monthName} in Client Management.
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-body-sm font-inter">
          <thead>
            <tr className="bg-container-grey dark:bg-ui-sidebar-dark">
              <th className="px-md-2 py-md text-left font-medium text-text-subtitle dark:text-text-subtitle-dark min-w-[220px]" />
              {showGoogle && <th className="px-md py-md text-right font-medium text-text-subtitle dark:text-text-subtitle-dark min-w-[130px]">Google</th>}
              {showMicrosoftColumn && <th className="px-md py-md text-right font-medium text-text-subtitle dark:text-text-subtitle-dark min-w-[130px]">Microsoft</th>}
              {showTotal && <th className="px-md py-md text-right font-medium text-text-subtitle dark:text-text-subtitle-dark min-w-[130px]">Total</th>}
            </tr>
          </thead>
          <tbody>
            {/* Aggregate rows */}
            {renderPaceRows(agg)}

            {/* Per-site breakdown */}
            {sitesExpanded && data.sites && data.sites.map(site => {
              const siteMetrics = computeMetrics(
                site.budgets.google.find(b => b.month === currentMonth)?.amount || 0,
                site.budgets.microsoft.find(b => b.month === currentMonth)?.amount || 0,
                site.costs.google.find(c => c.month === currentMonth)?.cost || 0,
                site.costs.microsoft.find(c => c.month === currentMonth)?.cost || 0,
                daysElapsed, daysInMonth, daysRemaining
              );

              const hasCurrentMonthData = siteMetrics.totalBudget > 0 || siteMetrics.totalSpent > 0;

              return (
                <React.Fragment key={site.siteId}>
                  <tr className="border-t-2 border-border dark:border-border-dark bg-container-grey/60 dark:bg-ui-sidebar-dark/60">
                    <td
                      colSpan={colCount}
                      className="px-md-2 py-1.5 text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wide font-inter"
                    >
                      {site.siteName}
                    </td>
                  </tr>
                  {hasCurrentMonthData ? renderPaceRows(siteMetrics, 'pl-4') : (
                    <tr className={rowBase}>
                      <td colSpan={colCount} className="px-md-2 py-md-1 pl-8 text-body-sm text-text-caption dark:text-text-subtitle-dark font-inter italic">
                        No budget or spend data for {monthName}
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default BudgetPaceTable;
