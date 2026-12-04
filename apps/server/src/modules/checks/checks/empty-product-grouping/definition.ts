// apps/server/src/modules/checks/checks/empty-product-grouping/definition.ts
// Check definition, copied from the check page's Check definition table.
// Spec: https://statbid.atlassian.net/wiki/spaces/sb/pages/927367170
import type { IssueCheckDefinition } from '@argos/types';

export const EMPTY_PRODUCT_GROUPING: IssueCheckDefinition = {
  checkKey: 'paid_search.empty_product_grouping',
  module: 'paid_search',
  area: 'structure_hygiene',
  issueClass: 'absence',
  grain: 'listing_group',
  sourceSystem: 'google_ads',
  primaryMeasureKey: 'conversions_30d',
  blocksTrust: false,
  blocksReports: [],
  staleAfterDays: 3,
  nextStep: "Correct the grouping's dimension value, or fix the ineligible products in Merchant Center.",
};
