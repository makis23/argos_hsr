// packages/types/src/clients/website-roles.ts

/**
 * A delivery role on a website (Profitability by Client, Phase 1). Each has a current-holder Slack
 * column on website_account_team and a history in website_role_assignment.
 * Product Data Analyst is not one: it stays a Slack-only field with no history.
 */
export type WebsiteRole = 'CSM' | 'SEM_ANALYST' | 'SEM_SPECIALIST' | 'SEO_ANALYST' | 'SEO_SPECIALIST';

/** One current holder of a role on a website. */
export interface WebsiteRoleHolder {
  userId: number;
  name: string;
  slackId: string;
  /** Whole percentage of the role; a role's holders sum to 100. */
  splitPct: number;
  /** The single highest percentage: the holder alerts tag. */
  isPrimary: boolean;
}

/** Replace a role's holders on a website (Team Directory). */
export interface SetRoleHoldersRequest {
  /** Every holder after the change; empty clears the role. Give every holder a splitPct (summing
   *  to 100 with a single highest) or none, for the default near-even split. */
  holders: Array<{ slackId: string; splitPct?: number }>;
  /** 'YYYY-MM-DD' the change takes effect; defaults to today; never in the future. */
  effectiveFrom?: string;
}

/** A holder while being edited on screen. No splitPct means "default near-even split". */
export interface EditableRoleHolder {
  slackId: string;
  name: string;
  splitPct?: number;
}
