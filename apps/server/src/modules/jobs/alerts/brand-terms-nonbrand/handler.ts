// apps/server/src/modules/jobs/alerts/brand-terms-nonbrand/handler.ts
import { Request, Response } from 'express';
import { RowDataPacket } from 'mysql2';
import { argosPool } from '../../../../config/database';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { alertRunLogger } from '../../services/alertRunLogger';
import { getSlackRouting } from '../../services/slack/routing';
import { getBrandTermsData } from './services/google-ads';
import { detectBrandTermHits, buildDetectionResult } from './services/detection';
import { buildBrandTermsMessage } from './services/slack-formatting';

// UAT: #_alerts_uat — shared staging channel until Andrew signs off on client cutover.
// Posts go to each client's own channel, resolved per account from website_account_team
// (Andrew signed off on client delivery, weekly, 2026-09-02). #test-channel is for manual
// verification only — set ALERT_FORCE_TEST_CHANNEL=1 and every post lands there, tagging nobody.
const TEST_CHANNEL = 'C081R7ZJ00Z';
const ALERT_RULE_ID = 'brand_terms_nonbrand';

interface AccountRow extends RowDataPacket {
  id: string;
  name: string;
  site_id: number;
  client_id: string;
  sem_analyst_slack_id: string | null;
}

interface ActiveAccount {
  google_account_id: string;
  account_name: string;
  site_id: number;
  client_id: string;
  /** Slack mention for the assigned SEM analyst, e.g. `<@U…>`, or '' if unset. */
  semAnalystMention: string;
}

function semMentionFromSlackId(raw: string | null | undefined): string {
  const id = (raw || '').trim();
  return id ? `<@${id}>` : '';
}

async function getActiveGoogleAccounts(): Promise<ActiveAccount[]> {
  const connection = await argosPool.getConnection();
  try {
    // SEM tag from website_account_team on the same site row — not websites.slack_id.
    const [rows] = await connection.execute<AccountRow[]>(`
      SELECT ga.id, w.name, ga.site_id, w.client_id, wat.sem_analyst_slack_id
      FROM google_accounts ga
      JOIN websites w ON w.id = ga.site_id
      JOIN clients c ON c.id = w.client_id
      LEFT JOIN website_account_team wat ON wat.website_id = ga.site_id
      WHERE ga.start_date IS NOT NULL
        AND ga.end_date IS NULL
        AND c.status = 'Active'
      ORDER BY w.name
    `);

    // Weaver (client 1389): multiple site_ids share one google_account_id — keep first only
    const seen = new Set<string>();
    const accounts: ActiveAccount[] = [];
    for (const row of rows) {
      const accountId = String(row.id).replace(/-/g, '');
      if (seen.has(accountId)) continue;
      seen.add(accountId);
      accounts.push({
        google_account_id: accountId,
        account_name: row.name,
        site_id: row.site_id,
        client_id: String(row.client_id),
        semAnalystMention: semMentionFromSlackId(row.sem_analyst_slack_id),
      });
    }
    return accounts;
  } finally {
    connection.release();
  }
}

// One scan at a time per instance. A duplicate trigger while a scan is running is ignored
// rather than queued, so a retry can never stack a second pass over the same accounts.
let scanInFlight = false;

