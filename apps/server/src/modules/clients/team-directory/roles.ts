// apps/server/src/modules/clients/team-directory/roles.ts
import { TeamRole, WebsiteRole } from '@argos/types';

/**
 * Fixed whitelist mapping an API role name to its website_account_team column.
 * Column names are interpolated into SQL, so a role that is not a literal key
 * of this map must never reach the query builder.
 */
export const TEAM_ROLE_COLUMNS: Record<TeamRole, string> = {
  csm: 'csm_slack_id',
  seoAnalyst: 'seo_analyst_slack_id',
  seoSpecialist: 'seo_specialist_slack_id',
  semAnalyst: 'sem_analyst_slack_id',
  semSpecialist: 'sem_specialist_slack_id',
  productDataAnalyst: 'product_data_analyst_slack_id',
};

/**
 * The website role behind each Team Directory role, for the roles that keep
 * history (website_role_assignment). Product Data Analyst has none: it is a
 * Slack-only field.
 */
export const TEAM_ROLE_WEBSITE_ROLES: Record<TeamRole, WebsiteRole | null> = {
  csm: 'CSM',
  seoAnalyst: 'SEO_ANALYST',
  seoSpecialist: 'SEO_SPECIALIST',
  semAnalyst: 'SEM_ANALYST',
  semSpecialist: 'SEM_SPECIALIST',
  productDataAnalyst: null,
};

/**
 * Resolve an untrusted role string to a column name, or null if it is not a
 * known role. Uses hasOwnProperty so inherited keys ('constructor', 'toString')
 * cannot resolve to anything.
 */
export function resolveRoleColumn(role: string): string | null {
  if (!Object.prototype.hasOwnProperty.call(TEAM_ROLE_COLUMNS, role)) return null;
  return TEAM_ROLE_COLUMNS[role as TeamRole];
}
