// apps/server/src/modules/jobs/alerts/template/handler.ts
import { Request, Response } from 'express';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { alertRunLogger } from '../../services/alertRunLogger';
import env from '../../../../config/env';

const SLACK_CHANNEL = 'C081R7ZJ00Z';
const ALERT_RULE_ID = 'demo_client_website_alert';

interface ClientData {
  id: string;
  name: string;
}

interface WebsiteData {
  id: string;
  name: string;
  client_id: string;
  client_name: string;
}

interface AlertData {
  entityId: string;
  entityName: string;
  title: string;
  details: string;
}

async function getActiveClients(): Promise<ClientData[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(`
    SELECT id, name 
    FROM argos.clients
    WHERE status = 'Active'
    ORDER BY name
    LIMIT 3
  `);

  return rows.map(row => ({
    id: row.id.toString(),
    name: row.name
  }));
}

async function getClientWebsites(clientId: string): Promise<WebsiteData[]> {
  const [clientRows] = await argosPool.query<RowDataPacket[]>(`
    SELECT id, name FROM clients WHERE id = ?
  `, [clientId]);

  if (clientRows.length === 0) {
    return [];
  }

  const clientName = clientRows[0]!.name;

  const [rows] = await argosPool.query<RowDataPacket[]>(`
    SELECT DISTINCT w.id, w.name
    FROM websites w
    LEFT JOIN google_accounts ga ON ga.site_id = w.id
    WHERE w.client_id = ?
      AND (
        (ga.start_date IS NOT NULL AND ga.end_date IS NULL)
        OR
        (w.seo_start IS NOT NULL AND w.seo_end IS NULL)
      )
    ORDER BY w.name
    LIMIT 1
  `, [clientId]);

  return rows.map(row => ({
    id: row.id.toString(),
    name: row.name,
    client_id: clientId,
    client_name: clientName
  }));
}

function buildAlertMessage(data: AlertData) {
  return {
    channel: SLACK_CHANNEL,
    text: data.title,
    blocks: [
      {
        type: 'header',
        text: {
          type: 'plain_text',
          text: `🚨 ${data.title}`,
          emoji: true
        }
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: data.details
        }
      },
      {
        type: 'divider'
      }
    ]
  };
}

export const alertTemplateHandler = async (req: Request, res: Response) => {
  console.log(`[${new Date().toISOString()}] Starting alert job...`);
  const { runId, startTime: logStart } = await alertRunLogger.start(ALERT_RULE_ID, '/alert-template', 'test');

  try {
    const slackClient = getSlackClient();

    const clients = await getActiveClients();
    console.log(`[Alert] Found ${clients.length} active clients`);

    if (clients.length === 0) {
      const body = {
        success: true,
        message: 'No active clients found',
        timestamp: new Date().toISOString()
      };
      await alertRunLogger.complete(runId, logStart, {
        success: true,
        summary: body,
        accountsChecked: 0,
        issuesFound: 0,
        errorsCount: 0,
      });
      return res.status(200).json(body);
    }

    const results: any[] = [];

    for (const clientData of clients) {
      const websites = await getClientWebsites(clientData.id);

      if (websites.length === 0) {
        console.log(`[Alert] No active websites for client ${clientData.name}, skipping`);
        continue;
      }

      const website = websites[0]!;

      const alertData: AlertData = {
        entityId: `client_${clientData.id}_website_${website.id}`,
        entityName: `${clientData.name} - ${website.name}`,
        title: `Alert: ${clientData.name}`,
        details: `*Client:* ${clientData.name}\n*Website:* ${website.name}\n*Website ID:* ${website.id}\n*Environment:* ${env.NODE_ENV}`
      };

      console.log(`[Alert] Processing: ${alertData.entityName}`);

      const muteResult = await muteService.checkAndProcessMute(ALERT_RULE_ID, alertData.entityId);

      if (!muteResult.shouldPost) {
        console.log(`[Alert] Muted (${muteResult.reason}): ${alertData.entityName}`);
        results.push({
          entityId: alertData.entityId,
          entityName: alertData.entityName,
          action: 'skipped',
          reason: muteResult.reason
        });
        continue;
      }

      const message = buildAlertMessage(alertData);
      const postResult = await slackClient.chat.postMessage(message);

      if (postResult.ok && postResult.ts) {
        await muteService.upsertAlertRecord(
          ALERT_RULE_ID,
          alertData.entityId,
          alertData.entityName,
          SLACK_CHANNEL,
          postResult.ts
        );

        console.log(`[Alert] ✅ Posted: ${alertData.entityName}, ts: ${postResult.ts}`);
        results.push({
          entityId: alertData.entityId,
          entityName: alertData.entityName,
          action: 'posted',
          reason: muteResult.reason,
          messageTs: postResult.ts
        });
      } else {
        console.error(`[Alert] ❌ Failed to post alert for ${alertData.entityName}`);
        results.push({
          entityId: alertData.entityId,
          entityName: alertData.entityName,
          action: 'failed',
          reason: 'slack_post_failed'
        });
      }
    }

    console.log(`[Alert] ✅ Alert job completed. Results:`, results);

    const body = {
      success: true,
      message: 'Alert job executed successfully',
      results,
      timestamp: new Date().toISOString()
    };
    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary: body,
      accountsChecked: clients.length,
      issuesFound: results.filter((r: any) => r.action === 'posted').length,
      errorsCount: results.filter((r: any) => r.action === 'failed').length,
    });
    return res.status(200).json(body);

  } catch (error: any) {
    console.error('❌ Alert job failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'Alert job failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'Alert job failed',
      timestamp: new Date().toISOString()
    });
  }
};