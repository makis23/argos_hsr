// apps/server/src/jobs/services/muteService.ts
import { argosPool } from '../../config/database';
import { RowDataPacket } from 'mysql2';
import { WebClient } from '@slack/web-api';
import env from '../../config/env';

interface AlertMuteRecord {
  id: number;
  alert_rule_id: string;
  entity_id: string;
  entity_name: string | null;
  slack_channel_id: string;
  slack_message_ts: string | null;
  mute_flag: number;
  mute_set_at: Date | null;
  muted_by_user_id: string | null;
  created_at: Date;
  updated_at: Date;
}

interface MuteCheckResult {
  shouldPost: boolean;
  reason: string;
  record: AlertMuteRecord | null;
}

const MUTE_EMOJI = 'mute';
const ZZZ_EMOJI = 'zzz';

// ===========================================
// MUTE DURATION CONFIGURATION
// 
// ===========================================
const MUTE_DURATION_UNIT: 'days' | 'minutes' = 'days'; 
const MUTE_DURATION_SHORT = 1;  // :mute: emoji duration
const MUTE_DURATION_LONG = 7;   // :zzz: emoji duration 
// ===========================================

class MuteService {
  private slackClient: WebClient | null = null;

  private getSlackClient(): WebClient {
    if (!this.slackClient) {
      if (!env.SLACK_BOT_TOKEN) {
        throw new Error('SLACK_BOT_TOKEN is not configured');
      }
      this.slackClient = new WebClient(env.SLACK_BOT_TOKEN);
    }
    return this.slackClient;
  }

  private getElapsedMinutes(muteSetAt: Date): number {
    const now = new Date();
    const muteTime = new Date(muteSetAt);
    
    // Adjusted for dev env by subtracting the timezone offset (6 hours for CST)
    const TIMEZONE_OFFSET_MS = process.env.NODE_ENV === 'production' ? 0 : 6 * 60 * 60 * 1000;
    const adjustedMuteTime = new Date(muteTime.getTime() - TIMEZONE_OFFSET_MS);
    const diffMs = now.getTime() - adjustedMuteTime.getTime();
    
    return Math.floor(diffMs / (1000 * 60));
  }

  private getElapsedDays(muteSetAt: Date): number {
    const now = new Date();
    const muteTime = new Date(muteSetAt);
    
    const TIMEZONE_OFFSET_MS = process.env.NODE_ENV === 'production' ? 0 : 6 * 60 * 60 * 1000;
    const adjustedMuteTime = new Date(muteTime.getTime() - TIMEZONE_OFFSET_MS);
    const diffMs = now.getTime() - adjustedMuteTime.getTime();
    
    return Math.floor(diffMs / (1000 * 60 * 60 * 24));
  }

