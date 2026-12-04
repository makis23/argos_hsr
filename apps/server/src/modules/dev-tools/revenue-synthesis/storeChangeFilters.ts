// apps/server/src/modules/dev-tools/revenue-synthesis/storeChangeFilters.ts
//
// Pure filters over already-detected store changes. Kept out of storeChanges.ts so they can be
// exercised without dragging in the GA4 fetch chain that module needs.
import type { SynthesisStoreChange } from '@argos/types';

/**
 * Drop step-changes that are the junk-traffic window opening or closing.
 *
 * The traffic-quality check already finds stretches where visits ran far above last year and far
 * fewer of them bought. Those stretches start and end abruptly, and a visits-driven step change
 * lands on each boundary — so the same event is reported twice more as "the store changed on its
 * own". On Dungarees the junk ran 2026-05-09 to 2026-07-12 and the store-change list carried
 * 2026-05-10 (visits +131.4 points) and 2026-07-12 (visits -195.9 points): two of its three
 * findings were the bot traffic arriving and leaving.
 *
 * Only visits-driven changes are dropped. A conversion or order-value step inside the same window
 * is a different claim and survives.
 */
export function dropTrafficQualityArtefacts(
  changes: SynthesisStoreChange[],
  stretches: { from: string; to: string }[],
): { kept: SynthesisStoreChange[]; dropped: SynthesisStoreChange[] } {
  if (!stretches.length) return { kept: changes, dropped: [] };

  const DAY = 86_400_000;
  /** Boundaries are detected on weekly candidates, so the step can land a few days either side. */
  const EDGE_TOLERANCE_DAYS = 7;
  const ms = (d: string) => new Date(d + 'T00:00:00Z').getTime();

  const kept: SynthesisStoreChange[] = [];
  const dropped: SynthesisStoreChange[] = [];
  for (const c of changes) {
    if (c.movedMost !== 'visits') {
      kept.push(c);
      continue;
    }
    const t = ms(c.date);
    const onBoundary = stretches.some((st) => {
      const a = ms(st.from);
      const b = ms(st.to);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
      const inside = t >= a && t <= b;
      const nearEdge =
        Math.abs(t - a) <= EDGE_TOLERANCE_DAYS * DAY ||
        Math.abs(t - b) <= EDGE_TOLERANCE_DAYS * DAY;
      return inside || nearEdge;
    });
    (onBoundary ? dropped : kept).push(c);
  }
  return { kept, dropped };
}
