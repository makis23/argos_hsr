// apps/client/src/modules/admin/usage/tabs/FeaturesTab.tsx

import React, { useEffect, useState } from 'react';
import type { UsageDateRange, UsageFeatureReport } from '@argos/types';
import Loading from '@/components/ui/Loading';
import { usageApi } from '../usageApi';
import { formatHours, formatRelative } from '../usageTheme';
import { EmptyState, ErrorNote, Panel, TableShell } from '../components/Primitives';

function asPercent(value: number | null): string {
  if (value === null) return '—';
  return `${Math.round(value * 100)}%`;
}

function isoDate(iso: string): string {
  return iso.slice(0, 10);
}

export const FeaturesTab: React.FC<{ range: UsageDateRange }> = ({ range }) => {
  const [data, setData] = useState<UsageFeatureReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    usageApi
      .features(range)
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

  if (loading) return <Loading />;
  if (error) return <ErrorNote message={error} />;
  if (!data) return null;

  return (
    <div className="space-y-4">
      <Panel
        title="Features"
        subtitle="Users and hours are for the selected range. First and last seen are all time."
      >
        {data.features.length === 0 ? (
          <EmptyState>No feature was used in this range.</EmptyState>
        ) : (
          <TableShell
            headers={
              <>
                <th className="px-4 py-2 font-medium">Feature</th>
                <th className="px-4 py-2 font-medium">Module</th>
                <th className="px-4 py-2 text-right font-medium">Users</th>
                <th className="px-4 py-2 text-right font-medium">Hours</th>
                <th className="px-4 py-2 font-medium">First seen</th>
                <th className="px-4 py-2 font-medium">Last seen</th>
                <th className="px-4 py-2 text-right font-medium">Return</th>
              </>
            }
          >
            {data.features.map((f) => (
              <tr key={f.featureSlug} className="text-gray-700 dark:text-gray-200">
                <td className="px-4 py-2">{f.featureName}</td>
                <td className="px-4 py-2 text-gray-500 dark:text-gray-400">
                  {f.moduleName ?? 'Unassigned'}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{f.users}</td>
                <td className="px-4 py-2 text-right tabular-nums">{formatHours(f.activeHours)}</td>
                <td className="px-4 py-2 tabular-nums text-gray-500 dark:text-gray-400">
                  {isoDate(f.firstSeenAt)}
                </td>
                <td className="px-4 py-2 text-gray-500 dark:text-gray-400">
                  {formatRelative(f.lastSeenAt)}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{asPercent(f.returnRate)}</td>
              </tr>
            ))}
          </TableShell>
        )}
      </Panel>

      <Panel
        title="Dormant"
        subtitle="Nothing recorded in 90 days. Includes features nobody has ever opened."
      >
        {data.dormant.length === 0 ? (
          <EmptyState>Every feature has been used recently.</EmptyState>
        ) : (
          <ul className="flex flex-wrap gap-x-3 gap-y-1 px-4 py-3 text-sm text-gray-600 dark:text-gray-300">
            {data.dormant.map((f) => (
              <li key={f.featureSlug} className="after:ml-3 after:text-gray-300 after:content-['·'] last:after:content-['']">
                {f.featureName}
                <span className="ml-1 text-xs text-gray-400 dark:text-gray-500">
                  {f.lastSeenAt ? isoDate(f.lastSeenAt) : 'never'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel
        title="Quick exits"
        subtitle="Most visits ended within five seconds. Usually a broken or confusing screen rather than an unwanted one."
      >
        {data.quickExits.length === 0 ? (
          <EmptyState>No feature shows a pattern of immediate exits.</EmptyState>
        ) : (
          <TableShell
            headers={
              <>
                <th className="px-4 py-2 font-medium">Feature</th>
                <th className="px-4 py-2 text-right font-medium">Short visits</th>
                <th className="px-4 py-2 text-right font-medium">Total visits</th>
              </>
            }
          >
            {data.quickExits.map((f) => (
              <tr key={f.featureSlug} className="text-gray-700 dark:text-gray-200">
                <td className="px-4 py-2">{f.featureName}</td>
                <td className="px-4 py-2 text-right tabular-nums">{f.shortVisits}</td>
                <td className="px-4 py-2 text-right tabular-nums">{f.totalVisits}</td>
              </tr>
            ))}
          </TableShell>
        )}
      </Panel>

      <Panel
        title="Unmapped routes"
        subtitle="Recorded against a slug with no matching feature row. Each one is a gap to close in the module registry."
      >
        {data.unmappedRoutes.length === 0 ? (
          <EmptyState>Every recorded slug matches a feature.</EmptyState>
        ) : (
          <TableShell
            headers={
              <>
                <th className="px-4 py-2 font-medium">Slug</th>
                <th className="px-4 py-2 font-medium">Most recent path</th>
                <th className="px-4 py-2 text-right font-medium">Visits</th>
              </>
            }
          >
            {data.unmappedRoutes.map((r) => (
              <tr key={r.featureSlug} className="text-gray-700 dark:text-gray-200">
                <td className="px-4 py-2 font-mono text-xs">{r.featureSlug || '(empty)'}</td>
                <td className="px-4 py-2 font-mono text-xs text-gray-500 dark:text-gray-400">
                  {r.path || '—'}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{r.visits}</td>
              </tr>
            ))}
          </TableShell>
        )}
      </Panel>
    </div>
  );
};

export default FeaturesTab;
