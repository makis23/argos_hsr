// apps/server/src/modules/issue-center/service.ts
//
// The Issue Center dashboard, aggregated in SQL. Everything here reads the issue
// tables the checks platform writes (issues, issue_observations, issue_measures);
// nothing is computed per-row in the client.
//
// Column names are confirmed against DESCRIBE on argos-db. Note what the tables
// do NOT carry: there is no next-step, scope or cost column. `nextStep` comes
// from the check's own definition in code; scope and impact are derived from the
// measures, and are absent when a check records none.
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type {
  IssueCenterDashboard,
  IssueCenterSummary,
  IssueCenterTrendPoint,
  IssueChange,
  IssueCheckDefinition,
  IssueCenterListFilters,
  IssueCenterListResult,
  IssueCheckRow,
  IssueCheckRunRow,
  IssueChecksResult,
  IssueRow,
  IssueWebsiteCount,
} from '@argos/types';
import { ISSUE_AREA_LABELS } from '@argos/types';
import { argosPool } from '../../config/database';
import { log } from '../../utils/log';
import { listChecks } from '../checks/core/registry';

/** Dates cross the wire as UTC strings; no DATETIME is read back into a JS Date. */
const UTC = `'%Y-%m-%dT%H:%i:%sZ'`;

export const ALLOWED_DAYS = [7, 30, 90] as const;

/**
 * Thrown when the issue tables aren't in this environment's database. It is a
 * deployment state, not a fault, and it reads very differently to someone
 * looking at the screen — so it must not be reported as a generic failure.
 */
export class IssueDataUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IssueDataUnavailableError';
  }
}

/** MySQL's "table doesn't exist". */
const isMissingTable = (error: unknown): boolean =>
  (error as { code?: string } | null)?.code === 'ER_NO_SUCH_TABLE';
const RECENT_LIMIT = 5;

const unavailable = () =>
  new IssueDataUnavailableError(
    "This environment's database has no issue tables, so there is nothing to show yet. " +
      'The checks platform writes them the first time a check runs.',
  );

/**
 * Every check that can write issues. `nextStep` lives only here — the writer
 * copies module and area onto the issue row, but not the advice.
 */
function definitions(): IssueCheckDefinition[] {
  return listChecks().map((check) => check.meta.issue);
}

function definitionFor(checkKey: string): IssueCheckDefinition | undefined {
  return definitions().find((d) => d.checkKey === checkKey);
}

async function withConnection<T>(work: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await argosPool.getConnection();
  try {
    return await work(conn);
  } finally {
    conn.release();
  }
}

/** `YYYY-MM-DD` for each day of the window, oldest first. */
function dateSpine(days: number): string[] {
  const out: string[] = [];
  const today = new Date();
  for (let ago = days - 1; ago >= 0; ago -= 1) {
    out.push(new Date(today.getTime() - ago * 86_400_000).toISOString().slice(0, 10));
  }
  return out;
}

/** MySQL DATETIME for the start of the window. */
const windowStart = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 19).replace('T', ' ');

