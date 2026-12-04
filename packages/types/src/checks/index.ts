// packages/types/src/checks/index.ts
//
// Types for the checks platform: scheduled checks whose findings are stored through the V2
// Issue Writer (issues / issue_check_runs / issue_observations / issue_measures) and, only
// when configured, delivered to Slack. The platform owns scheduling, per-client config,
// mutes and delivery; the issue writer owns the issue lifecycle.
import type { MerchantApiAggregateProductStatus } from '../index';

import type { IsoWeekday } from '../report-scheduler';
import type {
  IssueCheckDefinition,
  IssueFinding,
  IssueRunResult,
  IssueRunStatus,
  IssueSeverity,
  IssueStatus,
} from '../jobs/issues';

// ── Enums ────────────────────────────────────────────────────────────────────

export type CheckDataSource =
  | 'google_ads'
  | 'microsoft_ads'
  | 'google_merchant_center'
  | 'http'
  | 'semrush';

/**
 * Which deployment ran a batch. Only production writes issues; a development run evaluates
 * and records its would-be deliveries but never touches the issue tables.
 */
export type CheckEnvironment = 'production' | 'development';

/**
 * Where a check's issues go. `off` stores issues only. `test` posts to #test-channel with no
 * tags, `uat` to #_alerts_uat, `live` to each client's channel via website_account_team.
 * Outside production anything above `test` is downgraded to `test`.
 */
export type CheckDeliveryMode = 'off' | 'test' | 'uat' | 'live';

export type CheckScheduleFrequency = 'hourly' | 'daily' | 'weekly';

export type CheckRunStatus = 'queued' | 'running' | 'succeeded' | 'failed';

export type CheckRunTrigger = 'scheduled' | 'manual';

export type CheckDeliveryStatus = 'sent' | 'failed' | 'suppressed';

export type CheckMuteDuration = '24h' | '7d';

export type CheckSlackTagRole = 'sem_analyst' | 'product_data_analyst';

// ── Schedule ─────────────────────────────────────────────────────────────────

/** All times are UTC. */
export interface CheckSchedule {
  frequency: CheckScheduleFrequency;
  /** 'HH:MM'. For hourly only the minute is used. */
  time: string;
  /** Weekly only: the ISO weekdays it runs on. */
  weekdays: IsoWeekday[] | null;
}

// ── Authoring a check ────────────────────────────────────────────────────────

/** Static description of a check, declared in its code folder. */
export interface CheckMeta {
  /** Platform id, snake_case. Matches check_definitions.id. Never change it. */
  id: string;
  name: string;
  description: string;
  dataSource: CheckDataSource;
  /**
   * The issue definition the writer stores under. Changing checkKey, grain or the entity id a
   * check emits changes every fingerprint, so existing issues close and new ones open.
   */
  issue: IssueCheckDefinition;
  /** Used only when the check_definitions row is first created. */
  defaultSchedule: CheckSchedule;
  /** Which website_account_team role gets tagged on live delivery. */
  slackTagRole: CheckSlackTagRole;
}

/** One thing a check evaluates in a run: one issue-writer run scope. */
export interface CheckTarget {
  /** clients.record_id — the int key the issue tables use (clients.id may be a UUID). */
  clientId: number;
  websiteId: number;
  websiteName: string;
  clientName: string;
  /** The advertising or Merchant Center account checked. Issues close only for the same account. */
  accountRef: string | null;
}

export interface CheckRunContext {
  runId: number;
  environment: CheckEnvironment;
  /** Start of the batch, UTC. */
  startedAt: Date;
}

/** One issue found in this run, as handed to a check's Slack formatter. */
export interface CheckIssueForDelivery {
  fingerprint: string;
  finding: IssueFinding;
}

export interface CheckSlackMessage {
  /** Plain-text fallback for notifications. */
  text: string;
  /** Slack mrkdwn body. The runner appends the tags; do not add them here. */
  mrkdwn: string;
}

