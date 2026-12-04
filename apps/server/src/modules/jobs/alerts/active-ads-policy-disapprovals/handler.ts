// apps/server/src/modules/jobs/alerts/active-ads-policy-disapprovals/handler.ts
import { Request, Response } from 'express';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { googleAdsDisapprovalService, CampaignMetrics } from './services/google-ads';
import { getSlackRouting } from '../../services/slack/routing';
import { alertRunLogger } from '../../services/alertRunLogger';

// #test-channel — manual verification only. ALERT_FORCE_TEST_CHANNEL=1 sends every post here
// instead of the client's channel, so a local run never reaches a client.
const TEST_CHANNEL = 'C081R7ZJ00Z';
const ALERT_RULE_ID = 'active_ads_policy_disapprovals';
const DELAY_BETWEEN_CALLS_MS = 100;
const WEAVER_CLIENT_ID = '1389';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface ActiveWebsite {
  google_account_id: string;
  website_name: string;
  client_name: string;
  client_id: string;
  site_id: string;
  all_site_ids?: string[];
}

const AD_TYPE_NAMES: Record<number, string> = {
  3: 'Expanded Text Ad',
  6: 'Shopping',
  8: 'Display',
  13: 'Call Only',
  14: 'Expanded Dynamic Search Ad',
  15: 'Responsive Search Ad',
  17: 'Responsive Display Ad',
  18: 'Local',
  19: 'HTML5',
  21: 'Image',
  22: 'Shopping Smart',
  23: 'Smart Display',
  24: 'Video',
  25: 'Smart Campaign',
  26: 'Demand Gen Multi Asset',
  28: 'Performance Max',
  31: 'Discovery',
};

// Higher number = more severe
const POLICY_TOPIC_SEVERITY: Record<number, number> = {
  5: 1, // DESCRIPTIVE — least severe
  6: 1, // BROADENING
  7: 1, // MOOT
  4: 2, // LIMITED
  8: 3, // FULLY_LIMITED
  2: 4, // PROHIBITED — most severe
};

const POLICY_TOPIC_TYPE_NAMES: Record<number, string> = {
  2: 'Prohibited',
  4: 'Limited',
  5: 'Descriptive',
  6: 'Broadening',
  7: 'Moot',
  8: 'Fully Limited',
};

const POLICY_TOPIC_DISPLAY_NAMES: Record<string, string> = {
  DESTINATION_NOT_WORKING: 'Destination Not Working',
  DESTINATION_NOT_CRAWLABLE: 'Destination Not Crawlable',
  ONE_WEBSITE_PER_AD_GROUP: 'One Website Per Ad Group',
  MISREPRESENTATION: 'Misrepresentation',
  TRADEMARK: 'Trademark',
  ADULT_CONTENT: 'Adult Content',
  HEALTHCARE: 'Healthcare & Medicines',
  FINANCIAL_SERVICES: 'Financial Services',
  MALWARE: 'Malicious Software',
  CIRCUMVENTING_SYSTEMS: 'Circumventing Systems',
};

function displayPolicyTopic(topic: string): string {
  return (
    POLICY_TOPIC_DISPLAY_NAMES[topic] ??
    topic
      .replace(/_/g, ' ')
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase())
  );
}

function stripCampaignPrefix(name: string): string {
  return name.replace(/^\[SB\]\s*Tier\s+\w+:\s*/i, '').trim();
}

interface DisapprovedAd {
  adId: string;
  adType: string;
  campaignName: string;
  adGroupName: string;
  policyTopics: Array<{ topic: string; type: string }>;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  impressions: number;
  conversions: number;
  conversionValue: number;
}

interface PolicyDisapprovalIssue {
  accountId: string;
  clientName: string;
  websiteName: string;
  siteId: string;
  overallSeverity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  disapprovedAds: DisapprovedAd[];
  campaignMetrics: Map<string, CampaignMetrics>;
}

