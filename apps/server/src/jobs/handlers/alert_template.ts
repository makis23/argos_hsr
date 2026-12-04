// apps/server/src/jobs/handlers/alert_template.ts
//
// ============================================================================
// ALERT TEMPLATE WITH MUTE SYSTEM
// ============================================================================
//
// MUTE DURATIONS (configurable in muteService.ts):
//   - :mute: emoji → Short mute (default: 1 day )
//   - :zzz: emoji  → Long mute (default: 7 days )
//
// ============================================================================
// HOW TO IMPLEMENT THE MUTE SYSTEM IN YOUR ALERT:
// ============================================================================
//
// 1. DEFINE YOUR ALERT_RULE_ID
//    - Create a unique string identifier for your alert type
//    - Example: 'ga4_property_disconnect_alert', 'budget_exceeded_alert'
//    - This groups all entities under the same alert rule
//
// 2. DEFINE YOUR ENTITY_ID
//    - Create a unique identifier for each "condition/entity" that can trigger an alert
//    - Example: `client_${clientId}_website_${websiteId}`, `campaign_${campaignId}`
//    - This allows muting specific entities without muting the entire alert type, only for one client for example.
//
// 3. DEFINE YOUR ENTITY_NAME
//    - Human-readable name for logging purposes
//    - Example: "Royal Swimming Pools -", "Summer Sale Campaign"  this example uses the account name and the campaign.
//
// 4. CALL muteService.checkAndProcessMute(alertRuleId, entityId)
//    - Returns { shouldPost: boolean, reason: string, record: AlertMuteRecord | null }
//    - If shouldPost is false, skip posting the alert
//
// 5. AFTER POSTING, CALL muteService.upsertAlertRecord(...)
//    - Stores the Slack message timestamp so the system can check for emoji reactions
//    - Parameters: alertRuleId, entityId, entityName, slackChannelId, messageTs
//
// ============================================================================

import { Request, Response } from 'express';
import { WebClient } from '@slack/web-api';
import env from '../../config/env';
import { argosPool } from '../../config/database';
import { RowDataPacket } from 'mysql2';
import { muteService } from '../services/muteService';

// The Slack channel where alerts will be posted
const SLACK_CHANNEL = 'C081R7ZJ00Z';

// Unique identifier for this alert type (used to group mutes)
const ALERT_RULE_ID = 'demo_client_website_alert';
// ============================================================================
// ALERT LOGIC - this part is the one that needs to be changed for other alerts
//(for this template it will query the db to post about the first clients it finds)
// ============================================================================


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
  entityId: string;      // Unique ID for mute tracking
  entityName: string;    // Human-readable name for logs
  title: string;         // Used for fallback text and header
  details: string;       // Used for the message body
}

// Fetch active clients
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

// Fetch websites for a client with active services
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

// ============================================================================
// SLACK MESSAGE BUILDER
// ============================================================================

function buildAlertMessage(data: AlertData) {
  return {
    channel: SLACK_CHANNEL,
    text: data.title, // Fallback text for notifications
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

// ============================================================================
// MAIN HANDLER
// ============================================================================

export const demoCronHandler = async (req: Request, res: Response) => {
  console.log(`[${new Date().toISOString()}] Starting alert job...`);

  try {
    if (!env.SLACK_BOT_TOKEN) {
      throw new Error('SLACK_BOT_TOKEN is not configured');
    }

    const slackClient = new WebClient(env.SLACK_BOT_TOKEN);
    
    // Fetch clients from the database
    const clients = await getActiveClients();
    console.log(`[Alert] Found ${clients.length} active clients`);

    if (clients.length === 0) {
      return res.status(200).json({
        success: true,
        message: 'No active clients found',
        timestamp: new Date().toISOString()
      });
    }

    const results: any[] = [];

    // Process each client
    for (const clientData of clients) {
      const websites = await getClientWebsites(clientData.id);
      
      if (websites.length === 0) {
        console.log(`[Alert] No active websites for client ${clientData.name}, skipping`);
        continue;
      }

      const website = websites[0]!;

      // Map DB results to the standard AlertData format
      const alertData: AlertData = {
        entityId: `client_${clientData.id}_website_${website.id}`,
        entityName: `${clientData.name} - ${website.name}`,
        title: `Alert: ${clientData.name}`,
        details: `*Client:* ${clientData.name}\n*Website:* ${website.name}\n*Website ID:* ${website.id}\n*Environment:* ${env.NODE_ENV}`
      };

      console.log(`[Alert] Processing: ${alertData.entityName}`);

      // Check if this entity is muted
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

      // Post the alert to Slack
      const message = buildAlertMessage(alertData);
      const postResult = await slackClient.chat.postMessage(message);

      if (postResult.ok && postResult.ts) {
        // Store the message reference for mute tracking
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

    return res.status(200).json({
      success: true,
      message: 'Alert job executed successfully',
      results,
      timestamp: new Date().toISOString()
    });

  } catch (error: any) {
    console.error('❌ Alert job failed:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Alert job failed',
      timestamp: new Date().toISOString()
    });
  }
};