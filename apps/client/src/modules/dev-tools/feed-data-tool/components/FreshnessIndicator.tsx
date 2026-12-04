// apps/client/src/modules/dev-tools/feed-data-tool/components/FreshnessIndicator.tsx

import React from 'react';
import { Database } from 'lucide-react';

// Â§9.3 — "Will use data from materialize that ran 38m ago."
// Turns warning-colored when freshness exceeds 2x the export frequency.

interface FreshnessIndicatorProps {
  lastMaterializedAt: string | Date | null;
  frequencyHours: number | null;
}

export function formatAge(from: Date, to: Date = new Date()): string {
  const ms = Math.max(0, to.getTime() - from.getTime());
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ${minutes % 60}m ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

const FreshnessIndicator: React.FC<FreshnessIndicatorProps> = ({
  lastMaterializedAt,
  frequencyHours,
}) => {
  if (!lastMaterializedAt) {
    return (
      <div className="flex items-center gap-1.5 text-body-xs font-inter text-text-caption dark:text-text-caption-dark">
        <Database className="w-3.5 h-3.5" strokeWidth={1.3} />
        No materialized data yet — run an import first.
      </div>
    );
  }

  const materializedAt = new Date(lastMaterializedAt);
  const ageMs = Date.now() - materializedAt.getTime();
  const stale = frequencyHours ? ageMs > frequencyHours * 2 * 3_600_000 : false;

  return (
    <div
      className={`flex items-center gap-1.5 text-body-xs font-inter
        ${stale
          ? 'text-text-warning dark:text-text-warning-dark'
          : 'text-text-caption dark:text-text-caption-dark'}`}
    >
      <Database className="w-3.5 h-3.5" strokeWidth={1.3} />
      Will use data from materialize that ran {formatAge(materializedAt)}.
      {stale && <span className="font-medium">Data may be stale.</span>}
    </div>
  );
};

export default FreshnessIndicator;