// apps/client/src/modules/clients/portfolio-performance-over-time/components/OverTimeChart.tsx
import React from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
} from 'recharts';
import { PortfolioOverTimeFilters, PortfolioOverTimeWeekSummary } from '@argos/types';
import { useTheme } from '@/contexts/ThemeContext';

/**
 * Series colors are the first two slots of the house categorical order (brand
 * blue, then green), taken in fixed order rather than cycled. The median series
 * is additionally dashed: dark-mode tritan separation between these two hues is
 * narrow, so identity never rests on hue alone.
 */
const SERIES = {
  sum: { light: '#346ED9', dark: '#4A88FB' },
  median: { light: '#1BAF7A', dark: '#199E70' },
};

const METRIC_LABELS: Record<string, string> = {
  impressions: 'Impressions',
  clicks: 'Clicks',
  conversions: 'Conversions',
  convValue: 'Conv. Value',
};

const formatPercent = (value: number | null): string =>
  value === null ? '—' : `${value >= 0 ? '+' : ''}${value.toFixed(1)}%`;

const formatCount = (value: number): string =>
  value.toLocaleString(undefined, { maximumFractionDigits: 2 });

const formatWeekTick = (weekStart: string): string => {
  const [, month, day] = weekStart.split('-');
  return month && day ? `${parseInt(month, 10)}/${parseInt(day, 10)}` : weekStart;
};

interface OverTimeChartProps {
  weeks: PortfolioOverTimeWeekSummary[];
  filters: PortfolioOverTimeFilters;
}

const OverTimeChart: React.FC<OverTimeChartProps> = ({ weeks, filters }) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const mode = isDark ? 'dark' : 'light';

  const tickColor = isDark ? '#BBC0C8' : '#58657D';
  const gridColor = isDark ? '#313A4A' : '#E2E5ED';
  const surfaceColor = isDark ? '#161F2E' : '#FFFFFF';
  const zeroLineColor = isDark ? '#5A6478' : '#9AA3B2';

  const metricLabel = METRIC_LABELS[filters.metric] ?? filters.metric;
  const entityNoun = filters.viewLevel === 'client' ? 'clients' : 'websites';

  // Keep the axis readable across a year of weeks without dropping the endpoints.
  const tickInterval = Math.max(0, Math.ceil(weeks.length / 14) - 1);

  const renderTooltip = ({ active, payload }: any) => {
    if (!active || !payload?.length) return null;
    const week: PortfolioOverTimeWeekSummary = payload[0].payload;

    return (
      <div
        className="rounded-md border border-border dark:border-border-dark p-md shadow-md"
        style={{ backgroundColor: surfaceColor }}
      >
        <div className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
          Week of {week.weekStart}
          {week.isPartial && (
            <span className="ml-2 text-text-caption dark:text-text-subtitle-dark font-normal">
              (partial)
            </span>
          )}
        </div>
        <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter mb-2">
          vs week of {week.priorWeekStart}
        </div>

        <div className="flex items-center gap-2 text-body-sm font-inter">
          <span
            className="inline-block w-3 h-3 rounded-sm"
            style={{ backgroundColor: SERIES.sum[mode] }}
          />
          <span className="text-text-subtitle dark:text-text-subtitle-dark">Sum YoY</span>
          <span className="text-text-primary dark:text-text-primary-dark font-medium ml-auto">
            {formatPercent(week.sumYoyPercent)}
          </span>
        </div>

        <div className="flex items-center gap-2 text-body-sm font-inter">
          <span
            className="inline-block w-3 h-3 rounded-sm"
            style={{ backgroundColor: SERIES.median[mode] }}
          />
          <span className="text-text-subtitle dark:text-text-subtitle-dark">
            Median YoY
          </span>
          <span className="text-text-primary dark:text-text-primary-dark font-medium ml-auto">
            {formatPercent(week.medianYoyPercent)}
          </span>
        </div>

        <div className="mt-2 pt-2 border-t border-border dark:border-border-dark text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
          <div>
            {metricLabel} this year:{' '}
            <span className="text-text-primary dark:text-text-primary-dark">
              {formatCount(week.currentTotal)}
            </span>
          </div>
          <div>
            {metricLabel} last year:{' '}
            <span className="text-text-primary dark:text-text-primary-dark">
              {formatCount(week.priorTotal)}
            </span>
          </div>
          <div className="mt-1">
            {week.entityCount} {entityNoun} in median
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
      <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
        {metricLabel} year over year, by week
      </h3>
      <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter mb-md">
        Sum YoY weights every {filters.viewLevel} by volume; median YoY gives each one
        equal weight. The two diverging means the portfolio total is being driven by a
        handful of large {entityNoun}.
      </p>

      <div style={{ width: '100%', height: 380 }}>
        <ResponsiveContainer>
          <LineChart data={weeks} margin={{ top: 8, right: 16, bottom: 8, left: 8 }}>
            <CartesianGrid stroke={gridColor} strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="weekStart"
              tickFormatter={formatWeekTick}
              interval={tickInterval}
              tick={{ fill: tickColor, fontSize: 12, fontFamily: 'Inter' }}
              stroke={gridColor}
            />
            <YAxis
              tickFormatter={(v: number) => `${v}%`}
              tick={{ fill: tickColor, fontSize: 12, fontFamily: 'Inter' }}
              stroke={gridColor}
            />
            <ReferenceLine y={0} stroke={zeroLineColor} strokeWidth={1} />
            <Tooltip content={renderTooltip} cursor={{ stroke: gridColor, strokeWidth: 1 }} />
            <Legend
              wrapperStyle={{ fontFamily: 'Inter', fontSize: 12, color: tickColor }}
            />
            <Line
              type="monotone"
              dataKey="sumYoyPercent"
              name="Sum YoY"
              stroke={SERIES.sum[mode]}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, strokeWidth: 2, stroke: surfaceColor }}
              connectNulls={false}
            />
            <Line
              type="monotone"
              dataKey="medianYoyPercent"
              name="Median YoY"
              stroke={SERIES.median[mode]}
              strokeWidth={2}
              strokeDasharray="6 3"
              dot={false}
              activeDot={{ r: 4, strokeWidth: 2, stroke: surfaceColor }}
              connectNulls={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

export default OverTimeChart;
