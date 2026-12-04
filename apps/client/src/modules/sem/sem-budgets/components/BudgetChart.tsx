// apps/client/src/modules/sem/sem-budgets/components/BudgetChart.tsx
import React, { useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend
} from 'recharts';
import type { BudgetData, ComparisonMode } from '@argos/types';

type Granularity = 'monthly' | 'daily';

interface Props {
  data: BudgetData;
  months: string[];
  mode: ComparisonMode;
  websiteName?: string;
}

const fmt = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);

const formatMonth = (m: string) => {
  const [year, month] = m.split('-');
  const date = new Date(Number(year), Number(month) - 1, 1);
  return date.toLocaleDateString('en-US', { month: 'short' });
};

const formatDate = (d: string) => {
  const [year, month, day] = d.split('-');
  const date = new Date(Number(year), Number(month) - 1, Number(day));
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};

const daysInMonth = (year: number, month: number) =>
  new Date(year, month, 0).getDate();

const CustomTooltip: React.FC<any> = ({ active, payload, label }) => {
  if (!active || !payload || !payload.length) return null;
  return (
    <div className="bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg p-md font-inter text-body-sm">
      <p className="font-medium text-text-primary dark:text-text-primary-dark mb-1">{label}</p>
      {payload.map((entry: any) => (
        <p key={entry.name} style={{ color: entry.color }} className="text-body-xs">
          {entry.name}: {fmt(entry.value)}
        </p>
      ))}
    </div>
  );
};

