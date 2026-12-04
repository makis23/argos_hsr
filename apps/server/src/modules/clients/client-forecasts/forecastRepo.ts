// apps/server/src/modules/clients/client-forecasts/forecastRepo.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type {
  ForecastImportPreview,
  ForecastLoadResult,
  ForecastPreviewClient,
  ForecastSemShares,
  ForecastSplitNote,
  ForecastUnmatchedName,
  ForecastWebsite,
  ParsedForecastRow,
  ClientNameRow,
} from '@argos/types';
import { argosPool } from '../../../config/database';
import { isMultipleWebsites, semShareKey, splitAcrossWebsites } from './forecastSplit';


/** How many near-miss hints the preview offers per unmatched name. */
const SUGGESTION_LIMIT = 3;

/**
 * Resolve sheet names to clients (design D7).
 *
 * `clients.name` IS NOT UNIQUE — the Phase 1 schema records that it holds
 * duplicate names across two ID generations — so a name held by two clients
 * is AMBIGUOUS and resolves to nothing. That is not a degenerate case to
 * tidy away: a wrong match silently attributes one client's revenue forecast
 * to another, which is strictly worse than importing nothing for that name.
 *
 * The match is EXACT. Case-insensitive and normalized matching were both
 * rejected: the owner intends to correct the sheet's names at source, so a
 * near miss must surface as a failure rather than be quietly absorbed.
 * Near misses become read-only `suggestions` to help find what to fix; they
 * are never selectable and never auto-applied.
 */
export function resolveSheetNames(
  rows: ParsedForecastRow[],
  clients: ClientNameRow[],
): { matchedByName: Map<string, ClientNameRow>; unmatched: ForecastUnmatchedName[] } {
  const byName = new Map<string, ClientNameRow[]>();
  for (const client of clients) {
    const existing = byName.get(client.clientName);
    if (existing) existing.push(client);
    else byName.set(client.clientName, [client]);
  }

  const rowsPerName = new Map<string, number>();
  for (const row of rows) {
    rowsPerName.set(row.sheetName, (rowsPerName.get(row.sheetName) ?? 0) + 1);
  }

  const matchedByName = new Map<string, ClientNameRow>();
  const unmatched: ForecastUnmatchedName[] = [];

  for (const [sheetName, skippedRows] of rowsPerName) {
    const candidates = byName.get(sheetName) ?? [];

    if (candidates.length === 1) {
      matchedByName.set(sheetName, candidates[0]!);
      continue;
    }

    unmatched.push({
      sheetName,
      reason: candidates.length > 1 ? 'ambiguous' : 'not-found',
      // An ambiguous name needs no suggestion — the name is already right,
      // and the fix is on the clients table, not in the sheet.
      suggestions: candidates.length > 1 ? [] : suggestFor(sheetName, clients),
      skippedRows,
    });
  }

  unmatched.sort((a, b) => a.sheetName.localeCompare(b.sheetName));
  return { matchedByName, unmatched };
}

/** One parsed row with its client and website settled. A 'Multiple' row becomes one of these per
 *  website it is split across, each carrying its share as `amount`. */
interface ResolvedForecastRow {
  row: ParsedForecastRow;
  clientRecordId: number;
  clientName: string;
  websiteId: number;
  amount: number;
}

/**
 * Settle each row's client by name (D7) and its website (plan D10).
 *
 * A row's website comes from, in order: its Website ID; its Website name, matched trimmed and
 * case-insensitively among the client's websites; a Website of 'Multiple', split across the
 * client's websites by the rules in forecastSplit.ts; and, when both cells are blank, the
 * client's only website. A client with ONE website takes every row whatever its Website name
 * says, since there is nowhere else the row could go.
 *
 * Any website problem skips the client's WHOLE set of rows, never just the bad ones: the newest
 * load replaces a client-month entirely, so writing part of a client would silently drop the rest
 * of its forecast from every report.
 */
