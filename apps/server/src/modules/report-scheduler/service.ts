// apps/server/src/modules/report-scheduler/service.ts
import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import {
  CreateScheduleRequest,
  IsoWeekday,
  ReportKind,
  ReportSchedule,
  ReportScheduleSend,
  ReportScheduleSendStatus,
  UpdateScheduleRequest,
  UpdateScheduleOutcome,
} from '@argos/types';
import { argosPool } from '../../config/database';

/**
 * mysql2 returns a JSON column already parsed, but a column written as a string by another
 * client comes back as a string. Accept both rather than trusting the driver's mood.
 */
function readJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    try { return JSON.parse(value) as T; } catch { return fallback; }
  }
  return value as T;
}

/**
 * mysql2 returns a DATE column as a JS Date at LOCAL midnight, because config/database.ts
 * sets neither `timezone` nor `dateStrings`. Formatting via toISOString() would render the
 * UTC instant and shift the calendar date back a day in positive-UTC-offset timezones. Build
 * from local components instead, same approach as toIsoDate in
 * sem/weekly-recap/services/SnapshotRepository.ts. Handles a value that already arrives as a
 * string (a different client, or a future driver setting).
 */
function toIsoDate(value: unknown): string {
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(value);
}

/**
 * TIMESTAMP columns have the same local-Date problem as DATE columns, but the right shape
 * here is an ISO-8601 instant, not a calendar date. Date#toISOString() already does that
 * correctly from a Date object — the bug is only in String(aDate), which produces
 * toString()'s human-readable, timezone-labelled form. A value already arrived as a string
 * (a different client, or dateStrings turned on) is passed through as-is.
 */
function toIsoInstant(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

/**
 * One SELECT for the list and for a single row, so the two can never disagree about what a
 * schedule looks like. The correlated subquery picks the newest send per schedule; a LEFT
 * JOIN on report_schedule_send would multiply rows once history accumulates.
 */
const SELECT_SQL = `
  SELECT s.id, s.website_id, s.name, s.report_kind, s.composition, s.send_day,
         s.recipients, s.is_enabled, s.created_by, s.created_at, s.updated_at,
         w.name AS website_name, c.name AS client_name,
         l.id AS send_id, l.week_start, l.status, l.recipient_count, l.sent_count,
         l.error, l.started_at, l.completed_at
    FROM report_schedule s
    LEFT JOIN websites w ON w.id = s.website_id
    LEFT JOIN clients c ON c.id = w.client_id
    LEFT JOIN report_schedule_send l
           ON l.id = (SELECT id FROM report_schedule_send
                       WHERE schedule_id = s.id
                       ORDER BY week_start DESC, id DESC LIMIT 1)`;

function toSend(row: RowDataPacket): ReportScheduleSend | null {
  if (row.send_id === null || row.send_id === undefined) return null;
  return {
    id: Number(row.send_id),
    scheduleId: Number(row.id),
    weekStart: toIsoDate(row.week_start),
    status: String(row.status) as ReportScheduleSendStatus,
    recipientCount: Number(row.recipient_count ?? 0),
    sentCount: Number(row.sent_count ?? 0),
    error: row.error === null || row.error === undefined ? null : String(row.error),
    startedAt: toIsoInstant(row.started_at),
    completedAt: row.completed_at === null || row.completed_at === undefined
      ? null : toIsoInstant(row.completed_at),
  };
}

function toSchedule(row: RowDataPacket): ReportSchedule {
  return {
    id: Number(row.id),
    websiteId: Number(row.website_id),
    websiteName: String(row.website_name ?? `Website ${row.website_id}`),
    clientName: String(row.client_name ?? 'Unknown Client'),
    name: String(row.name),
    reportKind: String(row.report_kind) as ReportKind,
    composition: readJson<unknown>(row.composition, {}),
    sendDay: Number(row.send_day) as IsoWeekday,
    recipients: readJson<string[]>(row.recipients, []),
    isEnabled: Number(row.is_enabled) === 1,
    createdBy: row.created_by === null || row.created_by === undefined
      ? null : String(row.created_by),
    createdAt: toIsoInstant(row.created_at),
    updatedAt: toIsoInstant(row.updated_at),
    lastSend: toSend(row),
  };
}

export async function listSchedules(): Promise<ReportSchedule[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `${SELECT_SQL} ORDER BY s.name`, []
    );
    return rows.map(toSchedule);
  } finally {
    connection.release();
  }
}

