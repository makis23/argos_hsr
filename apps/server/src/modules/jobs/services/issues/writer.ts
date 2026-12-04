// apps/server/src/modules/jobs/services/issues/writer.ts
//
// The V2 issue writer. A check calls issueWriter.run() with its definition, the client/
// website/account it is checking, and a callback that returns its findings. The writer
// records the run in issue_check_runs and applies the lifecycle from the Argos V2 Issue
// Data Structure page to issues, issue_observations and issue_measures.
//
// Every stored time comes from UTC_TIMESTAMP(); no DATETIME is read back into a JS Date.
import { createHash } from 'crypto';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type {
  CurrentIssueRow,
  IssueCheckDefinition,
  IssueRunResult,
  IssueRunScope,
  IssueRunStatus,
  IssueRunSummary,
  PreparedFinding,
} from '@argos/types';
import { argosPool } from '../../../../config/database';
import { formatUtc, IssueValidationError, planRun, prepareFindings } from './plan';

// Fingerprint IN lists are chunked, and sent through query() rather than execute(): every
// chunk length is a different statement, and execute() would prepare and cache each one
// against MySQL's server-wide max_prepared_stmt_count.
const CHUNK = 500;
const LOCK_TIMEOUT_SECONDS = 30;

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
}

const placeholders = (n: number) => Array(n).fill('?').join(', ');

/**
 * One lock per check, client and website — not per account. Fingerprints carry no account,
 * and a run reads and writes every issue of the check for that website, so two accounts'
 * runs must not interleave. MySQL caps lock names at 64 chars, so the key is hashed.
 */
function lockName(definition: IssueCheckDefinition, scope: IssueRunScope): string {
  const key = [definition.checkKey, scope.clientId, scope.websiteId ?? ''].join('|');
  return 'issues:' + createHash('sha1').update(key).digest('hex');
}

interface Outcome {
  status: IssueRunStatus;
  reason: string | null;
  prepared: PreparedFinding[];
  sourceDataAsof: string | null;
}

class IssueWriter {
  /**
   * Records one run of a check. An error thrown by `work` is recorded as a failed run and
   * returned, not rethrown. An error in the writer itself (lock timeout, SQL) is rethrown
   * after the transaction rolls back, so the handler's own failure path fires.
   */
  async run(
    definition: IssueCheckDefinition,
    scope: IssueRunScope,
    work: () => Promise<IssueRunResult>,
  ): Promise<IssueRunSummary> {
    // status and issues_found are NOT NULL: placeholders until the run completes. A crash
    // before then leaves completed_at NULL, which reads as a crashed run, never a clean one.
    const [inserted] = await argosPool.execute<ResultSetHeader>(
      `INSERT INTO issue_check_runs
         (check_key, client_id, website_id, account_ref, source_system, started_at, status, issues_found)
       VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP(), 'failed', 0)`,
      [definition.checkKey, scope.clientId, scope.websiteId, scope.accountRef, definition.sourceSystem],
    );
    const runId = inserted.insertId;

    const outcome = await this.runWork(definition, scope, work);
    return this.apply(definition, scope, runId, outcome);
  }

  /** Marks open issues of this check stale when no run has found them within staleAfterDays. */
  async markStale(definition: IssueCheckDefinition): Promise<number> {
    const [result] = await argosPool.execute<ResultSetHeader>(
      `UPDATE issues SET status = 'stale'
        WHERE check_key = ? AND status = 'open' AND last_seen < UTC_TIMESTAMP() - INTERVAL ? DAY`,
      [definition.checkKey, definition.staleAfterDays],
    );
    return result.affectedRows;
  }

  private async runWork(
    definition: IssueCheckDefinition,
    scope: IssueRunScope,
    work: () => Promise<IssueRunResult>,
  ): Promise<Outcome> {
    const failed = (err: any): Outcome =>
      ({ status: 'failed', reason: err?.message || String(err), prepared: [], sourceDataAsof: null });

    let result: IssueRunResult;
    try {
      result = await work();
    } catch (err) {
      return failed(err);
    }

    // Anything wrong with what the check handed back — including a malformed finding that
    // throws before validation can name it — is recorded on the run, never thrown past it.
    try {
      if (!result || typeof result !== 'object') {
        throw new IssueValidationError('check callback returned no result');
      }
      if ('skipped' in result) {
        return { status: 'skipped', reason: result.skipped, prepared: [], sourceDataAsof: null };
      }
      const { prepared, warnings } = prepareFindings(definition, scope, result.findings, result.sourceDataAsof);
      for (const w of warnings) console.warn(`[IssueWriter] ${definition.checkKey}: ${w}`);
      // An empty reason is still partial: a partial run must never close issues.
      const partial = result.partial !== undefined;
      return {
        status: partial ? 'partial' : 'success',
        reason: partial ? result.partial || 'partial run (no reason given)' : result.note || null,
        prepared,
        sourceDataAsof: result.sourceDataAsof ? formatUtc(result.sourceDataAsof) : null,
      };
    } catch (err) {
      return failed(err);
    }
  }

