// apps/server/src/modules/checks/core/repository.ts
//
// Every query the checks platform runs. Datetimes are written as UTC strings and read back
// as ISO strings (see schedule.ts) so the host's timezone never shifts them.

import { RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import type {
  CheckDataSource,
  CheckDeliveryMode,
  CheckDeliveryStatus,
  CheckEnvironment,
  CheckIssueSummary,
  CheckMeta,
  CheckMuteDuration,
  CheckRunStatus,
  CheckRunSummary,
  CheckRunTrigger,
  CheckSchedule,
  CheckScheduleFrequency,
  CheckTestRunDetail,
  CheckTestRunSummary,
  IsoWeekday,
  IssueRunStatus,
  IssueSeverity,
  IssueStatus,
  CheckDefinitionRow,
  CheckClientConfigRow,
  CheckRunRow,
  StoredIssue,
  WebsiteInfo,
} from '@argos/types';
import { argosPool } from '../../../config/database';
import { SQL_UTC, toSqlUtc } from './schedule';

// ── Definitions ──────────────────────────────────────────────────────────────


const DEFINITION_COLUMNS = `
  id, name, description, data_source, entity_level, enabled,
  schedule_frequency, TIME_FORMAT(schedule_time, '%H:%i') AS schedule_time, schedule_weekdays,
  delivery_mode, ${SQL_UTC('next_run_at')} AS next_run_at,
  lock_run_id, ${SQL_UTC('lock_expires_at')} AS lock_expires_at`;

function mapDefinition(row: RowDataPacket): CheckDefinitionRow {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    dataSource: row.data_source,
    entityLevel: row.entity_level,
    enabled: row.enabled === 1,
    schedule: {
      frequency: row.schedule_frequency as CheckScheduleFrequency,
      time: row.schedule_time,
      weekdays: (row.schedule_weekdays as IsoWeekday[] | null) ?? null,
    },
    deliveryMode: row.delivery_mode,
    nextRunAt: row.next_run_at,
    lockRunId: row.lock_run_id,
    lockExpiresAt: row.lock_expires_at,
  };
}

/**
 * Creates the row for any check that exists in code but not yet in the table. New checks
 * start enabled with Slack delivery off. Existing rows are left alone except name,
 * description, data source and entity level, which the code owns.
 */
export async function syncDefinitions(metas: CheckMeta[]): Promise<void> {
  for (const meta of metas) {
    await argosPool.query(
      `INSERT INTO check_definitions
         (id, name, description, data_source, entity_level, enabled,
          schedule_frequency, schedule_time, schedule_weekdays, delivery_mode)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 'off')
       ON DUPLICATE KEY UPDATE
         name = VALUES(name), description = VALUES(description),
         data_source = VALUES(data_source), entity_level = VALUES(entity_level)`,
      [
        meta.id,
        meta.name,
        meta.description,
        meta.dataSource,
        // entity_level holds the issue grain (issues.entity_type) for display.
        meta.issue.grain,
        meta.defaultSchedule.frequency,
        meta.defaultSchedule.time,
        meta.defaultSchedule.weekdays ? JSON.stringify(meta.defaultSchedule.weekdays) : null,
      ],
    );
  }
}

export async function listDefinitions(): Promise<CheckDefinitionRow[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT ${DEFINITION_COLUMNS} FROM check_definitions ORDER BY name`,
  );
  return rows.map(mapDefinition);
}

export async function getDefinition(checkId: string): Promise<CheckDefinitionRow | null> {
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT ${DEFINITION_COLUMNS} FROM check_definitions WHERE id = ?`,
    [checkId],
  );
  return rows[0] ? mapDefinition(rows[0]) : null;
}