export async function getSchedule(id: number): Promise<ReportSchedule | null> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `${SELECT_SQL} WHERE s.id = ?`, [id]
    );
    return rows[0] ? toSchedule(rows[0]) : null;
  } finally {
    connection.release();
  }
}

export async function createSchedule(
  req: CreateScheduleRequest,
  createdBy: string | null
): Promise<number> {
  const connection = await argosPool.getConnection();
  try {
    const [result] = await connection.execute<ResultSetHeader>(
      `INSERT INTO report_schedule
         (website_id, name, report_kind, composition, send_day, recipients,
          is_enabled, created_by)
       VALUES (?, ?, 'weekly-recap', ?, ?, ?, ?, ?)`,
      [
        req.websiteId,
        req.name,
        JSON.stringify(req.composition),
        req.sendDay,
        JSON.stringify(req.recipients),
        // Disabled unless the caller explicitly asked otherwise: a schedule that sends the
        // moment it is created gives nobody a chance to check it first.
        req.isEnabled === true ? 1 : 0,
        createdBy,
      ]
    );
    return result.insertId;
  } finally {
    connection.release();
  }
}


/**
 * The pool does not set `flags: ['FOUND_ROWS']`, so mysql2's `affectedRows` counts rows
 * *changed*, not matched — an UPDATE where every submitted column already holds that value
 * changes nothing. That must not read as "not found": the row is there and the save is
 * truthfully a success, just a no-op one. So "not found" is resolved explicitly with its own
 * SELECT rather than inferred from affectedRows.
 */
export async function updateSchedule(
  id: number,
  req: UpdateScheduleRequest
): Promise<UpdateScheduleOutcome> {
  const sets: string[] = [];
  const params: (string | number)[] = [];

  if (req.name !== undefined) { sets.push('name = ?'); params.push(req.name); }
  if (req.composition !== undefined) {
    sets.push('composition = ?'); params.push(JSON.stringify(req.composition));
  }
  if (req.sendDay !== undefined) { sets.push('send_day = ?'); params.push(req.sendDay); }
  if (req.recipients !== undefined) {
    sets.push('recipients = ?'); params.push(JSON.stringify(req.recipients));
  }
  if (req.isEnabled !== undefined) {
    sets.push('is_enabled = ?'); params.push(req.isEnabled ? 1 : 0);
  }
  if (sets.length === 0) return 'no-fields';

  const connection = await argosPool.getConnection();
  try {
    await connection.execute<ResultSetHeader>(
      `UPDATE report_schedule SET ${sets.join(', ')} WHERE id = ?`,
      [...params, id]
    );
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT id FROM report_schedule WHERE id = ?`, [id]
    );
    return rows.length > 0 ? 'updated' : 'not-found';
  } finally {
    connection.release();
  }
}

export async function deleteSchedule(id: number): Promise<boolean> {
  const connection = await argosPool.getConnection();
  try {
    // Send history first: there is no foreign key, so nothing would clean it up and the
    // rows would block a future schedule reusing the id via uq_schedule_week.
    await connection.execute(`DELETE FROM report_schedule_send WHERE schedule_id = ?`, [id]);
    const [result] = await connection.execute<ResultSetHeader>(
      `DELETE FROM report_schedule WHERE id = ?`, [id]
    );
    return result.affectedRows > 0;
  } finally {
    connection.release();
  }
}
