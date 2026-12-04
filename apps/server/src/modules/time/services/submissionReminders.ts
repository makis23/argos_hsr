// apps/server/src/modules/time/services/submissionReminders.ts
//
// Candidates for automated submission reminders / Sunday admin escalation (#834).
// Detection stays in the time module; the jobs task only delivers messages.
import type { RowDataPacket } from 'mysql2/promise';
import type {
  LocalDate,
  SubmissionReminderCandidate,
  TimeSubmissionEscalationAdmin,
} from '@argos/types';
import { argosPool } from '../../../config/database';
import { previousMonday } from './submissionReminderSchedule';
import { listOutstandingWeeks } from './weekReads';
import { localDateIn } from './timer';
import { weekStartFor } from './weeks';

export { previousMonday, reminderSendWindow, hasReachedSundayEvening } from './submissionReminderSchedule';

function addDays(localDate: LocalDate, days: number): LocalDate {
  const d = new Date(`${localDate}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10) as LocalDate;
}

/**
 * Outstanding current / previous weeks with hours, for profiles that can be notified.
 *
 * Rules (Andrew, #834): non-historical, `open` | `resubmission_required`,
 * `totalMinutes > 0`, only the member's current Monday and the Monday before
 * (not the Harvest backlog), linked `user_id` required.
 */
export async function listSubmissionReminderCandidates(
  now: Date = new Date(),
): Promise<SubmissionReminderCandidate[]> {
  const anchor = localDateIn(now, 'UTC');
  const rangeTo = addDays(anchor, 1);
  const rangeFrom = addDays(weekStartFor(anchor), -14);

  const rows = await listOutstandingWeeks({ from: rangeFrom, to: rangeTo }, { includeCost: false });

  const outstanding = rows.filter(
    (row) =>
      !row.isHistorical &&
      row.totalMinutes > 0 &&
      (row.status === 'open' || row.status === 'resubmission_required'),
  );
  if (outstanding.length === 0) return [];

  const profileIds = [...new Set(outstanding.map((r) => r.profileId))];
  const placeholders = profileIds.map(() => '?').join(',');

  const connection = await argosPool.getConnection();
  try {
    const [contacts] = await connection.execute<RowDataPacket[]>(
      `SELECT tp.id AS profile_id,
              tp.user_id AS user_id,
              tp.timezone AS timezone,
              tp.display_name AS display_name,
              u.email AS email,
              u.slack_id AS slack_id
         FROM time_profile tp
         JOIN user u ON u.id = tp.user_id
        WHERE tp.id IN (${placeholders})
          AND tp.user_id IS NOT NULL
          AND u.email IS NOT NULL
          AND TRIM(u.email) != ''`,
      profileIds,
    );

    const byProfile = new Map<
      number,
      {
        userId: number;
        timezone: string;
        displayName: string;
        email: string;
        slackId: string | null;
      }
    >();
    for (const row of contacts) {
      const slack = row.slack_id == null ? null : String(row.slack_id).trim();
      byProfile.set(Number(row.profile_id), {
        userId: Number(row.user_id),
        timezone: String(row.timezone || 'America/Los_Angeles'),
        displayName: String(row.display_name),
        email: String(row.email).trim(),
        slackId: slack && slack.length > 0 ? slack : null,
      });
    }

    const out: SubmissionReminderCandidate[] = [];
    for (const row of outstanding) {
      const contact = byProfile.get(row.profileId);
      if (!contact) continue;

      const localToday = localDateIn(now, contact.timezone);
      const currentMonday = weekStartFor(localToday);
      const priorMonday = previousMonday(currentMonday);
      if (row.weekStart !== currentMonday && row.weekStart !== priorMonday) continue;

      out.push({
        profileId: row.profileId,
        userId: contact.userId,
        displayName: contact.displayName,
        email: contact.email,
        slackId: contact.slackId,
        timezone: contact.timezone,
        weekStart: row.weekStart,
        status: row.status === 'resubmission_required' ? 'resubmission_required' : 'open',
        totalMinutes: row.totalMinutes,
      });
    }
    return out;
  } finally {
    connection.release();
  }
}

/** Users with Time module access + admin (Sunday escalation targets). */
export async function listTimeModuleAdmins(): Promise<TimeSubmissionEscalationAdmin[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT u.id AS user_id, u.name AS name, u.email AS email, u.slack_id AS slack_id
         FROM module_user_rel r
         JOIN module m ON m.id = r.module_id AND m.slug = 'time'
         JOIN user u ON u.id = r.user_id
        WHERE r.permission_access = 1
          AND r.permission_admin = 1
          AND u.email IS NOT NULL
          AND TRIM(u.email) != ''
        ORDER BY u.name`,
    );
    return rows.map((row) => {
      const slack = row.slack_id == null ? null : String(row.slack_id).trim();
      return {
        userId: Number(row.user_id),
        name: String(row.name || row.email),
        email: String(row.email).trim(),
        slackId: slack && slack.length > 0 ? slack : null,
      };
    });
  } finally {
    connection.release();
  }
}
