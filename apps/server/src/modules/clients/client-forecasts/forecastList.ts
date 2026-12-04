// apps/server/src/modules/clients/client-forecasts/forecastList.ts
import type { RowDataPacket } from 'mysql2/promise';
import type {
  ForecastListFilters,
  ForecastListResponse,
  ForecastListRow,
} from '@argos/types';
import { argosPool } from '../../../config/database';

/**
 * The Client Forecasts list (design §4, D6).
 *
 * Driven FROM `clients`, LEFT JOINed to forecasts, so a client with no
 * forecast in range still yields a row. That inversion is the whole point of
 * the page: a client silently absent from the list is the failure it exists to
 * prevent.
 */

/**
 * The JOIN and WHERE fragments, split deliberately.
 *
 * WHICH CLAUSE A PREDICATE LANDS IN IS LOAD-BEARING, and getting it wrong
 * fails silently with a plausible-looking result. A predicate on the forecast
 * table belongs in the `ON`: putting it in the `WHERE` eliminates the null
 * side of the LEFT JOIN, so every client without a matching forecast
 * disappears and the page quietly stops doing its job. Only `c.status` and
 * `c.record_id` — which filter CLIENTS, not forecasts — belong in the `WHERE`.
 *
 * Every value is a placeholder; the returned SQL is assembled purely from
 * string literals in this file, which is what makes it safe for the caller to
 * concatenate. The tests assert that directly.
 */
export function buildForecastListClauses(filters: ForecastListFilters): {
  joinSql: string; joinParams: unknown[]; whereSql: string; whereParams: unknown[];
} {
  const joinParts: string[] = ['f.client_record_id = c.record_id'];
  const joinParams: unknown[] = [];

  joinParts.push('f.forecast_month BETWEEN ? AND ?');
  joinParams.push(filters.from, filters.to);

  if (filters.service !== undefined) {
    joinParts.push('f.service = ?');
    joinParams.push(filters.service);
  }

  // D2. Correlated against the client-month only, NEVER the service, so it
  // survives the LEFT JOIN: a client with no forecast at all simply matches
  // nothing here and still produces its placeholder row.
  //
  // Resolution is per (client, month), not per (client, month, service):
  // a service present in an older load and absent from a newer one must
  // disappear rather than linger as "current" forever. Correlating on
  // service too would keep that dropped service's last row as "newest" for
  // its own service grain, silently inflating the client's forecast. This
  // must mirror `readForecastAmounts` in forecastRepo.ts, which resolves the
  // same way for the same reason.
  if (filters.includeSuperseded !== true) {
    joinParts.push(
      `f.recorded_at_utc = (SELECT MAX(newest.recorded_at_utc)
                              FROM time_client_forecast newest
                             WHERE newest.client_record_id = f.client_record_id
                               AND newest.forecast_month   = f.forecast_month)`,
    );
  }

  const whereParts: string[] = [];
  const whereParams: unknown[] = [];

  if (filters.clientRecordId !== undefined) {
    whereParts.push('c.record_id = ?');
    whereParams.push(filters.clientRecordId);
  }
  if (filters.status !== undefined) {
    whereParts.push('c.status = ?');
    whereParams.push(filters.status);
  }

  return {
    joinSql: joinParts.join('\n          AND '),
    joinParams,
    whereSql: whereParts.length === 0 ? '1 = 1' : whereParts.join('\n      AND '),
    whereParams,
  };
}

/**
 * Flag which of several loads for the same client-month is in effect.
 *
 * Only meaningful when `includeSuperseded` is true; with the default filter
 * every row is already the newest. Computed in JavaScript from rows already
 * read rather than by a second query, so the marker cannot disagree with the
 * rows it labels.
 *
 * Grouped per (client, month), NEVER per (client, month, service): a service
 * present in an older load and absent from a newer one must disappear rather
 * than linger as "current" just because it is the newest row for its own
 * service. Grouping by service too would keep a dropped service's last row
 * current forever, silently inflating that client's forecast. This mirrors
 * `readForecastAmounts` in forecastRepo.ts, which resolves the same way for
 * the same reason.
 *
 * A placeholder row (null month) stays `true`: there is nothing to supersede
 * an absence, and rendering "superseded" beside "No forecast data" would be
 * nonsense.
 */
