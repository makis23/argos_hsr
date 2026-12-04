// apps/server/src/modules/sem/pivot-tables/services/CombinedProductCampaignService.ts
import { CombinedReportRequest, CombinedReportResponse, AccountRowsFetcher } from '@argos/types';
import { SharedGoogleAdsService } from '../../../shared/data/GoogleAdsService';
import { buildReport } from './reconciliation';
import { log } from '../../../../utils/log';

// The fetcher is injected, never imported here at runtime. productAttributeQuery reaches
// config/env, which calls process.exit(1) at import time, and this file is unit tested. The
// `import type` above erases at compile time and pulls nothing in. The real implementation is
// wired in the route, which is where the app is composed.


export class CombinedProductCampaignService {
  /**
   * Fan out across every Google account in scope, concatenate the raw rows, then reconcile
   * once over the whole set. Reconciling per account and summing afterwards would break the
   * ambiguity classification, because a campaign's match class depends on the full set of
   * attribute values present.
   */
  public async getReport(
    request: CombinedReportRequest,
    fetcher: AccountRowsFetcher,
  ): Promise<CombinedReportResponse> {
    const { clientId, websiteId, startDate, endDate, attribute } = request;

    const accounts = await SharedGoogleAdsService.getInstance().getGoogleAdsAccounts(
      websiteId,
      clientId,
    );

    log.info('CombinedReport', `${accounts.length} account(s) in scope for client ${clientId}, website ${websiteId}`);

    const perAccount = await Promise.all(
      accounts.map((account: any) =>
        fetcher(String(account.googleAccountId), attribute, startDate, endDate),
      ),
    );

    const productRows = perAccount.flatMap((a) => a.productRows);
    const campaignRows = perAccount.flatMap((a) => a.campaignRows);

    // An account whose query failed contributed no rows, which reconciles perfectly and is
    // perfectly wrong. Count it so the page can say the figures are incomplete.
    const failedAccounts = perAccount.filter(
      (a) => a.productQueryFailed || a.campaignQueryFailed,
    ).length;
    if (failedAccounts > 0) {
      log.warn('CombinedReport', `${failedAccounts} of ${accounts.length} account(s) failed to return data; totals will not reconcile`);
    }

    const report = buildReport(productRows, campaignRows, attribute, startDate, endDate);

    return {
      ...report,
      accountsQueried: accounts.length,
      failedAccounts,
    };
  }
}

export const combinedProductCampaignService = new CombinedProductCampaignService();