/** The four headline figures: current state, plus what moved inside the window. */
async function loadSummary(
  conn: PoolConnection,
  days: number,
  websiteId: string | undefined,
): Promise<IssueCenterSummary> {
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT
        SUM(status IN ('open','stale'))                                              AS open_count,
        SUM(status IN ('open','stale') AND first_seen >= ?)                           AS open_new,
        SUM(status IN ('open','stale') AND severity = 'critical')                     AS critical_count,
        SUM(status IN ('open','stale') AND severity = 'critical' AND first_seen >= ?) AS critical_new,
        SUM(status IN ('open','stale') AND reopen_count > 0)                          AS reopened_count,
        SUM(status IN ('open','stale') AND reopen_count > 0 AND last_seen >= ?)        AS reopened_new,
        SUM(status = 'closed' AND closed_at >= ?)                                     AS closed_count
       FROM issues
      ${websiteId ? 'WHERE website_id = ?' : ''}`,
    websiteId ? [...Array(4).fill(windowStart(days)), websiteId] : Array(4).fill(windowStart(days)),
  );
  const r: Partial<RowDataPacket> = rows[0] ?? {};
  const n = (v: unknown) => Number(v ?? 0);
  return {
    open: n(r.open_count),
    openNew: n(r.open_new),
    closed: n(r.closed_count),
    reopened: n(r.reopened_count),
    reopenedNew: n(r.reopened_new),
    critical: n(r.critical_count),
    criticalNew: n(r.critical_new),
  };
}

/**
 * One point per day. Open/critical/reopened come from what each day's run
 * actually observed; closed is cumulative across the window so the last point
 * equals the card above it.
 *
 * A day with no run has no observations. Its figures are carried forward from
 * the previous day rather than drawn as zero — no run means nothing was
 * measured, not that nothing was wrong.
 */
async function loadTrend(
  conn: PoolConnection,
  days: number,
  websiteId: string | undefined,
): Promise<IssueCenterTrendPoint[]> {
  const from = windowStart(days);

  const [observed] = await conn.execute<RowDataPacket[]>(
    `SELECT DATE(o.observed_at) AS day,
            COUNT(DISTINCT o.fingerprint)                                              AS open_count,
            COUNT(DISTINCT CASE WHEN o.severity = 'critical' THEN o.fingerprint END)   AS critical_count,
            COUNT(DISTINCT CASE WHEN i.reopen_count > 0 THEN o.fingerprint END)        AS reopened_count
       FROM issue_observations o
       JOIN issues i ON i.fingerprint = o.fingerprint
      WHERE o.observed_at >= ?${websiteId ? ' AND i.website_id = ?' : ''}
      GROUP BY DATE(o.observed_at)
      ORDER BY day`,
    websiteId ? [from, websiteId] : [from],
  );

  const [closed] = await conn.execute<RowDataPacket[]>(
    `SELECT DATE(closed_at) AS day, COUNT(*) AS closed_count
       FROM issues
      WHERE closed_at >= ?${websiteId ? ' AND website_id = ?' : ''}
      GROUP BY DATE(closed_at)
      ORDER BY day`,
    websiteId ? [from, websiteId] : [from],
  );

  const key = (v: unknown) => String(v).slice(0, 10);
  const byDay = new Map(observed.map((r) => [key(r.day), r]));
  const closedByDay = new Map(closed.map((r) => [key(r.day), Number(r.closed_count ?? 0)]));

  let carried = { open: 0, critical: 0, reopened: 0 };
  let closedRunning = 0;

  return dateSpine(days).map((date) => {
    const row = byDay.get(date);
    if (row) {
      carried = {
        open: Number(row.open_count ?? 0),
        critical: Number(row.critical_count ?? 0),
        reopened: Number(row.reopened_count ?? 0),
      };
    }
    closedRunning += closedByDay.get(date) ?? 0;
    return { date, ...carried, closed: closedRunning };
  });
}

/** Every column the row mapper reads. */
const ISSUE_COLUMNS = `i.fingerprint, i.title, i.severity, i.status, i.module, i.area, i.check_key,
            i.reopen_count, i.blocks_trust, i.rationale, i.entity_type, i.occurrence_count,
            i.prev_severity,
            c.name AS client_name, w.name AS website_name,
            DATE_FORMAT(i.first_seen, ${UTC}) AS first_seen,
            DATE_FORMAT(i.last_seen, ${UTC}) AS last_seen,
            COALESCE(mv.moved, 0) AS measures_moved,
            (r.latest_run IS NOT NULL
             AND i.last_seen >= r.latest_run - INTERVAL 5 MINUTE) AS in_latest_run`;

/**
 * Whether any of an issue's measures moved on the run that last saw it. The
 * writer rewrites prev_measure_value every run, so a difference is this run's
 * move. Grouped once rather than asked per row.
 */
const MEASURES_MOVED_JOIN = `LEFT JOIN (
         SELECT fingerprint,
                MAX(prev_measure_value IS NOT NULL
                    AND measure_value <> prev_measure_value) AS moved
           FROM issue_measures
          GROUP BY fingerprint
       ) mv ON mv.fingerprint = i.fingerprint`;

/**
 * The most recent run of each check on each website.
 *
 * There is no single "latest run" for a website: checks keep their own
 * schedules, and one website's two checks were last 51 hours apart. Scoping by
 * website alone would read every issue from the slower check as missing from
 * the latest run.
 */
const LATEST_RUN_JOIN = `LEFT JOIN (
         SELECT check_key, website_id, MAX(last_seen) AS latest_run
           FROM issues
          WHERE status IN ('open','stale')
          GROUP BY check_key, website_id
       ) r ON r.check_key = i.check_key
          AND (r.website_id = i.website_id OR (r.website_id IS NULL AND i.website_id IS NULL))`;

/**
 * Names for the Client / Website column. LEFT JOINs: an issue outlives the rows
 * it points at, and a missing client must not drop the issue from the list.
 * `issues.client_id` is a record_id; `issues.website_id` is a websites.id.
 */
const ISSUE_JOINS = `LEFT JOIN clients c ON c.record_id = i.client_id
       LEFT JOIN websites w ON w.id = i.website_id
       ${MEASURES_MOVED_JOIN}
       ${LATEST_RUN_JOIN}`;

/** Measures for a set of issues, grouped by fingerprint. */
async function measuresFor(
  conn: PoolConnection,
  fingerprints: string[],
): Promise<Map<string, RowDataPacket[]>> {
  const byFingerprint = new Map<string, RowDataPacket[]>();
  if (!fingerprints.length) return byFingerprint;
  // Chunked: a statement with one placeholder per fingerprint is markedly
  // slower than a few bounded ones once the list runs to hundreds.
  const measures: RowDataPacket[] = [];
  for (let i = 0; i < fingerprints.length; i += 200) {
    const chunk = fingerprints.slice(i, i + 200);
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT fingerprint, measure_key,
              CAST(measure_value AS CHAR) AS value,
              CAST(prev_measure_value AS CHAR) AS prev
         FROM issue_measures
        WHERE fingerprint IN (${chunk.map(() => '?').join(', ')})`,
      chunk,
    );
    measures.push(...rows);
  }
  for (const m of measures) {
    const list = byFingerprint.get(m.fingerprint as string) ?? [];
    list.push(m);
    byFingerprint.set(m.fingerprint as string, list);
  }
  return byFingerprint;
}