  private async apply(
    definition: IssueCheckDefinition,
    scope: IssueRunScope,
    runId: number,
    outcome: Outcome,
  ): Promise<IssueRunSummary> {
    const lock = lockName(definition, scope);
    let conn: PoolConnection | undefined;
    let locked = false;
    try {
      conn = await argosPool.getConnection();
      const [lockRows] = await conn.execute<RowDataPacket[]>(`SELECT GET_LOCK(?, ?) AS got`, [lock, LOCK_TIMEOUT_SECONDS]);
      if (Number(lockRows[0]?.got) !== 1) {
        throw new Error(`[IssueWriter] ${definition.checkKey}: lock timeout for run ${runId}`);
      }
      locked = true;

      await conn.beginTransaction();
      try {
        const summary = await this.applyInTransaction(conn, definition, scope, runId, outcome);
        await conn.commit();
        return summary;
      } catch (err) {
        await conn.rollback().catch((e: unknown) => console.error('[IssueWriter] rollback failed:', e));
        throw err;
      }
    } catch (err: any) {
      console.error(`[IssueWriter] ${definition.checkKey}: run ${runId} failed:`, err);
      try {
        await argosPool.execute(
          `UPDATE issue_check_runs SET status = 'failed', completed_at = UTC_TIMESTAMP(), failure_reason = ?
            WHERE run_id = ?`,
          [err?.message || String(err), runId],
        );
      } catch (markErr) {
        console.error(`[IssueWriter] could not mark run ${runId} failed:`, markErr);
      }
      throw err;
    } finally {
      if (conn) {
        if (locked) {
          await conn.execute(`SELECT RELEASE_LOCK(?)`, [lock])
            .catch((e: unknown) => console.error('[IssueWriter] release lock failed:', e));
        }
        conn.release();
      }
    }
  }