export function resolveRows(
  rows: ParsedForecastRow[],
  clients: ClientNameRow[],
  semShares: ForecastSemShares = new Map(),
): { resolved: ResolvedForecastRow[]; unmatched: ForecastUnmatchedName[]; splits: ForecastSplitNote[] } {
  const { matchedByName, unmatched } = resolveSheetNames(rows, clients);

  const rowsByName = new Map<string, ParsedForecastRow[]>();
  for (const row of rows) {
    if (!matchedByName.has(row.sheetName)) continue;
    rowsByName.set(row.sheetName, [...(rowsByName.get(row.sheetName) ?? []), row]);
  }

  const resolved: ResolvedForecastRow[] = [];
  const websiteProblems: ForecastUnmatchedName[] = [];
  const splits: ForecastSplitNote[] = [];

  for (const [sheetName, clientRows] of rowsByName) {
    const client = matchedByName.get(sheetName)!;
    const singleWebsite = client.websiteIds.length === 1;
    const websitesByName = new Map(
      client.websites.map((website) => [website.name.trim().toLowerCase(), website]),
    );
    const namedWebsite = (row: ParsedForecastRow) => (
      row.websiteName === null ? undefined : websitesByName.get(row.websiteName.trim().toLowerCase())
    );
    // Rows with no Website ID that need the name to find their website.
    const byName = clientRows.filter((r) => r.websiteId === null && !isMultipleWebsites(r.websiteName));

    let reason: ForecastUnmatchedName['reason'] | null = null;
    if (client.websiteIds.length === 0) reason = 'no-website';
    else if (clientRows.some((r) => r.websiteId !== null && !client.websiteIds.includes(r.websiteId))) {
      reason = 'website-not-on-client';
    } else if (!singleWebsite && byName.some((r) => r.websiteName !== null && namedWebsite(r) === undefined)) {
      reason = 'website-name-not-found';
    } else if (!singleWebsite && byName.some((r) => r.websiteName === null)) {
      reason = 'website-missing';
    }

    if (reason !== null) {
      websiteProblems.push({ sheetName, reason, suggestions: [], skippedRows: clientRows.length });
      continue;
    }

    const notesByService = new Map<string, ForecastSplitNote & { names: Set<string> }>();
    for (const row of clientRows) {
      const settled = { row, clientRecordId: client.clientRecordId, clientName: client.clientName };

      if (row.websiteId === null && !singleWebsite && isMultipleWebsites(row.websiteName)) {
        const split = splitAcrossWebsites(
          row.service, row.month, row.amount, client.websites,
          semShares.get(semShareKey(client.clientRecordId, row.month)),
        );
        for (const part of split.parts) {
          resolved.push({ ...settled, websiteId: part.website.id, amount: part.amount });
        }

        let note = notesByService.get(row.service);
        if (note === undefined) {
          note = {
            sheetName, service: row.service, method: 'even', websiteNames: [],
            evenFallbackMonths: [], allWebsitesMonths: [], names: new Set(),
          };
          notesByService.set(row.service, note);
        }
        if (split.method === 'current-split') note.method = 'current-split';
        if (split.evenFallback) note.evenFallbackMonths.push(row.month);
        if (split.allWebsites) note.allWebsitesMonths.push(row.month);
        for (const part of split.parts) note.names.add(part.website.name);
        continue;
      }

      resolved.push({
        ...settled,
        websiteId: row.websiteId ?? (singleWebsite ? client.websiteIds[0]! : namedWebsite(row)!.id),
        amount: row.amount,
      });
    }

    for (const { names, ...note } of notesByService.values()) {
      // Listed in the client's website order, not the order shares happened to be handed out.
      splits.push({ ...note, websiteNames: client.websites.map((w) => w.name).filter((n) => names.has(n)) });
    }
  }

  websiteProblems.sort((a, b) => a.sheetName.localeCompare(b.sheetName));
  splits.sort((a, b) => a.sheetName.localeCompare(b.sheetName) || a.service.localeCompare(b.service));
  return { resolved, unmatched: [...unmatched, ...websiteProblems], splits };
}

