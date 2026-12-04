// apps/server/src/modules/checks/checks/feed-quality/product-type-delimiters/check.ts
//
// First Feed Quality Check rule ported to the checks platform: product types that start or end
// with ">" (rule 'product-type-delimiters', ProductTypeChecker.ts) — an empty tier, e.g.
// "> Other > Dell". Google doesn't flag it, but product type drives Shopping campaign structure,
// so broken tiers put products in the wrong product groups. Runs daily on every active client's
// Merchant Center accounts; one issue per account while any product is affected.
//
// Why this rule and not GTIN length: the BigQuery export stores every GTIN zero-padded to 14
// digits, so a length rule can never fire on it. Rules on text fields the export keeps as
// submitted (title, product_type, brand) port as-is.

import type { IssueCheckDefinition } from '@argos/types';
import { createFeedQualityCheck } from '../create-check';

// PLACEHOLDER values — replace with the ones on this check's Confluence page. Changing checkKey
// or grain later changes every fingerprint: open issues close and reopen under the new key.
export const FEED_PRODUCT_TYPE_DELIMITERS: IssueCheckDefinition = {
  checkKey: 'product_data.feed_product_type_delimiters',
  module: 'product_data',
  area: 'feed_quality',
  issueClass: 'data_gap',
  grain: 'merchant_account',
  sourceSystem: 'google_merchant_center',
  primaryMeasureKey: 'affected_products',
  blocksTrust: false,
  blocksReports: [],
  staleAfterDays: 3,
  nextStep:
    'Fix where product_type is built (feed source or transformer) so an empty tier is dropped instead of leaving a leading or trailing ">".',
};

/** Groups values by where the empty tier is and the first real tier, e.g. 'starts with ">" · then "Other"'. */
function delimiterPattern(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const starts = trimmed.startsWith('>');
  const ends = trimmed.endsWith('>');
  const where = starts && ends ? 'starts and ends with ">"' : starts ? 'starts with ">"' : ends ? 'ends with ">"' : null;
  if (!where) return null;
  const firstTier = trimmed.split('>').map((t) => t.trim()).find(Boolean);
  return firstTier ? `${where} · first tier "${firstTier}"` : where;
}

export const feedProductTypeDelimitersCheck = createFeedQualityCheck({
  id: 'feed_product_type_delimiters',
  name: 'Feed: Product Type With Empty Tier',
  description:
    'Flags Merchant Center accounts whose products have a product type starting or ending with ">" — an empty tier (Feed Quality Check rule "product-type-delimiters").',
  issue: FEED_PRODUCT_TYPE_DELIMITERS,
  ruleId: 'product-type-delimiters',
  columns: ['product_type'],
  problemLabel: 'a product type with an empty tier',
  severityAt: { medium: 5, high: 20 },
  patternOf: delimiterPattern,
  defaultSchedule: { frequency: 'daily', time: '19:00', weekdays: null },
  slackTagRole: 'product_data_analyst',
});