export function markCurrentRows(rows: ForecastListRow[]): ForecastListRow[] {
  const newestByKey = new Map<string, string>();
  const keyOf = (row: ForecastListRow) =>
    `${row.clientRecordId}|${row.forecastMonth}`;

  for (const row of rows) {
    if (row.forecastMonth === null || row.recordedAtUtc === null) continue;
    const key = keyOf(row);
    const seen = newestByKey.get(key);
    if (seen === undefined || row.recordedAtUtc > seen) newestByKey.set(key, row.recordedAtUtc);
  }

  return rows.map((row) => (
    row.forecastMonth === null || row.recordedAtUtc === null
      ? { ...row, isCurrent: true }
      : { ...row, isCurrent: row.recordedAtUtc === newestByKey.get(keyOf(row)) }
  ));
}

/**
 * Three round trips, fixed — none grows with the number of clients or rows.
 * The two option lists are read over the UNFILTERED table so that choosing a
 * client never empties the service dropdown and strands the user (§5).
 */
export async function listForecasts(
  filters: ForecastListFilters,
): Promise<ForecastListResponse> {
  const clauses = buildForecastListClauses(filters);
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.query<RowDataPacket[]>(
      `SELECT c.record_id AS client_record_id,
              c.name      AS client_name,
              c.status    AS client_status,
              DATE_FORMAT(f.forecast_month, '%Y-%m-%d') AS forecast_month,
              f.service   AS service,
              f.website_id AS website_id,
              w.name      AS website_name,
              f.amount    AS amount,
              DATE_FORMAT(f.recorded_at_utc, '%Y-%m-%d') AS recorded_on,
              DATE_FORMAT(f.recorded_at_utc, '%Y-%m-%d %H:%i:%s') AS recorded_at_utc,
              u.name      AS recorded_by_name
         FROM clients c
         LEFT JOIN time_client_forecast f
                ON ${clauses.joinSql}
         LEFT JOIN websites w ON w.id = f.website_id
         LEFT JOIN user u ON u.id = f.recorded_by
        WHERE ${clauses.whereSql}
        ORDER BY c.name, f.forecast_month, f.service, w.name, f.recorded_at_utc DESC`,
      [...clauses.joinParams, ...clauses.whereParams],
    );

    const listRows: ForecastListRow[] = rows.map((row) => ({
      clientRecordId: Number(row.client_record_id),
      clientName: String(row.client_name),
      clientStatus: String(row.client_status),
      forecastMonth: row.forecast_month === null ? null : String(row.forecast_month),
      service: row.service === null ? null : String(row.service),
      websiteId: row.website_id === null ? null : Number(row.website_id),
      websiteName: row.website_name === null ? null : String(row.website_name),
      // DECIMAL arrives from the driver as a string; convert deliberately.
      amount: row.amount === null ? null : Number(row.amount),
      recordedOn: row.recorded_on === null ? null : String(row.recorded_on),
      recordedAtUtc: row.recorded_at_utc === null ? null : String(row.recorded_at_utc),
      recordedByName: row.recorded_by_name === null ? null : String(row.recorded_by_name),
      // A placeholder is not "superseded" — there is nothing to supersede it.
      isCurrent: true,
    }));

    const marked = markCurrentRows(listRows);

    const totalAmount = marked.reduce(
      // Superseded loads are shown for audit, not for adding up: including
      // them would count a client three times after three refreshes.
      (sum, row) => sum + (row.isCurrent ? (row.amount ?? 0) : 0), 0,
    );

    const [clientRows] = await connection.query<RowDataPacket[]>(
      'SELECT record_id, name, status FROM clients ORDER BY name',
    );
    const [serviceRows] = await connection.query<RowDataPacket[]>(
      'SELECT DISTINCT service FROM time_client_forecast ORDER BY service',
    );

    return {
      rows: marked,
      totalAmount: Math.round(totalAmount * 100) / 100,
      options: {
        clients: clientRows.map((row) => ({
          clientRecordId: Number(row.record_id),
          clientName: String(row.name),
          status: String(row.status),
        })),
        services: serviceRows.map((row) => String(row.service)),
      },
    };
  } finally {
    connection.release();
  }
}
