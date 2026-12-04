// apps/client/src/modules/admin/usage/tabs/OverviewTab.tsx

import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { UsageDateRange, UsageOverview } from '@argos/types';
import { useTheme } from '@/contexts/ThemeContext';
import Loading from '@/components/ui/Loading';
import { usageApi } from '../usageApi';
import {
  buildSeries,
  formatHours,
  USAGE_OTHER_SLUG,
  USAGE_SURFACE_DARK,
  USAGE_SURFACE_LIGHT,
} from '../usageTheme';
import {
  ChangeMark,
  EmptyState,
  ErrorNote,
  Legend,
  Panel,
  StatTile,
  TableShell,
} from '../components/Primitives';

interface TooltipEntry {
  name?: string;
  value?: number;
  color?: string;
}

/**
 * Crosshair tooltip.
 *
 * Bands are listed largest first and the total is spelled out, because reading
 * a stacked area by eye gives you the top of the stack, not the segment.
 */
const ChartTooltip: React.FC<{ active?: boolean; label?: string; payload?: TooltipEntry[] }> = ({
  active,
  label,
  payload,
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const rows = payload
    .filter((p) => (p.value ?? 0) > 0)
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  if (rows.length === 0) return null;
  const total = rows.reduce((sum, r) => sum + (r.value ?? 0), 0);

  return (
    <div className="rounded-md border border-gray-200 bg-white px-3 py-2 text-xs shadow-lg dark:border-gray-700 dark:bg-gray-900">
      <div className="mb-1 font-medium text-gray-900 dark:text-gray-100">{label}</div>
      {rows.map((r) => (
        <div key={r.name} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-gray-600 dark:text-gray-300">
            <span
              aria-hidden
              className="inline-block h-2 w-2 rounded-sm"
              style={{ backgroundColor: r.color }}
            />
            {r.name}
          </span>
          <span className="tabular-nums text-gray-900 dark:text-gray-100">
            {formatHours(r.value ?? 0)}
          </span>
        </div>
      ))}
      <div className="mt-1 flex justify-between gap-4 border-t border-gray-200 pt-1 font-medium text-gray-900 dark:border-gray-700 dark:text-gray-100">
        <span>Total</span>
        <span className="tabular-nums">{formatHours(total)}</span>
      </div>
    </div>
  );
};

export const OverviewTab: React.FC<{ range: UsageDateRange }> = ({ range }) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [data, setData] = useState<UsageOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    usageApi
      .overview(range)
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [range]);

  const { series, colorFor, chartRows } = useMemo(() => {
    if (!data) return { series: [], colorFor: () => '', chartRows: [] };
    const names = Object.fromEntries(data.adoption.map((a) => [a.moduleSlug, a.moduleName]));
    const built = buildSeries(
      data.adoption.map((a) => a.moduleSlug),
      names,
      isDark,
    );

    // Fold the modules past the last colour slot into one band, rather than
    // inventing an eighth hue nobody could reliably tell from the others.
    const rows = data.trend.map((point) => {
      const row: Record<string, string | number> = { date: point.date.slice(5) };
      let other = 0;
      for (const [slug, hours] of Object.entries(point.hoursByModule)) {
        if (built.foldedSlugs.has(slug)) other += hours;
        else row[slug] = hours;
      }
      if (other > 0) row[USAGE_OTHER_SLUG] = Math.round(other * 10) / 10;
      return row;
    });

    return { series: built.series, colorFor: built.colorFor, chartRows: rows };
  }, [data, isDark]);

  if (loading) return <Loading />;
  if (error) return <ErrorNote message={error} />;
  if (!data) return null;

  const surface = isDark ? USAGE_SURFACE_DARK : USAGE_SURFACE_LIGHT;
  const axisInk = isDark ? '#9ca3af' : '#6b7280';
  const gridInk = isDark ? '#374151' : '#e5e7eb';
  const hasTrend = chartRows.some((row) =>
    Object.entries(row).some(([key, value]) => key !== 'date' && Number(value) > 0),
  );

  return (
    <div className="space-y-4">
      {data.dataStartsOn && (
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Usage data starts {data.dataStartsOn}. Nothing before that date was measured this way.
        </p>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatTile label="People active" value={String(data.totals.activePeople)} />
        <StatTile label="Active hours" value={formatHours(data.totals.activeHours)} />
        <StatTile
          label="Modules used"
          value={`${data.totals.modulesUsed} of ${data.totals.modulesTotal}`}
        />
      </div>

      <Panel title="Active hours by module">
        {hasTrend ? (
          <>
            <div className="h-64 px-2 pt-4">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartRows} margin={{ top: 4, right: 12, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke={gridInk} strokeDasharray="2 4" vertical={false} />
                  <XAxis
                    dataKey="date"
                    stroke={axisInk}
                    tickLine={false}
                    axisLine={false}
                    fontSize={11}
                  />
                  <YAxis
                    stroke={axisInk}
                    tickLine={false}
                    axisLine={false}
                    fontSize={11}
                    width={36}
                  />
                  <Tooltip
                    content={<ChartTooltip />}
                    cursor={{ stroke: axisInk, strokeWidth: 1 }}
                  />
                  {series.map((s) => (
                    <Area
                      key={s.slug}
                      type="monotone"
                      dataKey={s.slug}
                      name={s.label}
                      stackId="modules"
                      fill={s.color}
                      fillOpacity={1}
                      // A 2px stroke in the surface colour keeps neighbouring
                      // bands from touching, so each stays readable.
                      stroke={surface}
                      strokeWidth={2}
                    />
                  ))}
                </AreaChart>
              </ResponsiveContainer>
            </div>
            <Legend series={series} />
          </>
        ) : (
          <EmptyState>No activity recorded in this range.</EmptyState>
        )}
      </Panel>

      <Panel
        title="Adoption by module"
        subtitle="Access is the number of people who can open the module. Compare it against 30 days."
      >
        <TableShell
          headers={
            <>
              <th className="px-4 py-2 font-medium">Module</th>
              <th className="px-4 py-2 text-right font-medium">Access</th>
              <th className="px-4 py-2 text-right font-medium">Used 7d</th>
              <th className="px-4 py-2 text-right font-medium">Used 30d</th>
              <th className="px-4 py-2 text-right font-medium">Hours</th>
              <th className="px-4 py-2 text-right font-medium">vs 4-wk avg</th>
            </>
          }
        >
          {data.adoption.map((row) => (
            <tr key={row.moduleSlug} className="text-gray-700 dark:text-gray-200">
              <td className="px-4 py-2">
                <span className="flex items-center gap-2">
                  <span
                    aria-hidden
                    className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm"
                    style={{ backgroundColor: colorFor(row.moduleSlug) }}
                  />
                  {row.moduleName}
                </span>
              </td>
              <td className="px-4 py-2 text-right tabular-nums">{row.withAccess}</td>
              <td className="px-4 py-2 text-right tabular-nums">{row.usedLast7Days}</td>
              <td className="px-4 py-2 text-right tabular-nums">{row.usedLast30Days}</td>
              <td className="px-4 py-2 text-right tabular-nums">{formatHours(row.activeHours)}</td>
              <td className="px-4 py-2 text-right tabular-nums">
                <ChangeMark percentage={row.changeVsFourWeekAverage} />
              </td>
            </tr>
          ))}
        </TableShell>
      </Panel>
    </div>
  );
};

export default OverviewTab;
