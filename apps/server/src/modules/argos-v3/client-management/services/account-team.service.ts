// apps/server/src/modules/argos-v3/client-management/services/account-team.service.ts
import { argosPool } from '../../../../config/database';
import { RowDataPacket, ResultSetHeader } from 'mysql2';
import { baseClientManagementService } from './base.service';
import { log } from '../../../../utils/log';
import type { WebsiteRole, WebsiteRoleHolder } from '@argos/types';
import { readRoleHolders, setWebsiteRole, setWebsiteRoleHolders, todayPacific } from '../../../clients/website-roles/service';
import { RoleChangeError } from '../../../clients/website-roles/roleChange';

interface AccountTeamData {
  slack_channel_id: string;
  product_data_analyst_slack_id: string | null;
  /**
   * Each role's single holder (the primary, when there are several). On save, undefined leaves the
   * role as it is; role_holders, when it names a role, takes precedence over these.
   */
  csm_slack_id?: string | null;
  sem_analyst_slack_id?: string | null;
  seo_analyst_slack_id?: string | null;
  sem_specialist_slack_id?: string | null;
  seo_specialist_slack_id?: string | null;
  /** On read: every current holder of each role, primary first, with their percentages. */
  role_holders_current?: Partial<Record<WebsiteRole, WebsiteRoleHolder[]>>;
  /**
   * On save: the full holder set for each role it names (several people, with percentages for all
   * or none) and the 'YYYY-MM-DD' it takes effect (today when absent). Roles it leaves out are
   * unchanged.
   */
  role_holders?: Partial<Record<WebsiteRole, {
    holders: Array<{ slackId: string; splitPct?: number }>;
    effectiveFrom?: string;
  }>>;
}

/** The roles with history, and the field each arrives in. */
const HISTORY_ROLE_FIELDS: Array<[WebsiteRole, keyof AccountTeamData]> = [
  ['CSM', 'csm_slack_id'],
  ['SEM_ANALYST', 'sem_analyst_slack_id'],
  ['SEM_SPECIALIST', 'sem_specialist_slack_id'],
  ['SEO_ANALYST', 'seo_analyst_slack_id'],
  ['SEO_SPECIALIST', 'seo_specialist_slack_id'],
];

interface UserWithSlackId {
    slack_id: string;
    name: string;
    profile_picture: string | null;
  }
class AccountTeamService {
  /**
   * Get account team for a website
   */
  async getAccountTeam(websiteId: number): Promise<AccountTeamData | null> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(`
        SELECT 
          slack_channel_id,
          csm_slack_id,
          sem_analyst_slack_id,
          seo_analyst_slack_id,
          product_data_analyst_slack_id,
          sem_specialist_slack_id,
          seo_specialist_slack_id
        FROM website_account_team
        WHERE website_id = ?
      `, [websiteId]);

      if (rows.length === 0) {
        return null;
      }

      return {
        role_holders_current: (await readRoleHolders(argosPool, websiteId)).get(websiteId) ?? {},
        slack_channel_id: rows[0]!.slack_channel_id,
        csm_slack_id: rows[0]!.csm_slack_id,
        sem_analyst_slack_id: rows[0]!.sem_analyst_slack_id,
        seo_analyst_slack_id: rows[0]!.seo_analyst_slack_id,
        product_data_analyst_slack_id: rows[0]!.product_data_analyst_slack_id,
        sem_specialist_slack_id: rows[0]!.sem_specialist_slack_id,
        seo_specialist_slack_id: rows[0]!.seo_specialist_slack_id
      };
    } catch (error) {
      log.error('client-management', 'Error fetching account team:', error);
      throw error;
    }
  }

  /**
   * Save account team for a website.
   *
   * The channel and Product Data Analyst are written here directly. Every role with history goes
   * through the role write path, so the history and the Slack column change together; all of it in
   * one transaction. A role named in role_holders gets that holder set (several people, with a
   * split) from its own effective date; otherwise its single *_slack_id field applies, if sent,
   * effective today.
   */
  async saveAccountTeam(websiteId: number, data: AccountTeamData, actorUserId: number): Promise<void> {
    const connection = await argosPool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(`
        INSERT INTO website_account_team (website_id, slack_channel_id, product_data_analyst_slack_id)
        VALUES (?, ?, ?)
        ON DUPLICATE KEY UPDATE
          slack_channel_id = VALUES(slack_channel_id),
          product_data_analyst_slack_id = VALUES(product_data_analyst_slack_id),
          updated_at = CURRENT_TIMESTAMP
      `, [websiteId, data.slack_channel_id, data.product_data_analyst_slack_id]);

      const effectiveFrom = todayPacific();
      const userIdFor = async (slackId: string): Promise<number> => {
        const [users] = await connection.query<RowDataPacket[]>('SELECT id FROM user WHERE slack_id = ?', [slackId]);
        if (users.length !== 1) {
          throw new RoleChangeError(`${users.length === 0 ? 'No user' : 'More than one user'} has the Slack ID ${slackId}`);
        }
        return Number(users[0]!.id);
      };
      for (const [role, field] of HISTORY_ROLE_FIELDS) {
        const change = data.role_holders?.[role];
        if (change !== undefined) {
          const resolved: Array<{ userId: number; splitPct?: number }> = [];
          for (const h of change.holders) {
            resolved.push({ userId: await userIdFor(h.slackId), ...(h.splitPct === undefined ? {} : { splitPct: h.splitPct }) });
          }
          await setWebsiteRoleHolders(connection, {
            websiteId, role, holders: resolved, effectiveFrom: change.effectiveFrom ?? effectiveFrom, actorUserId,
          });
          continue;
        }
        const slackId = data[field];
        if (slackId === undefined) continue;
        let userId: number | null = null;
        if (slackId) {
          const [users] = await connection.query<RowDataPacket[]>('SELECT id FROM user WHERE slack_id = ?', [slackId]);
          if (users.length !== 1) {
            throw new RoleChangeError(`${users.length === 0 ? 'No user' : 'More than one user'} has the Slack ID chosen for ${role}`);
          }
          userId = Number(users[0]!.id);
        }
        await setWebsiteRole(connection, { websiteId, role, userId, effectiveFrom, actorUserId });
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      log.error('client-management', 'Error saving account team:', error);
      throw error;
    } finally {
      connection.release();
    }

    try {
      await baseClientManagementService.updateWebsiteLastModified(websiteId);
      await baseClientManagementService.updateOnboardingCompletion(websiteId);
    } catch (error) {
      log.error('client-management', 'Error saving account team:', error);
      throw error;
    }
  }


/**
 * Get users with slack IDs and profile pictures
 */
async getUsersWithSlackIds(): Promise<UserWithSlackId[]> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(`
        SELECT slack_id, name, profile_picture
        FROM user
        WHERE slack_id IS NOT NULL AND slack_id != ''
      `);
  
      return rows.map(row => ({
        slack_id: row.slack_id,
        name: row.name,
        profile_picture: row.profile_picture
      }));
    } catch (error) {
      log.error('client-management', 'Error fetching users with slack IDs:', error);
      throw error;
    }
  }
  
  
  
  
  
  
  





}

export const accountTeamService = new AccountTeamService();