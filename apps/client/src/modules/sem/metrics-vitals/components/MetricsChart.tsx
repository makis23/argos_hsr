// apps/client/src/modules/sem/metrics-vitals/components/MetricsChart.tsx
import React, { useMemo } from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend
} from 'recharts';
import { AdMetrics, SeriesData, availableMetrics } from '@argos/types';
import MetricSelector from './MetricSelector';
import { Loader } from 'lucide-react';

interface MetricsChartProps {
  metricId: string;
  data: {
    currentPeriod: AdMetrics[];
    comparisonPeriod: AdMetrics[];
    dateMapping?: { [key: string]: string };
  };
  multiSeriesData?: SeriesData[];
  onMetricChange: (metricId: string) => void;
  chartIndex: number;
  height?: number;
  className?: string;
  isGlobalLoading?: boolean;
  zeroBaseline?: boolean;
}

const CHART_COLORS = ['#22bb00', '#1E88E5', '#9C27B0', '#FF9800'];

const MULTI_SERIES_COLORS = [
  '#3182CE', '#E53E3E', '#38A169', '#D69E2E', '#805AD5',
  '#DD6B20', '#319795', '#F56565', '#4FC3F7', '#48BB78',
];

// Round a value up to a "nice" round number (1, 2, 2.5, 5, ×10^n) so a
// zero-anchored axis keeps clean ticks without over-inflating the top.
const niceCeil = (value: number): number => {
  if (!Number.isFinite(value) || value <= 0) return value;
  const exponent = Math.floor(Math.log10(value));
  const base = Math.pow(10, exponent);
  const fraction = value / base;
  const niceFraction =
    fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  return niceFraction * base;
};

