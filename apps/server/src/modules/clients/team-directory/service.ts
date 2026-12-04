// apps/server/src/modules/clients/team-directory/service.ts
import { argosPool } from '../../../config/database';
import { RowDataPacket, ResultSetHeader } from 'mysql2';
import type { PoolConnection } from 'mysql2/promise';
import {
  TeamDirectoryResponse,
  ClientTeamEntry,
  SiteTeamEntry,
  SemServiceStatus,
  TeamAssignableUser,
  TeamRole,
  UpdateTeamAssignmentResult,
  WebsiteRole,
  WebsiteRoleHolder,
} from '@argos/types';
import { resolveRoleColumn, TEAM_ROLE_WEBSITE_ROLES } from './roles';
import { readRoleHolders, setWebsiteRole, setWebsiteRoleHolders, todayPacific } from '../website-roles/service';
import { RoleChangeError } from '../website-roles/roleChange';

/** Thrown for caller mistakes the route should surface as a 4xx, not a 500. */
export class TeamDirectoryRequestError extends Error {
  constructor(message: string, public readonly statusCode: number) {
    super(message);
    this.name = 'TeamDirectoryRequestError';
  }
}

function formatDateStr(raw: any): string | null {
  if (!raw) return null;
  const d = new Date(raw);
  if (isNaN(d.getTime())) return null;
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function computeSemInfo(
  accounts: { start_date: any; end_date: any }[]
): { status: SemServiceStatus; date: string | null } {
  if (accounts.length === 0) return { status: 'none', date: null };

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  let activeStart: Date | null = null;
  let upcomingStart: Date | null = null;
  let latestEnd: Date | null = null;

  for (const account of accounts) {
    if (!account.start_date) continue;
    const start = new Date(account.start_date);
    const end = account.end_date ? new Date(account.end_date) : null;

    if (start <= today && (end === null || end >= today)) {
      if (activeStart === null || start > activeStart) activeStart = start;
    } else if (start > today) {
      if (upcomingStart === null || start < upcomingStart) upcomingStart = start;
    } else if (end && end < today) {
      if (latestEnd === null || end > latestEnd) latestEnd = end;
    }
  }

  if (activeStart !== null) return { status: 'active', date: formatDateStr(activeStart) };
  if (upcomingStart !== null) return { status: 'upcoming', date: formatDateStr(upcomingStart) };
  if (latestEnd !== null) return { status: 'inactive', date: formatDateStr(latestEnd) };
  return { status: 'none', date: null };
}

/** The Team Directory role behind each website role (the inverse of TEAM_ROLE_WEBSITE_ROLES). */
const TEAM_ROLE_OF = Object.fromEntries(
  Object.entries(TEAM_ROLE_WEBSITE_ROLES).filter(([, w]) => w !== null).map(([t, w]) => [w, t]),
) as Record<WebsiteRole, TeamRole>;

/** Current holders by site, keyed by Team Directory role names. */
async function readHolders(
  connection: PoolConnection,
  siteId?: number,
): Promise<Map<number, Partial<Record<TeamRole, WebsiteRoleHolder[]>>>> {
  const byWebsiteRole = await readRoleHolders(connection, siteId);
  const result = new Map<number, Partial<Record<TeamRole, WebsiteRoleHolder[]>>>();
  for (const [site, roles] of byWebsiteRole) {
    result.set(site, Object.fromEntries(
      Object.entries(roles).map(([role, holders]) => [TEAM_ROLE_OF[role as WebsiteRole], holders]),
    ));
  }
  return result;
}

class TeamDirectoryService {
  async getTeamDirectory(): Promise<TeamDirectoryResponse> {
    const connection = await argosPool.getConnection();
    try {
      const [rows] = await connection.execute<RowDataPacket[]>(`
        SELECT
          c.id          AS client_id,
          c.name        AS client_name,
          c.status      AS client_status,
          w.id          AS site_id,
          w.name        AS site_name,
          w.domain      AS site_domain,
          w.seo_start,
          u_csm.name    AS csm_name,
          u_seo.name    AS seo_name,
          u_sem.name    AS sem_name,
          u_sems.name   AS sem_specialist_name,
          u_seos.name   AS seo_specialist_name,
          u_pd.name     AS pd_name,
          wat.csm_slack_id,
          wat.seo_analyst_slack_id,
          wat.sem_analyst_slack_id,
          wat.sem_specialist_slack_id,
          wat.seo_specialist_slack_id,
          wat.product_data_analyst_slack_id
        FROM clients c
        LEFT JOIN websites w ON CAST(w.client_id AS CHAR) = c.id
        LEFT JOIN website_account_team wat ON wat.website_id = w.id
        LEFT JOIN user u_csm ON u_csm.slack_id = wat.csm_slack_id
        LEFT JOIN user u_seo ON u_seo.slack_id = wat.seo_analyst_slack_id
        LEFT JOIN user u_sem ON u_sem.slack_id = wat.sem_analyst_slack_id
        LEFT JOIN user u_sems ON u_sems.slack_id = wat.sem_specialist_slack_id
        LEFT JOIN user u_seos ON u_seos.slack_id = wat.seo_specialist_slack_id
        LEFT JOIN user u_pd  ON u_pd.slack_id  = wat.product_data_analyst_slack_id
        ORDER BY c.name, w.name
      `);

      const holdersBySite = await readHolders(connection);

      const [googleRows] = await connection.execute<RowDataPacket[]>(`
        SELECT site_id, start_date, end_date FROM google_accounts
      `);

      const [bingRows] = await connection.execute<RowDataPacket[]>(`
        SELECT site_id, start_date, end_date FROM bing_accounts
      `);

      const googleBySite = new Map<number, { start_date: any; end_date: any }[]>();
      for (const row of googleRows) {
        if (!googleBySite.has(row.site_id)) googleBySite.set(row.site_id, []);
        googleBySite.get(row.site_id)!.push({ start_date: row.start_date, end_date: row.end_date });
      }

      const bingBySite = new Map<number, { start_date: any; end_date: any }[]>();
      for (const row of bingRows) {
        if (!bingBySite.has(row.site_id)) bingBySite.set(row.site_id, []);
        bingBySite.get(row.site_id)!.push({ start_date: row.start_date, end_date: row.end_date });
      }

      const clientMap = new Map<string, ClientTeamEntry>();
      const activeClients: ClientTeamEntry[] = [];
      const formerClients: ClientTeamEntry[] = [];

      for (const row of rows) {
        if (!clientMap.has(row.client_id)) {
          const entry: ClientTeamEntry = {
            clientId: row.client_id,
            clientName: row.client_name,
            sites: []
          };
          clientMap.set(row.client_id, entry);
          if (row.client_status === 'Active') {
            activeClients.push(entry);
          } else {
            formerClients.push(entry);
          }
        }

        if (!row.site_id) continue;

        const googleInfo = computeSemInfo(googleBySite.get(row.site_id) || []);
        const bingInfo = computeSemInfo(bingBySite.get(row.site_id) || []);

        const siteEntry: SiteTeamEntry = {
          siteId: row.site_id,
          siteName: row.site_name,
          siteDomain: row.site_domain,
          seoStatus: row.seo_start ? 'active' : 'none',
          seoDate: formatDateStr(row.seo_start),
          semGoogleStatus: googleInfo.status,
          semGoogleDate: googleInfo.date,
          semMicrosoftStatus: bingInfo.status,
          semMicrosoftDate: bingInfo.date,
          productDataStatus: row.product_data_analyst_slack_id ? 'active' : 'none',
          csm: row.csm_name || null,
          seoAnalyst: row.seo_name || null,
          semAnalyst: row.sem_name || null,
          semSpecialist: row.sem_specialist_name || null,
          seoSpecialist: row.seo_specialist_name || null,
          productDataAnalyst: row.pd_name || null,
          csmSlackId: row.csm_slack_id || null,
          seoAnalystSlackId: row.seo_analyst_slack_id || null,
          semAnalystSlackId: row.sem_analyst_slack_id || null,
          semSpecialistSlackId: row.sem_specialist_slack_id || null,
          seoSpecialistSlackId: row.seo_specialist_slack_id || null,
          productDataAnalystSlackId: row.product_data_analyst_slack_id || null,
          holders: holdersBySite.get(row.site_id) ?? {},
        };

        clientMap.get(row.client_id)!.sites.push(siteEntry);
      }

      return { activeClients, formerClients };
    } finally {
      connection.release();
    }
  }

  /** Everyone who can be assigned to a role — any user with a Slack ID. */
  async getAssignableUsers(): Promise<TeamAssignableUser[]> {
    const connection = await argosPool.getConnection();
    try {
      const [rows] = await connection.execute<RowDataPacket[]>(`
        SELECT slack_id, name, profile_picture
        FROM user
        WHERE slack_id IS NOT NULL AND slack_id != ''
        ORDER BY name
      `);
      return rows.map(row => ({
        slackId: row.slack_id,
        name: row.name,
        profilePicture: row.profile_picture || null,
      }));
    } finally {
      connection.release();
    }
  }

  /**
   * Assign (or clear, with slackId = null) one role on one site.
   * Only the named role's column is written — other roles are left untouched.
   *
   * Roles with history go through setWebsiteRole, effective `effectiveFrom`
   * (default today), so the history and the Slack column change together.
   * Product Data Analyst has no history and keeps the direct write below.
   */
  async updateAssignment(
    siteId: number,
    role: string,
    slackId: string | null,
    effectiveFrom: string | undefined,
    actorUserId: number
  ): Promise<UpdateTeamAssignmentResult> {
    const column = resolveRoleColumn(role);
    if (!column) {
      throw new TeamDirectoryRequestError(`Unknown team role: ${role}`, 400);
    }
    const websiteRole = TEAM_ROLE_WEBSITE_ROLES[role as TeamRole];
    if (websiteRole !== null) {
      return this.updateRoleWithHistory(
        siteId, role as TeamRole, websiteRole, slackId, effectiveFrom ?? todayPacific(), actorUserId
      );
    }

    const connection = await argosPool.getConnection();
    try {
      const [siteRows] = await connection.execute<RowDataPacket[]>(
        'SELECT id FROM websites WHERE id = ?',
        [siteId]
      );
      if (siteRows.length === 0) {
        throw new TeamDirectoryRequestError(`Site ${siteId} not found`, 404);
      }

      let name: string | null = null;
      if (slackId !== null) {
        const [userRows] = await connection.execute<RowDataPacket[]>(
          'SELECT name FROM user WHERE slack_id = ? LIMIT 1',
          [slackId]
        );
        if (userRows.length === 0) {
          throw new TeamDirectoryRequestError('No user found with that Slack ID', 400);
        }
        name = userRows[0]!.name;
      }

      const [existing] = await connection.execute<RowDataPacket[]>(
        'SELECT website_id FROM website_account_team WHERE website_id = ?',
        [siteId]
      );

      if (existing.length > 0) {
        // `column` is a literal from the TEAM_ROLE_COLUMNS whitelist, never user input.
        await connection.execute<ResultSetHeader>(
          `UPDATE website_account_team
           SET ${column} = ?, updated_at = CURRENT_TIMESTAMP
           WHERE website_id = ?`,
          [slackId, siteId]
        );
      } else {
        try {
          await connection.execute<ResultSetHeader>(
            `INSERT INTO website_account_team (website_id, ${column}) VALUES (?, ?)`,
            [siteId, slackId]
          );
        } catch (error: any) {
          if (error?.code === 'ER_NO_DEFAULT_FOR_FIELD') {
            throw new TeamDirectoryRequestError(
              'This site has no account team record yet, and one cannot be created from ' +
                'the Team Directory. Set the team up in Client Management first.',
              409
            );
          }
          throw error;
        }
      }

      return { siteId, role: role as TeamRole, slackId, name };
    } finally {
      connection.release();
    }
  }

  /**
   * Replace a role's holders on a site (multi-holder plan): each by Slack ID, with percentages for
   * all or none (the default near-even split). Returns the role's holders afterwards.
   */
  async updateRoleHolders(
    siteId: number,
    role: string,
    holders: Array<{ slackId: string; splitPct?: number }>,
    effectiveFrom: string | undefined,
    actorUserId: number
  ): Promise<WebsiteRoleHolder[]> {
    if (resolveRoleColumn(role) === null) throw new TeamDirectoryRequestError(`Unknown team role: ${role}`, 400);
    const websiteRole = TEAM_ROLE_WEBSITE_ROLES[role as TeamRole];
    if (websiteRole === null) throw new TeamDirectoryRequestError(`${role} keeps a single Slack assignment`, 400);

    const connection = await argosPool.getConnection();
    try {
      const [siteRows] = await connection.execute<RowDataPacket[]>('SELECT id FROM websites WHERE id = ?', [siteId]);
      if (siteRows.length === 0) throw new TeamDirectoryRequestError(`Site ${siteId} not found`, 404);

      const resolved: Array<{ userId: number; splitPct?: number }> = [];
      for (const holder of holders) {
        const [userRows] = await connection.execute<RowDataPacket[]>('SELECT id FROM user WHERE slack_id = ?', [holder.slackId]);
        if (userRows.length !== 1) {
          throw new TeamDirectoryRequestError(
            userRows.length === 0 ? 'No user found with that Slack ID' : 'More than one user has that Slack ID',
            400
          );
        }
        resolved.push({ userId: Number(userRows[0]!.id), ...(holder.splitPct === undefined ? {} : { splitPct: holder.splitPct }) });
      }

      await connection.beginTransaction();
      try {
        await setWebsiteRoleHolders(connection, {
          websiteId: siteId, role: websiteRole, holders: resolved, effectiveFrom: effectiveFrom ?? todayPacific(), actorUserId,
        });
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        if (error instanceof RoleChangeError) throw new TeamDirectoryRequestError(error.message, 400);
        throw error;
      }
      return (await readHolders(connection, siteId)).get(siteId)?.[role as TeamRole] ?? [];
    } finally {
      connection.release();
    }
  }

  private async updateRoleWithHistory(
    siteId: number,
    role: TeamRole,
    websiteRole: WebsiteRole,
    slackId: string | null,
    effectiveFrom: string,
    actorUserId: number
  ): Promise<UpdateTeamAssignmentResult> {
    const connection = await argosPool.getConnection();
    try {
      const [siteRows] = await connection.execute<RowDataPacket[]>(
        'SELECT id FROM websites WHERE id = ?',
        [siteId]
      );
      if (siteRows.length === 0) {
        throw new TeamDirectoryRequestError(`Site ${siteId} not found`, 404);
      }

      let userId: number | null = null;
      let name: string | null = null;
      if (slackId !== null) {
        const [userRows] = await connection.execute<RowDataPacket[]>(
          'SELECT id, name FROM user WHERE slack_id = ?',
          [slackId]
        );
        if (userRows.length !== 1) {
          throw new TeamDirectoryRequestError(
            userRows.length === 0 ? 'No user found with that Slack ID' : 'More than one user has that Slack ID',
            400
          );
        }
        userId = Number(userRows[0]!.id);
        name = userRows[0]!.name;
      }

      await connection.beginTransaction();
      try {
        await setWebsiteRole(connection, { websiteId: siteId, role: websiteRole, userId, effectiveFrom, actorUserId });
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        if (error instanceof RoleChangeError) throw new TeamDirectoryRequestError(error.message, 400);
        throw error;
      }

      return { siteId, role, slackId, name };
    } finally {
      connection.release();
    }
  }
}

export const teamDirectoryService = new TeamDirectoryService();
