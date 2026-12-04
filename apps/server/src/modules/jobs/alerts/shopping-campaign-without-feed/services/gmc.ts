// apps/server/src/modules/jobs/alerts/shopping-campaign-without-feed/services/gmc.ts
import { listAggregateProductStatuses, toCount } from '../../../../../services/merchant-api';

export interface FeedCheckResult {
  merchantId: number;
  totalApprovedProducts: number;
  hasShoppingDestination: boolean;
}

// v2.1's "Shopping" destination covered both the online and the local channel;
// in v1 those are two reporting contexts.
const SHOPPING_CONTEXTS = new Set(['SHOPPING_ADS', 'LOCAL_INVENTORY_ADS']);

class GmcService {
  async checkFeedStatus(merchantId: number): Promise<FeedCheckResult> {
    const statuses = await listAggregateProductStatuses(merchantId);

    const shoppingEntries = statuses.filter(s => SHOPPING_CONTEXTS.has(s.reportingContext));

    if (shoppingEntries.length === 0) {
      return {
        merchantId,
        totalApprovedProducts: 0,
        hasShoppingDestination: false,
      };
    }

    const totalActive = shoppingEntries.reduce(
      (sum, entry) => sum + toCount(entry.stats?.activeCount),
      0
    );

    return {
      merchantId,
      totalApprovedProducts: totalActive,
      hasShoppingDestination: true,
    };
  }
}

export const gmcService = new GmcService();