export async function updateDefinition(
  checkId: string,
  patch: { enabled?: boolean; deliveryMode?: CheckDeliveryMode; schedule?: CheckSchedule; nextRunAt?: Date | null },
  userId: number | null,
): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [];
  if (patch.enabled !== undefined) {
    sets.push('enabled = ?');
    params.push(patch.enabled ? 1 : 0);
  }
  if (patch.deliveryMode !== undefined) {
    sets.push('delivery_mode = ?');
    params.push(patch.deliveryMode);
  }
  if (patch.schedule !== undefined) {
    sets.push('schedule_frequency = ?', 'schedule_time = ?', 'schedule_weekdays = ?');
    params.push(
      patch.schedule.frequency,
      patch.schedule.time,
      patch.schedule.frequency === 'weekly' ? JSON.stringify(patch.schedule.weekdays ?? []) : null,
    );
  }
  if (patch.nextRunAt !== undefined) {
    sets.push('next_run_at = ?');
    params.push(patch.nextRunAt ? toSqlUtc(patch.nextRunAt) : null);
  }
  if (sets.length === 0) return;
  sets.push('updated_by = ?');
  params.push(userId);
  params.push(checkId);
  await argosPool.query(`UPDATE check_definitions SET ${sets.join(', ')} WHERE id = ?`, params);
}

/**
 * Moves the check to its next slot and, when `lockUntil` is given, takes the run lock — in one
 * conditional write, so two dispatcher ticks can't both claim the same slot.
 */
export async function claimDueSlot(
  checkId: string,
  expectedNextRunAt: string,
  nextRunAt: Date,
  lockUntil: Date | null,
): Promise<boolean> {
  const lockSql = lockUntil ? ', lock_run_id = NULL, lock_expires_at = ?' : '';
  const params: unknown[] = [toSqlUtc(nextRunAt)];
  if (lockUntil) params.push(toSqlUtc(lockUntil));
  params.push(checkId, expectedNextRunAt);
  const [result] = await argosPool.query<ResultSetHeader>(
    `UPDATE check_definitions SET next_run_at = ?${lockSql}
      WHERE id = ? AND ${SQL_UTC('next_run_at')} = ?`,
    params,
  );
  return result.affectedRows === 1;
}

export async function setLockRun(checkId: string, runId: number): Promise<void> {
  await argosPool.query('UPDATE check_definitions SET lock_run_id = ? WHERE id = ?', [runId, checkId]);
}

/** Clears a lock taken for a run that was never enqueued. */
export async function clearLock(checkId: string): Promise<void> {
  await argosPool.query(
    'UPDATE check_definitions SET lock_run_id = NULL, lock_expires_at = NULL WHERE id = ?',
    [checkId],
  );
}

export async function releaseLock(checkId: string, runId: number): Promise<void> {
  await argosPool.query(
    `UPDATE check_definitions SET lock_run_id = NULL, lock_expires_at = NULL
      WHERE id = ? AND lock_run_id = ?`,
    [checkId, runId],
  );
}

// ── Per-client config ────────────────────────────────────────────────────────