/** "1,284" — counts read as counts, not as raw decimals. */
const formatCount = (raw: unknown): string => {
  const n = Number(raw);
  return Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(raw);
};

const humanize = (key: unknown) => String(key ?? '').replace(/_/g, ' ');

/** The measure keys that are money, so they can be formatted and labelled as such. */
const COST_KEYS = ['cost_30d', 'revenue_at_stake', 'spend_30d'];

/**
 * Turns one issue row plus its measures into the shape every screen reads.
 *
 * `scope` and `impact` are derived here because the tables have no column for
 * either. Where a check records no measures, both are left undefined and the UI
 * omits them — an invented figure would be worse than a missing one.
 */
function toIssueRow(r: RowDataPacket, mine: RowDataPacket[]): IssueRow {
  const definition = definitionFor(r.check_key as string);
  const primary = mine.find((m) => m.measure_key === definition?.primaryMeasureKey) ?? mine[0];
  const cost = mine.find((m) => COST_KEYS.includes(String(m.measure_key)));

  let delta: number | undefined;
  let improving: boolean | undefined;
  const value = Number(primary?.value);
  const prev = Number(primary?.prev);
  if (primary && Number.isFinite(value) && Number.isFinite(prev) && prev !== 0) {
    const moved = Math.abs(Math.round(((value - prev) / prev) * 100));
    // A measure that didn't move has nothing to report; a "0%" chip is noise.
    if (moved > 0) {
      delta = moved;
      // Every measure here counts a problem, so falling is the good direction.
      improving = value < prev;
    }
  }

  return {
    fingerprint: r.fingerprint as string,
    title: r.title as string,
    severity: r.severity,
    change: changeOf(r),
    inLatestRun: Boolean(Number(r.in_latest_run)),
    checkKey: r.check_key as string,
    clientName: (r.client_name as string) ?? 'Unknown client',
    websiteName: (r.website_name as string) ?? null,
    module: r.module,
    area: humanize(r.area),
    measures: mine.map((m) => humanize(m.measure_key)),
    nextStep: definition?.nextStep ?? '',
    delta,
    improving,
    firstSeen: r.first_seen as string,
    lastSeen: r.last_seen as string,
    reopenCount: Number(r.reopen_count ?? 0),
    blocksTrust: Boolean(r.blocks_trust),
    rationale: (r.rationale as string) ?? '',
    scope: primary ? `${formatCount(primary.value)} ${humanize(primary.measure_key)}` : undefined,
    impact: cost ? `$${formatCount(cost.value)} at stake` : undefined,
    unit: r.entity_type ? humanize(r.entity_type) : undefined,
    occurrences: Number(r.occurrence_count ?? 0),
  };
}