  async getAlertRecord(alertRuleId: string, entityId: string): Promise<AlertMuteRecord | null> {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      'SELECT * FROM alert_mutes WHERE alert_rule_id = ? AND entity_id = ?',
      [alertRuleId, entityId]
    );
    return rows.length > 0 ? (rows[0] as AlertMuteRecord) : null;
  }

  async upsertAlertRecord(
    alertRuleId: string,
    entityId: string,
    entityName: string,
    slackChannelId: string,
    slackMessageTs: string
  ): Promise<void> {
    await argosPool.query(
      `INSERT INTO alert_mutes (alert_rule_id, entity_id, entity_name, slack_channel_id, slack_message_ts, mute_flag)
       VALUES (?, ?, ?, ?, ?, 0)
       ON DUPLICATE KEY UPDATE 
         entity_name = VALUES(entity_name),
         slack_channel_id = VALUES(slack_channel_id),
         slack_message_ts = VALUES(slack_message_ts),
         updated_at = CURRENT_TIMESTAMP`,
      [alertRuleId, entityId, entityName, slackChannelId, slackMessageTs]
    );
  }

  async setMuteFlag(recordId: number, muteFlag: number, mutedByUserId: string): Promise<void> {
    await argosPool.query(
      `UPDATE alert_mutes 
       SET mute_flag = ?, mute_set_at = NOW(), muted_by_user_id = ?
       WHERE id = ?`,
      [muteFlag, mutedByUserId, recordId]
    );
  }

  async resetMuteFlag(recordId: number): Promise<void> {
    await argosPool.query(
      `UPDATE alert_mutes 
       SET mute_flag = 0, mute_set_at = NULL, muted_by_user_id = NULL
       WHERE id = ?`,
      [recordId]
    );
  }

  isMuteExpired(record: AlertMuteRecord): boolean {
    if (record.mute_flag === 0 || !record.mute_set_at) {
      return true;
    }

    const elapsed = MUTE_DURATION_UNIT === 'minutes' 
      ? this.getElapsedMinutes(record.mute_set_at)
      : this.getElapsedDays(record.mute_set_at);

    console.log(`[MuteService DEBUG] mute_flag: ${record.mute_flag}, elapsed ${MUTE_DURATION_UNIT}: ${elapsed}, SHORT: ${MUTE_DURATION_SHORT}, LONG: ${MUTE_DURATION_LONG}`);

    if (record.mute_flag === 1) {
      // :mute: emoji - short mute
      return elapsed >= MUTE_DURATION_SHORT;
    }

    if (record.mute_flag === 2) {
      // :zzz: emoji - long mute
      return elapsed >= MUTE_DURATION_LONG;
    }

    return true;
  }

  async getSlackReactions(channelId: string, messageTs: string): Promise<{ name: string; users: string[] }[]> {
    try {
      const client = this.getSlackClient();
      
      const result = await client.conversations.history({
        channel: channelId,
        oldest: messageTs,
        latest: messageTs,
        inclusive: true,
        limit: 1
      });

      if (result.ok && result.messages && result.messages.length > 0) {
        const message = result.messages[0];
        if (message && message.reactions) {
          console.log(`[MuteService] Found reactions on message ${messageTs}:`, message.reactions);
          return message.reactions.map((r: any) => ({
            name: r.name,
            users: r.users || []
          }));
        }
      }
      return [];
    } catch (error: any) {
      console.error(`[MuteService] Error fetching reactions:`, error.message);
      return [];
    }
  }

  async checkAndProcessMute(alertRuleId: string, entityId: string): Promise<MuteCheckResult> {
    const record = await this.getAlertRecord(alertRuleId, entityId);

    if (!record) {
      return { shouldPost: true, reason: 'no_existing_record', record: null };
    }

    // Check if there's an active mute
    if (record.mute_flag > 0) {
      if (this.isMuteExpired(record)) {
        await this.resetMuteFlag(record.id);
        console.log(`[MuteService] Mute expired for ${alertRuleId}:${entityId}, resetting flag and allowing post`);
       
        return { shouldPost: true, reason: 'mute_expired', record };
      } else {
        const muteType = record.mute_flag === 1 ? `${MUTE_DURATION_SHORT} ${MUTE_DURATION_UNIT}` : `${MUTE_DURATION_LONG} ${MUTE_DURATION_UNIT}`;
        console.log(`[MuteService] Alert ${alertRuleId}:${entityId} is muted (${muteType}), skipping`);
        return { shouldPost: false, reason: `muted_${muteType}`, record };
      }
    }

    if (record.slack_message_ts && record.slack_channel_id) {
      const reactions = await this.getSlackReactions(record.slack_channel_id, record.slack_message_ts);
      
      console.log(`[MuteService] Reactions found for ${alertRuleId}:${entityId}:`, reactions.map(r => r.name));

      const zzzReaction = reactions.find(r => r.name === ZZZ_EMOJI);
      const muteReaction = reactions.find(r => r.name === MUTE_EMOJI);

      if (zzzReaction) {
        const userId = zzzReaction.users?.[0] || 'unknown';
        await this.setMuteFlag(record.id, 2, userId);
        console.log(`[MuteService] :zzz: detected on ${alertRuleId}:${entityId}, setting ${MUTE_DURATION_LONG} ${MUTE_DURATION_UNIT} mute`);
        return { shouldPost: false, reason: `new_mute_${MUTE_DURATION_LONG}_${MUTE_DURATION_UNIT}`, record };
      }

      if (muteReaction) {
        const userId = muteReaction.users?.[0] || 'unknown';
        await this.setMuteFlag(record.id, 1, userId);
        console.log(`[MuteService] :mute: detected on ${alertRuleId}:${entityId}, setting ${MUTE_DURATION_SHORT} ${MUTE_DURATION_UNIT} mute`);
        return { shouldPost: false, reason: `new_mute_${MUTE_DURATION_SHORT}_${MUTE_DURATION_UNIT}`, record };
      }
    }

    return { shouldPost: true, reason: 'no_mute', record };
  }
}

export const muteService = new MuteService();