/** Runs the full scan and returns what the HTTP layer should reply with. */
async function runBrandTermsScan(
  websiteFilter: string,
  force: boolean,
): Promise<{ status: number; body: Record<string, unknown> }> {
  console.log(`[${new Date().toISOString()}] [BrandTermsNonBrand] Starting...`);
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/brand-terms-nonbrand',
    process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? 'test' : 'live',
  );

  try {
    const slackClient = getSlackClient();
    let accounts = await getActiveGoogleAccounts();
    if (websiteFilter) {
      accounts = accounts.filter((a) => a.account_name.toLowerCase().includes(websiteFilter));
      console.log(
        `[BrandTermsNonBrand] website filter "${websiteFilter}" → ${accounts.length} account(s)`,
      );
    }
    console.log(`[BrandTermsNonBrand] Found ${accounts.length} active accounts`);

    if (accounts.length === 0) {
      const body = {
        success: true,
        message: websiteFilter
          ? `No active accounts matching website="${websiteFilter}"`
          : 'No active accounts',
        timestamp: new Date().toISOString(),
      };
      await alertRunLogger.complete(runId, logStart, {
        success: true,
        summary: body,
        accountsChecked: 0,
        issuesFound: 0,
        errorsCount: 0,
      });
      return { status: 200, body };
    }

    const results: object[] = [];
    let postedCount = 0;
    let errorCount = 0;

    for (const account of accounts) {
      const { google_account_id: accountId, account_name: accountName } = account;
      console.log(`[BrandTermsNonBrand] Processing: ${accountName} (${accountId})`);

      try {
        const data = await getBrandTermsData(accountId, accountName);

        if (!data) {
          console.log(`[BrandTermsNonBrand] No brand/non-brand split for ${accountName}, skipping`);
          results.push({
            accountId,
            accountName,
            action: 'skipped',
            reason: 'no_brand_nonbrand_split',
          });
          continue;
        }

        const hits = detectBrandTermHits(
          data.searchTermRows,
          data.brandTerms,
          data.nonBrandCampaignIds,
        );

        // All-clear posts exist to confirm a false-positive fix during manual verification. They
        // are noise in a client channel, so they only go out on a forced test-channel run.
        if (hits.length === 0) {
          console.log(`[BrandTermsNonBrand] No issues for ${accountName}`);
          if (websiteFilter && process.env.ALERT_FORCE_TEST_CHANNEL === '1') {
            const clearText = [
              account.semAnalystMention,
              `*✅ Brand Terms in Non-Brand Campaigns*`,
              `*${accountName}*`,
              ``,
              `_UAT re-check:_ no brand-dominant leakage in non-brand campaigns (30d).`,
              `_Brand-term gate token:_ derived from account name; generic phrases like "for ink jets" should no longer qualify when the brand id includes digits (e.g. 123inkjets).`,
            ]
              .filter(Boolean)
              .join('\n');
            const postResult = await slackClient.chat.postMessage({
              channel: TEST_CHANNEL,
              text: `Brand Terms — ${accountName} — clear`,
              blocks: [{ type: 'section', text: { type: 'mrkdwn', text: clearText } }],
            } as any);
            results.push({
              accountId,
              accountName,
              action: postResult.ok ? 'posted_clear' : 'failed',
              hitCount: 0,
              brandTermCount: data.brandTerms.size,
            });
            if (postResult.ok) postedCount++;
            else errorCount++;
          } else {
            results.push({ accountId, accountName, action: 'clean', hitCount: 0 });
          }
          continue;
        }

        console.log(`[BrandTermsNonBrand] ${hits.length} hits for ${accountName}`);

        const entityId = `account_${accountId}_brand_terms_nonbrand`;
        if (!force) {
          const muteResult = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);
          if (!muteResult.shouldPost) {
            console.log(`[BrandTermsNonBrand] Muted (${muteResult.reason}): ${accountName}`);
            results.push({ accountId, accountName, action: 'skipped', reason: muteResult.reason });
            continue;
          }
        }

        if (!account.semAnalystMention) {
          console.log(
            `[BrandTermsNonBrand] No SEM analyst on website_account_team for ${accountName} (site_id=${account.site_id})`,
          );
        }

        // Each client's own channel, from website_account_team. A missing channel means the
        // finding would go nowhere, so skip loudly rather than dropping it into a shared
        // channel that belongs to a different client.
        const { slackChannelId: routedChannel } = await getSlackRouting(account.site_id);
        const slackChannelId =
          process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL : routedChannel;

        if (!slackChannelId) {
          console.warn(
            `[BrandTermsNonBrand] No Slack channel on website_account_team for ${accountName} ` +
              `(site_id=${account.site_id}) — ${hits.length} hit(s) not delivered`,
          );
          results.push({
            accountId,
            accountName,
            action: 'skipped',
            reason: 'no_slack_channel',
            hitCount: hits.length,
          });
          continue;
        }

        // The analyst tag comes from the account row, not getSlackRouting, because this alert
        // already resolved it when loading accounts. getSlackRouting returns no tags at all on a
        // forced test-channel run, so mirror that: nobody gets pinged by a verification run.
        const semMention =
          process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? '' : account.semAnalystMention;

        const detection = buildDetectionResult(accountId, accountName, hits, data.brandTerms.size);
        const message = buildBrandTermsMessage(detection, slackChannelId, semMention);
        const postResult = await slackClient.chat.postMessage(message as any);

        if (postResult.ok && postResult.ts) {
          await muteService.upsertAlertRecord(
            ALERT_RULE_ID,
            entityId,
            accountName,
            slackChannelId,
            postResult.ts,
          );
          console.log(
            `[BrandTermsNonBrand] ✅ Posted: ${accountName} → ${slackChannelId}, ts: ${postResult.ts}`,
          );
          results.push({
            accountId,
            accountName,
            action: 'posted',
            slackChannelId,
            hitCount: hits.length,
            brandTermCount: data.brandTerms.size,
            topMatches: hits.slice(0, 5).map((h) => ({
              searchTerm: h.searchTerm,
              matchedBrandTerm: h.matchedBrandTerm,
            })),
            semTagged: Boolean(account.semAnalystMention),
          });
          postedCount++;
        } else {
          console.error(`[BrandTermsNonBrand] ❌ Slack post failed for ${accountName}`);
          results.push({ accountId, accountName, action: 'failed', reason: 'slack_post_failed' });
          errorCount++;
        }
      } catch (err: any) {
        console.error(`[BrandTermsNonBrand] ❌ Error for ${accountName}: ${err.message}`);
        results.push({ accountId, accountName, action: 'error', reason: err.message });
        errorCount++;
      }
    }

    console.log(`[BrandTermsNonBrand] ✅ Done.`);
    const body = {
      success: true,
      results,
      websiteFilter: websiteFilter || null,
      force,
      // Destination is per account now, so the run reports the mode rather than one channel.
      // results[] carries the channel each finding actually went to.
      channelMode: process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? 'test-channel' : 'client',
      timestamp: new Date().toISOString(),
    };
    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary: body,
      accountsChecked: accounts.length,
      issuesFound: postedCount,
      errorsCount: errorCount,
    });
    return { status: 200, body };
  } catch (error: any) {
    console.error('[BrandTermsNonBrand] ❌ Fatal error:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'Handler failed',
      errorsCount: 1,
    });
    return {
      status: 500,
      body: {
        success: false,
        error: error.message || 'Handler failed',
        timestamp: new Date().toISOString(),
      },
    };
  }
}

