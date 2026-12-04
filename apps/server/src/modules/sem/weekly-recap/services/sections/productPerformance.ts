// apps/server/src/modules/sem/weekly-recap/services/sections/productPerformance.ts
import { ProductPerformanceBlock, ProductPerformanceOptions, RecapContext, SectionOutput } from '@argos/types';
import { buildProductPerformance } from '../ProductPerformanceService';

export async function buildProductPerformanceSection(
  ctx: RecapContext,
  options: ProductPerformanceOptions
): Promise<SectionOutput<ProductPerformanceBlock>> {
  const data = await buildProductPerformance(
    ctx.websiteId,
    ctx.clientId,
    ctx.weekStart,
    options.primaryBreakdown,
    options.secondaryBreakdown
  );
  const warnings: string[] = [];

  // Product rows normally cover both platforms. A table that lost Microsoft is still correct
  // Google-only data, but its spend and revenue are lower than the period actually was —
  // which must never be read as a decline. Warned per table, because the two tables can use
  // different breakdowns with different Microsoft coverage.
  for (const table of [data.primary, data.secondary]) {
    // 'merged' has nothing to report, and 'not-running' must stay silent: a client with no
    // Microsoft advertising has complete tables, and warning them their figures are
    // understated would be simply false.
    if (!table || table.microsoft === 'merged' || table.microsoft === 'not-running') continue;

    const reason = table.microsoft === 'unavailable'
      ? 'Microsoft Ads product data could not be retrieved for this period'
      : `this account’s Microsoft feed sets a value for only ` +
        `${((table.microsoftCoverage ?? 0) * 100).toFixed(1)}% of its product spend on this ` +
        'breakdown, so including it would put nearly all Microsoft spend into a single “--” row';
    warnings.push(
      `The “${table.dimension}” table covers Google Ads only: ${reason}. Its spend and revenue are ` +
      'therefore lower than the period’s true total.'
    );
  }

  return { data, warnings };
}