export async function getClientConfigs(checkId: string): Promise<Map<number, CheckClientConfigRow>> {
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT website_id, enabled, notify_days,
            IF(muted_until > UTC_TIMESTAMP(), ${SQL_UTC('muted_until')}, NULL) AS muted_until,
            IF(muted_until > UTC_TIMESTAMP(), mute_duration, NULL) AS mute_duration,
            additional_slack_handle
       FROM check_client_config WHERE check_id = ?`,
    [checkId],
  );
  const map = new Map<number, CheckClientConfigRow>();
  for (const row of rows) {
    map.set(row.website_id, {
      websiteId: row.website_id,
      enabled: row.enabled === 1,
      notifyDays: (row.notify_days as IsoWeekday[] | null) ?? null,
      mutedUntil: row.muted_until,
      muteDuration: row.mute_duration,
      additionalSlackHandle: row.additional_slack_handle,
    });
  }
  return map;
}

/** Upserts the fields given; a missing row means default behaviour, so rows appear only on first change. */
export async function upsertClientConfig(
  checkId: string,
  websiteId: number,
  patch: {
    enabled?: boolean;
    notifyDays?: IsoWeekday[] | null;
    additionalSlackHandle?: string | null;
    mute?: { until: Date; duration: CheckMuteDuration } | null;
  },
  userId: number | null,
): Promise<void> {
  const columns: string[] = [];
  const values: unknown[] = [];
  if (patch.enabled !== undefined) {
    columns.push('enabled');
    values.push(patch.enabled ? 1 : 0);
  }
  if (patch.notifyDays !== undefined) {
    columns.push('notify_days');
    values.push(patch.notifyDays === null ? null : JSON.stringify(patch.notifyDays));
  }
  if (patch.additionalSlackHandle !== undefined) {
    columns.push('additional_slack_handle');
    values.push(patch.additionalSlackHandle);
  }
  if (patch.mute !== undefined) {
    columns.push('muted_until', 'mute_duration', 'muted_by');
    values.push(
      patch.mute ? toSqlUtc(patch.mute.until) : null,
      patch.mute ? patch.mute.duration : null,
      patch.mute ? userId : null,
    );
  }
  if (columns.length === 0) return;
  columns.push('updated_by');
  values.push(userId);

  await argosPool.query(
    `INSERT INTO check_client_config (check_id, website_id, ${columns.join(', ')})
     VALUES (?, ?, ${columns.map(() => '?').join(', ')})
     ON DUPLICATE KEY UPDATE ${columns.map((c) => `${c} = VALUES(${c})`).join(', ')}`,
    [checkId, websiteId, ...values],
  );
}

// ── Runs ─────────────────────────────────────────────────────────────────────

export async function createRun(params: {
  checkId: string;
  environment: CheckEnvironment;
  triggeredBy: CheckRunTrigger;
  userId: number | null;
  deliveryMode: CheckDeliveryMode;
  scheduledFor: string | null;
}): Promise<number> {
  const [result] = await argosPool.query<ResultSetHeader>(
    `INSERT INTO check_runs
       (check_id, environment, triggered_by, triggered_by_user, status, delivery_mode, scheduled_for)
     VALUES (?, ?, ?, ?, 'queued', ?, ?)`,
    [
      params.checkId,
      params.environment,
      params.triggeredBy,
      params.userId,
      params.deliveryMode,
      params.scheduledFor ? params.scheduledFor.slice(0, 19).replace('T', ' ') : null,
    ],
  );
  return result.insertId;
}

/**
 * A test run: created with summary_json.mode = 'test', so the runner evaluates only and keeps
 * findings on the run. Delivery is off; the issue tables are never touched.
 */
export async function createTestRun(params: {
  checkId: string;
  environment: CheckEnvironment;
  userId: number | null;
  websiteIds: number[] | null;
}): Promise<number> {
  const summary: CheckTestRunSummary = {
    mode: 'test',
    websiteIds: params.websiteIds,
    totalTargets: 0,
    results: [],
    payloadsTrimmed: false,
  };
  const [result] = await argosPool.query<ResultSetHeader>(
    `INSERT INTO check_runs
       (check_id, environment, triggered_by, triggered_by_user, status, delivery_mode, scheduled_for, summary_json)
     VALUES (?, ?, 'manual', ?, 'queued', 'off', NULL, ?)`,
    [params.checkId, params.environment, params.userId, JSON.stringify(summary)],
  );
  return result.insertId;
}

/** Saves a test run's progress while it runs. */
export async function updateRunSummary(runId: number, summary: Record<string, unknown>): Promise<void> {
  await argosPool.query('UPDATE check_runs SET summary_json = ? WHERE id = ?', [JSON.stringify(summary), runId]);
}

function parseSummary(value: unknown): Record<string, any> | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return value as Record<string, any>;
  try {
    return JSON.parse(String(value));
  } catch {
    return null;
  }
}

export async function getRunRow(runId: number): Promise<CheckRunRow | null> {
  const [rows] = await argosPool.query<RowDataPacket[]>(
    'SELECT id, check_id, environment, status, delivery_mode, summary_json FROM check_runs WHERE id = ?',
    [runId],
  );
  const row = rows[0];
  if (!row) return null;
  const summary = parseSummary(row.summary_json);
  return {
    id: row.id,
    checkId: row.check_id,
    environment: row.environment,
    status: row.status,
    deliveryMode: row.delivery_mode,
    test: summary?.mode === 'test' ? { websiteIds: Array.isArray(summary.websiteIds) ? summary.websiteIds : null } : null,
  };
}

export async function getTestRun(runId: number): Promise<CheckTestRunDetail | null> {
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT check_id, summary_json, ${runColumns()} FROM check_runs WHERE id = ?`,
    [runId],
  );
  const row = rows[0];
  if (!row) return null;
  const summary = parseSummary(row.summary_json) as CheckTestRunSummary | null;
  if (summary?.mode !== 'test') return null;
  return {
    run: mapRun(row),
    checkId: row.check_id,
    websiteIds: summary.websiteIds ?? null,
    totalTargets: summary.totalTargets ?? 0,
    results: summary.results ?? [],
    payloadsTrimmed: !!summary.payloadsTrimmed,
  };
}

