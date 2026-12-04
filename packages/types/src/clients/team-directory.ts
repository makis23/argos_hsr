// packages/types/src/clients/team-directory.ts
import type { WebsiteRoleHolder } from './website-roles';

export type SemServiceStatus = 'active' | 'upcoming' | 'inactive' | 'none';
export type BinaryServiceStatus = 'active' | 'none';

/** Roles on website_account_team that can be reassigned from the Team Directory. */
export type TeamRole =
  | 'csm' | 'seoAnalyst' | 'seoSpecialist' | 'semAnalyst' | 'semSpecialist' | 'productDataAnalyst';

export interface SiteTeamEntry {
  siteId: number;
  siteName: string;
  siteDomain: string;
  seoStatus: BinaryServiceStatus;
  seoDate: string | null;
  semGoogleStatus: SemServiceStatus;
  semGoogleDate: string | null;
  semMicrosoftStatus: SemServiceStatus;
  semMicrosoftDate: string | null;
  productDataStatus: BinaryServiceStatus;
  csm: string | null;
  seoAnalyst: string | null;
  semAnalyst: string | null;
  semSpecialist: string | null;
  seoSpecialist: string | null;
  productDataAnalyst: string | null;
  /** Slack IDs backing each role, so assignment dropdowns can show the current selection. */
  csmSlackId: string | null;
  seoAnalystSlackId: string | null;
  semAnalystSlackId: string | null;
  semSpecialistSlackId: string | null;
  seoSpecialistSlackId: string | null;
  productDataAnalystSlackId: string | null;
  /** Every current holder of each role with history, primary first. The single-name fields above
   *  are the primary's. Product Data Analyst has no entry. */
  holders: Partial<Record<TeamRole, WebsiteRoleHolder[]>>;
}

export interface ClientTeamEntry {
  clientId: string;
  clientName: string;
  sites: SiteTeamEntry[];
}

export interface TeamDirectoryResponse {
  activeClients: ClientTeamEntry[];
  formerClients: ClientTeamEntry[];
}

/** A person who can be assigned to a role (any user with a Slack ID). */
export interface TeamAssignableUser {
  slackId: string;
  name: string;
  profilePicture: string | null;
}

export interface UpdateTeamAssignmentRequest {
  role: TeamRole;
  /** null clears the assignment. */
  slackId: string | null;
  /**
   * 'YYYY-MM-DD' the change takes effect, for roles with history (every role but
   * productDataAnalyst). Defaults to today; may be in the past, never the future.
   */
  effectiveFrom?: string;
}

export interface UpdateTeamAssignmentResult {
  siteId: number;
  role: TeamRole;
  slackId: string | null;
  /** Display name for the newly assigned user, null when cleared. */
  name: string | null;
}

// Moved from apps/client/src/modules/clients/team-directory/filters.ts

export type ClientStatus = 'Active' | 'Former';

/** One table row: a site, flattened together with its client. */
export interface FlatSite extends SiteTeamEntry {
  clientId: string;
  clientName: string;
  clientStatus: ClientStatus;
}
