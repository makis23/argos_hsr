// apps/client/src/modules/clients/portfolio-performance-over-time/services/overTimeService.ts
import { PortfolioOverTimeFilters, PortfolioOverTimeResponse, LagMap } from '@argos/types';
import env from '@/config/env';


export async function fetchOverTimeData(
  filters: PortfolioOverTimeFilters
): Promise<PortfolioOverTimeResponse> {
  const response = await fetch(
    `${env.API_URL}/api/clients/portfolio-performance-over-time`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ filters }),
    }
  );

  const result = await response.json().catch(() => null);

  if (!response.ok || !result?.success) {
    throw new Error(
      result?.error ?? `Failed to fetch portfolio over time data: ${response.status}`
    );
  }

  return result.data as PortfolioOverTimeResponse;
}

export async function fetchLagByAccountIds(accountIds: string[]): Promise<LagMap> {
  try {
    const response = await fetch(`${env.API_URL}/api/shared/lag/by-account-ids`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ accountIds }),
    });

    if (!response.ok) return {};

    const result = await response.json();
    return result.success ? result.data : {};
  } catch {
    // Lag is an optional adjustment; losing it should not break the report.
    return {};
  }
}

/**
 * Average lag multiplier for the days in a single week.
 *
 * The existing Portfolio Performance page computes one multiplier across the
 * whole date range, which is wrong over a year of weekly data: a week from last
 * March has effectively no unreported conversions left, while the current week
 * has many. Computing per week confines the adjustment to the right edge, where
 * lag actually exists.
 */
export function computeWeekLagValue(
  accountIds: string[],
  lagMap: LagMap,
  weekStart: string,
  weekEnd: string
): number {
  if (accountIds.length === 0) return 1;

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const cursor = new Date(`${weekStart}T00:00:00`);
  const end = new Date(`${weekEnd}T00:00:00`);

  let total = 0;
  let count = 0;

  while (cursor <= end) {
    const daysDiff = Math.max(
      0,
      Math.floor((today.getTime() - cursor.getTime()) / (1000 * 60 * 60 * 24))
    );

    for (const accountId of accountIds) {
      const lagData = lagMap[accountId.replace(/-/g, '')];
      if (!lagData) continue;

      const idx = lagData.lag_days.indexOf(daysDiff);
      if (idx === -1) continue;

      const searchVal = lagData.search_lag[idx] ?? 1;
      const shoppingVal = lagData.shopping_lag[idx] ?? 1;
      total += (searchVal + shoppingVal) / 2;
      count++;
    }

    cursor.setDate(cursor.getDate() + 1);
  }

  return count > 0 ? total / count : 1;
}
