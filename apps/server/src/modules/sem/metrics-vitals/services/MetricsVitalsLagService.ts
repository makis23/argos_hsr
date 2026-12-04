// apps/server/src/modules/sem/metrics-vitals/services/MetricsVitalsLagService.ts
import { SharedLagService } from '../../../shared/data/LagService';
import { log } from '../../../../utils/log';

/**
 * Applies conversion lag adjustments to campaign-level rows for Metrics & Vitals.
 *
 * Must run BEFORE the rows are aggregated by date: aggregation discards `accountId`
 * and `adType`, which are exactly the fields the lag lookup needs in order to pick
 * the right account's lag curve and to tell shopping campaigns from search.
 *
 * The row-level math is delegated to SharedLagService so this report stays in
 * agreement with the SEM Summary lag toggle rather than drifting from it.
 */
export class MetricsVitalsLagService {
  /**
   * Gross up conversions and conversion value on campaign rows.
   * Returns the rows untouched when there is nothing to adjust.
   */
  public static async applyLag(
    rows: any[],
    platform: 'google' | 'microsoft'
  ): Promise<any[]> {
    if (!rows || rows.length === 0) {
      return rows;
    }

    const accountIds = [
      ...new Set(
        rows
          .map(row => row.accountId)
          .filter((id): id is string | number => id != null)
          .map(id => String(id))
      )
    ];

    if (accountIds.length === 0) {
      log.warn('MetricsVitals', 'Lag requested but no account IDs on campaign rows — skipping adjustment');
      return rows;
    }

    const lagService = SharedLagService.getInstance();
    const lagMap =
      platform === 'google'
        ? await lagService.getGoogleLagAdjustments(accountIds)
        : await lagService.getMicrosoftLagAdjustments(accountIds);

    if (Object.keys(lagMap).length === 0) {
      log.warn('MetricsVitals', `No ${platform} lag data found for accounts ${accountIds.join(', ')} — returning unadjusted rows`);
      return rows;
    }

    // 'accountId' / 'adType' / 'date' are the field names on the campaign rows
    // produced by the shared Google and Microsoft Ads services.
    return lagService.applyLagAdjustments(rows, lagMap, 'accountId', 'adType', 'date');
  }
}