/**
 * Cheap near-miss hints: client names that contain, or are contained by, the
 * sheet name once both are lowercased and stripped of punctuation. Deliberately
 * not a fuzzy-distance implementation — these are a convenience for a human
 * scanning the preview, and a wrong suggestion costs nothing because nothing
 * can be selected from it.
 */
function suggestFor(sheetName: string, clients: ClientNameRow[]): string[] {
  const simplify = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
  const needle = simplify(sheetName);
  if (needle === '') return [];

  const hits: string[] = [];
  for (const client of clients) {
    const candidate = simplify(client.clientName);
    if (candidate === '') continue;
    if (candidate.includes(needle) || needle.includes(candidate)) {
      if (!hits.includes(client.clientName)) hits.push(client.clientName);
    }
    if (hits.length >= SUGGESTION_LIMIT) break;
  }
  return hits;
}

/** The preview the admin screen confirms against (design §6). Writes nothing. */
export function buildPreview(
  rows: ParsedForecastRow[],
  clients: ClientNameRow[],
  semShares: ForecastSemShares = new Map(),
): ForecastImportPreview {
  const { resolved, unmatched, splits } = resolveRows(rows, clients, semShares);

  const perClient = new Map<number, {
    clientName: string; months: Set<string>; totalAmount: number;
  }>();
  let rowCount = 0;
  const monthsCovered = new Set<string>();

  for (const { row, clientRecordId, clientName, amount } of resolved) {
    rowCount += 1;
    monthsCovered.add(row.month);

    const existing = perClient.get(clientRecordId);
    if (existing) {
      existing.months.add(row.month);
      existing.totalAmount += amount;
    } else {
      perClient.set(clientRecordId, {
        clientName,
        months: new Set([row.month]),
        totalAmount: amount,
      });
    }
  }

  const matched: ForecastPreviewClient[] = [...perClient.entries()]
    .map(([clientRecordId, value]) => ({
      clientRecordId,
      clientName: value.clientName,
      monthCount: value.months.size,
      totalAmount: Math.round(value.totalAmount * 100) / 100,
    }))
    .sort((a, b) => a.clientName.localeCompare(b.clientName));

  return {
    matched,
    unmatched,
    rowCount,
    monthsCovered: [...monthsCovered].sort(),
    splits,
  };
}

/** Every client name and its websites, for D7's resolution and the website check. Includes
 *  inactive clients: a client can be inactive and still carry a forecast and logged history.
 *  websites.client_id is an INT holding clients.id (a varchar), hence the CAST. Service dates are
 *  formatted in SQL so the driver never turns them into local-zone Dates. */