function getAdSeverity(
  topicSeverityScore: number,
  impressions: number,
  conversions: number,
  conversionValue: number,
): 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' {
  const hasSignificantPerformance = impressions > 500 || conversions > 0 || conversionValue > 0;
  const hasAnyPerformance = impressions > 0;

  if (topicSeverityScore >= 4 && hasSignificantPerformance) return 'CRITICAL';
  if (topicSeverityScore >= 4) return 'HIGH';
  if (topicSeverityScore >= 3 && hasSignificantPerformance) return 'HIGH';
  if (topicSeverityScore >= 2 && hasSignificantPerformance) return 'MEDIUM';
  if (hasAnyPerformance) return 'MEDIUM';
  return 'LOW';
}

const SEVERITY_RANK: Record<string, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };

function highestSeverity(ads: DisapprovedAd[]): 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' {
  return ads.reduce<'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'>((best, ad) => {
    return (SEVERITY_RANK[ad.severity] ?? 0) > (SEVERITY_RANK[best] ?? 0) ? ad.severity : best;
  }, 'LOW');
}

function getActionCopy(
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW',
  totalRevenue: number,
): string {
  const revenueStr =
    totalRevenue > 0
      ? `$${totalRevenue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} in revenue at stake — `
      : '';

  switch (severity) {
    case 'CRITICAL':
      return revenueStr
        ? `> ${revenueStr}address the disapproved ads immediately to restore campaign performance.`
        : `> Significant policy disapprovals detected — address the disapproved ads immediately to restore campaign performance.`;
    case 'HIGH':
      return revenueStr
        ? `> ${revenueStr}resolve the policy disapprovals to recover campaign performance.`
        : `> Elevated policy disapprovals detected — resolve the disapproved ads to recover campaign performance.`;
    case 'MEDIUM':
      return revenueStr
        ? `> ${revenueStr}review and fix the policy disapprovals to improve campaign performance.`
        : `> Review and fix the policy disapprovals to improve campaign performance.`;
    case 'LOW':
    default:
      return `> Review the flagged policy disapprovals in Policy Manager and fix where possible.`;
  }
}

async function getActiveWebsites(): Promise<ActiveWebsite[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(`
    SELECT 
      ga.id as google_account_id,
      w.name as website_name,
      c.name as client_name,
      c.id as client_id,
      w.id as site_id
    FROM google_accounts ga
    JOIN websites w ON ga.site_id = w.id
    JOIN clients c ON w.client_id = c.id
    WHERE ga.start_date IS NOT NULL 
      AND ga.end_date IS NULL
      AND c.status = 'Active'
  `);

  // For Weaver (client 1389), deduplicate by google_account_id
  const weaverRows = rows.filter((row) => String(row.client_id) === WEAVER_CLIENT_ID);
  const nonWeaverRows = rows.filter((row) => String(row.client_id) !== WEAVER_CLIENT_ID);

  const weaverAccountMap = new Map<string, ActiveWebsite>();
  weaverRows.forEach((row) => {
    const accountId = row.google_account_id.toString().replace(/-/g, '');

    if (!weaverAccountMap.has(accountId)) {
      weaverAccountMap.set(accountId, {
        google_account_id: accountId,
        website_name: row.website_name,
        client_name: row.client_name,
        client_id: String(row.client_id),
        site_id: row.site_id.toString(),
        all_site_ids: [row.site_id.toString()],
      });
    } else {
      const existing = weaverAccountMap.get(accountId)!;
      existing.all_site_ids!.push(row.site_id.toString());
    }
  });

  const nonWeaverWebsites: ActiveWebsite[] = nonWeaverRows.map((row) => ({
    google_account_id: row.google_account_id.toString().replace(/-/g, ''),
    website_name: row.website_name,
    client_name: row.client_name,
    client_id: String(row.client_id),
    site_id: row.site_id.toString(),
  }));

  const allWebsites = [...Array.from(weaverAccountMap.values()), ...nonWeaverWebsites];

  console.log(
    `[ActiveAdsPolicyDisapprovals] Total websites: ${allWebsites.length} (Weaver deduplicated: ${weaverAccountMap.size}, Other: ${nonWeaverWebsites.length})`,
  );

  return allWebsites;
}

