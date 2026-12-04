// apps/server/src/modules/sem/weekly-recap/services/sections/registry.ts
import {
  PRODUCT_BREAKDOWNS,
  RecapSectionId,
  RecapSectionRequest,
  SectionEntry,
} from '@argos/types';
import { isProductBreakdown, isSecondaryProductBreakdown } from '../productBreakdowns';
import { buildAccountSummarySection } from './accountSummary';
import { buildControlChartSection } from './controlChart';
import { buildProductPerformanceSection } from './productPerformance';
import { buildStatBulletsSection } from './statBullets';


function noOptions(request: RecapSectionRequest): undefined {
  if ('options' in request) {
    throw new Error(`Section '${request.id}' takes no options`);
  }
  return undefined;
}

export const SECTION_REGISTRY: Record<RecapSectionId, SectionEntry> = {
  'account-summary': {
    dependsOn: [],
    validate: noOptions,
    build: (ctx) => buildAccountSummarySection(ctx),
    schedulable: true,
  },
  'product-performance': {
    dependsOn: [],
    // The breakdowns select GAQL segment fields and Bing report columns, so they are checked
    // against the allow-list rather than trusted. An unrecognised value is rejected outright
    // rather than defaulted, so a typo cannot silently return a different report than asked for.
    validate: (request) => {
      const options = (request as { options?: unknown }).options;
      if (!options || typeof options !== 'object') {
        throw new Error("Section 'product-performance' requires options");
      }
      const { primaryBreakdown, secondaryBreakdown } = options as Record<string, unknown>;
      if (!isProductBreakdown(primaryBreakdown)) {
        throw new Error(`primaryBreakdown must be one of: ${PRODUCT_BREAKDOWNS.join(', ')}`);
      }
      if (!isSecondaryProductBreakdown(secondaryBreakdown)) {
        throw new Error(
          `secondaryBreakdown must be 'none' or one of: ${PRODUCT_BREAKDOWNS.join(', ')}`
        );
      }
      return { primaryBreakdown, secondaryBreakdown };
    },
    build: (ctx, options) => buildProductPerformanceSection(ctx, options),
    schedulable: true,
  },
  'control-chart': {
    dependsOn: [],
    validate: noOptions,
    build: (ctx) => buildControlChartSection(ctx),
    schedulable: true,
  },
  'stat-bullets': {
    dependsOn: ['account-summary', 'product-performance', 'control-chart'],
    validate: noOptions,
    build: (ctx, _options, built) => buildStatBulletsSection(ctx, undefined, built),
    schedulable: false,
  },
};