/** Recent test runs of one check, newest first. */
export async function listTestRuns(checkId: string, limit = 10): Promise<CheckRunSummary[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT ${runColumns()} FROM check_runs
      WHERE check_id = ? AND JSON_UNQUOTE(JSON_EXTRACT(summary_json, '$.mode')) = 'test'
      ORDER BY id DESC LIMIT ${Math.max(1, Math.min(50, limit))}`,
    [checkId],
  );
  return rows.map(mapRun);
}

/** queued → running. Returns false if another worker already took it (Cloud Tasks can redeliver). */
export async function markRunStarted(runId: number, workerInstance: string): Promise<boolean> {
  const [result] = await argosPool.query<ResultSetHeader>(
    `UPDATE check_runs SET status = 'running', started_at = UTC_TIMESTAMP(), worker_instance = ?
      WHERE id = ? AND status = 'queued'`,
    [workerInstance, runId],
  );
  return result.affectedRows === 1;
}

// check_runs keeps its original column names: findings_open / findings_new / findings_resolved
// hold the batch's issues found / new / closed.
export async function completeRun(
  runId: number,
  data: {
    status: 'succeeded' | 'failed';
    entitiesEvaluated: number;
    entitiesSkipped: number;
    entitiesErrored: number;
    issuesFound: number;
    issuesNew: number;
    issuesClosed: number;
    deliveriesSent: number;
    errorMessage: string | null;
    summary: Record<string, unknown> | null;
  },
): Promise<void> {
  await argosPool.query(
    `UPDATE check_runs
        SET status = ?, completed_at = UTC_TIMESTAMP(),
            entities_evaluated = ?, entities_skipped = ?, entities_errored = ?,
            findings_open = ?, findings_new = ?, findings_resolved = ?, deliveries_sent = ?,
            error_message = ?, summary_json = ?
      WHERE id = ?`,
    [
      data.status,
      data.entitiesEvaluated,
      data.entitiesSkipped,
      data.entitiesErrored,
      data.issuesFound,
      data.issuesNew,
      data.issuesClosed,
      data.deliveriesSent,
      data.errorMessage,
      data.summary ? JSON.stringify(data.summary) : null,
      runId,
    ],
  );
}

export async function failRun(runId: number, errorMessage: string): Promise<void> {
  await argosPool.query(
    `UPDATE check_runs SET status = 'failed', completed_at = UTC_TIMESTAMP(), error_message = ?
      WHERE id = ? AND status IN ('queued', 'running')`,
    [errorMessage.slice(0, 5000), runId],
  );
}

function runColumns(alias = ''): string {
  const p = alias ? `${alias}.` : '';
  return `
  ${p}id, ${p}status, ${p}triggered_by, ${p}environment, ${p}delivery_mode,
  ${SQL_UTC(`${p}started_at`)} AS started_at, ${SQL_UTC(`${p}completed_at`)} AS completed_at,
  ${p}entities_evaluated, ${p}entities_skipped, ${p}entities_errored,
  ${p}findings_open, ${p}findings_new, ${p}findings_resolved, ${p}deliveries_sent, ${p}error_message,
  JSON_UNQUOTE(JSON_EXTRACT(${p}summary_json, '$.mode')) AS run_mode`;
}

/** Test runs are left out of "last run": they don't write issues or post. */
const NOT_TEST = `(summary_json IS NULL OR JSON_EXTRACT(summary_json, '$.mode') IS NULL
  OR JSON_UNQUOTE(JSON_EXTRACT(summary_json, '$.mode')) <> 'test')`;

function mapRun(row: RowDataPacket): CheckRunSummary {
  return {
    id: row.id,
    status: row.status,
    triggeredBy: row.triggered_by,
    environment: row.environment,
    deliveryMode: row.delivery_mode,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    entitiesEvaluated: row.entities_evaluated,
    entitiesSkipped: row.entities_skipped,
    entitiesErrored: row.entities_errored,
    issuesFound: row.findings_open,
    issuesNew: row.findings_new,
    issuesClosed: row.findings_resolved,
    deliveriesSent: row.deliveries_sent,
    errorMessage: row.error_message,
    isTest: row.run_mode === 'test',
  };
}

/** Latest run per check for one environment. */
export async function getLatestRuns(environment: CheckEnvironment): Promise<Map<string, CheckRunSummary>> {
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT r.check_id, ${runColumns('r')}
       FROM check_runs r
       JOIN (SELECT check_id, MAX(id) AS max_id FROM check_runs WHERE environment = ? AND ${NOT_TEST} GROUP BY check_id) latest
         ON latest.max_id = r.id`,
    [environment],
  );
  const map = new Map<string, CheckRunSummary>();
  for (const row of rows) map.set(row.check_id, mapRun(row));
  return map;
}

