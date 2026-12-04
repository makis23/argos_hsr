// apps/client/src/modules/clients/portfolio-performance-over-time/lib/applyLag.ts
import {
  PortfolioOverTimeResponse,
  PortfolioOverTimeRow,
  PortfolioOverTimeWeekSummary,
  LagMap,
} from '@argos/types';
import { computeWeekLagValue } from '../services/overTimeService';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function addDays(dateStr: string, days: number): string {
  return new Date(new Date(`${dateStr}T00:00:00Z`).getTime() + days * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
}

/** Median of a numeric list; null when empty. Even-length lists average the middle pair. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function yoy(currentValue: number, priorValue: number): number | null {
  return priorValue === 0 ? null : ((currentValue - priorValue) / priorValue) * 100;
}

/** Recompute the per-week aggregates from a row set. Mirrors the server's logic. */
export function summariseWeeks(
  rows: PortfolioOverTimeRow[],
  template: PortfolioOverTimeWeekSummary[]
): PortfolioOverTimeWeekSummary[] {
  const byWeek = new Map<string, PortfolioOverTimeRow[]>();
  for (const row of rows) {
    const list = byWeek.get(row.weekStart) ?? [];
    list.push(row);
    byWeek.set(row.weekStart, list);
  }

  return template.map((week) => {
    const weekRows = byWeek.get(week.weekStart) ?? [];
    const currentTotal = weekRows.reduce((sum, r) => sum + r.currentValue, 0);
    const priorTotal = weekRows.reduce((sum, r) => sum + r.priorValue, 0);
    const definedYoy = weekRows
      .map((r) => r.yoyPercent)
      .filter((v): v is number => v !== null);

    return {
      ...week,
      currentTotal,
      priorTotal,
      sumYoyPercent: yoy(currentTotal, priorTotal),
      medianYoyPercent: median(definedYoy),
      entityCount: definedYoy.length,
    };
  });
}

/**
 * Scale current-year values by each week's conversion lag factor and recompute
 * every derived figure. Prior-year values are left alone — those conversions
 * have long since finished reporting.
 */
export function applyConversionLag(
  data: PortfolioOverTimeResponse,
  lagMap: LagMap | null,
  enabled: boolean
): PortfolioOverTimeResponse {
  if (!enabled || !lagMap || Object.keys(lagMap).length === 0) return data;

  // One factor per entity-week, not per row, so the lookup is not repeated for
  // every row of the same entity.
  const factorCache = new Map<string, number>();

  const rows = data.rows.map((row) => {
    const cacheKey = `${row.entityId}|${row.weekStart}`;
    let factor = factorCache.get(cacheKey);

    if (factor === undefined) {
      factor = computeWeekLagValue(
        row.accountIds,
        lagMap,
        row.weekStart,
        addDays(row.weekStart, 6)
      );
      factorCache.set(cacheKey, factor);
    }

    const currentValue = row.currentValue * factor;
    return { ...row, currentValue, yoyPercent: yoy(currentValue, row.priorValue) };
  });

  return { ...data, rows, weeks: summariseWeeks(rows, data.weeks) };
}
