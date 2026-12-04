// apps/server/src/modules/clients/portfolio-performance-over-time/service.ts
import { PortfolioOverTimeFilters, PortfolioOverTimeResponse } from '@argos/types';
import { googleAdsOverTimeService } from './services/GoogleAdsOverTimeService';

export { parseFilters } from './parseFilters';

/**
 * Thin orchestration layer. Today there is only a Google Ads source; this is the
 * seam where a GA4 source slots in behind the same response shape.
 */
class PortfolioOverTimeService {
  async getOverTimeData(
    filters: PortfolioOverTimeFilters
  ): Promise<PortfolioOverTimeResponse> {
    return googleAdsOverTimeService.getOverTimeData(filters);
  }
}

export const portfolioOverTimeService = new PortfolioOverTimeService();