export async function getRun(runId: number): Promise<(CheckRunSummary & { checkId: string }) | null> {
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT check_id, ${runColumns()} FROM check_runs WHERE id = ?`,
    [runId],
  );
  const row = rows[0];
  return row ? { ...mapRun(row), checkId: row.check_id } : null;
}

// ── Issues (read only — the issue writer owns every write) ───────────────────


/** Open and stale issues of one check, worst first. */
export async function getActiveIssues(checkKey: string): Promise<StoredIssue[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT fingerprint, website_id, entity_type, entity_id, severity, status, title, rationale,
            ${SQL_UTC('first_seen')} AS first_seen, ${SQL_UTC('last_seen')} AS last_seen,
            occurrence_count, reopen_count
       FROM issues
      WHERE check_key = ? AND status IN ('open', 'stale')
      ORDER BY FIELD(severity, 'critical', 'high', 'medium', 'low'), last_seen DESC`,
    [checkKey],
  );
  return rows.map((row) => ({
    fingerprint: row.fingerprint,
    websiteId: row.website_id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    severity: row.severity as IssueSeverity,
    status: row.status as IssueStatus,
    title: row.title,
    rationale: row.rationale,
    firstSeen: row.first_seen,
    lastSeen: row.last_seen,
    occurrenceCount: row.occurrence_count,
    reopenCount: row.reopen_count,
  }));
}

