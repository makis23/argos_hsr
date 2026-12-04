// apps/server/src/modules/sem/pivot-tables/services/combinedMetrics.ts
import { CombinedMetrics, CombinedDerivedMetrics } from '@argos/types';

export function emptyMetrics(): CombinedMetrics {
  return { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionValue: 0 };
}

export function addMetrics(a: CombinedMetrics, b: CombinedMetrics): CombinedMetrics {
  return {
    impressions: a.impressions + b.impressions,
    clicks: a.clicks + b.clicks,
    cost: a.cost + b.cost,
    conversions: a.conversions + b.conversions,
    conversionValue: a.conversionValue + b.conversionValue,
  };
}

/**
 * Component-wise subtraction, floored at zero.
 * The campaign resource and shopping_performance_view round independently, so a product
 * portion can land marginally above its campaign total. A negative residual is never real.
 */
export function subtractMetricsFloored(a: CombinedMetrics, b: CombinedMetrics): CombinedMetrics {
  return {
    impressions: Math.max(0, a.impressions - b.impressions),
    clicks: Math.max(0, a.clicks - b.clicks),
    cost: Math.max(0, a.cost - b.cost),
    conversions: Math.max(0, a.conversions - b.conversions),
    conversionValue: Math.max(0, a.conversionValue - b.conversionValue),
  };
}

export function sumMetrics(list: CombinedMetrics[]): CombinedMetrics {
  return list.reduce(addMetrics, emptyMetrics());
}

const ratio = (numerator: number, denominator: number): number =>
  denominator === 0 ? 0 : numerator / denominator;

/** Ratios are computed from summed totals only. Never average a ratio across rows. */
export function derive(m: CombinedMetrics): CombinedDerivedMetrics {
  return {
    ...m,
    ctr: ratio(m.clicks, m.impressions),
    cpc: ratio(m.cost, m.clicks),
    convRate: ratio(m.conversions, m.clicks),
    cpa: ratio(m.cost, m.conversions),
    roas: ratio(m.conversionValue, m.cost),
    aov: ratio(m.conversionValue, m.conversions),
    cos: ratio(m.cost, m.conversionValue),
  };
}
