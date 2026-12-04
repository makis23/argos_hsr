// apps/server/src/modules/time/services/submissionReminderSchedule.ts
//
// Pure schedule helpers for time submission reminders (#834) — no DB / env.
import type { LocalDate } from '@argos/types';

const REMINDER_WEEKDAYS = new Set(['Fri', 'Sun']);
const REMINDER_HOUR = 19; // 7pm in the member's timezone (Andrew, #834)

/** Shift a Monday `YYYY-MM-DD` back seven days (noon UTC avoids DST edge cases). */
export function previousMonday(monday: LocalDate): LocalDate {
  const d = new Date(`${monday}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - 7);
  return d.toISOString().slice(0, 10) as LocalDate;
}

/**
 * Whether `now` is Friday or Sunday at 19:00 in `timezone` (hour bucket).
 * `force` skips the clock check (manual / dry-run testing).
 */
export function reminderSendWindow(
  now: Date,
  timezone: string,
  force: boolean,
): { shouldRemind: boolean; isSundayEscalation: boolean } {
  if (force) {
    const weekday = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'short',
    }).format(now);
    return { shouldRemind: true, isSundayEscalation: weekday === 'Sun' };
  }

  let weekday: string;
  let hour: number;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'short',
      hour: 'numeric',
      hourCycle: 'h23',
    }).formatToParts(now);
    weekday = parts.find((p) => p.type === 'weekday')?.value ?? '';
    hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '');
  } catch {
    return { shouldRemind: false, isSundayEscalation: false };
  }

  if (!REMINDER_WEEKDAYS.has(weekday) || hour !== REMINDER_HOUR) {
    return { shouldRemind: false, isSundayEscalation: false };
  }
  return { shouldRemind: true, isSundayEscalation: weekday === 'Sun' };
}

/**
 * Whether `now` is already at or past Sunday 19:00 in `timezone` — i.e. that member's
 * personal reminder window has passed for the week (#834 escalation batching).
 * Unlike `reminderSendWindow`, this stays true for the rest of Sunday, not just the
 * 19:00 hour bucket — used to gate the one-shot admin digest on the *last* member's
 * timezone catching up, instead of firing per timezone as each one crosses 19:00.
 */
export function hasReachedSundayEvening(now: Date, timezone: string): boolean {
  let weekday: string;
  let hour: number;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'short',
      hour: 'numeric',
      hourCycle: 'h23',
    }).formatToParts(now);
    weekday = parts.find((p) => p.type === 'weekday')?.value ?? '';
    hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '');
  } catch {
    return false;
  }
  return weekday === 'Sun' && hour >= REMINDER_HOUR;
}
