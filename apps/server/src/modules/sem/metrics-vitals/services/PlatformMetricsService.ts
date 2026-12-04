// apps/server/src/modules/sem/metrics-vitals/services/PlatformMetricsService.ts
import { GoogleAdsMetricsService } from './GoogleAdsMetricsService';
import { MicrosoftAdsMetricsService } from './MicrosoftAdsMetricsService';

/**
 * Factory for creating the appropriate metrics service based on platform
 */
export class MetricsServiceFactory {
  private static googleAdsService: GoogleAdsMetricsService;
  private static microsoftAdsService: MicrosoftAdsMetricsService;

  /**
   * Get the appropriate metrics service for the given platform
   * @param platform The platform to get the metrics service for
   * @returns The metrics service for the given platform
   */
  public static getService(platform: 'google' | 'microsoft'): GoogleAdsMetricsService | MicrosoftAdsMetricsService {
    if (platform === 'microsoft') {
      if (!this.microsoftAdsService) {
        this.microsoftAdsService = new MicrosoftAdsMetricsService();
      }
      return this.microsoftAdsService;
    } else {
      // Default to Google Ads
      if (!this.googleAdsService) {
        this.googleAdsService = new GoogleAdsMetricsService();
      }
      return this.googleAdsService;
    }
  }
}