/** Which of these fingerprints are open or stale right now (before a writer run changes them). */
export async function getActiveFingerprints(fingerprints: string[]): Promise<Set<string>> {
  if (fingerprints.length === 0) return new Set();
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT fingerprint FROM issues WHERE fingerprint IN (?) AND status IN ('open', 'stale')`,
    [fingerprints],
  );
  return new Set(rows.map((row) => row.fingerprint as string));
}

/** Latest issue_check_runs row per website for one check. */
export async function getLatestIssueRuns(
  checkKey: string,
): Promise<Map<number, { status: IssueRunStatus; at: string | null; reason: string | null }>> {
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT r.website_id, r.status, r.failure_reason,
            ${SQL_UTC('COALESCE(r.completed_at, r.started_at)')} AS at
       FROM issue_check_runs r
       JOIN (SELECT website_id, MAX(run_id) AS max_id FROM issue_check_runs
              WHERE check_key = ? AND website_id IS NOT NULL GROUP BY website_id) latest
         ON latest.max_id = r.run_id`,
    [checkKey],
  );
  const map = new Map<number, { status: IssueRunStatus; at: string | null; reason: string | null }>();
  for (const row of rows) map.set(row.website_id, { status: row.status, at: row.at, reason: row.failure_reason });
  return map;
}

// ── Deliveries ───────────────────────────────────────────────────────────────

export async function insertDelivery(params: {
  runId: number;
  fingerprint: string;
  checkId: string;
  environment: CheckEnvironment;
  websiteId: number;
  channelMode: CheckDeliveryMode;
  slackChannelId: string | null;
  slackMessageTs: string | null;
  status: CheckDeliveryStatus;
  suppressReason: string | null;
  tags: string | null;
  messageText: string | null;
  errorMessage: string | null;
}): Promise<void> {
  await argosPool.query(
    `INSERT INTO check_deliveries
       (run_id, fingerprint, check_id, environment, website_id, channel_mode, slack_channel_id,
        slack_message_ts, status, suppress_reason, tags, message_text, error_message)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      params.runId,
      params.fingerprint,
      params.checkId,
      params.environment,
      params.websiteId,
      params.channelMode,
      params.slackChannelId,
      params.slackMessageTs,
      params.status,
      params.suppressReason,
      params.tags ? params.tags.slice(0, 500) : null,
      params.messageText,
      params.errorMessage ? params.errorMessage.slice(0, 1000) : null,
    ],
  );
}

export async function getRunDeliveries(runId: number): Promise<RowDataPacket[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT d.id, d.fingerprint, d.website_id, w.name AS website_name, c.name AS client_name,
            d.status, d.suppress_reason, d.channel_mode, d.slack_channel_id, d.message_text,
            ${SQL_UTC('d.created_at')} AS created_at
       FROM check_deliveries d
       LEFT JOIN websites w ON w.id = d.website_id
       LEFT JOIN clients c ON c.id = w.client_id
      WHERE d.run_id = ?
      ORDER BY d.status = 'sent' DESC, w.name`,
    [runId],
  );
  return rows;
}

// ── Websites ─────────────────────────────────────────────────────────────────


/** Website names and the Slack member tagged for the given role, for the manager UI. */
export async function getWebsiteInfo(
  websiteIds: number[],
  tagColumn: 'sem_analyst_slack_id' | 'product_data_analyst_slack_id',
): Promise<Map<number, WebsiteInfo>> {
  const map = new Map<number, WebsiteInfo>();
  if (websiteIds.length === 0) return map;
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT w.id, w.name AS website_name, c.name AS client_name,
            wat.${tagColumn} AS slack_id, u.name AS slack_name
       FROM websites w
       JOIN clients c ON c.id = w.client_id
       LEFT JOIN website_account_team wat ON wat.website_id = w.id
       LEFT JOIN user u ON u.slack_id = wat.${tagColumn} AND wat.${tagColumn} IS NOT NULL
      WHERE w.id IN (?)`,
    [websiteIds],
  );
  for (const row of rows) {
    map.set(row.id, {
      websiteId: row.id,
      websiteName: row.website_name,
      clientName: row.client_name,
      notifySlackId: row.slack_id ?? null,
      notifyName: row.slack_name ?? null,
    });
  }
  return map;
}
