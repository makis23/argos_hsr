// apps/server/src/modules/argos-v3/client-management/controllers/account-team.controller.ts
import { Request, Response } from 'express';
import type { WebsiteRole } from '@argos/types';
import { accountTeamService } from '../services';
import { WebClient } from '@slack/web-api';
import env from '../../../../config/env';
import { log } from '../../../../utils/log';
import { RoleChangeError } from '../../../clients/website-roles/roleChange';

const HOLDER_ROLES = new Set(['CSM', 'SEM_ANALYST', 'SEM_SPECIALIST', 'SEO_ANALYST', 'SEO_SPECIALIST']);

type RoleHoldersChange = Partial<Record<WebsiteRole, {
  holders: Array<{ slackId: string; splitPct?: number }>;
  effectiveFrom?: string;
}>>;

/** role_holders: { [WebsiteRole]: { holders: [{ slackId, splitPct? }], effectiveFrom? } }. The rules
 *  on the values (sum, unique highest, dates) are the role write path's; this only checks shape. */
function isRoleHolders(value: unknown): value is RoleHoldersChange {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value).every(([role, change]) => {
    const c = change as { holders?: unknown; effectiveFrom?: unknown } | null;
    return HOLDER_ROLES.has(role)
      && Array.isArray(c?.holders)
      && (c.effectiveFrom === undefined || typeof c.effectiveFrom === 'string')
      && c.holders.every((h: { slackId?: unknown; splitPct?: unknown } | null) =>
        typeof h?.slackId === 'string' && (h.splitPct === undefined || typeof h.splitPct === 'number'));
  });
}

class AccountTeamController {
  private slackClient: WebClient;

  constructor() {
    if (!env.SLACK_BOT_TOKEN) {
      throw new Error('SLACK_BOT_TOKEN is not configured');
    }
    this.slackClient = new WebClient(env.SLACK_BOT_TOKEN);
  }

  /**
   * Get account team for a website
   */
  getAccountTeam = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: 'Website ID is required'
        });
      }

      const accountTeam = await accountTeamService.getAccountTeam(parseInt(websiteId));

      res.json({
        success: true,
        data: accountTeam
      });
    } catch (error) {
      log.error('client-management', 'Error in getAccountTeam:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch account team'
      });
    }
    return;
  };

  /**
   * Save account team for a website
   */
  saveAccountTeam = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;
      const { slack_channel_id, csm_slack_id, sem_analyst_slack_id, seo_analyst_slack_id, product_data_analyst_slack_id,
        sem_specialist_slack_id, seo_specialist_slack_id, role_holders } = req.body;

      if (role_holders !== undefined && !isRoleHolders(role_holders)) {
        return res.status(400).json({ success: false, error: 'role_holders must map roles to { holders: [{ slackId, splitPct? }], effectiveFrom? }' });
      }

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: 'Website ID is required'
        });
      }

      await accountTeamService.saveAccountTeam(parseInt(websiteId), {
        slack_channel_id: slack_channel_id || null,
        product_data_analyst_slack_id: product_data_analyst_slack_id || null,
        // Absent (undefined) leaves a role as it is; an empty value clears it. The step leaves out
        // roles with several holders, which are managed in Team Directory.
        csm_slack_id: csm_slack_id === undefined ? undefined : csm_slack_id || null,
        sem_analyst_slack_id: sem_analyst_slack_id === undefined ? undefined : sem_analyst_slack_id || null,
        seo_analyst_slack_id: seo_analyst_slack_id === undefined ? undefined : seo_analyst_slack_id || null,
        sem_specialist_slack_id: sem_specialist_slack_id === undefined ? undefined : sem_specialist_slack_id || null,
        seo_specialist_slack_id: seo_specialist_slack_id === undefined ? undefined : seo_specialist_slack_id || null,
        role_holders
      }, Number(req.user?.id));

      res.json({
        success: true
      });
    } catch (error) {
      if (error instanceof RoleChangeError) {
        return res.status(400).json({ success: false, error: error.message });
      }
      log.error('client-management', 'Error in saveAccountTeam:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to save account team'
      });
    }  return;
  };


/**
 * Get list of Slack channels
 */
getSlackChannels = async (req: Request, res: Response) => {
    try {
      // Get all channels the bot is a member of
      const result = await this.slackClient.conversations.list({
        types: 'public_channel,private_channel',
        exclude_archived: true,
        limit: 1000
      });
  
      if (!result.channels) {
        return res.json({
          success: true,
          data: [],
          note: 'No channels found. The bot must be invited to channels to see them.'
        });
      }
  
      // Filter only channels where the bot is a member
      const channels = result.channels
        .filter((channel: any) => channel.is_member)
        .map((channel: any) => ({
          id: channel.id,
          name: channel.name,
          is_private: channel.is_private
        }));
  
      res.json({
        success: true,
        data: channels,
        note: channels.length === 0 ? 'Bot must be invited to channels. Use /invite @bot-name in desired channels.' : undefined
      });
    } catch (error: any) {
      log.error('client-management', 'Error fetching Slack channels:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch Slack channels',
        details: error.message
      });
    }  return;
  };






/**
 * Get list of Slack members with profile pictures from user table
 */
getSlackMembers = async (req: Request, res: Response) => {
    try {
      // Get users from database to get profile pictures and valid slack IDs
      const usersFromDb = await accountTeamService.getUsersWithSlackIds();
      const validSlackIds = new Set(usersFromDb.map(u => u.slack_id));
      const slackIdToUser = new Map(
        usersFromDb.map(u => [u.slack_id, { name: u.name, profile_picture: u.profile_picture }])
      );
  
      const result = await this.slackClient.users.list({
        limit: 1000
      });
  
      if (!result.members) {
        return res.json({
          success: true,
          data: []
        });
      }
  
      // Only include members that exist in our user table
      const members = result.members
        .filter((member: any) => 
          !member.deleted && 
          !member.is_bot && 
          member.id !== 'USLACKBOT' &&
          validSlackIds.has(member.id)
        )
        .map((member: any) => {
          const userInfo = slackIdToUser.get(member.id);
          return {
            id: member.id,
            name: userInfo?.name || member.real_name || member.name,
            profile_picture: userInfo?.profile_picture || member.profile?.image_72 || null
          };
        });
  
      res.json({
        success: true,
        data: members
      });
    } catch (error: any) {
      log.error('client-management', 'Error fetching Slack members:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch Slack members',
        details: error.message
      });
    }  return;
  };
  
  
  
  
  
  
  



}

export const accountTeamController = new AccountTeamController();