const MetricsChart: React.FC<MetricsChartProps> = ({
  metricId,
  data,
  multiSeriesData,
  onMetricChange,
  chartIndex,
  height = 325,
  className = '',
  isGlobalLoading = false,
  zeroBaseline = false,
}) => {
  const metricDef = availableMetrics.find(m => m.id === metricId) || {
    id: metricId,
    name: metricId.charAt(0).toUpperCase() + metricId.slice(1),
    description: 'Metric',
    format: 'number' as const
  };

  const todayStr = useMemo(() => {
    const today = new Date();
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  }, []);

  // ─── Single-series path (aggregate mode) ─────────────────────────────────────
  const filteredCurrentPeriod = data.currentPeriod.filter(item => item.date !== todayStr);
  const filteredComparisonPeriod = data.comparisonPeriod.filter(item => item.date !== todayStr);
  const hasData = filteredCurrentPeriod.length > 0;
  const hasComparisonData = filteredComparisonPeriod.length > 0;
  const chartColor = CHART_COLORS[chartIndex % CHART_COLORS.length];

  const singleSeriesChartData = hasData
    ? filteredCurrentPeriod.map(current => {
        const matchingDate =
          data.dateMapping && hasComparisonData
            ? Object.entries(data.dateMapping).find(([, currDate]) => currDate === current.date)?.[0]
            : null;

        const comparison = matchingDate
          ? filteredComparisonPeriod.find(comp => comp.date === matchingDate)
          : filteredComparisonPeriod.find(
              comp =>
                new Date(comp.date).getMonth() === new Date(current.date).getMonth() &&
                new Date(comp.date).getDate() === new Date(current.date).getDate()
            );

        return {
          date: current.date,
          current: (current[metricId as keyof AdMetrics] as number) ?? null,
          comparison: comparison
            ? ((comparison[metricId as keyof AdMetrics] as number) ?? null)
            : null,
        };
      })
    : [];

  // ─── Multi-series path (brand-nonbrand / per-label modes) ────────────────────
  const multiSeriesChartData = useMemo(() => {
    if (!multiSeriesData || multiSeriesData.length === 0) return null;

    const dateSet = new Set<string>();
    multiSeriesData.forEach(series => {
      series.currentPeriod.filter(d => d.date !== todayStr).forEach(d => dateSet.add(d.date));
    });

    return Array.from(dateSet)
      .sort()
      .map(date => {
        const entry: Record<string, string | number | null> = { date };
        multiSeriesData.forEach(series => {
          const current = series.currentPeriod.find(d => d.date === date);
          const compDate = Object.keys(series.dateMapping).find(k => series.dateMapping[k] === date);
          const comparison = compDate
            ? series.comparisonPeriod.find(d => d.date === compDate)
            : null;

          entry[series.name] = current
            ? ((current[metricId as keyof AdMetrics] as number) ?? null)
            : null;
          entry[`${series.name} (Prev)`] = comparison
            ? ((comparison[metricId as keyof AdMetrics] as number) ?? null)
            : null;
        });
        return entry;
      });
  }, [multiSeriesData, metricId, todayStr]);

  const hasMultiData = (multiSeriesChartData?.length ?? 0) > 0;

  const isMultiSeries = Boolean(multiSeriesData && multiSeriesData.length > 0);
  const effectiveHasData = isMultiSeries ? hasMultiData : hasData;

  // ─── Formatters ──────────────────────────────────────────────────────────────
  const formatValue = (value: number) => {
    if (value === null || value === undefined) return '-';

    let displayValue = value;
    if (metricId.toLowerCase() === 'cos' || metricId.toLowerCase() === 'acos') {
      displayValue = value * 100;
    }

    switch (metricDef.format) {
      case 'currency': {
        const showDecimals = metricId.toLowerCase() === 'cpc' || metricId.toLowerCase() === 'vpc';
        return `$${displayValue.toLocaleString(undefined, {
          minimumFractionDigits: showDecimals ? 2 : 0,
          maximumFractionDigits: showDecimals ? 2 : 0,
        })}`;
      }
      case 'percent':
        return `${displayValue.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}%`;
      case 'number':
      default:
        return displayValue.toLocaleString(undefined, { maximumFractionDigits: 2 });
    }
  };

  // Cap the top at a "nice" ceiling derived from the data so ticks stay round
  // without Recharts over-inflating the max. Applies to all non-percent metrics
  // regardless of the zero-baseline toggle; percent metrics keep [0, 'auto'].
  const niceTopMax = useMemo(() => {
    if (metricDef.format === 'percent') return null;

    let max = 0;
    let found = false;
    const consider = (v: unknown) => {
      if (typeof v === 'number' && Number.isFinite(v)) {
        found = true;
        if (v > max) max = v;
      }
    };

    if (isMultiSeries && multiSeriesChartData) {
      multiSeriesChartData.forEach(entry =>
        Object.entries(entry).forEach(([key, v]) => {
          if (key !== 'date') consider(v);
        })
      );
    } else {
      singleSeriesChartData.forEach(d => {
        consider(d.current);
        consider(d.comparison);
      });
    }

    return found ? niceCeil(max) : null;
  }, [metricDef.format, isMultiSeries, multiSeriesChartData, singleSeriesChartData]);

  const yAxisDomain: [number | 'auto', number | 'auto'] =
    metricDef.format === 'percent'
      ? [0, 'auto']
      : [zeroBaseline ? 0 : 'auto', niceTopMax ?? 'auto'];

  const isComparisonEntry = (dataKey: string) =>
    dataKey === 'comparison' || dataKey.includes('(Prev)');

  // ─── Legend renderers ─────────────────────────────────────────────────────────
  const renderSingleSeriesLegend = (props: any) => {
    const { payload } = props;
    if (!payload) return null;
    return (
      <div className="flex justify-center space-x-md-2 mt-2">
        {payload.map((entry: any, index: number) => (
          <div key={index} className="flex items-center">
            <div
              className="w-3 h-0.5 mr-2"
              style={{ backgroundColor: entry.color, opacity: entry.dataKey === 'comparison' ? 0.4 : 1 }}
            />
            <span
              className={`text-body-sm ${
                entry.dataKey === 'comparison'
                  ? 'text-text-caption dark:text-text-subtitle-dark'
                  : 'text-text-subtitle dark:text-text-primary-dark'
              } font-inter`}
            >
              {entry.value}
            </span>
          </div>
        ))}
      </div>
    );
  };

  const renderMultiSeriesLegend = (props: any) => {
    const { payload } = props;
    if (!payload) return null;
    return (
      <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 mt-2">
        {payload.map((entry: any, index: number) => {
          const isPrev = isComparisonEntry(entry.dataKey ?? '');
          return (
            <div key={index} className="flex items-center">
              <svg width="16" height="8" className="mr-1.5">
                <line
                  x1="0" y1="4" x2="16" y2="4"
                  stroke={entry.color}
                  strokeWidth="2"
                  strokeOpacity={isPrev ? 0.4 : 1}
                  strokeDasharray={isPrev ? '4 2' : undefined}
                />
              </svg>
              <span
                className={`text-body-xs font-inter ${
                  isPrev
                    ? 'text-text-caption dark:text-text-subtitle-dark'
                    : 'text-text-subtitle dark:text-text-primary-dark'
                }`}
              >
                {entry.value}
              </span>
            </div>
          );
        })}
      </div>
    );
  };

  // ─── Tooltip renderer ─────────────────────────────────────────────────────────
  const renderTooltip = (props: any) => {
    const { active, payload, label } = props;
    if (!active || !payload || !payload.length) return null;

    const dateParts = label.split('-');
    const year = parseInt(dateParts[0], 10);
    const month = parseInt(dateParts[1], 10) - 1;
    const day = parseInt(dateParts[2], 10);
    const displayDate = new Date(year, month, day);

    return (
      <div className="bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg p-xs">
        <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-2 font-inter">
          {displayDate.toLocaleDateString()}
        </p>
        {payload.map((entry: any, index: number) => {
          const isPrev = isComparisonEntry(entry.dataKey ?? '');
          return (
            <div key={index} className="flex items-center mb-1">
              <div
                className="w-3 h-0.5 mr-2"
                style={{ backgroundColor: entry.color, opacity: isPrev ? 0.4 : 1 }}
              />
              <span
                className={`text-body-sm ${
                  isPrev
                    ? 'text-text-caption dark:text-text-subtitle-dark'
                    : 'text-text-subtitle dark:text-text-primary-dark'
                } font-inter`}
              >
                {entry.name}: {entry.value === null || entry.value === undefined ? '-' : formatValue(entry.value)}
              </span>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className={`bg-ui-background dark:bg-ui-background-dark rounded-lg p-md shadow-sm ${className} relative border border-border dark:border-border-dark`}>
      <div className="flex items-center justify-between mb-md">
        <div className="w-2/3 pr-md">
          <MetricSelector
            selectedMetric={metricId}
            onChange={onMetricChange}
            disabled={isGlobalLoading}
          />
        </div>
        {!effectiveHasData && !isGlobalLoading && (
          <div className="text-body-xs text-text-caption dark:text-text-subtitle-dark italic font-inter">
            No data available
          </div>
        )}
      </div>

      <div style={{ height: `${height}px` }} className="relative">
        {isGlobalLoading && (
          <div className="absolute inset-0 bg-ui-background/75 dark:bg-ui-background-dark/75 flex items-center justify-center z-10 rounded-lg">
            <div className="flex flex-col items-center">
              <Loader className="h-10 w-10 text-brand-primary dark:text-brand-primary-dark animate-spin mb-2" strokeWidth={1.3} />
              <span className="text-body-sm text-text-subtitle dark:text-text-primary-dark font-inter">Loading data...</span>
            </div>
          </div>
        )}

        {/* Multi-series chart (brand-nonbrand / per-label) */}
        {isMultiSeries && hasMultiData && (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={multiSeriesChartData!} margin={{ top: 5, right: 30, left: 35, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e0e0e0" />
              <XAxis
                dataKey="date"
                tickFormatter={(dateString) => {
                  const parts = dateString.split('-');
                  if (parts.length === 3) return `${parseInt(parts[1], 10)}/${parseInt(parts[2], 10)}`;
                  return dateString;
                }}
                stroke="#9e9e9e"
              />
              <YAxis
                tickFormatter={formatValue}
                stroke="#9e9e9e"
                domain={yAxisDomain}
              />
              <Tooltip content={renderTooltip} />
              <Legend content={renderMultiSeriesLegend} />
              {multiSeriesData!.map((series, i) => {
                const color = MULTI_SERIES_COLORS[i % MULTI_SERIES_COLORS.length];
                return (
                  <React.Fragment key={series.name}>
                    <Line
                      type="monotone"
                      dataKey={series.name}
                      stroke={color}
                      strokeWidth={2}
                      dot={false}
                      name={series.name}
                      isAnimationActive={false}
                      connectNulls={false}
                    />
                    <Line
                      type="monotone"
                      dataKey={`${series.name} (Prev)`}
                      stroke={color}
                      strokeWidth={2}
                      dot={false}
                      strokeOpacity={0.4}
                      strokeDasharray="5 5"
                      name={`${series.name} (Prev)`}
                      isAnimationActive={false}
                      connectNulls={false}
                    />
                  </React.Fragment>
                );
              })}
            </LineChart>
          </ResponsiveContainer>
        )}

        {/* Single-series chart (aggregate) */}
        {!isMultiSeries && hasData && (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={singleSeriesChartData} margin={{ top: 5, right: 30, left: 35, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e0e0e0" />
              <XAxis
                dataKey="date"
                tickFormatter={(dateString) => {
                  const parts = dateString.split('-');
                  if (parts.length === 3) return `${parseInt(parts[1], 10)}/${parseInt(parts[2], 10)}`;
                  return dateString;
                }}
                stroke="#9e9e9e"
              />
              <YAxis
                tickFormatter={formatValue}
                stroke="#9e9e9e"
                domain={yAxisDomain}
              />
              <Tooltip content={renderTooltip} />
              <Legend content={renderSingleSeriesLegend} />
              <Line
                type="monotone"
                dataKey="current"
                stroke={chartColor}
                strokeWidth={2}
                dot={false}
                name="Current Period"
                isAnimationActive={false}
                connectNulls={false}
              />
              <Line
                type="monotone"
                dataKey="comparison"
                stroke={chartColor}
                strokeWidth={2}
                dot={false}
                strokeOpacity={0.4}
                name="Previous Period"
                isAnimationActive={false}
                connectNulls={false}
              />
            </LineChart>
          </ResponsiveContainer>
        )}

        {/* Empty state */}
        {!isGlobalLoading && !effectiveHasData && (
          <div className="flex items-center justify-center h-full bg-container-grey dark:bg-ui-sidebar-dark rounded-lg">
            <p className="text-text-caption dark:text-text-subtitle-dark font-inter text-body-sm">
              No data available for this metric
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

export default MetricsChart;