/**
 * What a check folder exports. The runner owns everything else: enable/disable, per-client
 * config, calling the issue writer, stale marking, mutes, notify days and delivery.
 */
export interface CheckModule<TTarget extends CheckTarget = CheckTarget> {
  meta: CheckMeta;
  /** Every target this check should look at. Database reads only — the manager UI calls it. */
  listTargets(ctx: CheckRunContext): Promise<TTarget[]>;
  /**
   * Evaluate one target and return the issue writer's result. Throw when the target could not
   * be checked (the writer records a failed run and closes nothing). Return `partial` when only
   * some of it was checked, so the writer doesn't close issues it didn't look at.
   */
  evaluate(target: TTarget, ctx: CheckRunContext): Promise<IssueRunResult>;
  formatSlackMessage(issue: CheckIssueForDelivery, target: TTarget): CheckSlackMessage;
}

// ── Alerts Manager API ───────────────────────────────────────────────────────

export interface CheckRunSummary {
  id: number;
  status: CheckRunStatus;
  triggeredBy: CheckRunTrigger;
  environment: CheckEnvironment;
  deliveryMode: CheckDeliveryMode;
  startedAt: string | null;
  completedAt: string | null;
  /** Targets whose writer run succeeded (or partially succeeded). */
  entitiesEvaluated: number;
  entitiesSkipped: number;
  entitiesErrored: number;
  /** Issues found this batch. */
  issuesFound: number;
  /** Of those, how many were not open before this batch. */
  issuesNew: number;
  issuesClosed: number;
  deliveriesSent: number;
  errorMessage: string | null;
  /** A test run: evaluated only, nothing written or posted. */
  isTest: boolean;
}

export interface CheckSummary {
  id: string;
  name: string;
  description: string | null;
  dataSource: CheckDataSource;
  issueCheckKey: string | null;
  enabled: boolean;
  schedule: CheckSchedule;
  deliveryMode: CheckDeliveryMode;
  nextRunAt: string | null;
  /** False when the row exists but this server has no code for it. */
  implemented: boolean;
  lastRun: CheckRunSummary | null;
}

/** An open or stale row from `issues`. */
export interface CheckIssueSummary {
  fingerprint: string;
  entityType: string;
  entityId: string | null;
  severity: IssueSeverity;
  status: IssueStatus;
  title: string;
  rationale: string;
  firstSeen: string;
  lastSeen: string;
  occurrenceCount: number;
  reopenCount: number;
}

export interface CheckClientRow {
  websiteId: number;
  websiteName: string;
  clientName: string;
  enabled: boolean;
  notifyDays: IsoWeekday[] | null;
  mutedUntil: string | null;
  muteDuration: CheckMuteDuration | null;
  additionalSlackHandle: string | null;
  /** Slack member id tagged on live delivery, from website_account_team. */
  notifySlackId: string | null;
  notifyName: string | null;
  issues: CheckIssueSummary[];
  /** Latest issue_check_runs row for this website. */
  lastRunStatus: IssueRunStatus | null;
  lastRunAt: string | null;
  lastRunReason: string | null;
}

export interface CheckDetail {
  check: CheckSummary;
  clients: CheckClientRow[];
}

export interface CheckRunDelivery {
  id: number;
  fingerprint: string | null;
  websiteId: number;
  websiteName: string;
  clientName: string;
  status: CheckDeliveryStatus;
  suppressReason: string | null;
  channelMode: CheckDeliveryMode;
  slackChannelId: string | null;
  messageText: string | null;
  createdAt: string;
}

export interface CheckRunDetail {
  run: CheckRunSummary;
  deliveries: CheckRunDelivery[];
}

export interface UpdateCheckRequest {
  enabled?: boolean;
  deliveryMode?: CheckDeliveryMode;
  schedule?: CheckSchedule;
}

export interface UpdateCheckClientRequest {
  enabled?: boolean;
  /** null resets to every run. */
  notifyDays?: IsoWeekday[] | null;
  additionalSlackHandle?: string | null;
}

export interface MuteCheckClientRequest {
  duration: CheckMuteDuration;
}

