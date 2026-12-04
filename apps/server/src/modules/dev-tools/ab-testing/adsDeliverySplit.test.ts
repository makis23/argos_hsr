// apps/server/src/modules/dev-tools/ab-testing/adsDeliverySplit.test.ts
import { describe, expect, it } from 'vitest';
import { normalizeAdsDeliverySplit } from './adsDeliverySplit';

describe('normalizeAdsDeliverySplit', () => {
  it('maps All Ads keys', () => {
    expect(normalizeAdsDeliverySplit(undefined)).toBe('all');
    expect(normalizeAdsDeliverySplit(null)).toBe('all');
    expect(normalizeAdsDeliverySplit('')).toBe('all');
    expect(normalizeAdsDeliverySplit('all')).toBe('all');
    expect(normalizeAdsDeliverySplit('sitewide')).toBe('all');
    expect(normalizeAdsDeliverySplit('whole_account')).toBe('all');
  });

  it('maps product-data keys (incl. legacy Shopping/PMax campaign types)', () => {
    expect(normalizeAdsDeliverySplit('product')).toBe('product');
    expect(normalizeAdsDeliverySplit('shopping')).toBe('product');
    expect(normalizeAdsDeliverySplit('performance_max')).toBe('product');
  });

  it('maps search-text keys (incl. legacy Search campaign type)', () => {
    expect(normalizeAdsDeliverySplit('non_product_search')).toBe('non_product_search');
    expect(normalizeAdsDeliverySplit('search')).toBe('non_product_search');
  });

  it('ignores GA4 channel keys (treat as All Ads)', () => {
    expect(normalizeAdsDeliverySplit('paid_search')).toBe('all');
    expect(normalizeAdsDeliverySplit('cross_network')).toBe('all');
    expect(normalizeAdsDeliverySplit('organic_shopping')).toBe('all');
  });
});
