// apps/client/src/modules/issue-center/components/FilterSummary.tsx
import React from 'react';
import { Skeleton } from '@/components/ui';

/**
 * What the table below is actually showing.
 *
 * Worth a line of its own because the rules are not visible from the controls:
 * the window filters on when an issue was first seen rather than last seen, and
 * "All time" applies no window at all. The Reopened caveat lives on the chip it
 * describes rather than here.
 */
export const FilterSummary: React.FC<{
  shown: number;
  total: number;
  /** 'all', or the number of days the window covers. */
  range: string;
  parts?: (string | null | undefined)[];
  loading?: boolean;
}> = ({ shown, total, range, parts = [], loading = false }) => {
  // "Showing 0 open issues" is a claim, and it is the wrong one while the list
  // is still arriving.
  if (loading) return <Skeleton variant="text" className="mb-md-2 w-[260px]" />;

  const bits = [
    shown === total
      ? `Showing ${total} open ${total === 1 ? 'issue' : 'issues'}`
      : `Showing ${shown} of ${total} open issues`,
    range === 'all' ? 'no date window applied' : `found in the last ${range} days`,
    ...parts.filter(Boolean),
  ];

  // Aligned with the section's own title rather than inset like body text, and
  // given room before the table starts.
  return <p className="mb-md-2 text-body-xs text-text-caption">{bits.join(' · ')}</p>;
};
