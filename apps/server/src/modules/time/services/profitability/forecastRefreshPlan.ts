// apps/server/src/modules/time/services/profitability/forecastRefreshPlan.ts

/** How many months after the current one an input change recalculates (D16). */
export const REFRESH_HORIZON_MONTHS = 12;

function monthPlus(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1 + by, 1)).toISOString().slice(0, 10);
}

/** Today in Pacific time, the business day months turn over on. */
export function todayPacific(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
}

/**
 * Which months an input change recalculates, and how (D16). Pure.
 *
 * - The next REFRESH_HORIZON_MONTHS months are re-run: nobody paces against a future month yet,
 *   so bringing it up to date costs no stability.
 * - The current month is snapshotted only if it has none: a month people are working against must
 *   never move silently, so correcting it stays a deliberate re-run.
 * - Past months are never included.
 * `onlyMonths` (an upload's months) narrows the list further; omit it for a rate or contract change.
 */
export function planForecastRefresh(
  today: string,
  onlyMonths?: Set<string>,
): Array<{ month: string; mode: 'snapshot-if-missing' | 'rerun' }> {
  const current = `${today.slice(0, 7)}-01`;
  const plan: Array<{ month: string; mode: 'snapshot-if-missing' | 'rerun' }> = [];
  for (let i = 0; i <= REFRESH_HORIZON_MONTHS; i++) {
    const month = monthPlus(current, i);
    if (onlyMonths && !onlyMonths.has(month)) continue;
    plan.push({ month, mode: i === 0 ? 'snapshot-if-missing' : 'rerun' });
  }
  return plan;
}