/**
 * What the Status column reports, read entirely off the issue's own columns.
 *
 * The date picker never decides this: a row used to read "New" under a 90-day
 * window and "Changed" under a 7-day one, which made the same issue say two
 * different things about itself.
 *
 * Reopened is a proxy. Nothing records when an issue reopened, so the best read
 * is "has reopened at some point, and the latest run of its check saw it" —
 * which overstates for an issue that reopened a while ago and is still being
 * confirmed. The UI says so rather than hiding it.
 */
function changeOf(row: RowDataPacket): IssueChange | null {
  if (row.status === 'stale') return 'stale';
  // The first run that ever saw it set both stamps together.
  if (String(row.first_seen) === String(row.last_seen)) return 'new';
  if (Number(row.reopen_count ?? 0) > 0 && Boolean(Number(row.in_latest_run))) return 'reopened';
  const severityMoved = row.prev_severity != null && row.prev_severity !== row.severity;
  if (Boolean(Number(row.measures_moved)) || severityMoved) return 'changed';
  return null;
}

/**
 * What the latest runs actually turned up: issues their own check saw on its
 * most recent run, and whose own data says they are New, Reopened or Changed.
 *
 * Ordered New first — a brand new problem is the one worth reading first — then
 * Reopened and Changed together, then severity, then most recently seen. No
 * date window: the runs decide membership.
 */