// ── Test runs ────────────────────────────────────────────────────────────────
// A test run evaluates a check on demand and keeps its findings on the run (check_runs.summary_json)
// for the Alerts Manager to show. It never writes issues and never posts to Slack.

export interface CheckTestRunRequest {
  /** Only these websites; omit for every target. */
  websiteIds?: number[];
}

export type CheckTestTargetStatus = 'findings' | 'clean' | 'skipped' | 'failed';

export interface CheckTestFinding {
  entityId: string;
  discriminator: string | null;
  severity: IssueSeverity;
  title: string;
  rationale: string;
  measures: Record<string, number>;
  /** Null when it was too large to keep. */
  payload: unknown;
  /** The Slack message this finding would post (mrkdwn, without tags). */
  slackPreview: string;
}

export interface CheckTestTargetResult {
  websiteId: number;
  websiteName: string;
  clientName: string;
  accountRef: string | null;
  status: CheckTestTargetStatus;
  /** Skip or failure reason. */
  reason: string | null;
  durationMs: number;
  findings: CheckTestFinding[];
}

/** What a test run keeps in check_runs.summary_json. */
export interface CheckTestRunSummary {
  mode: 'test';
  websiteIds: number[] | null;
  totalTargets: number;
  /** Filled in as the run progresses. */
  results: CheckTestTargetResult[];
  /** True when payloads were dropped to keep the run under the size limit. */
  payloadsTrimmed: boolean;
}

export interface CheckTestRunDetail {
  run: CheckRunSummary;
  checkId: string;
  websiteIds: number[] | null;
  totalTargets: number;
  results: CheckTestTargetResult[];
  payloadsTrimmed: boolean;
}

export * from './gmc-product-disapprovals';
export * from './feed-quality';
export * from './account-health';
export * from './high-spend-risk-nonbrand';
export * from './cpc-spike';
export * from './duplicate-reporting-label';
export * from './duplicate-reporting-label-microsoft';
export * from './conflicting-negative-keywords';
export * from './campaign-without-negative-list';
export * from './suspension-risk-violation';
export * from './campaign-without-negative-list-microsoft';
export * from './microsoft-account-health';
export * from './ad-disapproved';
export * from './semrush-site-audit';

// Moved from apps/server/src/modules/checks/checks/gmc-product-disapprovals/services/merchant-center.ts, apps/server/src/modules/checks/core/delivery.ts, apps/server/src/modules/checks/core/repository.ts, apps/server/src/modules/checks/core/runner.ts

export interface ShoppingEntry {
  channel: 'online' | 'local';
  status: MerchantApiAggregateProductStatus;
}

export interface DeliveryItem {
  issue: CheckIssueForDelivery;
  target: CheckTarget;
}

export interface CheckDefinitionRow {
  id: string;
  name: string;
  description: string | null;
  dataSource: CheckDataSource;
  entityLevel: string;
  enabled: boolean;
  schedule: CheckSchedule;
  deliveryMode: CheckDeliveryMode;
  nextRunAt: string | null;
  lockRunId: number | null;
  lockExpiresAt: string | null;
}

export interface CheckClientConfigRow {
  websiteId: number;
  enabled: boolean;
  notifyDays: IsoWeekday[] | null;
  mutedUntil: string | null;
  muteDuration: CheckMuteDuration | null;
  additionalSlackHandle: string | null;
}

export interface CheckRunRow {
  id: number;
  checkId: string;
  environment: CheckEnvironment;
  status: CheckRunStatus;
  deliveryMode: CheckDeliveryMode;
  /** Set for a test run. */
  test: { websiteIds: number[] | null } | null;
}

export interface StoredIssue extends CheckIssueSummary {
  websiteId: number | null;
}

export interface WebsiteInfo {
  websiteId: number;
  websiteName: string;
  clientName: string;
  notifySlackId: string | null;
  notifyName: string | null;
}

export interface RunOutcome {
  runId: number;
  status: 'succeeded' | 'failed' | 'skipped';
  message: string;
}
