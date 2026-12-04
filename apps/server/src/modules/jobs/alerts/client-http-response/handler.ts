// apps/server/src/modules/jobs/alerts/client-http-response/handler.ts
import { Request, Response } from 'express';
import axios from 'axios';
import { promises as fs } from 'fs';
import path from 'path';
import { isJobEnabled, logJobExecution } from '../../utils';
import { argosPool } from '../../../../config/database';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { alertRunLogger } from '../../services/alertRunLogger';

interface BackoffState {
  [domain: string]: number;
}

const ALERT_RULE_ID = 'client_http_check';
const SLACK_CHANNEL = 'GA63TMS5C';

const CONFIG = {
  stateFilePath: path.join(__dirname, '../../../../../../backoff-state.json'),
};

async function readBackoffState(): Promise<BackoffState> {
  try {
    const data = await fs.readFile(CONFIG.stateFilePath, 'utf8');
    return JSON.parse(data);
  } catch (error: any) {
    if (error.code === 'ENOENT') {
      return {};
    }
    throw error;
  }
}

async function writeBackoffState(state: BackoffState): Promise<void> {
  await fs.writeFile(CONFIG.stateFilePath, JSON.stringify(state, null, 2));
}

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

async function getDomainsFromDatabase(): Promise<string[]> {
  try {
    const query = `
      SELECT 
        w.domain,
        w.ads_start,
        w.ads_end,
        w.seo_start,
        w.seo_end
      FROM websites w
      WHERE w.domain IS NOT NULL 
        AND w.domain != ''
        AND w.domain NOT LIKE '%tcisupply%'
    `;

    const [rows] = await argosPool.execute(query);
    const domains = new Set<string>();

    for (const row of rows as any[]) {
      const domain = row.domain;
      const startDate1 = row.ads_start;
      const endDate1 = row.ads_end;
      const startDate2 = row.seo_start;
      const endDate2 = row.seo_end;

      const isActive = (startDate1 && !endDate1) || (startDate2 && !endDate2);

      if (isActive && domain) {
        const formattedDomain = domain.startsWith('http') ? domain : `https://${domain}`;
        domains.add(formattedDomain);
      }
    }

    return Array.from(domains);

  } catch (error) {
    console.error('Error fetching domains from database:', error);
    throw error;
  }
}

async function getHttpResponseCode(url: string): Promise<number> {
  try {
    const response = await axios.get(url, {
      timeout: 8000,
      maxRedirects: 0,
      validateStatus: () => true,
      headers: {
        'User-Agent': 'StatBidHealthCheck/1.0 (+https://statbid.com)',
        'Accept': '*/*',
        'Range': 'bytes=0-0'
      }
    });

    const code = response.status;

    if (code === 301 || code === 302 || code === 206) {
      return 200;
    }

    if (code === 429) {
      const retryAfter = response.headers['retry-after'];
      if (retryAfter) {
        const state = await readBackoffState();
        state[url] = Date.now() + parseInt(retryAfter, 10) * 1000;
        await writeBackoffState(state);
      }
    }

    return code;
  } catch (error: any) {
    if (error.code === 'ECONNABORTED') {
      return 0;
    }
    console.error(`Error checking ${url}:`, error.message);
    return error.response?.status || 0;
  }
}

async function sendSlackAlert(domain: string, responseCode: number | string): Promise<string | null> {
  try {
    const client = getSlackClient();

    const heading = '*📡 Client HTTP Response Checker*\n';
    let message = `🚨 ALERT: Domain ${domain} returned HTTP ${responseCode || 'No response'}.`;
    if (responseCode === 0 || responseCode === 'Timeout') {
      message = `⏰ ALERT: Domain ${domain} timed out.`;
    }
    message = `${heading}\n${message}`;

    const result = await client.chat.postMessage({
      channel: SLACK_CHANNEL,
      text: message,
      username: 'Domain Health Check',
      icon_emoji: ':warning:',
      unfurl_links: false,
      unfurl_media: false
    });

    if (result.ok && result.ts) {
      return result.ts;
    }
    return null;
  } catch (error: any) {
    console.error(`❌ Error sending Slack alert for ${domain}:`, error.message);
    return null;
  }
}

export const clientHttpResponseHandler = async (req: Request, res: Response) => {
  const { runId, startTime: logStart } = await alertRunLogger.start(ALERT_RULE_ID, '/client-http-check', 'uat');
  const status = await isJobEnabled(2);

  if (!status) {
    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary: { message: 'Job is disabled' },
      accountsChecked: 0,
      issuesFound: 0,
      errorsCount: 0,
    });
    return res.status(200).json({ message: 'Job is disabled' });
  }

  await logJobExecution('client_http_check');

  try {
    const results: string[] = [];
    const domains = await getDomainsFromDatabase();

    if (process.env.NODE_ENV !== 'production') {
      domains.push('https://nonexistent-test-domain-12345.com');
    }

    results.push(`Found ${domains.length} active domains to check`);

    const backoffState = await readBackoffState();

    let checkedCount = 0;
    let passedCount = 0;
    let failedCount = 0;
    let skippedCount = 0;

    for (const domain of domains) {
      const backoffUntil = backoffState[domain];
      if (backoffUntil && backoffUntil > Date.now()) {
        skippedCount++;
        continue;
      }

      await sleep(500 + Math.random() * 1000);

      const responseCode = await getHttpResponseCode(domain);
      checkedCount++;

      if (responseCode === 200) {
        passedCount++;
      } else if (responseCode === 403) {
        // Soft fail
      } else {
        const muteCheck = await muteService.checkAndProcessMute(ALERT_RULE_ID, domain);
        if (muteCheck.shouldPost) {
          failedCount++;
          const messageTs = await sendSlackAlert(domain, responseCode);
          if (messageTs) {
            await muteService.upsertAlertRecord(
              ALERT_RULE_ID,
              domain,
              domain,
              SLACK_CHANNEL,
              messageTs
            );
          }
        } else {
          skippedCount++;
        }
      }
    }

    const summary = `Checked: ${checkedCount}, Passed: ${passedCount}, Failed: ${failedCount}, Skipped: ${skippedCount}`;
    results.push(summary);

    console.log(`[${new Date().toISOString()}] Client HTTP response checker completed: ${summary}`);

    const body = {
      success: true,
      message: 'Client HTTP response check completed successfully',
      details: results,
      summary: {
        totalDomains: domains.length,
        checked: checkedCount,
        passed: passedCount,
        failed: failedCount,
        skipped: skippedCount
      },
      timestamp: new Date().toISOString()
    };
    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary: body,
      accountsChecked: checkedCount,
      issuesFound: failedCount,
      errorsCount: 0,
    });
    return res.status(200).json(body);

  } catch (error) {
    console.error('Error in client HTTP response checker job:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error instanceof Error ? error.message : 'Unknown error',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: 'Client HTTP response checker job failed',
      details: error instanceof Error ? error.message : 'Unknown error',
      timestamp: new Date().toISOString()
    });
  }
};