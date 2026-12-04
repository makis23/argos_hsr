// apps/server/src/modules/clients/website-roles/service.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { WebsiteRole, WebsiteRoleHolder } from '@argos/types';
import { RoleChangeError } from './roleChange';
import { planHolderChange, tenureStarts } from './holders';

/**
 * The current-holder Slack column on website_account_team for each role. Interpolated into SQL,
 * so a role must be a literal key of this map before it reaches a query.
 */
export const WEBSITE_ROLE_COLUMNS: Record<WebsiteRole, string> = {
  CSM: 'csm_slack_id',
  SEM_ANALYST: 'sem_analyst_slack_id',
  SEM_SPECIALIST: 'sem_specialist_slack_id',
  SEO_ANALYST: 'seo_analyst_slack_id',
  SEO_SPECIALIST: 'seo_specialist_slack_id',
};

/** Today's date in Pacific time, 'YYYY-MM-DD': the business day roles change on. */
export function todayPacific(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
}

/**
 * Every current holder of every role, by website, primary (highest percentage) first. The role
 * history is the source of truth; website_account_team only keeps the primary's Slack ID for
 * alerts. Team Directory and the Account Team step both read holders through this.
 */
export async function readRoleHolders(
  connection: Pick<PoolConnection, 'query'>,
  websiteId?: number,
): Promise<Map<number, Partial<Record<WebsiteRole, WebsiteRoleHolder[]>>>> {
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT r.website_id, r.role, r.user_id, r.split_pct, u.name, u.slack_id
       FROM website_role_assignment r
       JOIN user u ON u.id = r.user_id
      WHERE r.effective_to IS NULL ${websiteId === undefined ? '' : 'AND r.website_id = ?'}
      ORDER BY r.website_id, r.role, r.split_pct DESC`,
    websiteId === undefined ? [] : [websiteId],
  );
  const result = new Map<number, Partial<Record<WebsiteRole, WebsiteRoleHolder[]>>>();
  for (const r of rows) {
    const site = result.get(Number(r.website_id)) ?? {};
    const list = site[r.role as WebsiteRole] ?? [];
    list.push({
      userId: Number(r.user_id),
      name: String(r.name),
      slackId: String(r.slack_id ?? ''),
      splitPct: Number(r.split_pct),
      // Ordered by split_pct DESC, and the highest is unique by rule.
      isPrimary: list.length === 0,
    });
    site[r.role as WebsiteRole] = list;
    result.set(Number(r.website_id), site);
  }
  return result;
}

/**
 * The ONLY writer of website_role_assignment and of the role columns on website_account_team.
 * Replaces a role's whole holder set on a website (multi-holder plan) and keeps the two in step: the
 * history says who held the role, and with what share, on each day; the column holds the PRIMARY's
 * Slack ID (the single highest percentage) for the alerts that tag them.
 *
 * Must run inside the caller's transaction. The role's open stints are read FOR UPDATE, so two
 * concurrent changes to one website's role serialize and the open stints keep summing to 100.
 *
 * An empty holder list clears the role. Holders get the default near-even split unless every one
 * has a percentage. Throws RoleChangeError for caller mistakes (see validateHolders and
 * planHolderChange, or a holder with no Slack ID).
 */
export async function setWebsiteRoleHolders(
  connection: PoolConnection,
  change: {
    websiteId: number;
    role: WebsiteRole;
    holders: Array<{ userId: number; splitPct?: number }>;
    effectiveFrom: string;
    actorUserId: number;
  },
): Promise<void> {
  const column = WEBSITE_ROLE_COLUMNS[change.role];

  const slackOf = new Map<number, string>();
  if (change.holders.length > 0) {
    const [users] = await connection.query<RowDataPacket[]>(
      'SELECT id, slack_id FROM user WHERE id IN (?)',
      [change.holders.map((h) => h.userId)],
    );
    for (const u of users) if (u.slack_id) slackOf.set(Number(u.id), String(u.slack_id));
    const missing = change.holders.find((h) => !slackOf.has(h.userId));
    if (missing) throw new RoleChangeError(`User ${missing.userId} has no Slack ID, so alerts could not tag them`);
  }

  // Every stint of this website and role, locked: the open ones are changed, and the rest give each
  // holder's tenure for the default split.
  const [stintRows] = await connection.query<RowDataPacket[]>(
    `SELECT id, user_id, split_pct, DATE_FORMAT(effective_from, '%Y-%m-%d') AS effective_from,
            DATE_FORMAT(effective_to, '%Y-%m-%d') AS effective_to
       FROM website_role_assignment
      WHERE website_id = ? AND role = ?
      FOR UPDATE`,
    [change.websiteId, change.role],
  );
  const stints = stintRows.map((r) => ({
    id: Number(r.id),
    userId: Number(r.user_id),
    splitPct: Number(r.split_pct),
    effectiveFrom: String(r.effective_from),
    effectiveTo: r.effective_to === null ? null : String(r.effective_to),
  }));
  const open = stints.filter((s) => s.effectiveTo === null);

  const plan = planHolderChange(open, change.holders, tenureStarts(stints), change.effectiveFrom, todayPacific());

  for (const c of plan.close) {
    await connection.query('UPDATE website_role_assignment SET effective_to = ? WHERE id = ?', [c.effectiveTo, c.id]);
  }
  if (plan.open.length > 0) {
    await connection.query(
      'INSERT INTO website_role_assignment (website_id, role, user_id, split_pct, effective_from, created_by) VALUES ?',
      [plan.open.map((h) => [change.websiteId, change.role, h.userId, h.splitPct, change.effectiveFrom, change.actorUserId])],
    );
  }

  // A website with no account-team row gets a bare one; slack_channel_id stays NULL, which alerts
  // already treat the same as a missing row. Written even when the plan is a no-op, so a column that
  // had drifted from the history is put right.
  const primarySlackId = plan.primaryUserId === null ? null : slackOf.get(plan.primaryUserId) ?? null;
  await connection.query('INSERT IGNORE INTO website_account_team (website_id) VALUES (?)', [change.websiteId]);
  await connection.query(
    `UPDATE website_account_team SET ${column} = ?, updated_at = CURRENT_TIMESTAMP WHERE website_id = ?`,
    [primarySlackId, change.websiteId],
  );
}

/**
 * One person at 100% (or none, with null): the onboarding Account Team step and the single-person
 * Team Directory call. Replaces any split, so callers that only know one person must not send a
 * role that has several holders.
 */
export async function setWebsiteRole(
  connection: PoolConnection,
  change: { websiteId: number; role: WebsiteRole; userId: number | null; effectiveFrom: string; actorUserId: number },
): Promise<void> {
  await setWebsiteRoleHolders(connection, {
    websiteId: change.websiteId,
    role: change.role,
    holders: change.userId === null ? [] : [{ userId: change.userId }],
    effectiveFrom: change.effectiveFrom,
    actorUserId: change.actorUserId,
  });
}