async function loadRecent(
  conn: PoolConnection,
  websiteId: string | undefined,
): Promise<IssueRow[]> {
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT ${ISSUE_COLUMNS}
       FROM issues i
       ${ISSUE_JOINS}
      WHERE i.status IN ('open','stale')
        AND r.latest_run IS NOT NULL
        AND i.last_seen >= r.latest_run - INTERVAL 5 MINUTE
        ${websiteId ? 'AND i.website_id = ?' : ''}
        AND (
          i.first_seen = i.last_seen
          OR i.reopen_count > 0
          OR (i.prev_severity IS NOT NULL AND i.prev_severity <> i.severity)
          OR COALESCE(mv.moved, 0) = 1
        )
      ORDER BY (i.first_seen = i.last_seen) DESC,
               FIELD(i.severity, 'critical', 'high', 'medium', 'low'),
               i.last_seen DESC
      LIMIT ${RECENT_LIMIT}`,
    websiteId ? [websiteId] : [],
  );
  const measures = await measuresFor(conn, rows.map((r) => r.fingerprint as string));
  return rows.map((r) => toIssueRow(r, measures.get(r.fingerprint as string) ?? []));
}

export async function getDashboard(days: number, websiteId?: string): Promise<IssueCenterDashboard> {
  return withConnection(async (conn) => {
    let summary: IssueCenterSummary;
    let trend: IssueCenterTrendPoint[];
    let recent: IssueRow[];
    try {
      [summary, trend, recent] = await Promise.all([
        loadSummary(conn, days, websiteId),
        loadTrend(conn, days, websiteId),
        loadRecent(conn, websiteId),
      ]);
    } catch (error) {
      if (isMissingTable(error)) throw unavailable();
      throw error;
    }
    log.info('issue-center', 'Dashboard loaded', {
      days,
      websiteId,
      open: summary.open,
      trendPoints: trend.length,
      recent: recent.length,
    });
    return { days, summary, trend, recent };
  });
}

/** The window All Issues counts "new" against when the screen doesn't say. */
const DEFAULT_WINDOW_DAYS = 7;

/**
 * All Issues. Filtering happens in SQL so the client never holds the full set —
 * `empty_product_grouping` alone accounts for several hundred rows.
 *
 * `status` is the screen's own vocabulary rather than the column's: 'new',
 * 'changed' and 'reopened' are derived from first_seen and reopen_count,
 * 'unchanged' is their complement, and 'data-trust' selects the issues that
 * make other figures unreliable.
 */
export async function listIssues(filters: IssueCenterListFilters): Promise<IssueCenterListResult> {
  const days = filters.days ?? DEFAULT_WINDOW_DAYS;
  const from = windowStart(days);

  return withConnection(async (conn) => {
    // No cap: a capped list silently hid issues under All Clients, and the
    // table virtualises rather than paginating.
    const where: string[] = ["i.status IN ('open','stale')"];
    const params: (string | number)[] = [];
    if (filters.websiteId) {
      where.push('i.website_id = ?');
      params.push(filters.websiteId);
    }
    if (filters.module) {
      where.push('i.module = ?');
      params.push(filters.module);
    }
    if (filters.checkKey) {
      where.push('i.check_key = ?');
      params.push(filters.checkKey);
    }
    if (filters.severity) {
      where.push('i.severity = ?');
      params.push(filters.severity);
    }
    if (filters.search) {
      where.push('i.title LIKE ?');
      params.push(`%${filters.search}%`);
    }
    // "What appeared in the last N days". Absent means every open issue.
    if (filters.firstSeenWithinDays) {
      where.push('i.first_seen >= ?');
      params.push(windowStart(filters.firstSeenWithinDays));
    }
    // The same rules the Status column reports, so a filter and a chip agree.
    switch (filters.status) {
      case 'new':
        where.push('i.first_seen = i.last_seen');
        break;
      case 'reopened':
        where.push('i.reopen_count > 0 AND r.latest_run IS NOT NULL'
          + ' AND i.last_seen >= r.latest_run - INTERVAL 5 MINUTE');
        break;
      case 'stale':
        where.push("i.status = 'stale'");
        break;
      case 'changed':
        where.push('((i.prev_severity IS NOT NULL AND i.prev_severity <> i.severity)'
          + ' OR COALESCE(mv.moved, 0) = 1)');
        break;
      // The exact complement of changeOf's chain, so the option's rows are the
      // ones whose Status cell reads Unchanged — no row is in both or neither.
      case 'unchanged':
        where.push(
          "i.status <> 'stale'"
          + ' AND i.first_seen <> i.last_seen'
          + ' AND NOT (i.reopen_count > 0 AND r.latest_run IS NOT NULL'
          + ' AND i.last_seen >= r.latest_run - INTERVAL 5 MINUTE)'
          + ' AND NOT ((i.prev_severity IS NOT NULL AND i.prev_severity <> i.severity)'
          + ' OR COALESCE(mv.moved, 0) = 1)',
        );
        break;
      case 'data-trust':
        where.push('i.blocks_trust = 1');
        break;
      default:
        break;
    }

    try {
      // The totals describe the website in scope, not the narrowed list, so the
      // stat tile doesn't move every time a filter changes.
      // Only worth a second round trip when something narrows the list; with
      // no filters the rows below are the total.
      const narrowed = Boolean(
        filters.module || filters.checkKey || filters.severity || filters.status || filters.search || filters.firstSeenWithinDays,
      );
      const totals = narrowed
        ? (
            await conn.execute<RowDataPacket[]>(
              `SELECT COUNT(*) AS total, SUM(i.first_seen >= ?) AS new_in_window
                 FROM issues i
                WHERE i.status IN ('open','stale')${filters.websiteId ? ' AND i.website_id = ?' : ''}`,
              filters.websiteId ? [from, filters.websiteId] : [from],
            )
          )[0][0]
        : null;

      const [rows] = await conn.execute<RowDataPacket[]>(
        `SELECT ${ISSUE_COLUMNS}
           FROM issues i
           ${ISSUE_JOINS}
          WHERE ${where.join(' AND ')}
          ORDER BY i.blocks_trust DESC,
                   FIELD(i.severity, 'critical', 'high', 'medium', 'low'),
                   i.last_seen DESC`,
        params,
      );
      const measures = await measuresFor(conn, rows.map((r) => r.fingerprint as string));
      const issues = rows.map((r) => toIssueRow(r, measures.get(r.fingerprint as string) ?? []));

      log.info('issue-center', 'Issues listed', { returned: issues.length, ...filters });
      return {
        issues,
        total: totals ? Number(totals.total ?? 0) : issues.length,
        newInWindow: totals
          ? Number(totals.new_in_window ?? 0)
          : issues.filter((i) => i.firstSeen >= new Date(from).toISOString()).length,
      };
    } catch (error) {
      if (isMissingTable(error)) throw unavailable();
      throw error;
    }
  });
}

/** One issue, for the detail page. Null when the fingerprint doesn't exist. */
export async function getIssue(fingerprint: string): Promise<IssueRow | null> {
  return withConnection(async (conn) => {
    try {
      const [rows] = await conn.execute<RowDataPacket[]>(
        `SELECT ${ISSUE_COLUMNS} FROM issues i ${ISSUE_JOINS} WHERE i.fingerprint = ? LIMIT 1`,
        [fingerprint],
      );
      if (!rows.length) return null;
      const measures = await measuresFor(conn, [fingerprint]);
      return toIssueRow(rows[0]!, measures.get(fingerprint) ?? []);
    } catch (error) {
      if (isMissingTable(error)) throw unavailable();
      throw error;
    }
  });
}

/**
 * The Checks tab: the real check inventory for one module.
 *
 * The code registry is the source of truth for what a check *is* — its key,
 * area and whether it blocks trust. `check_definitions` supplies the operational
 * state (enabled, schedule) and only exists once a check has been dispatched, so
 * a check present in code but never run still appears, simply with no run date.
 */
export async function listModuleChecks(
  module: string,
  websiteId?: string,
): Promise<IssueChecksResult> {
  const defined = definitions().filter((d) => d.module === module);
  if (!defined.length) return { checks: [], flagged: 0 };

  // The id a check_definitions row uses is the check key without its module prefix.
  const idOf = (checkKey: string) => checkKey.replace(/^[^.]+\./, '');
  const byKey = new Map(defined.map((d) => [d.checkKey, d]));

  return withConnection(async (conn) => {
    try {
      const keys = [...byKey.keys()];
      const [counts] = await conn.query<RowDataPacket[]>(
        `SELECT check_key, COUNT(*) AS n, SUM(status = 'stale') AS stale,
                DATE_FORMAT(MAX(last_seen), ${UTC}) AS last_seen
           FROM issues
          WHERE status IN ('open','stale')${websiteId ? ' AND website_id = ?' : ''}
            AND check_key IN (${keys.map(() => '?').join(', ')})
          GROUP BY check_key`,
        websiteId ? [websiteId, ...keys] : keys,
      );
      const countByKey = new Map(counts.map((r) => [r.check_key as string, r]));

      const ids = defined.map((d) => idOf(d.checkKey));
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT id, name, description, enabled
           FROM check_definitions
          WHERE id IN (${ids.map(() => '?').join(', ')})`,
        ids,
      );
      const defRow = new Map(rows.map((r) => [r.id as string, r]));

      // The last run is read from the runs themselves: check_definitions.updated_at
      // moves whenever the definition is edited, not when the check runs.
      const [runs] = await conn.query<RowDataPacket[]>(
        `SELECT check_key,
                DATE_FORMAT(MAX(COALESCE(completed_at, started_at)), ${UTC}) AS last_run_at
           FROM issue_check_runs
          WHERE check_key IN (${keys.map(() => '?').join(', ')})${websiteId ? ' AND website_id = ?' : ''}
          GROUP BY check_key`,
        websiteId ? [...keys, websiteId] : keys,
      );
      const lastRunByKey = new Map(runs.map((r) => [r.check_key as string, r.last_run_at as string]));

      const checks = defined.map((d) => {
        const id = idOf(d.checkKey);
        const row = defRow.get(id);
        const seen = countByKey.get(d.checkKey);
        return {
          id,
          name: (row?.name as string) ?? id.replace(/_/g, ' '),
          description: (row?.description as string) ?? '',
          module: d.module,
          area: ISSUE_AREA_LABELS[d.area] ?? humanize(d.area),
          // Account-wide checks are the trust-blockers; the rest are split by
          // whether they flag something wrong or something missing.
          group: d.blocksTrust ? 'Universal' : d.issueClass === 'absence' ? 'Absence' : 'Condition',
          // A check with no check_definitions row has never been dispatched
          // through the checks platform — the alert-era checks still run on
          // their own schedule. Reporting those as "not enabled" would be a
          // false statement when they are demonstrably producing issues, so
          // the evidence decides: if it has open issues, it is running.
          enabled: row ? Boolean(row.enabled) : Number(seen?.n ?? 0) > 0,
          lastRunAt: lastRunByKey.get(d.checkKey) ?? (seen?.last_seen as string) ?? null,
          issueCount: Number(seen?.n ?? 0),
          stale: Number(seen?.stale ?? 0) > 0,
        } satisfies IssueCheckRow;
      });

      log.info('issue-center', 'Checks listed', { module, websiteId, checks: checks.length });
      return { checks, flagged: checks.filter((c) => c.issueCount > 0).length };
    } catch (error) {
      if (isMissingTable(error)) throw unavailable();
      throw error;
    }
  });
}

