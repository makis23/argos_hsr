// apps/server/src/modules/jobs/alerts/merchant-center-product-disapprovals/handler.ts
import { Request, Response } from 'express';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { alertRunLogger } from '../../services/alertRunLogger';
import {
  gmcService,
  applyRevenueSeverityOverride,
  CountryStat,
  ProductDisapprovalIssue,
  HIGH_PRIORITY_POLICY_CODES,
} from './services/google-merchant-center';
import { getSlackRouting } from '../../services/slack/routing';

// #test-channel — manual verification only. ALERT_FORCE_TEST_CHANNEL=1 sends every post here
// instead of the client's channel, so a local run never reaches a client.
const TEST_CHANNEL = 'C081R7ZJ00Z';
const ALERT_RULE_ID = 'merchant_center_product_disapprovals';
const DELAY_BETWEEN_CALLS_MS = 100;

const SEVERITY_EMOJI: Record<string, string> = {
  CRITICAL: '🚨',
  HIGH: '⚠️',
  MEDIUM: '⚠️',
  LOW: 'ℹ️',
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const formatRevenue = (amount: number): string =>
  '$' + amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function getActionCopy(
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW',
  revenue: number | null,
): string {
  const revenueStr =
    revenue !== null && revenue > 0
      ? `$${revenue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} in revenue at stake — `
      : '';

  switch (severity) {
    case 'CRITICAL':
      return revenueStr
        ? `> ${revenueStr}address the top disapproval issues immediately to restore Shopping coverage.`
        : `> Significant disapprovals detected — address the top issues immediately to restore Shopping coverage.`;
    case 'HIGH':
      return revenueStr
        ? `> ${revenueStr}resolve the top disapproval issues to recover Shopping coverage.`
        : `> Elevated disapprovals detected — resolve the top issues to recover Shopping coverage.`;
    case 'MEDIUM':
      return revenueStr
        ? `> ${revenueStr}review and fix the top disapproval issues to improve Shopping coverage.`
        : `> Review and fix the top disapproval issues to improve Shopping coverage.`;
    case 'LOW':
    default:
      return `> Review the flagged disapprovals in GMC Diagnostics and fix where possible.`;
  }
}

interface GmcAccount {
  merchant_id: string;
  client_name: string;
  website_name: string;
  site_id: string;
  bq_dataset: string | null;
  google_account_id: string | null;
}

async function getGmcAccounts(): Promise<GmcAccount[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(`
    SELECT
      g.merchant_id,
      c.name AS client_name,
      w.name AS website_name,
      w.id AS site_id,
      w.bq_dataset,
      ga.id AS google_account_id
    FROM gmc_accounts g
    JOIN websites w ON g.site_id = w.id
    JOIN clients c ON w.client_id = c.id
    JOIN google_accounts ga ON ga.site_id = w.id
    WHERE g.merchant_id IS NOT NULL
      AND c.status = 'active'
      AND ga.start_date IS NOT NULL
      AND ga.end_date IS NULL
  `);

  return rows.map((row) => ({
    merchant_id: row.merchant_id.toString(),
    client_name: row.client_name,
    website_name: row.website_name,
    site_id: row.site_id.toString(),
    bq_dataset: row.bq_dataset || null,
    google_account_id: row.google_account_id ? row.google_account_id.toString() : null,
  }));
}

export const merchantCenterProductDisapprovalsHandler = async (req: Request, res: Response) => {
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/merchant-center-product-disapprovals',
    'live',
  );
  console.log(`[${new Date().toISOString()}] Starting GMC Product Disapprovals alert job...`);

  try {
    const slackClient = getSlackClient();

    const accounts = await getGmcAccounts();
    console.log(`[GMC Disapprovals] Found ${accounts.length} active GMC accounts`);

    const issues: ProductDisapprovalIssue[] = [];
    const errors: Array<{ merchantId: string; error: string }> = [];
    let checkedCount = 0;

    for (const account of accounts) {
      const { merchant_id, client_name, website_name } = account;

      try {
        await sleep(DELAY_BETWEEN_CALLS_MS);

        const shoppingEntries = await gmcService.getAccountStatuses(merchant_id);
        checkedCount++;

        if (!shoppingEntries.length) continue;

        // Per-country severity calculation
        const countryStats = gmcService.computeCountryStats(shoppingEntries);

        if (!countryStats.length) continue;

        // Compute overall severity with online/local/multi-country logic
        const overallSeverity = gmcService.computeOverallSeverity(countryStats);

        // null means skip (no online disapprovals and local below threshold)
        if (overallSeverity === null) continue;

        // Extract and rank top issues
        const { topIssues, remainingCount } = gmcService.extractTopIssues(countryStats);

        // Aggregated totals across all countries
        const totalDisapproved = countryStats.reduce(
          (sum: number, c: CountryStat) => sum + c.disapproved,
          0,
        );
        const totalProducts = countryStats.reduce(
          (sum: number, c: CountryStat) => sum + c.total,
          0,
        );
        const overallRate = totalProducts > 0 ? (totalDisapproved / totalProducts) * 100 : 0;

        // Revenue enrichment
        let revenueFromAffectedProducts: number | null = null;
        let elevatedByRevenue = false;

        if (account.bq_dataset && account.google_account_id) {
          try {
            revenueFromAffectedProducts = await gmcService.getRevenueFromAffectedProducts(
              merchant_id,
              account.google_account_id,
            );
          } catch (enrichErr: any) {
            console.error(
              `[GMC Disapprovals] Revenue enrichment (BQ) failed for ${merchant_id}:`,
              enrichErr.message,
            );
          }
        } else if (account.google_account_id) {
          try {
            const largestCountry = countryStats.reduce((a: CountryStat, b: CountryStat) =>
              a.total > b.total ? a : b,
            );
            revenueFromAffectedProducts = await gmcService.getRevenueFromAffectedProductsPaginated(
              merchant_id,
              largestCountry.total,
              account.google_account_id,
              website_name,
            );
          } catch (enrichErr: any) {
            console.error(
              `[GMC Disapprovals] Revenue enrichment (paginated) failed for ${merchant_id}:`,
              enrichErr.message,
            );
          }
        }

        const finalSeverity = applyRevenueSeverityOverride(
          overallSeverity,
          revenueFromAffectedProducts,
        );
        elevatedByRevenue = finalSeverity !== overallSeverity;

        issues.push({
          merchantId: merchant_id,
          clientName: client_name,
          websiteName: website_name,
          severity: finalSeverity,
          totalDisapproved,
          totalProducts,
          disapprovalRate: overallRate,
          revenueFromAffectedProducts,
          elevatedByRevenue,
          isMultiCountry: countryStats.length > 1,
          countryStats,
          topIssues,
          remainingCount,
        });

        const elevationNote = elevatedByRevenue ? ' (elevated by revenue)' : '';
        console.log(
          `[GMC Disapprovals] ${website_name} (${merchant_id}): ${totalDisapproved} disapproved / ${totalProducts} total (${overallRate.toFixed(1)}%) — ${finalSeverity}${elevationNote}`,
        );
      } catch (err: any) {
        console.error(`[GMC Disapprovals] Error fetching ${merchant_id}:`, err.message);
        errors.push({ merchantId: merchant_id, error: err.message || 'Unknown error' });
      }
    }

    // Dev-run confirmation (always fires in non-production)
    if (process.env.NODE_ENV !== 'production') {
      const devCritical = issues.filter((i) => i.severity === 'CRITICAL').length;
      const devHigh = issues.filter((i) => i.severity === 'HIGH').length;
      const devMedium = issues.filter((i) => i.severity === 'MEDIUM').length;
      const devLow = issues.filter((i) => i.severity === 'LOW').length;

      // Dev messages: pick the first account's channel or log a warning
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
          text: `🔍 GMC Product Disapproval Check (Dev Run): ${checkedCount} accounts checked — ${devCritical} CRITICAL · ${devHigh} HIGH · ${devMedium} MEDIUM · ${devLow} LOW`,
          blocks: [
            {
              type: 'header',
              text: {
                type: 'plain_text',
                text: '🔍 GMC Product Disapproval Check (Dev Run)',
                emoji: true,
              },
            },
            {
              type: 'section',
              text: {
                type: 'mrkdwn',
                text: `*Timestamp:* ${new Date().toISOString()}\n*Result:* ${checkedCount} accounts checked — ${devCritical} CRITICAL · ${devHigh} HIGH · ${devMedium} MEDIUM · ${devLow} LOW (not alerted)`,
              },
            },
          ],
        });
      } else {
        console.warn(
          '[GMC Disapprovals] Dev run: no Slack channel configured for first account, skipping dev message',
        );
      }
    }

    if (issues.length === 0) {
      console.log('[GMC Disapprovals] No product disapprovals found across all accounts');
      const body = {
        success: true,
        message: 'No product disapprovals found',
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

    // Sort: CRITICAL first, then HIGH, MEDIUM, LOW; within tier by disapprovalRate desc
    const severityOrder = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    issues.sort(
      (a, b) =>
        severityOrder[a.severity] - severityOrder[b.severity] ||
        b.disapprovalRate - a.disapprovalRate,
    );

    // Send one Slack message per flagged account
    for (const [idx, issue] of issues.entries()) {
      if (idx > 0) await sleep(DELAY_BETWEEN_CALLS_MS);

      const entityId = `account_${issue.merchantId}`;
      const entityName = issue.websiteName;

      const { shouldPost } = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);
      if (!shouldPost) continue;

      const matchedAccount = accounts.find((a) => a.merchant_id === issue.merchantId);
      const siteId = matchedAccount?.site_id ?? '';

      const { slackChannelId: routedChannel, slackTags } = await getSlackRouting(
        siteId,
        undefined,
        'product_data_analyst',
      );
      // A local run must never reach a client: the flag redirects delivery to #test-channel.
      // getSlackRouting itself only blanks the tags, it still returns the client's channel.
      const slackChannelId =
        process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL : routedChannel;

      if (!slackChannelId) {
        console.warn(
          `[GMC Disapprovals] No Slack channel configured for ${issue.websiteName} (site_id=${siteId}), skipping`,
        );
        continue;
      }

      const MAX_COUNTRIES_SHOWN = 3;
      const sortedCountries = [...issue.countryStats].sort((a, b) => b.disapproved - a.disapproved);
      const shownCountries = sortedCountries.slice(0, MAX_COUNTRIES_SHOWN);
      const remainingCountries = sortedCountries.slice(MAX_COUNTRIES_SHOWN);
      const remainingDisapproved = remainingCountries.reduce((sum, c) => sum + c.disapproved, 0);

      const countryBreakdown = issue.isMultiCountry
        ? [
            ...shownCountries.map((c) => {
              const label =
                c.channel === 'local' ? `Local (${c.country})` : `Online (${c.country})`;
              return `*${label}:* ${c.disapproved.toLocaleString()} disapproved / ${c.total.toLocaleString()} total (${c.rate.toFixed(1)}%)`;
            }),
            remainingCountries.length > 0
              ? `_+ ${remainingCountries.length} more ${remainingCountries.length === 1 ? 'country' : 'countries'} with ${remainingDisapproved.toLocaleString()} disapproved products_`
              : '',
          ]
            .filter(Boolean)
            .join('\n')
        : `*Disapproved:* ${issue.totalDisapproved.toLocaleString()} / ${issue.totalProducts.toLocaleString()} (${issue.disapprovalRate.toFixed(1)}% of catalog)`;

      const revenueLine =
        issue.revenueFromAffectedProducts !== null
          ? `*Revenue from disapproved products (last 30 days):* ${formatRevenue(issue.revenueFromAffectedProducts)}` +
            (issue.elevatedByRevenue ? `\n⚠️ Severity elevated due to high revenue exposure` : '')
          : '';

      const hasHighPriorityCode = issue.countryStats.some((c) =>
        (c.itemLevelIssues || []).some(
          (iss) => iss.severity === 'DISAPPROVED' && HIGH_PRIORITY_POLICY_CODES.has(iss.code ?? ''),
        ),
      );

      const issueLines = issue.topIssues
        .map((i) => {
          const label = i.channel === 'local' ? `Local - ${i.country}` : i.country;
          return `- ${i.description} (${label}) — ${i.numItems.toLocaleString()} products`;
        })
        .join('\n');

      const overflowLine =
        issue.remainingCount > 0 ? `_+ ${issue.remainingCount} more — see GMC Diagnostics_` : '';

      const actionCopy = getActionCopy(issue.severity, issue.revenueFromAffectedProducts);

      const messageText = [
        `${SEVERITY_EMOJI[issue.severity]} *GMC Product Disapprovals (Google Merchant Center) — ${issue.clientName}*`,
        '',
        `*Website:* ${issue.websiteName}`,
        `*Merchant ID:* ${issue.merchantId}`,
        '',
        countryBreakdown,
        '',
        ...(revenueLine ? [revenueLine, ''] : []),
        ...(hasHighPriorityCode
          ? [
              '⚠️ High-priority policy violation detected — resolve immediately to prevent account-level warnings',
              '',
            ]
          : []),
        '*Top Issues:*',
        issueLines,
        ...(overflowLine ? [overflowLine] : []),
        '',
        actionCopy,
        '',
        ...(slackTags ? [slackTags] : []),
      ].join('\n');

      const postResult = await slackClient.chat.postMessage({
        channel: slackChannelId,
        text: `GMC Product Disapprovals — ${issue.clientName} (${issue.merchantId}): ${issue.totalDisapproved} disapproved (${issue.disapprovalRate.toFixed(1)}%)`,
        blocks: [
          {
            type: 'section',
            text: { type: 'mrkdwn', text: messageText },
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
        `✅ GMC Disapprovals: Alert sent for ${issue.websiteName} (${issue.merchantId}) — ${issue.severity}`,
      );
    }

    console.log(`✅ GMC Product Disapprovals: Alerts sent — ${issues.length} accounts flagged`);

    const body = {
      success: true,
      message: `GMC product disapprovals alerts sent for ${issues.length} account(s)`,
      checkedAccounts: checkedCount,
      accountsWithDisapprovals: issues.length,
      breakdown: issues.map((i) => ({
        merchantId: i.merchantId,
        websiteName: i.websiteName,
        severity: i.severity,
        totalDisapproved: i.totalDisapproved,
        disapprovalRate: parseFloat(i.disapprovalRate.toFixed(2)),
        revenueFromAffectedProducts: i.revenueFromAffectedProducts,
        isMultiCountry: i.isMultiCountry,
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
    console.error('❌ GMC Product Disapprovals job failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'GMC product disapprovals job failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'GMC product disapprovals job failed',
      timestamp: new Date().toISOString(),
    });
  }
};
