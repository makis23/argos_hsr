// packages/types/src/jobs/issues.ts
export type IssueSeverity = 'critical' | 'high' | 'medium' | 'low';
export type IssueStatus = 'open' | 'closed' | 'stale';
export type IssueRunStatus = 'success' | 'failed' | 'partial' | 'skipped';
export type IssueModule = 'storefront' | 'product_data' | 'paid_search';
export type IssueClass = 'absence' | 'anomaly' | 'policy' | 'data_gap' | 'opportunity';

/** Fixed properties of one check. Lives as a constant in the check's own folder. */
export interface IssueCheckDefinition {
  checkKey: string;
  module: IssueModule;
  area: string;
  issueClass: IssueClass;
  /** Written to issues.entity_type. */
  grain: string;
  sourceSystem: string;
  primaryMeasureKey: string;
  blocksTrust: boolean;
  blocksReports: string[];
  staleAfterDays: number;
  nextStep: string;
}

export interface IssueRunScope {
  clientId: number;
  websiteId: number | null;
  accountRef: string | null;
}

export interface IssueFinding {
  /** Platform identifier, never a name. */
  entityId: string;
  discriminator?: string;
  severity: IssueSeverity;
  /** Truncated to 255 chars by the writer. */
  title: string;
  rationale: string;
  measures: Record<string, number>;
  payload: unknown;
}

/**
 * What a check's callback returns. A thrown error is the fourth outcome: 'failed'.
 * `note` is kept on a success run's failure_reason without stopping closure; `partial` wins over it.
 */
export type IssueRunResult =
  | { findings: IssueFinding[]; sourceDataAsof: Date | null; partial?: string; note?: string }
  | { skipped: string };

export interface IssueRunSummary {
  runId: number;
  status: IssueRunStatus;
  issuesFound: number;
  closed: number;
}

// ── Writer internals (server-only, but types live here per CLAUDE.md) ──

export interface PreparedFinding {
  fingerprint: string;
  /** Title already truncated. */
  finding: IssueFinding;
  measuresJson: string;
  payloadJson: string;
}

export interface CurrentIssueRow {
  fingerprint: string;
  status: IssueStatus;
  severity: IssueSeverity;
  /** account_ref of the run behind latest_observation_id; null when unknown. */
  accountRef: string | null;
}

export type IssueUpsertKind = 'insert' | 'update' | 'reopen';

export interface PlannedMeasure {
  key: string;
  value: number;
  prev: number | null;
}

export interface PlannedUpsert {
  kind: IssueUpsertKind;
  prepared: PreparedFinding;
  prevSeverity: IssueSeverity | null;
  measures: PlannedMeasure[];
}

export interface IssuePlan {
  upserts: PlannedUpsert[];
  closes: string[];
}
