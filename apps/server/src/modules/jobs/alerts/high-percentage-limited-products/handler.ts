// apps/server/src/modules/jobs/alerts/high-percentage-limited-products/handler.ts
import { Request, Response } from 'express';
import { BigQuery } from '@google-cloud/bigquery';
import { GoogleAdsApi } from 'google-ads-api';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { getGmcAccounts, getGmcCredentials, getShoppingEntries, ShoppingEntry } from './services/gmc';
import { toCount } from '../../../../services/merchant-api';
import {
  getRevenueFromAffectedProducts,
  getRevenueFromAffectedProductsPaginated,
} from './services/revenue';
import env from '../../../../config/env';
import { getSlackRouting } from '../../services/slack/routing';
import { alertRunLogger } from '../../services/alertRunLogger';

const DELAY_BETWEEN_CALLS_MS = 100;
// #test-channel — manual verification only. ALERT_FORCE_TEST_CHANNEL=1 sends every post here
// instead of the client's channel, so a local run never reaches a client.
const TEST_CHANNEL = 'C081R7ZJ00Z';
const ALERT_RULE_ID = 'high_percentage_limited_products';

const THRESHOLDS = {
  HIGH: 50, // >50% limited
  MEDIUM: 20, // 20–50% limited
  LOW: 5, // 5–20% limited
};

const REVENUE_THRESHOLDS = {
  HIGH: 10000,
  MEDIUM: 4000,
};

const SEVERITY_EMOJI = {
  HIGH: '🚨',
  MEDIUM: '⚠️',
  LOW: 'ℹ️',
};

const SEVERITY_ORDER: ('LOW' | 'MEDIUM' | 'HIGH')[] = ['LOW', 'MEDIUM', 'HIGH'];

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const formatRevenue = (amount: number): string =>
  '$' + amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function applyRevenueSeverityOverride(
  percentageSeverity: 'HIGH' | 'MEDIUM' | 'LOW',
  revenue: number | null,
): { finalSeverity: 'HIGH' | 'MEDIUM' | 'LOW'; elevatedByRevenue: boolean } {
  if (revenue === null) return { finalSeverity: percentageSeverity, elevatedByRevenue: false };

  let revenueSeverity: 'HIGH' | 'MEDIUM' | 'LOW';
  if (revenue >= REVENUE_THRESHOLDS.HIGH) revenueSeverity = 'HIGH';
  else if (revenue >= REVENUE_THRESHOLDS.MEDIUM) revenueSeverity = 'MEDIUM';
  else revenueSeverity = 'LOW';

  const order: Record<string, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };
  if ((order[revenueSeverity] ?? 2) < (order[percentageSeverity] ?? 2)) {
    return { finalSeverity: revenueSeverity, elevatedByRevenue: true };
  }
  return { finalSeverity: percentageSeverity, elevatedByRevenue: false };
}

interface ChannelStat {
  channel: 'online' | 'local';
  country: string;
  totalProducts: number;
  limitedCount: number;
  limitedPercent: number;
  severity: 'HIGH' | 'MEDIUM' | 'LOW' | null;
  topReasons: Array<{ description: string; count: number; percent: string }>;
}

interface LimitedProductsIssue {
  merchantId: string;
  clientName: string;
  websiteName: string;
  siteId: number;
  totalProducts: number;
  limitedCount: number;
  limitedPercent: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  elevatedByRevenue: boolean;
  revenueFromAffectedProducts: number | null;
  onlineStat: ChannelStat | null;
  localStat: ChannelStat | null;
}

function entryTotal(entry: ShoppingEntry): number {
  const stats = entry.status.stats ?? {};
  return (
    toCount(stats.activeCount) +
    toCount(stats.disapprovedCount) +
    toCount(stats.expiringCount) +
    toCount(stats.pendingCount)
  );
}

function computeChannelStat(entry: ShoppingEntry, thresholds: typeof THRESHOLDS): ChannelStat | null {
  const total = entryTotal(entry);

  if (total === 0) return null;

  const demotedIssues = (entry.status.itemLevelIssues ?? []).filter(
    (issue) => issue.severity === 'DEMOTED',
  );

  if (demotedIssues.length === 0) return null;

  const limitedCount = Math.max(...demotedIssues.map((i) => toCount(i.productCount)));

  const limitedPercent = (limitedCount / total) * 100;

  let severity: 'HIGH' | 'MEDIUM' | 'LOW' | null = null;
  if (limitedPercent > thresholds.HIGH) severity = 'HIGH';
  else if (limitedPercent > thresholds.MEDIUM) severity = 'MEDIUM';
  else if (limitedPercent > thresholds.LOW) severity = 'LOW';

  const reasons = demotedIssues
    .map((issue) => ({
      description: issue.description || issue.code || 'Unknown issue',
      count: toCount(issue.productCount),
      percent: ((toCount(issue.productCount) / total) * 100).toFixed(1),
    }))
    .sort((a, b) => b.count - a.count);

  let topReasons = reasons.slice(0, 3);
  if (reasons[3] && parseFloat(reasons[3].percent) >= 5) topReasons = reasons.slice(0, 4);
  if (reasons[4] && parseFloat(reasons[4].percent) >= 5) topReasons = reasons.slice(0, 5);

  return {
    channel: entry.channel,
    country: entry.status.country || 'US',
    totalProducts: total,
    limitedCount,
    limitedPercent,
    severity,
    topReasons,
  };
}

