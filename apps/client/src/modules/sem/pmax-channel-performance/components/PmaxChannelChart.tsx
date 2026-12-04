// apps/client/src/modules/sem/pmax-channel-performance/components/PmaxChannelChart.tsx
import React, { useMemo, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import { usePmaxChannel } from '../contexts/PmaxChannelContext';
import { useTheme } from '@/contexts/ThemeContext';
import { PMAX_CHART_METRICS, PmaxChartMetricId, PmaxChannelChartRow } from '@argos/types';

// One stable color per network; palette CVD-validated for light+dark surfaces (see dataviz skill).
const NETWORK_COLORS: { [network: string]: { light: string; dark: string } } = {
  SEARCH: { light: '#346ED9', dark: '#4A88FB' },
  SEARCH_PARTNERS: { light: '#1BAF7A', dark: '#199E70' },
  CONTENT: { light: '#EDA100', dark: '#C98500' },
  MAPS: { light: '#008300', dark: '#008300' },
  DISCOVER: { light: '#4A3AA7', dark: '#9085E9' },
  YOUTUBE: { light: '#E34948', dark: '#E66767' },
  GMAIL: { light: '#E87BA4', dark: '#D55181' },
  MIXED: { light: '#8A8F98', dark: '#8A8F98' },
};
const FALLBACK_COLOR = { light: '#8A8F98', dark: '#8A8F98' };
const currencyMetrics = new Set(['cost', 'conversionValue']);

type BucketField = 'usingProductData' | 'usingVideo';
const BUCKET_NOUNS: Record<BucketField, string> = {
  usingProductData: 'product data',
  usingVideo: 'video assets',
};
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const USING_SUFFIX = '|using';
const NOT_USING_SUFFIX = '|not-using';

const patternId = (network: string, isDark: boolean) =>
  `pmax-hatch-${network.replace(/[^a-zA-Z0-9]/g, '')}-${isDark ? 'dark' : 'light'}`;

type Granularity = 'day' | 'week' | 'month';
const GRANULARITIES: { id: Granularity; label: string }[] = [
  { id: 'day', label: 'Day' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
];
const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad2 = (n: number) => String(n).padStart(2, '0');

const getWeekStartLabel = (dateString: string) => {
  const [y, m, d] = dateString.split('-').map(Number);
  if (!y || !m || !d) return dateString;
  const date = new Date(y, m - 1, d);
  const dow = date.getDay();
  const diff = dow === 0 ? -6 : 1 - dow;
  date.setDate(date.getDate() + diff);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
};

const getMonthLabel = (dateString: string) => dateString.slice(0, 7);

const bucketDateLabel = (dateString: string, granularity: Granularity) => {
  if (granularity === 'week') return getWeekStartLabel(dateString);
  if (granularity === 'month') return getMonthLabel(dateString);
  return dateString;
};

const formatDateTick = (dateString: string, granularity: Granularity) => {
  if (granularity === 'month') {
    const [year, month] = dateString.split('-');
    const idx = month ? parseInt(month, 10) - 1 : -1;
    return year && MONTH_ABBR[idx] ? `${MONTH_ABBR[idx]} ${year.slice(2)}` : dateString;
  }
  const [year, month, day] = dateString.split('-');
  return year && month && day ? `${parseInt(month, 10)}/${parseInt(day, 10)}` : dateString;
};

const PmaxChannelChart: React.FC = () => {
  const { state, dispatch } = usePmaxChannel();
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const chartRows: PmaxChannelChartRow[] = state.data?.chartRows ?? [];

  const [granularity, setGranularity] = useState<Granularity>('day');

  const bucketField: BucketField | null = useMemo(() => {
    if (chartRows.some(r => r.usingProductData !== undefined)) return 'usingProductData';
    if (chartRows.some(r => r.usingVideo !== undefined)) return 'usingVideo';
    return null;
  }, [chartRows]);
  const hasBucketSplit = bucketField !== null;
  const noun = bucketField ? BUCKET_NOUNS[bucketField] : '';
  const usingPhrase = `using ${noun}`;
  const notUsingPhrase = `not using ${noun}`;
  const usingLabel = capitalize(usingPhrase);
  const notUsingLabel = capitalize(notUsingPhrase);

  const networks = useMemo(() => [...new Set(chartRows.map(r => r.networkType))].sort(), [chartRows]);
  const hasMixedNetwork = useMemo(
    () => networks.some(n => n.toUpperCase() === 'MIXED' || n.toUpperCase() === 'UNKNOWN'),
    [networks]
  );

  const data = useMemo(() => {
    const byDate = new Map<string, Record<string, string | number>>();
    for (const r of chartRows) {
      const bucketedDate = bucketDateLabel(r.date, granularity);
      const row = byDate.get(bucketedDate) ?? { date: bucketedDate };
      const isUsing = bucketField ? !!r[bucketField] : undefined;
      const key = bucketField
        ? `${r.networkType}${isUsing ? USING_SUFFIX : NOT_USING_SUFFIX}`
        : r.networkType;
      row[key] = ((row[key] as number) ?? 0) + r[state.chartMetric];
      byDate.set(bucketedDate, row);
    }
    return [...byDate.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  }, [chartRows, state.chartMetric, bucketField, granularity]);

  const pieData = useMemo(() => {
    const totals = new Map<string, { key: string; network: string; isUsing?: boolean; value: number }>();
    for (const r of chartRows) {
      const isUsing = bucketField ? !!r[bucketField] : undefined;
      const key = bucketField ? `${r.networkType}${isUsing ? USING_SUFFIX : NOT_USING_SUFFIX}` : r.networkType;
      const entry = totals.get(key) ?? { key, network: r.networkType, isUsing, value: 0 };
      entry.value += r[state.chartMetric];
      totals.set(key, entry);
    }
    return [...totals.values()].filter(e => e.value !== 0);
  }, [chartRows, state.chartMetric, bucketField]);

  const pieTotal = useMemo(() => pieData.reduce((sum, e) => sum + e.value, 0), [pieData]);

  const formatValue = (v: number) =>
    currencyMetrics.has(state.chartMetric)
      ? v.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
      : v.toLocaleString('en-US', { maximumFractionDigits: 1 });

  const surfaceColor = isDark ? '#161F2E' : '#FFFFFF';
  const tickColor = isDark ? '#BBC0C8' : '#58657D';
  const gridColor = isDark ? '#313A4A' : '#E2E5ED';

  const renderTooltip = (props: any) => {
    const { active, payload, label } = props;
    if (!active || !payload || !payload.length) return null;

    const [year, month, day] = String(label).split('-');
    let displayDate: string;
    if (granularity === 'month') {
      const idx = month ? parseInt(month, 10) - 1 : -1;
      displayDate = year && MONTH_ABBR[idx] ? `${MONTH_ABBR[idx]} ${year}` : String(label);
    } else if (granularity === 'week') {
      displayDate =
        year && month && day
          ? `Week of ${new Date(parseInt(year, 10), parseInt(month, 10) - 1, parseInt(day, 10)).toLocaleDateString()}`
          : String(label);
    } else {
      displayDate =
        year && month && day
          ? new Date(parseInt(year, 10), parseInt(month, 10) - 1, parseInt(day, 10)).toLocaleDateString()
          : String(label);
    }

    if (!hasBucketSplit) {
      return (
        <div className="bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg p-xs">
          <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-2 font-inter">
            {displayDate}
          </p>
          {[...payload].reverse().map((entry: any, index: number) => (
            <div key={index} className="flex items-center mb-1">
              <div className="w-3 h-3 rounded-sm mr-2" style={{ backgroundColor: entry.color }} />
              <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                {entry.name}: {formatValue(entry.value)}
              </span>
            </div>
          ))}
        </div>
      );
    }

    const rowsByNetwork = [...networks].reverse().map(n => {
      const using = (payload.find((p: any) => p.dataKey === `${n}${USING_SUFFIX}`)?.value as number) ?? 0;
      const notUsing = (payload.find((p: any) => p.dataKey === `${n}${NOT_USING_SUFFIX}`)?.value as number) ?? 0;
      return { network: n, using, notUsing, total: using + notUsing };
    }).filter(r => r.total !== 0);

    return (
      <div className="bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg p-xs">
        <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-2 font-inter">
          {displayDate}
        </p>
        {rowsByNetwork.map(({ network, using, notUsing }) => {
          const color = (NETWORK_COLORS[network] ?? FALLBACK_COLOR)[isDark ? 'dark' : 'light'];
          return (
            <div key={network} className="mb-2 last:mb-0">
              <div className="flex items-center mb-0.5">
                <div className="w-3 h-3 rounded-sm mr-2" style={{ backgroundColor: color }} />
                <span className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                  {network}
                </span>
              </div>
              <div className="pl-5 text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                <div>{usingLabel}: {formatValue(using)}</div>
                <div>{notUsingLabel}: {formatValue(notUsing)}</div>
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  const renderPieLabel = (props: any) => {
    const { cx, cy, midAngle, innerRadius, outerRadius, payload } = props;
    const entry = payload as { network: string; isUsing?: boolean; value: number };
    const share = pieTotal !== 0 ? (entry.value / pieTotal) * 100 : 0;
    if (share <= 5) return null;

    const RADIAN = Math.PI / 180;
    const isHatched = entry.isUsing === false;
    if (isHatched) {
      const r = outerRadius + 10;
      const x = cx + r * Math.cos(-midAngle * RADIAN);
      const y = cy + r * Math.sin(-midAngle * RADIAN);
      return (
        <text
          x={x}
          y={y}
          fill={tickColor}
          textAnchor={x > cx ? 'start' : 'end'}
          dominantBaseline="central"
          fontSize={12}
          fontFamily="Inter, sans-serif"
        >
          {share.toFixed(1)}%
        </text>
      );
    }
    const r = innerRadius + (outerRadius - innerRadius) * 0.55;
    const x = cx + r * Math.cos(-midAngle * RADIAN);
    const y = cy + r * Math.sin(-midAngle * RADIAN);
    return (
      <text
        x={x}
        y={y}
        fill="#FFFFFF"
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={12}
        fontWeight={500}
        fontFamily="Inter, sans-serif"
      >
        {share.toFixed(1)}%
      </text>
    );
  };

  const renderPieTooltip = (props: any) => {
    const { active, payload } = props;
    if (!active || !payload || !payload.length) return null;
    const entry = payload[0].payload as { network: string; isUsing?: boolean; value: number };
    const name = entry.isUsing === undefined
      ? entry.network
      : `${entry.network} — ${entry.isUsing ? usingPhrase : notUsingPhrase}`;
    const share = pieTotal !== 0 ? (entry.value / pieTotal) * 100 : 0;
    return (
      <div className="bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg p-xs">
        <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">{name}</p>
        <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
          {formatValue(entry.value)} ({share.toFixed(1)}%)
        </p>
      </div>
    );
  };

  const renderLegend = () => (
    <div className="mt-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-body-sm font-inter" style={{ color: tickColor }}>
        {networks.map(n => {
          const color = (NETWORK_COLORS[n] ?? FALLBACK_COLOR)[isDark ? 'dark' : 'light'];
          return (
            <div key={n} className="flex items-center gap-1.5">
              <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: color }} />
              <span>{n}</span>
            </div>
          );
        })}
        {hasBucketSplit && (
          <>
            <div className="flex items-center gap-1.5">
              <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: tickColor }} />
              <span>{usingLabel}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <svg width={10} height={10} className="rounded-sm" style={{ border: `1px solid ${tickColor}` }}>
                <defs>
                  <pattern id="pmax-legend-hatch" patternUnits="userSpaceOnUse" width={4} height={4} patternTransform="rotate(45)">
                    <rect width={4} height={4} fill={tickColor} fillOpacity={isDark ? 0.22 : 0.16} />
                    <line x1={0} y1={0} x2={0} y2={4} stroke={tickColor} strokeWidth={2} />
                  </pattern>
                </defs>
                <rect width={10} height={10} fill="url(#pmax-legend-hatch)" />
              </svg>
              <span>{notUsingLabel}</span>
            </div>
          </>
        )}
      </div>
      {hasMixedNetwork && (
        <p className="mt-1 text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter italic">
          MIXED: inventory Google has not attributed to a specific channel (data before 2025-06-01 or unclassified placements).
        </p>
      )}
    </div>
  );

  if (data.length === 0) {
    return (
      <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
        No PMax channel data for the current selection. Run the report or adjust filters.
      </p>
    );
  }

  return (
    <div className="font-inter">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark">Channel mix over time</h2>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 rounded-md border border-border dark:border-border-dark p-0.5" role="group" aria-label="Chart granularity">
            {GRANULARITIES.map(g => (
              <button
                key={g.id}
                type="button"
                onClick={() => setGranularity(g.id)}
                aria-pressed={granularity === g.id}
                className={`rounded px-2 py-1 text-body-sm font-inter ${
                  granularity === g.id
                    ? 'bg-brand-primary dark:bg-brand-primary-dark text-white'
                    : 'text-text-subtitle dark:text-text-subtitle-dark'
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>
          <select
            value={state.chartMetric}
            onChange={e => dispatch({ type: 'SET_CHART_METRIC', payload: e.target.value as PmaxChartMetricId })}
            className="rounded-md border border-border dark:border-border-dark bg-ui-background dark:bg-ui-background-dark px-3 py-1.5 text-body-sm text-text-primary dark:text-text-primary-dark"
          >
            {PMAX_CHART_METRICS.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </div>
      </div>
      <div className="flex flex-col md:flex-row gap-4">
        <div className="h-80 w-full md:w-[30%]">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Tooltip content={renderPieTooltip} />
              <Pie
                data={pieData}
                dataKey="value"
                nameKey="key"
                cx="50%"
                cy="50%"
                outerRadius="72%"
                label={renderPieLabel}
                labelLine={false}
                isAnimationActive={false}
              >
                {pieData.map(entry => {
                  const color = (NETWORK_COLORS[entry.network] ?? FALLBACK_COLOR)[isDark ? 'dark' : 'light'];
                  const fill = entry.isUsing === false ? `url(#${patternId(entry.network, isDark)})` : color;
                  return <Cell key={entry.key} fill={fill} stroke={surfaceColor} strokeWidth={2} />;
                })}
              </Pie>
            </PieChart>
          </ResponsiveContainer>
        </div>
        <div className="h-80 w-full md:w-[70%]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 8 }}>
              {hasBucketSplit && (
                <defs>
                  {networks.map(n => {
                    const color = (NETWORK_COLORS[n] ?? FALLBACK_COLOR)[isDark ? 'dark' : 'light'];
                    return (
                      <pattern
                        key={n}
                        id={patternId(n, isDark)}
                        patternUnits="userSpaceOnUse"
                        width={7}
                        height={7}
                        patternTransform="rotate(45)"
                      >
                        <rect width={7} height={7} fill={color} fillOpacity={isDark ? 0.22 : 0.16} />
                        <line x1={0} y1={0} x2={0} y2={7} stroke={color} strokeWidth={3} />
                      </pattern>
                    );
                  })}
                </defs>
              )}
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
              <XAxis
                dataKey="date"
                tickFormatter={(v: string) => formatDateTick(v, granularity)}
                tick={{ fontSize: 12, fill: tickColor }}
                stroke={gridColor}
              />
              <YAxis tickFormatter={formatValue} tick={{ fontSize: 12, fill: tickColor }} stroke={gridColor} width={72} />
              <Tooltip content={renderTooltip} cursor={{ fill: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)' }} />
              {hasBucketSplit
                ? networks.flatMap((n, i) => {
                    const color = (NETWORK_COLORS[n] ?? FALLBACK_COLOR)[isDark ? 'dark' : 'light'];
                    const isTopNetwork = i === networks.length - 1;
                    return [
                      <Bar
                        key={`${n}${USING_SUFFIX}`}
                        dataKey={`${n}${USING_SUFFIX}`}
                        name={`${n} — ${usingPhrase}`}
                        stackId="channels"
                        fill={color}
                        stroke={surfaceColor}
                        strokeWidth={2}
                        isAnimationActive={false}
                      />,
                      <Bar
                        key={`${n}${NOT_USING_SUFFIX}`}
                        dataKey={`${n}${NOT_USING_SUFFIX}`}
                        name={`${n} — ${notUsingPhrase}`}
                        stackId="channels"
                        fill={`url(#${patternId(n, isDark)})`}
                        stroke={surfaceColor}
                        strokeWidth={2}
                        radius={isTopNetwork ? [4, 4, 0, 0] : undefined}
                        isAnimationActive={false}
                      />,
                    ];
                  })
                : networks.map((n, i) => {
                    const color = (NETWORK_COLORS[n] ?? FALLBACK_COLOR)[isDark ? 'dark' : 'light'];
                    const isTopOfStack = i === networks.length - 1;
                    return (
                      <Bar
                        key={n}
                        dataKey={n}
                        name={n}
                        stackId="channels"
                        fill={color}
                        stroke={surfaceColor}
                        strokeWidth={2}
                        radius={isTopOfStack ? [4, 4, 0, 0] : undefined}
                        isAnimationActive={false}
                      />
                    );
                  })}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      {renderLegend()}
    </div>
  );
};

export default PmaxChannelChart;