const BudgetChart: React.FC<Props> = ({ data, months, mode, websiteName }) => {
  const [granularity, setGranularity] = useState<Granularity>('monthly');

  // --- Monthly chart data ---
  const buildMonthlyData = () => {
    const topByMonth: Record<string, number> = {};
    if (mode === 'budget') {
      data.budgets.google.forEach(b => { topByMonth[b.month] = (topByMonth[b.month] || 0) + b.amount; });
      data.budgets.microsoft.forEach(b => { topByMonth[b.month] = (topByMonth[b.month] || 0) + b.amount; });
    } else {
      data.lastYearCosts.google.forEach(c => { topByMonth[c.month] = (topByMonth[c.month] || 0) + c.cost; });
      data.lastYearCosts.microsoft.forEach(c => { topByMonth[c.month] = (topByMonth[c.month] || 0) + c.cost; });
    }
    const costByMonth: Record<string, number> = {};
    data.costs.google.forEach(c => { costByMonth[c.month] = (costByMonth[c.month] || 0) + c.cost; });
    data.costs.microsoft.forEach(c => { costByMonth[c.month] = (costByMonth[c.month] || 0) + c.cost; });

    return months.map(m => ({
      label: formatMonth(m),
      [topSeriesKey]: topByMonth[m] || 0,
      'Total Cost': costByMonth[m] || 0
    }));
  };

  // --- Daily chart data ---
  const buildDailyData = () => {
    // Budget per day = monthly budget / days in that month
    const googleBudgetByMonth: Record<string, number> = {};
    data.budgets.google.forEach(b => { googleBudgetByMonth[b.month] = b.amount; });
    const msBudgetByMonth: Record<string, number> = {};
    data.budgets.microsoft.forEach(b => { msBudgetByMonth[b.month] = b.amount; });

    const googleDailyByDate: Record<string, number> = {};
    data.dailyCosts.google.forEach(d => { googleDailyByDate[d.date] = d.cost; });
    const msDailyByDate: Record<string, number> = {};
    data.dailyCosts.microsoft.forEach(d => { msDailyByDate[d.date] = d.cost; });

    const googleLastYearDailyByDate: Record<string, number> = {};
    data.lastYearDailyCosts.google.forEach(d => { googleLastYearDailyByDate[d.date] = d.cost; });
    const msLastYearDailyByDate: Record<string, number> = {};
    data.lastYearDailyCosts.microsoft.forEach(d => { msLastYearDailyByDate[d.date] = d.cost; });

    // Collect all dates from dailyCosts
    const allDates = data.dailyCosts.google.map(d => d.date);

    return allDates.map(date => {
      const month = date.substring(0, 7);
      const [y, mo] = month.split('-').map(Number);
      const dim = daysInMonth(y, mo);

      let topValue: number;
      if (mode === 'budget') {
        const totalMonthlyBudget = (googleBudgetByMonth[month] || 0) + (msBudgetByMonth[month] || 0);
        topValue = totalMonthlyBudget / dim;
      } else {
        topValue = (googleLastYearDailyByDate[date] || 0) + (msLastYearDailyByDate[date] || 0);
      }

      return {
        label: formatDate(date),
        [topSeriesKey]: topValue,
        'Total Cost': (googleDailyByDate[date] || 0) + (msDailyByDate[date] || 0)
      };
    });
  };

  const topSeriesKey = mode === 'budget'
    ? (granularity === 'daily' ? 'Daily Budget' : 'Budget')
    : 'Last Year Spend';

  const chartData = granularity === 'monthly' ? buildMonthlyData() : buildDailyData();

  const hasAnyTop = chartData.some(d => (d[topSeriesKey] as number) > 0);
  const hasAnyCost = chartData.some(d => d['Total Cost'] > 0);

  const chartTitle = mode === 'budget' ? 'Budget vs Cost' : 'Last Year Spend vs Cost';

  // For daily view with many points, only show every Nth tick label
  const dailyTickInterval = Math.max(1, Math.floor(chartData.length / 12)) - 1;

  const toggleBase = 'px-2.5 py-1 text-body-sm font-inter rounded transition-colors';
  const activeToggle = 'bg-brand-primary text-white';
  const inactiveToggle = 'text-text-subtitle dark:text-text-subtitle-dark hover:text-text-primary dark:hover:text-text-primary-dark';

  if (!hasAnyTop && !hasAnyCost) {
    return (
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark p-md-2">
        <h2 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark font-inter mb-md-2">
          {chartTitle}{websiteName ? <span className="text-text-subtitle dark:text-text-subtitle-dark font-normal"> — {websiteName}</span> : null}
        </h2>
        <div className="h-48 flex items-center justify-center text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
          No data to display
        </div>
      </div>
    );
  }

  return (
    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark p-md-2">
      <div className="flex items-center justify-between mb-md-2">
        <h2 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
          {chartTitle}{websiteName ? <span className="text-text-subtitle dark:text-text-subtitle-dark font-normal"> — {websiteName}</span> : null}
        </h2>
        <div className="flex items-center bg-container-grey dark:bg-ui-sidebar-dark rounded p-0.5 gap-0.5">
          <button
            onClick={() => setGranularity('monthly')}
            className={`${toggleBase} ${granularity === 'monthly' ? activeToggle : inactiveToggle}`}
          >
            Monthly
          </button>
          <button
            onClick={() => setGranularity('daily')}
            className={`${toggleBase} ${granularity === 'daily' ? activeToggle : inactiveToggle}`}
          >
            Daily
          </button>
        </div>
      </div>
      <ResponsiveContainer width="100%" height={320}>
        <BarChart data={chartData} margin={{ top: 8, right: 24, left: 16, bottom: 8 }} barGap={2}>
          {/* Vertical grid lines would cut through the columns, so only keep the horizontal ones */}
          <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.06)" vertical={false} />
          <XAxis
            dataKey="label"
            interval={granularity === 'daily' ? dailyTickInterval : 0}
            tick={{ fontSize: 11, fontFamily: 'Inter, sans-serif', fill: 'currentColor' }}
            className="text-text-caption dark:text-text-subtitle-dark"
          />
          <YAxis
            tickFormatter={v => `$${(v / 1000).toFixed(v >= 1000 ? 0 : 1)}k`}
            tick={{ fontSize: 11, fontFamily: 'Inter, sans-serif', fill: 'currentColor' }}
            className="text-text-caption dark:text-text-subtitle-dark"
          />
          <Tooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(0,0,0,0.04)' }} />
          <Legend wrapperStyle={{ fontFamily: 'Inter, sans-serif', fontSize: 12 }} />
          {hasAnyTop && (
            <Bar
              dataKey={topSeriesKey}
              fill="#346ED9"
              radius={[2, 2, 0, 0]}
              maxBarSize={granularity === 'daily' ? 8 : 48}
            />
          )}
          {hasAnyCost && (
            <Bar
              dataKey="Total Cost"
              fill="#F97316"
              radius={[2, 2, 0, 0]}
              maxBarSize={granularity === 'daily' ? 8 : 48}
            />
          )}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
};

export default BudgetChart;