function buildAlertMessageText(issue: LimitedProductsIssue, slackTags: string): string {
  const emoji = SEVERITY_EMOJI[issue.severity];

  const channelLines: string[] = [];
  if (issue.onlineStat) {
    channelLines.push(
      `*Online (${issue.onlineStat.country}):* ${issue.onlineStat.limitedCount.toLocaleString()} / ${issue.onlineStat.totalProducts.toLocaleString()} limited (${issue.onlineStat.limitedPercent.toFixed(1)}%)`,
    );
  }
  if (issue.localStat) {
    channelLines.push(
      `*Local (${issue.localStat.country}):* ${issue.localStat.limitedCount.toLocaleString()} / ${issue.localStat.totalProducts.toLocaleString()} limited (${issue.localStat.limitedPercent.toFixed(1)}%)`,
    );
  }
  const channelBreakdown = channelLines.join('\n');

  const revenueLine =
    issue.revenueFromAffectedProducts !== null
      ? `*Revenue from affected products (last 30 days):* ${formatRevenue(issue.revenueFromAffectedProducts)}\n` +
        (issue.elevatedByRevenue ? `⚠️ Severity elevated due to high revenue exposure\n` : '') +
        `\n`
      : '';

  const onlineReasonLines = (issue.onlineStat?.topReasons || []).map(
    (r) =>
      `- ${r.description} (Online - ${issue.onlineStat!.country}): ${r.count.toLocaleString()} products (${r.percent}%)`,
  );
  const localReasonLines = (issue.localStat?.topReasons || []).map(
    (r) =>
      `- ${r.description} (Local - ${issue.localStat!.country}): ${r.count.toLocaleString()} products (${r.percent}%)`,
  );
  const reasonsText = [...onlineReasonLines, ...localReasonLines].slice(0, 5).join('\n');

  const actionLine =
    issue.revenueFromAffectedProducts !== null
      ? issue.severity === 'HIGH'
        ? `> ${formatRevenue(issue.revenueFromAffectedProducts)} in revenue at stake — address these limitations immediately.`
        : issue.severity === 'LOW'
          ? `> ${formatRevenue(issue.revenueFromAffectedProducts)} in revenue at stake — monitor and address when capacity allows.`
          : `> ${formatRevenue(issue.revenueFromAffectedProducts)} in revenue at stake — review and fix the top limitation reasons.`
      : `> Review limited products in Google Merchant Center Diagnostics and address the top limitation reasons.`;

  return (
    `${emoji} *High Percentage of Limited Products — ${issue.clientName}*\n` +
    (slackTags ? `${slackTags}\n\n` : '\n') +
    `*Website:* ${issue.websiteName}\n` +
    `*Merchant ID:* ${issue.merchantId}\n\n` +
    channelBreakdown +
    `\n\n` +
    revenueLine +
    `*Top Limitation Reasons:*\n${reasonsText}\n\n` +
    actionLine
  );
}

