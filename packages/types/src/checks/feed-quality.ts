// packages/types/src/checks/feed-quality.ts
//
// Types for feed quality checks: Feed Quality Check rules (sem/feed-quality-check/checkers)
// run on every Merchant Center account's products from the BigQuery export, one issue per
// account per rule.

import type { IssueCheckDefinition, IssueSeverity } from '../jobs/issues';
import type { CheckSchedule, CheckSlackTagRole, CheckTarget } from './index';

export interface FeedQualityTarget extends CheckTarget {
  merchantId: string;
}

/** Everything that differs between two feed quality checks. */
export interface FeedQualityCheckConfig {
  /** check_definitions.id, snake_case. Never change it. */
  id: string;
  name: string;
  description: string;
  issue: IssueCheckDefinition;
  /** Key in the Feed Quality Check checkerMap. */
  ruleId: string;
  /** BigQuery export columns the rule reads, besides product_id / offer_id / title / link. */
  columns: FeedQualityColumn[];
  /** Human name for the problem, used in titles: "products with a product type with an empty tier". */
  problemLabel: string;
  /** Affected share of the catalog (%) at which severity becomes medium / high. */
  severityAt: { medium: number; high: number };
  /** Groups affected values into patterns worth seeing (e.g. where an empty tier is); null to skip. */
  patternOf: ((value: string) => string | null) | null;
  defaultSchedule: CheckSchedule;
  slackTagRole: CheckSlackTagRole;
}

/** FeedItem fields the export can fill. */
export type FeedQualityColumn =
  | 'description' | 'image_link' | 'price' | 'availability' | 'brand' | 'condition' | 'mpn'
  | 'gtin' | 'google_product_category' | 'product_type' | 'color' | 'gender' | 'age_group';

export interface FeedQualitySample {
  productId: string;
  offerId: string;
  title: string | null;
  link: string | null;
  errorType: string;
  details: string;
  value: string;
}

/** Stored as the issue payload; the Slack message is rebuilt from it. */
export interface FeedQualityPayload {
  ruleId: string;
  merchantId: string;
  websiteName: string;
  clientName: string;
  /** 'YYYY-MM-DD' of the BigQuery snapshot checked. */
  snapshotDate: string;
  totalProducts: number;
  affectedProducts: number;
  affectedField: string | null;
  errorTypes: Array<{ errorType: string; products: number }>;
  /** Affected values grouped by pattern, most common first. */
  patterns: Array<{ pattern: string; products: number }>;
  /** Up to 50 affected products, sorted by offer id. */
  samples: FeedQualitySample[];
  severityBasis: { affectedPct: number; mediumAt: number; highAt: number; severity: IssueSeverity };
}