  private async applyInTransaction(
    conn: PoolConnection,
    definition: IssueCheckDefinition,
    scope: IssueRunScope,
    runId: number,
    outcome: Outcome,
  ): Promise<IssueRunSummary> {
    const { status, prepared } = outcome;
    const writesIssues = status === 'success' || status === 'partial';

    // The previous success run of this check for the same client, website and account.
    // completed_at is read as a string and bound straight back — no JS Date round-trip.
    const [prevRows] = await conn.execute<RowDataPacket[]>(
      `SELECT run_id, CAST(completed_at AS CHAR) AS completed_at FROM issue_check_runs
        WHERE check_key = ? AND client_id = ? AND website_id <=> ? AND account_ref <=> ?
          AND status = 'success' AND run_id <> ?
        ORDER BY run_id DESC LIMIT 1`,
      [definition.checkKey, scope.clientId, scope.websiteId, scope.accountRef, runId],
    );
    const prev = prevRows[0];

    await conn.execute(
      `UPDATE issue_check_runs
          SET status = ?, completed_at = UTC_TIMESTAMP(), failure_reason = ?, issues_found = ?,
              source_data_asof = ?, prev_run_id = ?, prev_completed_at = ?
        WHERE run_id = ?`,
      [
        status,
        outcome.reason,
        writesIssues ? prepared.length : 0,
        outcome.sourceDataAsof,
        prev?.run_id ?? null,
        prev?.completed_at ?? null,
        runId,
      ],
    );

    if (!writesIssues) return { runId, status, issuesFound: 0, closed: 0 };

    const plan = planRun(status, scope, prepared, await this.loadCurrent(conn, definition, scope, prepared),
      await this.loadMeasures(conn, prepared));

    for (const upsert of plan.upserts) {
      const { fingerprint, finding, measuresJson, payloadJson } = upsert.prepared;
      const [obs] = await conn.execute<ResultSetHeader>(
        `INSERT INTO issue_observations (run_id, fingerprint, severity, measures, payload, observed_at)
         VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
        [runId, fingerprint, finding.severity, measuresJson, payloadJson],
      );

      if (upsert.kind === 'insert') {
        await conn.execute(
          `INSERT INTO issues
             (fingerprint, client_id, website_id, module, area, check_key, status, severity, prev_severity,
              blocks_trust, title, rationale, entity_type, entity_id, payload, first_seen, last_seen,
              occurrence_count, reopen_count, latest_observation_id)
           VALUES (?, ?, ?, ?, ?, ?, 'open', ?, NULL, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP(), 1, 0, ?)`,
          [
            fingerprint, scope.clientId, scope.websiteId, definition.module, definition.area, definition.checkKey,
            finding.severity, definition.blocksTrust ? 1 : 0, finding.title, finding.rationale, definition.grain,
            finding.entityId, payloadJson, obs.insertId,
          ],
        );
      } else {
        const reopen = upsert.kind === 'reopen'
          ? ', reopen_count = reopen_count + 1, closed_at = NULL, closed_by_run_id = NULL'
          : '';
        await conn.execute(
          `UPDATE issues
              SET status = 'open', severity = ?, prev_severity = ?, title = ?, rationale = ?, payload = ?,
                  module = ?, area = ?, blocks_trust = ?, last_seen = UTC_TIMESTAMP(),
                  occurrence_count = occurrence_count + 1, latest_observation_id = ?${reopen}
            WHERE fingerprint = ?`,
          [
            finding.severity, upsert.prevSeverity, finding.title, finding.rationale, payloadJson,
            definition.module, definition.area, definition.blocksTrust ? 1 : 0, obs.insertId, fingerprint,
          ],
        );
      }

      for (const m of upsert.measures) {
        await conn.execute(
          `INSERT INTO issue_measures (fingerprint, measure_key, measure_value, prev_measure_value)
           VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE measure_value = ?, prev_measure_value = ?`,
          [fingerprint, m.key, m.value, m.prev, m.value, m.prev],
        );
      }
    }

    for (const chunk of chunks(plan.closes)) {
      await conn.query(
        `UPDATE issues SET status = 'closed', closed_at = UTC_TIMESTAMP(), closed_by_run_id = ?
          WHERE fingerprint IN (${placeholders(chunk.length)})`,
        [runId, ...chunk],
      );
    }

    return { runId, status, issuesFound: prepared.length, closed: plan.closes.length };
  }

  /** Open/stale issues of this check for the client and website, plus closed ones found again. */
  private async loadCurrent(
    conn: PoolConnection,
    definition: IssueCheckDefinition,
    scope: IssueRunScope,
    prepared: PreparedFinding[],
  ): Promise<CurrentIssueRow[]> {
    const select = `SELECT i.fingerprint, i.status, i.severity, r.account_ref
        FROM issues i
        LEFT JOIN issue_observations o ON o.observation_id = i.latest_observation_id
        LEFT JOIN issue_check_runs r ON r.run_id = o.run_id
       WHERE i.check_key = ? AND i.client_id = ? AND i.website_id <=> ?`;
    const base = [definition.checkKey, scope.clientId, scope.websiteId];

    const rows: RowDataPacket[] = [];
    const [active] = await conn.execute<RowDataPacket[]>(`${select} AND i.status IN ('open', 'stale')`, base);
    rows.push(...active);
    for (const chunk of chunks(prepared.map((p) => p.fingerprint))) {
      const [closed] = await conn.query<RowDataPacket[]>(
        `${select} AND i.status = 'closed' AND i.fingerprint IN (${placeholders(chunk.length)})`,
        [...base, ...chunk],
      );
      rows.push(...closed);
    }

    return rows.map((r) => ({
      fingerprint: r.fingerprint,
      status: r.status,
      severity: r.severity,
      accountRef: r.account_ref ?? null,
    }));
  }

  private async loadMeasures(
    conn: PoolConnection,
    prepared: PreparedFinding[],
  ): Promise<Map<string, Map<string, number>>> {
    const out = new Map<string, Map<string, number>>();
    for (const chunk of chunks(prepared.map((p) => p.fingerprint))) {
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT fingerprint, measure_key, CAST(measure_value AS CHAR) AS v FROM issue_measures
          WHERE fingerprint IN (${placeholders(chunk.length)})`,
        chunk,
      );
      for (const r of rows) {
        if (!out.has(r.fingerprint)) out.set(r.fingerprint, new Map());
        out.get(r.fingerprint)!.set(r.measure_key, Number(r.v));
      }
    }
    return out;
  }
}

export const issueWriter = new IssueWriter();