export const alertHighPercentageLimitedProductsHandler = async (_req: Request, res: Response) => {
  console.log(
    `[${new Date().toISOString()}] Starting High Percentage Limited Products (GMC) check...`,
  );
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/alert-high-percentage-limited-products',
    'live',
  );

  try {
    const credentials = getGmcCredentials();
    const slackClient = getSlackClient();

    const bqClient = new BigQuery({ projectId: 'feed-storage', credentials });
    const adsClient = new GoogleAdsApi({
      client_id: env.GOOGLE_ADS_CLIENT_ID,
      client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
      developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN,
    });

    const accounts = await getGmcAccounts();
    console.log(`[Limited Products] Found ${accounts.length} active GMC accounts`);

    const issues: LimitedProductsIssue[] = [];
    const errors: Array<{ merchantId: string; error: string }> = [];
    let checkedCount = 0;

    for (const account of accounts) {
      const { merchant_id, client_name, website_name } = account;
      await sleep(DELAY_BETWEEN_CALLS_MS);

      try {
        const allEntries = await getShoppingEntries(merchant_id);

        checkedCount++;

        if (!allEntries.length) continue;

        const onlineEntries = allEntries.filter((e) => e.channel === 'online');
        const localEntries = allEntries.filter((e) => e.channel === 'local');

        const getMainEntry = (entries: ShoppingEntry[]): ShoppingEntry =>
          entries.reduce(
            (largest, entry) => (entryTotal(entry) > entryTotal(largest) ? entry : largest),
            entries[0]!,
          );

        const onlineStat =
          onlineEntries.length > 0
            ? computeChannelStat(getMainEntry(onlineEntries), THRESHOLDS)
            : null;

        const localStat =
          localEntries.length > 0
            ? computeChannelStat(getMainEntry(localEntries), THRESHOLDS)
            : null;

        // Online severity drives base; local can escalate by at most one tier, never to CRITICAL
        let overallSeverity: 'HIGH' | 'MEDIUM' | 'LOW' | null = onlineStat?.severity ?? null;

        if (localStat?.severity && localStat.limitedPercent >= 20) {
          const currentIndex = overallSeverity ? SEVERITY_ORDER.indexOf(overallSeverity) : -1;
          const escalatedIndex = Math.min(currentIndex + 1, SEVERITY_ORDER.length - 1);
          const escalated = SEVERITY_ORDER[escalatedIndex]!;
          if (
            SEVERITY_ORDER.indexOf(escalated) >
            (overallSeverity ? SEVERITY_ORDER.indexOf(overallSeverity) : -1)
          ) {
            overallSeverity = escalated;
          }
        }

        // Skip if no meaningful signal
        if (!overallSeverity && (!localStat || localStat.limitedPercent < 20)) continue;
        if (!overallSeverity) continue;

        // Revenue enrichment — online channel only
        let revenueFromAffectedProducts: number | null = null;
        if (onlineStat && account.bq_dataset && account.google_account_id) {
          try {
            revenueFromAffectedProducts = await getRevenueFromAffectedProducts(
              merchant_id,
              String(account.google_account_id),
              bqClient,
              adsClient,
            );
          } catch (enrichErr: any) {
            console.error(
              `[Limited Products] Enrichment failed for ${merchant_id}:`,
              enrichErr.message,
            );
          }
        } else if (onlineStat && !account.bq_dataset && account.google_account_id) {
          try {
            revenueFromAffectedProducts = await getRevenueFromAffectedProductsPaginated(
              merchant_id,
              String(account.google_account_id),
              adsClient,
            );
          } catch (enrichErr: any) {
            console.error(
              `[Limited Products] Paginated enrichment failed for ${merchant_id}:`,
              enrichErr.message,
            );
          }
        }

        const { finalSeverity, elevatedByRevenue } = applyRevenueSeverityOverride(
          overallSeverity,
          revenueFromAffectedProducts,
        );

        const primaryStat = onlineStat ?? localStat!;

        issues.push({
          merchantId: merchant_id,
          clientName: client_name,
          websiteName: website_name,
          siteId: account.site_id,
          totalProducts: primaryStat.totalProducts,
          limitedCount: primaryStat.limitedCount,
          limitedPercent: primaryStat.limitedPercent.toFixed(1),
          severity: finalSeverity,
          elevatedByRevenue,
          revenueFromAffectedProducts,
          onlineStat,
          localStat,
        });

        const elevationNote = elevatedByRevenue ? ' (elevated by revenue)' : '';
        console.log(
          `[Limited Products] ${website_name} (${merchant_id}): ${primaryStat.limitedCount} limited / ${primaryStat.totalProducts} total (${primaryStat.limitedPercent.toFixed(1)}%) — ${finalSeverity}${elevationNote}`,
        );
      } catch (err: any) {
        console.error(`[Limited Products] Error fetching ${merchant_id}:`, err.message);
        errors.push({ merchantId: merchant_id, error: err.message || 'Unknown error' });
      }
    }

    // Dev-mode confirmation post — always fires in non-production
    if (env.NODE_ENV !== 'production') {
      const devHigh = issues.filter((i) => i.severity === 'HIGH').length;
      const devMedium = issues.filter((i) => i.severity === 'MEDIUM').length;
      const devLow = issues.filter((i) => i.severity === 'LOW').length;

      const firstAccount = accounts[0];
      const devRouting = firstAccount
        ? await getSlackRouting(firstAccount.site_id, undefined, 'product_data_analyst')
        : null;

      // getSlackRouting only blanks tags under ALERT_FORCE_TEST_CHANNEL, it still returns the
      // client's channel — so this confirmation has to pick the test channel itself.
      const devChannel =
        process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL : devRouting?.slackChannelId;

      if (devChannel) {
        await slackClient.chat.postMessage({
          channel: devChannel,
          text: `🔍 High Percentage of Limited Products Check — GMC (Dev Run): ${checkedCount} accounts checked — ${issues.length} accounts flagged (HIGH: ${devHigh}, MEDIUM: ${devMedium}, LOW: ${devLow})`,
          blocks: [
            {
              type: 'header',
              text: {
                type: 'plain_text',
                text: '🔍 High Percentage of Limited Products Check — GMC (Dev Run)',
                emoji: true,
              },
            },
            {
              type: 'section',
              text: {
                type: 'mrkdwn',
                text:
                  `*Timestamp:* ${new Date().toISOString()}\n` +
                  `*Result:* ${checkedCount} accounts checked — ${issues.length} accounts with high limited product percentage (HIGH: ${devHigh}, MEDIUM: ${devMedium}, LOW: ${devLow})`,
              },
            },
          ],
        });
      } else {
        console.warn(
          '[Limited Products] Dev run: no Slack channel configured for first account, skipping dev message',
        );
      }
    }

    // Post nothing further if no issues found
    if (issues.length === 0) {
      console.log(
        '[Limited Products] No high limited product percentages found across all accounts',
      );
      const body = {
        success: true,
        message: 'No high limited product percentages found',
        checkedAccounts: checkedCount,
        errors: errors.length > 0 ? errors : undefined,
        timestamp: new Date().toISOString(),
      };
      await alertRunLogger.complete(runId, logStart, {
        success: true,
        summary: body,
        accountsChecked: checkedCount,
        issuesFound: 0,
        errorsCount: errors.length,
      });
      return res.status(200).json(body);
    }

    // Sort: HIGH first, then MEDIUM, then LOW; within tier by limitedPercent desc
    issues.sort((a, b) => {
      const tierOrder: Record<string, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };
      return (
        (tierOrder[a.severity] ?? 3) - (tierOrder[b.severity] ?? 3) ||
        parseFloat(b.limitedPercent) - parseFloat(a.limitedPercent)
      );
    });

    for (const [idx, issue] of issues.entries()) {
      if (idx > 0) await sleep(DELAY_BETWEEN_CALLS_MS);

      const entityId = `merchant_${issue.merchantId}`;
      const entityName = issue.websiteName;

      const { shouldPost } = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);
      if (!shouldPost) continue;

      const { slackChannelId: routedChannel, slackTags } = await getSlackRouting(
        issue.siteId,
        undefined,
        'product_data_analyst',
      );
      // A local run must never reach a client: the flag redirects delivery to #test-channel.
      // getSlackRouting itself only blanks the tags, it still returns the client's channel.
      const slackChannelId =
        process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL : routedChannel;

      if (!slackChannelId) {
        console.warn(
          `[Limited Products] No Slack channel configured for ${issue.websiteName} (site_id=${issue.siteId}), skipping`,
        );
        continue;
      }

      const messageText = buildAlertMessageText(issue, slackTags);

      const postResult = await slackClient.chat.postMessage({
        channel: slackChannelId,
        text: `High Percentage of Limited Products — ${issue.clientName} (${issue.websiteName}): ${issue.limitedPercent}% limited (${issue.severity})`,
        blocks: [
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text: messageText,
            },
          },
        ],
      });

      if (postResult.ok && postResult.ts) {
        await muteService.upsertAlertRecord(
          ALERT_RULE_ID,
          entityId,
          entityName,
          slackChannelId,
          postResult.ts,
        );
      }

      console.log(
        `✅ Limited Products: Alert sent for ${issue.websiteName} (${issue.merchantId}) — ${issue.severity}`,
      );
    }

    console.log(`✅ Limited Products: Alerts sent — ${issues.length} accounts flagged`);

    const body = {
      success: true,
      message: `High limited product percentage alerts sent for ${issues.length} account(s)`,
      checkedAccounts: checkedCount,
      accountsFlagged: issues.length,
      breakdown: issues.map((i) => ({
        merchantId: i.merchantId,
        websiteName: i.websiteName,
        severity: i.severity,
        limitedCount: i.limitedCount,
        limitedPercent: parseFloat(i.limitedPercent),
        revenueFromAffectedProducts: i.revenueFromAffectedProducts,
      })),
      errors: errors.length > 0 ? errors : undefined,
      timestamp: new Date().toISOString(),
    };
    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary: body,
      accountsChecked: checkedCount,
      issuesFound: issues.length,
      errorsCount: errors.length,
    });
    return res.status(200).json(body);
  } catch (error: any) {
    console.error('❌ High Percentage Limited Products job failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'High percentage limited products job failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'High percentage limited products job failed',
      timestamp: new Date().toISOString(),
    });
  }
};
