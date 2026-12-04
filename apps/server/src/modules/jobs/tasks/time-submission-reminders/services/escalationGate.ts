// apps/server/src/modules/jobs/tasks/time-submission-reminders/services/escalationGate.ts
//
// Read-only dedupe check for the Sunday admin escalation digest (#834). The reminders
// job runs hourly and stays "ready to escalate" for the rest of Sunday once the last
// member timezone crosses 19:00 — this stops it from re-sending every subsequent hour.
// Reads the existing job_execution_logs table (shared, but read-only here); does not
// modify it and does not introduce a new table.
import { RowDataPacket } from 'mysql2';
import { argosPool } from '../../../../../config/database';

const TASK_ID = 'time_submission_reminders';
const LOOKBACK_HOURS = 24;

/**
 * True if an escalation digest was already sent within the last `LOOKBACK_HOURS`.
 * A week always has more than 24h between Sundays, so this window can't skip a real week.
 */
export async function wasEscalationSentRecently(now: Date): Promise<boolean> {
  const connection = await argosPool.getConnection();
  try {
    const sinceIso = new Date(now.getTime() - LOOKBACK_HOURS * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ');
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT id FROM job_execution_logs
       WHERE alert_rule_id = ?
         AND completed_at >= ?
         AND summary_json LIKE '%"escalationSent":true%'
       LIMIT 1`,
      [TASK_ID, sinceIso],
    );
    return rows.length > 0;
  } finally {
    connection.release();
  }
}
