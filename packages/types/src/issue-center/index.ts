// packages/types/src/issue-center/index.ts
//
// Shapes the Issue Center screens render. These survive the swap from the
// placeholder rows to `GET /api/issue-analysis/issues`: the row below mirrors
// `IssueListItem` and adds only what the table displays.
import type { IssueModule, IssueRunStatus, IssueSeverity } from '../jobs/issues';

/**
 * How an issue moved inside the selected window. Not `IssueStatus` (open /
 * closed / stale): that says whether the issue exists, this says what happened
 * to it recently, which is what the dashboard reports.
 */
/**
 * What the issue's own data says happened — never the date picker. `null` means
 * none of them applies and the row shows no chip.
 */
export type IssueChange = 'new' | 'changed' | 'reopened' | 'stale';

/** The module names as the screens show them. */
export const ISSUE_MODULE_LABELS: Record<IssueModule, string> = {
  storefront: 'Storefront',
  product_data: 'Product Data',
  paid_search: 'Paid Search',
};

/** A row as the Issue Center table shows it. */
export interface IssueRow {
  fingerprint: string;
  title: string;
  severity: IssueSeverity;
  /** From the issue's own columns; null when none of the labels applies. */
  change: IssueChange | null;
  /**
   * True when this issue was seen by the most recent run of its own check on
   * its own website. Checks run on their own schedules — one website's two
   * checks were last 51 hours apart — so there is no single "latest run".
   */
  inLatestRun: boolean;
  /** `issues.check_key` — which check produced it. */
  checkKey: string;
  /** Resolved from `issues.client_id`; "Unknown client" when the join misses. */
  clientName: string;
  /** Resolved from `issues.website_id`; null when the website row is gone. */
  websiteName: string | null;
  /** Stored on the issue row by the writer, copied from the check definition. */
  module: IssueModule;
  area: string;
  /** Measure keys recorded for this issue — the chips beside the area. */
  measures: string[];
  /** From the check definition; not stored on the row. Empty when unknown. */
  nextStep: string;
  /** Percent move of the primary measure against its previous value. */
  delta?: number;
  /** Whether that move is in the right direction. */
  improving?: boolean;
  firstSeen: string;
  lastSeen: string;
  reopenCount: number;
  /**
   * `issues.blocks_trust` — this issue makes other numbers unreliable, so the
   * Data Trust control counts it.
   */
  blocksTrust: boolean;
  /** Why this matters, in plain language — the detail page's opening paragraph. */
  rationale: string;
  /**
   * How big it is — the primary measure, formatted. Absent when the check
   * recorded no measures for this issue.
   */
  scope?: string;
  /**
   * What it costs. Only the checks that measure money report this, so most
   * issues have none; the detail page omits the tile rather than inventing a
   * figure.
   */
  impact?: string;
  /** `issues.entity_type` — what the affected things are ("product", "campaign"). */
  unit?: string;
  /** `issues.occurrence_count` — confirmed sightings. */
  occurrences: number;
}

/** What All Issues sends. Everything is optional; nothing means "no filter". */
export interface IssueCenterListFilters {
  /** Absent means every website the reader can see — the All Clients view. */
  websiteId?: string;
  module?: IssueModule;
  /** One check's issues — Check Detail's list. */
  checkKey?: string;
  severity?: IssueSeverity;
  /**
   * 'unchanged' is the complement of the four labels — the rows the Status
   * column shows as Unchanged. 'data-trust' selects the issues that make other
   * numbers unreliable.
   */
  status?: IssueChange | 'unchanged' | 'data-trust';
  search?: string;
  /** Used only to decide what counts as 'new'. */
  days?: number;
  /**
   * Restricts the list to issues first seen within this many days. Separate
   * from `days`, which only labels: every open issue is re-confirmed on each
   * run, so filtering on when it was last seen would match everything.
   */
  firstSeenWithinDays?: number;
}

export interface IssueCenterListResult {
  issues: IssueRow[];
  /** Open issues in scope, before the filters narrow them. */
  total: number;
  /** First seen inside the window — the stat tile's change figure. */
  newInWindow: number;
}

/** The four headline figures, each with its own count inside the window. */
export interface IssueCenterSummary {
  open: number;
  openNew: number;
  closed: number;
  reopened: number;
  reopenedNew: number;
  critical: number;
  criticalNew: number;
}

/** One day of the window. `date` is an ISO date (UTC), oldest first. */
export interface IssueCenterTrendPoint {
  date: string;
  open: number;
  closed: number;
  reopened: number;
  critical: number;
}

export interface IssueCenterDashboard {
  /** The window these figures cover, in days. */
  days: number;
  summary: IssueCenterSummary;
  trend: IssueCenterTrendPoint[];
  recent: IssueRow[];
}

/**
 * The display areas a module is organised into, in the order the breakdown
 * strip shows them. These are the documented catalog areas, not the snake_case
 * values the writer stores — `ISSUE_AREA_LABELS` maps one to the other, so an
 * area with no issues still gets a card reading 0.
 */
export const ISSUE_MODULE_AREAS: Record<IssueModule, string[]> = {
  storefront: ['Technical', 'Content', 'Merchandising', 'Theme', 'Off-site'],
  product_data: ['Feed quality', 'GMC / MMC status', 'Product content'],
  paid_search: ['Account health', 'Budget & spend', 'Structure hygiene', 'Performance'],
};

/** Stored area value -> the catalog area it belongs under. */
export const ISSUE_AREA_LABELS: Record<string, string> = {
  technical: 'Technical',
  content: 'Content',
  merchandising: 'Merchandising',
  theme: 'Theme',
  off_site: 'Off-site',
  feed_quality: 'Feed quality',
  merchant_center_policy: 'GMC / MMC status',
  product_content: 'Product content',
  account_health: 'Account health',
  budget_spend: 'Budget & spend',
  structure_hygiene: 'Structure hygiene',
  performance: 'Performance',
};

/**
 * Where a reader came from, so a detail page's breadcrumb can send them back.
 * Shared by the two detail screens, the tables that link into them and the
 * screens that supply it.
 */
export interface IssueOrigin {
  label: string;
  path: string;
}

/** One row of the Checks tab. */
export interface IssueCheckRow {
  /** `check_definitions.id`, and the route segment for its detail page. */
  id: string;
  name: string;
  description: string;
  module: IssueModule;
  /** The catalog area label, already mapped. */
  area: string;
  /** Condition, Absence or Universal — Universal checks are the trust-blockers. */
  group: 'Condition' | 'Absence' | 'Universal';
  /** `check_definitions.enabled`. */
  enabled: boolean;
  /** Last run that produced a result, ISO, or null when it has never run. */
  lastRunAt: string | null;
  /** Open issues this check currently accounts for. */
  issueCount: number;
  /** True when the check has not confirmed a result recently enough. */
  stale: boolean;
}

export interface IssueChecksResult {
  checks: IssueCheckRow[];
  /** Checks with at least one open issue. */
  flagged: number;
}

/** One row of `issue_check_runs` — the check's run history. */
export interface IssueCheckRunRow {
  runId: number;
  /** When the run finished, ISO; its start when it never completed. */
  ranAt: string;
  status: IssueRunStatus;
  issuesFound: number;
  /** Why a failed or skipped run produced nothing, as the writer recorded it. */
  failureReason: string | null;
  /**
   * The run's own total for the check's primary measure, summed over the
   * observations it wrote. Null when the run wrote none.
   */
  measureTotal: number | null;
}

/** Open issue counts for one website — the selector's count chips. */
export interface IssueWebsiteCount {
  websiteId: string;
  open: number;
  critical: number;
  high: number;
}
