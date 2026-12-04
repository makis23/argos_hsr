// apps/client/src/modules/sem/sem-budgets/SemBudgets.tsx
import React, { useEffect, useRef, useState } from 'react';
import { Play, TrendingDown } from 'lucide-react';
import { BaseFiltersProvider, useBaseFilters } from '@/contexts/BaseFiltersContext';
import FilterPanel from '../../shared/FilterPanel';
import { Button } from '@/components/ui';
import env from '@/config/env';
import type { BudgetData, ComparisonMode } from '@argos/types';
import BudgetOverviewTable from './components/BudgetOverviewTable';
import BudgetPaceTable from './components/BudgetPaceTable';
import BudgetChart from './components/BudgetChart';

// Full calendar year, not year-to-date: the overview table is screenshotted for clients,
// and a year-long budget reads as twelve months even when the later ones have no spend yet.
const getFullYearRange = () => {
  const yyyy = new Date().getFullYear();
  return { startDate: `${yyyy}-01-01`, endDate: `${yyyy}-12-31` };
};

// Module-level flag: only default to the full year on first open per session.
// Survives navigation but resets on page refresh.
let dateDefaultApplied = false;


const SemBudgetsContent: React.FC = () => {
  const { state: baseState, dispatch } = useBaseFilters();
  const [data, setData] = useState<BudgetData | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<ComparisonMode>('budget');
  // Shared by both tables: the checkboxes render in the overview table header but also
  // drive which channel columns the pace table shows further down the page.
  const [hideEmptyRows, setHideEmptyRows] = useState(false);
  const [hideTotals, setHideTotals] = useState(false);
  const [websiteName, setWebsiteName] = useState<string>('');
  const [clientName, setClientName] = useState<string>('');
  const paceRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!baseState.clientId) return;
    fetch(`${env.API_URL}/api/shared/filters/clients`, { credentials: 'include' })
      .then(r => r.json())
      .then((res: { success: boolean; data: Array<{ id: string | number; name: string }> }) => {
        const match = (res.data ?? []).find(c => String(c.id) === String(baseState.clientId));
        if (match) setClientName(match.name);
      })
      .catch(() => {});
  }, [baseState.clientId]);

  useEffect(() => {
    if (!baseState.clientId || !baseState.websiteId) return;
    if (baseState.websiteId === 'ALL') {
      setWebsiteName('All Websites');
      return;
    }
    fetch(`${env.API_URL}/api/shared/filters/clients/${baseState.clientId}/websites`, { credentials: 'include' })
      .then(r => r.json())
      .then((res: { success: boolean; data: Array<{ id: string; name: string }> }) => {
        const match = (res.data ?? []).find(w => String(w.id) === String(baseState.websiteId));
        if (match) setWebsiteName(match.name);
      })
      .catch(() => {});
  }, [baseState.clientId, baseState.websiteId]);

  // On first open per session, default to the current full calendar year.
  // setTimeout ensures this runs after BaseFiltersProvider restores localStorage.
  // The module-level flag prevents overriding the user's selection on subsequent visits.
  useEffect(() => {
    if (dateDefaultApplied) return;
    const timer = setTimeout(() => {
      dispatch({ type: 'SET_DATE_RANGE', payload: getFullYearRange() });
      dateDefaultApplied = true;
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const canRun = !!(baseState.clientId && baseState.websiteId);

  const fetchData = async () => {
    if (!canRun) {
      setError('Please select a client and website.');
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const response = await fetch(`${env.API_URL}/api/sem/budgets/data`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          clientId: baseState.clientId,
          websiteId: baseState.websiteId,
          startDate: baseState.startDate,
          endDate: baseState.endDate
        })
      });

      const result = await response.json();
      if (response.ok && result.success) {
        setData(result.data);
      } else {
        throw new Error(result.error || 'Failed to fetch budget data');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred');
    } finally {
      setIsLoading(false);
    }
  };

  // Build the ordered list of months from startDate to endDate
  const months: string[] = [];
  let [curYear, curMon] = baseState.startDate.substring(0, 7).split('-').map(Number);
  const [endYear, endMon] = baseState.endDate.substring(0, 7).split('-').map(Number);
  while (curYear < endYear || (curYear === endYear && curMon <= endMon)) {
    months.push(`${curYear}-${String(curMon).padStart(2, '0')}`);
    curMon++;
    if (curMon > 12) { curMon = 1; curYear++; }
  }

  return (
    <div className="space-y-md-2">
      {/* Header + filters */}
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="mb-md-2">
          <h1 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium">
            SEM Budgets
          </h1>
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
            Monthly budget vs actual spend by channel
          </p>
        </div>

        <FilterPanel showComparison={false} />

        <div className="flex items-center gap-md pt-md-2 border-t border-border dark:border-border-dark">
          <Button
            onClick={fetchData}
            disabled={!canRun || isLoading}
            variant="primary"
            isLoading={isLoading}
            leftIcon={<Play className="w-4 h-4" />}
          >
            {isLoading ? 'Loading...' : 'Load Budgets'}
          </Button>
          {data && !isLoading && (
            <Button
              onClick={() => paceRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              variant="secondary"
              leftIcon={<TrendingDown className="w-4 h-4" />}
            >
              Budget Pacing
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border-l-4 border-brand-error dark:border-brand-error-dark p-md rounded">
          <p className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">{error}</p>
        </div>
      )}

      {!canRun && !data && !isLoading && (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-12 border border-border dark:border-border-dark">
          <div className="text-center text-text-subtitle dark:text-text-subtitle-dark font-inter">
            <p className="text-body-md mb-2">Ready to view budgets</p>
            <p className="text-body-sm">Select a client and website, then click "Load Budgets".</p>
          </div>
        </div>
      )}

      {data && !isLoading && (
        <div className="space-y-md-2">
          <BudgetOverviewTable
            data={data}
            months={months}
            mode={mode}
            onModeChange={setMode}
            websiteName={websiteName}
            clientName={clientName}
            hideEmptyRows={hideEmptyRows}
            onHideEmptyRowsChange={setHideEmptyRows}
            hideTotals={hideTotals}
            onHideTotalsChange={setHideTotals}
          />
          <BudgetChart data={data} months={months} mode={mode} websiteName={websiteName} />
          <div ref={paceRef}>
            <BudgetPaceTable data={data} hideEmptyRows={hideEmptyRows} hideTotals={hideTotals} />
          </div>
        </div>
      )}
    </div>
  );
};

const SemBudgets: React.FC = () => (
  <BaseFiltersProvider>
    <SemBudgetsContent />
  </BaseFiltersProvider>
);

export default SemBudgets;
