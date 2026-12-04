// apps/server/src/modules/jobs/alerts/empty-product-grouping/handler.ts
//
// Product Groupings With No Eligible Products (ALT-029, paid_search.empty_product_grouping).
// Started from alerts/template/handler.ts. Writes Argos V2 issues through the Issue Writer, one
// run per Google Ads account. No Slack output.
// Spec: https://statbid.atlassian.net/wiki/spaces/sb/pages/927367170
// Guide: https://statbid.atlassian.net/wiki/spaces/sb/pages/946012234
import { Request, Response } from 'express';
import type { IssueRunSummary } from '@argos/types';
import { issueWriter } from '../../services/issues';
import { alertRunLogger } from '../../services/alertRunLogger';
// Detection now lives with the checks-platform check; this legacy cron handler reuses it until
// the legacy alerts are deleted.
import { EMPTY_PRODUCT_GROUPING } from '../../../checks/checks/empty-product-grouping/definition';
import { getActiveAccounts, parseShard, shardAccounts } from '../../../checks/checks/empty-product-grouping/services/accounts';
import { EpgGoogleAds } from '../../../checks/checks/empty-product-grouping/services/google-ads';
import { checkAccount } from '../../../checks/checks/empty-product-grouping/services/check-account';

const ALERT_RULE_ID = 'empty_product_grouping';
const LOG = '[EmptyProductGrouping]';

export const emptyProductGroupingHandler = async (req: Request, res: Response) => {
  const slice = parseShard(req.query as Record<string, unknown>);
  if (!slice) return res.status(400).json({ success: false, error: 'shard must be 0 ≤ shard < of' });
  const label = slice.of === 1 ? '' : ` shard ${slice.shard + 1}/${slice.of}`;
  console.log(`${LOG} Starting run${label}`);
  const { runId, startTime } = await alertRunLogger.start(
    ALERT_RULE_ID,
    slice.of === 1 ? '/empty-product-grouping' : `/empty-product-grouping?shard=${slice.shard}&of=${slice.of}`,
    'live',
  );

  try {
    const accounts = shardAccounts(await getActiveAccounts(), slice.shard, slice.of);
    const ads = new EpgGoogleAds();
    const now = new Date();
    const asof = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

    const summaries: (IssueRunSummary & { customerId: string })[] = [];
    const writerErrors: { customerId: string; error: string }[] = [];

    for (const account of accounts) {
      try {
        const summary = await issueWriter.run(
          EMPTY_PRODUCT_GROUPING,
          { clientId: account.clientId, websiteId: account.siteId, accountRef: account.customerId },
          () => checkAccount(ads, account.customerId, asof, account),
        );
        summaries.push({ customerId: account.customerId, ...summary });
        console.log(`${LOG} ${account.customerId}: ${summary.status}, ${summary.issuesFound} issues, ${summary.closed} closed`);
      } catch (err: any) {
        writerErrors.push({ customerId: account.customerId, error: err?.message || String(err) });
        console.error(`${LOG} ${account.customerId}: writer failed`, err);
      }
    }

    const failedRuns = summaries.filter((s) => s.status === 'failed').length;
    const errorsCount = failedRuns + writerErrors.length;
    const body = {
      success: accounts.length === 0 || errorsCount < accounts.length,
      message: `Checked ${accounts.length} account runs${label}`,
      accounts: accounts.length,
      issuesFound: summaries.reduce((n, s) => n + s.issuesFound, 0),
      closed: summaries.reduce((n, s) => n + s.closed, 0),
      byStatus: summaries.reduce<Record<string, number>>((acc, s) => ({ ...acc, [s.status]: (acc[s.status] ?? 0) + 1 }), {}),
      writerErrors,
      timestamp: new Date().toISOString(),
    };

    await alertRunLogger.complete(runId, startTime, {
      success: body.success,
      summary: body,
      accountsChecked: accounts.length,
      issuesFound: body.issuesFound,
      errorsCount,
      errorMessage: body.success ? undefined : 'Every account failed',
    });
    console.log(`${LOG} Done:`, body.byStatus);
    return res.status(200).json(body);
  } catch (error: any) {
    console.error(`${LOG} Run failed:`, error);
    await alertRunLogger.complete(runId, startTime, {
      success: false,
      errorMessage: error?.message || 'Empty product grouping check failed',
      errorsCount: 1,
    });
    return res.status(500).json({ success: false, error: error?.message, timestamp: new Date().toISOString() });
  }
};
