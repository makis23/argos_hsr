// apps/client/src/modules/admin/usage/UsageTracker.tsx
//
// Replaces the Session Monitor at /admin/sessions.
//
// The old screen reported browser sessions and the clock time a tab was left
// open. Neither measured use, so both are gone; what is left of the session
// view is the Logins tab.

import React, { useMemo, useState } from 'react';
import type { UsageDateRange } from '@argos/types';
import { presetRange } from './usageApi';
import OverviewTab from './tabs/OverviewTab';
import PeopleTab from './tabs/PeopleTab';
import FeaturesTab from './tabs/FeaturesTab';
import LoginsTab from './tabs/LoginsTab';

type TabKey = 'overview' | 'people' | 'features' | 'logins';

const TABS: { key: TabKey; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'people', label: 'People' },
  { key: 'features', label: 'Features' },
  { key: 'logins', label: 'Logins' },
];

const RANGES: { label: string; days: number }[] = [
  { label: 'Last 7 days', days: 7 },
  { label: 'Last 30 days', days: 30 },
  { label: 'Last 90 days', days: 90 },
];

export const UsageTracker: React.FC = () => {
  const [tab, setTab] = useState<TabKey>('overview');
  const [rangeDays, setRangeDays] = useState(7);

  // Rebuilt only when the selection changes, so the tabs' effects do not
  // re-fire on every render of this component.
  const range: UsageDateRange = useMemo(() => presetRange(rangeDays), [rangeDays]);

  return (
    <div className="p-6">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-medium text-gray-900 dark:text-gray-100">Usage</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Active time across Argos, by module, person and feature.
          </p>
        </div>
        {tab !== 'logins' && (
          <label className="flex items-center gap-2 text-sm">
            <span className="sr-only">Date range</span>
            <select
              value={rangeDays}
              onChange={(e) => setRangeDays(Number(e.target.value))}
              className="rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-700 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200"
            >
              {RANGES.map((r) => (
                <option key={r.days} value={r.days}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>

      <nav className="mb-4 flex gap-1 border-b border-gray-200 dark:border-gray-700">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            aria-current={tab === t.key ? 'page' : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm transition-colors ${
              tab === t.key
                ? 'border-[#346ED9] font-medium text-[#346ED9] dark:border-[#5b8ce8] dark:text-[#5b8ce8]'
                : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {tab === 'overview' && <OverviewTab range={range} />}
      {tab === 'people' && <PeopleTab range={range} />}
      {tab === 'features' && <FeaturesTab range={range} />}
      {tab === 'logins' && <LoginsTab />}
    </div>
  );
};

export default UsageTracker;