/**
 * Cron entry point. Acknowledges immediately and runs the scan in the background.
 *
 * The scan takes 10-27 minutes across ~30 accounts, well past App Engine's 10-minute
 * request deadline. A request that misses the deadline counts as a failed job, and the
 * default cron retry policy fires it again -- which is how the same two accounts were
 * posted roughly twenty times on 2026-08-31 from 19:05 Athens onward, each retry
 * restarting at the top of the alphabetical account list.
 *
 * Pass ?wait=true to run synchronously and get the full summary back, for a manual fire
 * where the result matters more than a fast acknowledgement.
 */
export const brandTermsNonBrandHandler = async (req: Request, res: Response) => {
  const websiteFilter = String(req.query.website || '')
    .trim()
    .toLowerCase();
  const force = String(req.query.force || '') === 'true';
  const wait = String(req.query.wait || '') === 'true';

  if (scanInFlight) {
    console.warn('[BrandTermsNonBrand] Scan already in progress - ignoring duplicate trigger');
    return res.status(200).json({
      success: true,
      message: 'Scan already in progress - ignoring duplicate trigger',
      timestamp: new Date().toISOString(),
    });
  }

  const guardedScan = async () => {
    scanInFlight = true;
    try {
      return await runBrandTermsScan(websiteFilter, force);
    } finally {
      scanInFlight = false;
    }
  };

  if (wait) {
    const { status, body } = await guardedScan();
    return res.status(status).json(body);
  }

  res.status(202).json({
    success: true,
    message: 'Scan accepted and running in the background',
    websiteFilter: websiteFilter || null,
    force,
    timestamp: new Date().toISOString(),
  });

  guardedScan().catch((err: unknown) => {
    console.error('[BrandTermsNonBrand] Background scan failed:', err);
  });
  return;
};