/**
 * The check's last 20 runs, newest first.
 *
 * Each run's measure total is summed from the observations that run wrote, so
 * it is the figure the check actually reported then — not the current issues
 * read backwards. A run that wrote no observations has no total.
 */
async function listCheckRuns(
  definition: IssueCheckDefinition,
  websiteId?: string,
): Promise<IssueCheckRunRow[]> {
  // The measure key is a constant in the check's own definition, never input.
  const measurePath = `$."${definition.primaryMeasureKey}"`;
  return withConnection(async (conn) => {
    try {
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT r.run_id,
                DATE_FORMAT(COALESCE(r.completed_at, r.started_at), ${UTC}) AS ran_at,
                r.status,
                r.issues_found,
                r.failure_reason,
                SUM(CAST(JSON_EXTRACT(o.measures, ?) AS DECIMAL(18,4))) AS measure_total
           FROM issue_check_runs r
           LEFT JOIN issue_observations o ON o.run_id = r.run_id
          WHERE r.check_key = ?${websiteId ? ' AND r.website_id = ?' : ''}
          GROUP BY r.run_id, r.completed_at, r.started_at, r.status,
                   r.issues_found, r.failure_reason
          ORDER BY COALESCE(r.completed_at, r.started_at) DESC, r.run_id DESC
          LIMIT 20`,
        websiteId
          ? [measurePath, definition.checkKey, websiteId]
          : [measurePath, definition.checkKey],
      );
      return rows.map((r) => ({
        runId: Number(r.run_id),
        ranAt: String(r.ran_at),
        status: r.status as IssueCheckRunRow['status'],
        issuesFound: Number(r.issues_found ?? 0),
        failureReason: r.failure_reason ? String(r.failure_reason) : null,
        measureTotal: r.measure_total == null ? null : Number(r.measure_total),
      }));
    } catch (error) {
      if (isMissingTable(error)) throw unavailable();
      throw error;
    }
  });
}

/** One check and the open issues that trace back to it — the Check Detail page. */
export async function getCheckDetail(
  id: string,
  websiteId?: string,
): Promise<{
  check: IssueCheckRow;
  definition: IssueCheckDefinition;
  issues: IssueRow[];
  runHistory: IssueCheckRunRow[];
} | null> {
  const definition = definitions().find((d) => d.checkKey.replace(/^[^.]+\./, '') === id);
  if (!definition) return null;

  const { checks } = await listModuleChecks(definition.module, websiteId);
  const check = checks.find((c) => c.id === id);
  if (!check) return null;

  // An issue traces back to a check by its stored key — the same join the
  // Checks tab's counts use, so the two can't disagree.
  const { issues } = await listIssues({ websiteId, checkKey: definition.checkKey });
  const runHistory = await listCheckRuns(definition, websiteId);
  return { check, definition, issues, runHistory };
}

/**
 * Open issue counts per website — the combined selector's count chips.
 *
 * It lives here rather than in the shared filters service because the shared
 * endpoint must not query the issue tables: the picker is shared, the counts
 * are Issue Center's own business.
 */
export async function getWebsiteCounts(): Promise<IssueWebsiteCount[]> {
  return withConnection(async (conn) => {
    try {
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT website_id,
                COUNT(*) AS open_count,
                SUM(severity = 'critical') AS critical_count,
                SUM(severity = 'high') AS high_count
           FROM issues
          WHERE status IN ('open','stale') AND website_id IS NOT NULL
          GROUP BY website_id`,
      );
      return rows.map((r) => ({
        websiteId: String(r.website_id),
        open: Number(r.open_count ?? 0),
        critical: Number(r.critical_count ?? 0),
        high: Number(r.high_count ?? 0),
      }));
    } catch (error) {
      if (isMissingTable(error)) throw unavailable();
      throw error;
    }
  });
}