export async function listClientNames(): Promise<ClientNameRow[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT c.record_id, c.name, w.id AS website_id, w.name AS website_name,
              DATE_FORMAT(w.seo_start, '%Y-%m-%d') AS seo_start,
              DATE_FORMAT(w.seo_end,   '%Y-%m-%d') AS seo_end
         FROM clients c
         LEFT JOIN websites w ON CAST(w.client_id AS CHAR) = c.id
        ORDER BY c.name, c.record_id, w.id`,
    );
    // An account with no start date on file still exists, so it counts from the beginning.
    const [accounts] = await connection.execute<RowDataPacket[]>(
      `SELECT site_id,
              COALESCE(DATE_FORMAT(start_date, '%Y-%m-%d'), '0000-01-01') AS start_date,
              DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date
         FROM google_accounts
        WHERE site_id IS NOT NULL`,
    );
    const semPeriods = new Map<number, ForecastWebsite['semPeriods']>();
    for (const account of accounts) {
      const websiteId = Number(account.site_id);
      semPeriods.set(websiteId, [
        ...(semPeriods.get(websiteId) ?? []),
        { start: String(account.start_date), end: account.end_date ?? null },
      ]);
    }

    const byRecord = new Map<number, ClientNameRow>();
    for (const row of rows) {
      const clientRecordId = Number(row.record_id);
      let client = byRecord.get(clientRecordId);
      if (client === undefined) {
        client = { clientRecordId, clientName: String(row.name), websiteIds: [], websites: [] };
        byRecord.set(clientRecordId, client);
      }
      if (row.website_id === null) continue;
      client.websiteIds.push(Number(row.website_id));
      client.websites.push({
        id: Number(row.website_id),
        name: String(row.website_name ?? ''),
        semPeriods: semPeriods.get(Number(row.website_id)) ?? [],
        seoStart: row.seo_start ?? null,
        seoEnd: row.seo_end ?? null,
      });
    }
    return [...byRecord.values()];
  } finally {
    connection.release();
  }
}

/**
 * Each website's SEM in the CURRENT forecast version, for splitting a 'Multiple' SEM row in the
 * same proportions. "Current" is the newest load per (client, month), exactly as in
 * `readForecastAmounts` (D2). Client-level rows (website_id 0) carry no proportion and are left out.
 */
export async function readCurrentSemShares(months: string[]): Promise<ForecastSemShares> {
  const shares: ForecastSemShares = new Map();
  if (months.length === 0) return shares;

  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.query<RowDataPacket[]>(
      `SELECT f.client_record_id,
              DATE_FORMAT(f.forecast_month, '%Y-%m-%d') AS forecast_month,
              f.website_id,
              SUM(f.amount) AS amount
         FROM time_client_forecast f
         JOIN (SELECT client_record_id, forecast_month, MAX(recorded_at_utc) AS mx
                 FROM time_client_forecast
                WHERE forecast_month IN (?)
                GROUP BY client_record_id, forecast_month) latest
           ON latest.client_record_id = f.client_record_id
          AND latest.forecast_month   = f.forecast_month
          AND latest.mx               = f.recorded_at_utc
        WHERE f.forecast_month IN (?)
          AND f.service = 'SEM'
          AND f.website_id > 0
        GROUP BY f.client_record_id, f.forecast_month, f.website_id`,
      [months, months],
    );
    for (const row of rows) {
      const key = semShareKey(Number(row.client_record_id), String(row.forecast_month));
      let byWebsite = shares.get(key);
      if (byWebsite === undefined) {
        byWebsite = new Map();
        shares.set(key, byWebsite);
      }
      byWebsite.set(Number(row.website_id), Number(row.amount));
    }
    return shares;
  } finally {
    connection.release();
  }
}

/**
 * The newest LOAD per client-month, summed across its service rows (design D2).
 *
 * Resolving per (client, month) and not per (client, month, service) is the
 * whole point. The per-row alternative would keep a client's last SEO row as
 * "newest" forever after they dropped SEO, silently inflating their forecast in
 * every future report. Summing only the rows at exactly `MAX(recorded_at_utc)`
 * makes a discontinued service disappear the moment a newer load omits it.
 *
 * `oldestRecordedAt` is the OLDEST contributing load across the months asked
 * for, not the newest: the column it feeds exists to surface staleness, and the
 * newest would hide a month still running on a forecast from two quarters ago.
 */
export async function readForecastAmounts(
  months: string[],
): Promise<Map<number, { amountByMonth: Record<string, number>; oldestRecordedAt: string }>> {
  const result = new Map<number, {
    amountByMonth: Record<string, number>; oldestRecordedAt: string;
  }>();
  if (months.length === 0) return result;

  const connection = await argosPool.getConnection();
  try {
    // `query`, not `execute`, is this codebase's way of expanding `IN (?)` from
    // an array. The array is the caller's derived month list, never raw input.
    const [rows] = await connection.query<RowDataPacket[]>(
      `SELECT f.client_record_id,
              DATE_FORMAT(f.forecast_month, '%Y-%m-%d') AS forecast_month,
              SUM(f.amount) AS amount,
              DATE_FORMAT(f.recorded_at_utc, '%Y-%m-%d') AS recorded_on
         FROM time_client_forecast f
         JOIN (SELECT client_record_id, forecast_month,
                      MAX(recorded_at_utc) AS mx
                 FROM time_client_forecast
                WHERE forecast_month IN (?)
                GROUP BY client_record_id, forecast_month) latest
           ON latest.client_record_id = f.client_record_id
          AND latest.forecast_month   = f.forecast_month
          AND latest.mx               = f.recorded_at_utc
        WHERE f.forecast_month IN (?)
        GROUP BY f.client_record_id, f.forecast_month, f.recorded_at_utc`,
      [months, months],
    );

    for (const row of rows) {
      const clientRecordId = Number(row.client_record_id);
      const month = String(row.forecast_month);
      const recordedOn = String(row.recorded_on);
      const existing = result.get(clientRecordId);

      if (existing) {
        existing.amountByMonth[month] = Number(row.amount);
        if (recordedOn < existing.oldestRecordedAt) existing.oldestRecordedAt = recordedOn;
      } else {
        result.set(clientRecordId, {
          amountByMonth: { [month]: Number(row.amount) },
          oldestRecordedAt: recordedOn,
        });
      }
    }

    return result;
  } finally {
    connection.release();
  }
}

/**
 * Write one load, in one transaction, at ONE timestamp (design §6).
 *
 * The timestamp is captured once and reused for every row, because that shared
 * value is what makes a load a coherent unit under D2. Re-evaluating `NOW()`
 * per row would split one load into hundreds, and `readForecastAmounts` would
 * then resolve a single client-month to whichever service row happened to be
 * inserted last.
 *
 * Unmatched names, and clients whose rows fail the website check, are SKIPPED,
 * not written, and counted in the result so a partial match is never mistaken
 * for a full one.
 */
export async function writeForecastLoad(
  rows: ParsedForecastRow[],
  clients: ClientNameRow[],
  actorUserId: number,
): Promise<ForecastLoadResult> {
  // Read before the insert, so a 'Multiple' SEM row splits by the version this load replaces.
  const semShares = await readCurrentSemShares([...new Set(rows.map((row) => row.month))]);
  const { resolved, unmatched } = resolveRows(rows, clients, semShares);

  const toWrite: [string, number, number, string, string, number, number][] = [];
  const recordedAt = new Date();
  // 'YYYY-MM-DD HH:MM:SS' in UTC — written explicitly rather than passing a
  // Date, because mysql2 would serialize a Date in the Node process's zone.
  const recordedAtUtc = recordedAt.toISOString().slice(0, 19).replace('T', ' ');

  const clientIds = new Set<number>();
  for (const { row, clientRecordId, websiteId, amount } of resolved) {
    clientIds.add(clientRecordId);
    toWrite.push([
      row.month, clientRecordId, websiteId, recordedAtUtc, row.service, amount, actorUserId,
    ]);
  }

  if (toWrite.length === 0) {
    return {
      recordedAtUtc,
      rowsWritten: 0,
      clientsWritten: 0,
      namesSkipped: unmatched.length,
    };
  }

  const connection: PoolConnection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();
    // A single multi-row INSERT: one round trip, and the transaction means a
    // duplicate-key failure part-way leaves nothing behind.
    await connection.query(
      `INSERT INTO time_client_forecast
         (forecast_month, client_record_id, website_id, recorded_at_utc, service, amount, recorded_by)
       VALUES ?`,
      [toWrite],
    );
    await connection.commit();

    return {
      recordedAtUtc,
      rowsWritten: toWrite.length,
      clientsWritten: clientIds.size,
      namesSkipped: unmatched.length,
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
