// apps/server/src/modules/jobs/services/alertRunLogger.ts
import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2';
import { getSlackClient } from './slack/client';

export type ChannelMode = 'uat' | 'test' | 'live';

const UAT_CHANNEL = 'C0AS8GT28C8';
const TEST_CHANNEL = 'C081R7ZJ00Z';

// Failure notifications — errors only, never on success. Every alert handler reports failures
// through complete({ success: false }), so this single hook covers all of them; the two GMC
// alerts failed silently for two weeks because nothing watched this path.
// Channel and tag are hardcoded here on purpose — do not reuse them in other files.
const FAILURE_NOTIFY_CHANNEL = 'C081R7ZJ00Z'; // #test-channel
const FAILURE_NOTIFY_TAG = '<@U083R39M282>';

export function resolveChannelMode(slackChannelId: string | null, usesDynamicRouting: boolean): ChannelMode {
  if (usesDynamicRouting) return 'live';
  if (slackChannelId === TEST_CHANNEL) return 'test';
  if (slackChannelId === UAT_CHANNEL) return 'uat';
  return 'uat';
}

interface AlertRunStart {
  runId: number;
  startTime: number;
}

interface CompletionData {
  success: boolean;
  summary?: any;
  errorMessage?: string;
  accountsChecked?: number;
  issuesFound?: number;
  errorsCount?: number;
}

class AlertRunLogger {
  async start(alertRuleId: string, routePath?: string, channelMode: ChannelMode = 'uat'): Promise<AlertRunStart> {
    const startTime = Date.now();
    try {
      const [result] = await argosPool.execute(
        `INSERT INTO job_execution_logs (alert_rule_id, route_path, channel_mode, started_at) VALUES (?, ?, ?, NOW())`,
        [alertRuleId, routePath || null, channelMode]
      );
      return { runId: (result as any).insertId, startTime };
    } catch (error) {
      console.error(`[AlertRunLogger] Failed to start log for ${alertRuleId}:`, error);
      return { runId: -1, startTime };
    }
  }

  async complete(runId: number, startTime: number, data: CompletionData): Promise<void> {
    if (runId === -1) return;
    const executionTimeMs = Date.now() - startTime;
    try {
      await argosPool.execute(
        `UPDATE job_execution_logs 
         SET completed_at = NOW(),
             success = ?,
             execution_time_ms = ?,
             accounts_checked = ?,
             issues_found = ?,
             errors_count = ?,
             error_message = ?,
             summary_json = ?
         WHERE id = ?`,
        [
          data.success ? 1 : 0,
          executionTimeMs,
          data.accountsChecked ?? 0,
          data.issuesFound ?? 0,
          data.errorsCount ?? 0,
          data.errorMessage || null,
          data.summary ? JSON.stringify(data.summary) : null,
          runId,
        ]
      );
    } catch (error) {
      console.error(`[AlertRunLogger] Failed to complete log ${runId}:`, error);
    }

    // Errors only — a successful run never posts.
    if (!data.success) {
      await this.notifyFailure(runId, data.errorMessage ?? null);
    }
  }

  /**
   * Posts a Slack notification for a failed run. Never throws — a Slack outage must not
   * turn a logged failure into an unlogged one.
   */
  private async notifyFailure(runId: number, errorMessage: string | null): Promise<void> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(
        'SELECT alert_rule_id, route_path, channel_mode FROM job_execution_logs WHERE id = ?',
        [runId]
      );
      const row = rows[0];
      if (!row) return;

      const detail = errorMessage || 'No error message recorded';
      await getSlackClient().chat.postMessage({
        channel: FAILURE_NOTIFY_CHANNEL,
        text: `\u274c Alert job failed: ${row.alert_rule_id}`,
        blocks: [
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text:
                `*\u274c Alert job failed: ${row.alert_rule_id}*\n` +
                `${FAILURE_NOTIFY_TAG}\n\n` +
                `*Route:* ${row.route_path || 'n/a'}\n` +
                `*Mode:* ${row.channel_mode}\n` +
                `*Error:* ${detail}\n` +
                `*Run ID:* ${runId}\n` +
                `*Timestamp:* ${new Date().toISOString()}`,
            },
          },
        ],
      });
    } catch (err) {
      console.error('[AlertRunLogger] Failed to send failure notification (non-fatal):', err);
    }
  }

  async getLatestRuns(channelMode?: ChannelMode): Promise<any[]> {
    const whereClause = channelMode ? 'WHERE t1.channel_mode = ?' : '';
    const params = channelMode ? [channelMode] : [];
    const [rows] = await argosPool.query<RowDataPacket[]>(`
      SELECT t1.*
      FROM job_execution_logs t1
      INNER JOIN (
        SELECT alert_rule_id, MAX(id) as max_id
        FROM job_execution_logs
        ${channelMode ? 'WHERE channel_mode = ?' : ''}
        GROUP BY alert_rule_id
      ) t2 ON t1.id = t2.max_id
      ORDER BY t1.started_at DESC
    `, channelMode ? [channelMode] : []);
    return rows;
  }

  async getRunHistory(alertRuleId: string, limit: number = 20): Promise<any[]> {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT * FROM job_execution_logs WHERE alert_rule_id = ? ORDER BY started_at DESC LIMIT ?`,
      [alertRuleId, limit]
    );
    return rows;
  }

  async getRunDetail(runId: number): Promise<any | null> {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT * FROM job_execution_logs WHERE id = ?`,
      [runId]
    );
    return rows[0] || null;
  }

  async getStats(channelMode?: ChannelMode): Promise<any> {
    const whereClause = channelMode ? 'WHERE channel_mode = ?' : '';
    const params = channelMode ? [channelMode] : [];
    const [rows] = await argosPool.query<RowDataPacket[]>(`
      SELECT 
        COUNT(DISTINCT alert_rule_id) as total_alerts,
        COUNT(*) as total_runs,
        SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END) as successful_runs,
        SUM(CASE WHEN success = 0 THEN 1 ELSE 0 END) as failed_runs,
        SUM(CASE WHEN success IS NULL THEN 1 ELSE 0 END) as in_progress_runs
      FROM job_execution_logs
      ${whereClause}
    `, params);
    return rows[0];
  }

  async getChannelModeCounts(): Promise<{ uat: number; test: number; live: number }> {
    const [rows] = await argosPool.query<RowDataPacket[]>(`
      SELECT channel_mode, COUNT(DISTINCT alert_rule_id) as count
      FROM job_execution_logs
      GROUP BY channel_mode
    `);
    const result = { uat: 0, test: 0, live: 0 };
    for (const row of rows) {
      if (row.channel_mode in result) {
        result[row.channel_mode as ChannelMode] = row.count;
      }
    }
    return result;
  }
}

export const alertRunLogger = new AlertRunLogger();