export const activeAdsPolicyDisapprovalsHandler = async (req: Request, res: Response) => {
  console.log(`[${new Date().toISOString()}] Starting active ads policy disapproval check...`);
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/active-ads-policy-disapprovals',
    'live',
  );

  const issues: PolicyDisapprovalIssue[] = [];
  const errors: Array<{ accountId: string; error: string }> = [];

  try {
    const slackClient = getSlackClient();

    const websites = await getActiveWebsites();
    console.log(`📊 Found ${websites.length} active websites to check`);

    const accountsToCheck = websites.filter(
      (site, index, self) =>
        index === self.findIndex((s) => s.google_account_id === site.google_account_id),
    );

    for (const website of accountsToCheck) {
      await sleep(DELAY_BETWEEN_CALLS_MS);

      try {
        // Check customer status before querying for disapproved ads
        const { status: customerStatus } = await googleAdsDisapprovalService.getAccountStatus(
          website.google_account_id,
        );

        // 2 = ENABLED, anything else = suspended/cancelled/closed
        if (customerStatus !== 2) {
          console.log(
            `[Policy Disapprovals] Skipping ${website.website_name} (${website.google_account_id}) — account status: ${customerStatus}`,
          );
          continue;
        }

        // --- Query 1: Disapproved ads in active campaigns ---
        const allDisapprovedRows = await googleAdsDisapprovalService.getDisapprovedAds(
          website.google_account_id,
        );

        if (allDisapprovedRows.length === 0) {
          console.log(
            `✅ OK: ${website.website_name} (${website.google_account_id}) — no disapproved ads`,
          );
          continue;
        }

        // Filter out UNDER_APPEAL (review_status === 4) — already being handled
        const flaggedRows = allDisapprovedRows.filter((row) => row.reviewStatus !== 4);

        if (flaggedRows.length === 0) {
          console.log(
            `✅ OK: ${website.website_name} (${website.google_account_id}) — all disapproved ads are under appeal`,
          );
          continue;
        }

        const flaggedAdIds = flaggedRows.map((row) => row.adId).filter(Boolean);
        const flaggedCampaignIds = [
          ...new Set(flaggedRows.map((row) => row.campaignId).filter(Boolean)),
        ];

        // --- Query 2: Historical performance (last 30 days) ---
        const metricsMap = await googleAdsDisapprovalService.getAdMetrics(
          website.google_account_id,
          flaggedAdIds,
        );

        // --- Query 3: Campaign-level metrics (last 30 days) ---
        const campaignMetrics = await googleAdsDisapprovalService.getCampaignMetrics(
          website.google_account_id,
          flaggedCampaignIds,
        );

        // Build DisapprovedAd records
        const disapprovedAds: DisapprovedAd[] = flaggedRows.map((row) => {
          const adType = AD_TYPE_NAMES[row.adType] ?? `Ad type ${row.adType}`;

          const policyTopics = row.policyEntries.map((e: any) => ({
            topic: e?.topic ?? 'Unknown',
            type: POLICY_TOPIC_TYPE_NAMES[e?.type] ?? `Type ${e?.type}`,
          }));

          const topicSeverityScore = row.policyEntries.reduce((max: number, e: any) => {
            const s = POLICY_TOPIC_SEVERITY[e?.type] ?? 1;
            return s > max ? s : max;
          }, 1);

          const metrics = metricsMap.get(row.adId) ?? {
            impressions: 0,
            conversions: 0,
            conversionValue: 0,
          };
          const severity = getAdSeverity(
            topicSeverityScore,
            metrics.impressions,
            metrics.conversions,
            metrics.conversionValue,
          );

          return {
            adId: row.adId,
            adType,
            campaignName: row.campaignName,
            adGroupName: row.adGroupName,
            policyTopics,
            severity,
            impressions: metrics.impressions,
            conversions: metrics.conversions,
            conversionValue: metrics.conversionValue,
          };
        });

        const overallSeverity = highestSeverity(disapprovedAds);
        const icon =
          overallSeverity === 'CRITICAL'
            ? '🚨'
            : overallSeverity === 'HIGH'
              ? '⚠️'
              : overallSeverity === 'MEDIUM'
                ? '🟡'
                : 'ℹ️';
        console.log(
          `${icon} ${overallSeverity}: ${website.website_name} (${website.google_account_id}) — ${disapprovedAds.length} disapproved ad(s)`,
        );

        issues.push({
          accountId: website.google_account_id,
          clientName: website.client_name,
          websiteName: website.website_name,
          siteId: website.site_id,
          overallSeverity,
          disapprovedAds,
          campaignMetrics,
        });
      } catch (error: any) {
        const errorMessage = error?.message || JSON.stringify(error) || 'Unknown error';
        console.error(
          `❌ Error checking ${website.website_name} (${website.google_account_id}):`,
          errorMessage,
        );
        errors.push({ accountId: website.google_account_id, error: errorMessage });
      }
    }

    // Dev-mode confirmation post — always fires in non-production
    if (process.env.NODE_ENV !== 'production') {
      const firstWebsite = accountsToCheck[0];
      const devRouting = firstWebsite ? await getSlackRouting(firstWebsite.site_id) : null;

      // getSlackRouting only blanks tags under ALERT_FORCE_TEST_CHANNEL, it still returns the
      // client's channel — so this confirmation has to pick the test channel itself.
      const devChannel =
        process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL : devRouting?.slackChannelId;

      if (devChannel) {
        await slackClient.chat.postMessage({
          channel: devChannel,
          text: `Active Ads Policy Disapproval Check — Google Ads (Dev Run): ${accountsToCheck.length} accounts checked — ${issues.length} accounts with disapprovals`,
          blocks: [
            {
              type: 'header',
              text: {
                type: 'plain_text',
                text: '🔍 Active Ads Policy Disapproval Check — Google Ads (Dev Run)',
                emoji: true,
              },
            },
            {
              type: 'section',
              text: {
                type: 'mrkdwn',
                text: `*Timestamp:* ${new Date().toISOString()}\n*Result:* ${accountsToCheck.length} accounts checked — ${issues.length} accounts with disapprovals`,
              },
            },
          ],
        });
      } else {
        console.warn(
          '[ActiveAdsPolicyDisapprovals] Dev run: no Slack channel configured for first account, skipping dev message',
        );
      }
    }

    if (issues.length === 0) {
      console.log('✅ No active ad policy disapprovals found across all accounts.');
      const body = {
        success: true,
        message: 'No active ad policy disapprovals found',
        accountsChecked: accountsToCheck.length,
        errors: errors.length > 0 ? errors : undefined,
        timestamp: new Date().toISOString(),
      };
      await alertRunLogger.complete(runId, logStart, {
        success: true,
        summary: body,
        accountsChecked: accountsToCheck.length,
        issuesFound: 0,
        errorsCount: errors.length,
      });
      return res.status(200).json(body);
    }

    for (const [i, issue] of issues.entries()) {
      if (i > 0) await sleep(DELAY_BETWEEN_CALLS_MS);

      const entityId = `account_${issue.accountId}`;
      const entityName = issue.websiteName;

      const { shouldPost } = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);

      if (!shouldPost) continue;

      const { slackChannelId: routedChannel, slackTags } = await getSlackRouting(issue.siteId);
      // A local run must never reach a client: the flag redirects delivery to #test-channel.
      // getSlackRouting itself only blanks the tags, it still returns the client's channel.
      const slackChannelId =
        process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL : routedChannel;

      if (!slackChannelId) {
        console.warn(
          `[ActiveAdsPolicyDisapprovals] No Slack channel configured for ${issue.websiteName} (site_id=${issue.siteId}), skipping`,
        );
        continue;
      }

      const icon =
        issue.overallSeverity === 'CRITICAL'
          ? '🚨'
          : issue.overallSeverity === 'HIGH'
            ? '⚠️'
            : issue.overallSeverity === 'MEDIUM'
              ? '🟡'
              : 'ℹ️';

      // Group ads by campaign, applying the 5-ad cap across all campaigns combined
      const displayAds = issue.disapprovedAds.slice(0, 5);
      const remainingCount = issue.disapprovedAds.length - displayAds.length;

      // Group the capped display ads by campaign
      const campaignGroups = new Map<string, DisapprovedAd[]>();
      for (const ad of displayAds) {
        const key = ad.campaignName;
        if (!campaignGroups.has(key)) campaignGroups.set(key, []);
        campaignGroups.get(key)!.push(ad);
      }

      const campaignLines = Array.from(campaignGroups.entries())
        .map(([campaignName, ads]) => {
          const stripped = stripCampaignPrefix(campaignName);
          const header = `*Campaign:* ${stripped} — ${ads.length} ad${ads.length !== 1 ? 's' : ''}`;

          const campMetrics = issue.campaignMetrics.get(campaignName);
          const hasCampMetrics =
            campMetrics &&
            (campMetrics.impressions > 0 ||
              campMetrics.clicks > 0 ||
              campMetrics.conversionsValue > 0);
          const campMetricsLine = hasCampMetrics
            ? `  Last 30 days: ${campMetrics.impressions.toLocaleString()} impressions · ${campMetrics.clicks.toLocaleString()} clicks · $${campMetrics.conversionsValue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} revenue`
            : '';

          const adLines = ads
            .map((ad) => {
              const topicStr = ad.policyTopics
                .map((t) => `${displayPolicyTopic(t.topic)} (${t.type})`)
                .join(', ');
              const hasMetrics = ad.impressions > 0 || ad.conversions > 0 || ad.conversionValue > 0;
              const metricsLine = hasMetrics
                ? `\n    Last 30 days: ${ad.impressions.toLocaleString()} impressions · ${ad.conversions} conversions · $${ad.conversionValue.toFixed(2)} value`
                : '';
              return `  - *Ad Group:* ${ad.adGroupName} | *Policy:* ${topicStr || 'Unknown'}${metricsLine}`;
            })
            .join('\n');

          const parts = [header];
          if (campMetricsLine) parts.push(campMetricsLine);
          parts.push(adLines);
          return parts.join('\n');
        })
        .join('\n');

      const overflowLine =
        remainingCount > 0 ? `\n_+ ${remainingCount} more — see Policy Manager_` : '';

      const tagLine = slackTags ? `${slackTags}\n` : '';
      const totalRevenue = [...issue.campaignMetrics.values()].reduce(
        (sum, m) => sum + m.conversionsValue,
        0,
      );
      const actionCopy = getActionCopy(issue.overallSeverity, totalRevenue);

      const postResult = await slackClient.chat.postMessage({
        channel: slackChannelId,
        text: `Active Ads Policy Disapprovals — ${issue.clientName} (${issue.websiteName})`,
        blocks: [
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text:
                `${icon} *Active Ads with Policy Disapprovals (Google Ads) — ${issue.clientName}*\n\n` +
                `*Website:* ${issue.websiteName}\n` +
                `*Account ID:* ${issue.accountId}\n` +
                `*Disapproved Ads:* ${issue.disapprovedAds.length}\n\n` +
                `${campaignLines}` +
                `${overflowLine}\n\n` +
                `${tagLine}` +
                actionCopy,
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
    }

    console.log(`✅ Policy disapproval alert sent for ${issues.length} account(s)`);

    const body = {
      success: true,
      message: `Policy disapproval alert sent for ${issues.length} account(s)`,
      issues: issues.map((i) => ({
        accountId: i.accountId,
        client: i.clientName,
        website: i.websiteName,
        overallSeverity: i.overallSeverity,
        disapprovedAdCount: i.disapprovedAds.length,
        ads: i.disapprovedAds.map((ad) => ({
          adId: ad.adId,
          adType: ad.adType,
          campaign: ad.campaignName,
          adGroup: ad.adGroupName,
          severity: ad.severity,
          policyTopics: ad.policyTopics,
          impressions: ad.impressions,
          conversions: ad.conversions,
          conversionValue: ad.conversionValue,
        })),
      })),
      errors: errors.length > 0 ? errors : undefined,
      timestamp: new Date().toISOString(),
    };
    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary: body,
      accountsChecked: accountsToCheck.length,
      issuesFound: issues.length,
      errorsCount: errors.length,
    });
    return res.status(200).json(body);
  } catch (error: any) {
    console.error('❌ Active ads policy disapproval job failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'Active ads policy disapproval job failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'Active ads policy disapproval job failed',
      timestamp: new Date().toISOString(),
    });
  }
};
