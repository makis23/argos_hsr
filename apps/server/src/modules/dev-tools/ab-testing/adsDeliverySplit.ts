// apps/server/src/modules/dev-tools/ab-testing/adsDeliverySplit.ts
//
// Pure mapper: TestDraft.channelFilter → Ads delivery split (Andrew 2026-08-26).
// Kept free of env/DB imports so unit tests can load it without bootstrapping the server.


/**
 * Map TestDraft.channelFilter → Ads delivery split (not GA4 channels, not campaign type).
 * Legacy Search/Shopping/PMax campaign-type keys map to the closest delivery split.
 */
import type { AdsDeliverySplit } from '@argos/types';

export function normalizeAdsDeliverySplit(filter?: string | null): AdsDeliverySplit {
  const key = (filter || 'all').toLowerCase();
  if (key === 'product' || key === 'shopping' || key === 'performance_max') return 'product';
  if (key === 'non_product_search' || key === 'search') return 'non_product_search';
  // all / sitewide / whole_account / unknown GA4 keys → All Ads
  return 'all';
}
