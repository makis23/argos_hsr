// apps/server/src/modules/checks/core/schedule.ts
//
// Schedule math for check_definitions. Every time here is UTC. The pool has no timezone
// set (mysql2 then uses the host's local zone), so nothing in the checks platform hands a
// Date to MySQL: writes go through toSqlUtc() and reads come back as ISO strings via SQL_UTC().

import type { CheckSchedule, IsoWeekday } from '@argos/types';
import { ISO_WEEKDAYS } from '@argos/types';

const MINUTE_MS = 60_000;

/** 'YYYY-MM-DD HH:MM:SS' in UTC, for DATETIME columns. */
export function toSqlUtc(date: Date): string {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

/** SQL expression that reads a DATETIME column back as an ISO-8601 UTC string (or NULL). */
export function SQL_UTC(column: string): string {
  return `DATE_FORMAT(${column}, '%Y-%m-%dT%H:%i:%sZ')`;
}

export function isoWeekdayUtc(date: Date): IsoWeekday {
  const day = date.getUTCDay();
  return (day === 0 ? 7 : day) as IsoWeekday;
}

function parseTime(time: string): { hours: number; minutes: number } {
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(time.trim());
  if (!match) throw new Error(`Invalid schedule time "${time}", expected HH:MM`);
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) throw new Error(`Invalid schedule time "${time}"`);
  return { hours, minutes };
}

export function validateSchedule(schedule: CheckSchedule): void {
  parseTime(schedule.time);
  if (schedule.frequency === 'weekly') {
    const days = schedule.weekdays ?? [];
    if (days.length === 0) throw new Error('Weekly schedules need at least one weekday');
    for (const day of days) {
      if (!ISO_WEEKDAYS.includes(day)) throw new Error(`Invalid weekday ${day}`);
    }
  }
}

/** The first slot strictly after `after`. */
export function computeNextRun(schedule: CheckSchedule, after: Date): Date {
  const { hours, minutes } = parseTime(schedule.time);
  const base = new Date(Math.floor(after.getTime() / MINUTE_MS) * MINUTE_MS + MINUTE_MS);

  if (schedule.frequency === 'hourly') {
    const candidate = new Date(base);
    candidate.setUTCMinutes(minutes, 0, 0);
    if (candidate.getTime() < base.getTime()) candidate.setUTCHours(candidate.getUTCHours() + 1);
    return candidate;
  }

  const weekdays = schedule.frequency === 'weekly' ? new Set(schedule.weekdays ?? []) : null;
  for (let offset = 0; offset <= 7; offset++) {
    const candidate = new Date(
      Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate() + offset, hours, minutes),
    );
    if (candidate.getTime() < base.getTime()) continue;
    if (weekdays && !weekdays.has(isoWeekdayUtc(candidate))) continue;
    return candidate;
  }
  throw new Error('Schedule has no upcoming slot');
}

const WEEKDAY_SHORT: Record<IsoWeekday, string> = {
  1: 'Mon', 2: 'Tue', 3: 'Wed', 4: 'Thu', 5: 'Fri', 6: 'Sat', 7: 'Sun',
};

/** Plain-language label, e.g. "Daily · 20:00 UTC", "Mon, Thu · 05:25 UTC", "Hourly · :15". */
export function describeSchedule(schedule: CheckSchedule): string {
  const { hours, minutes } = parseTime(schedule.time);
  const hhmm = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')} UTC`;
  if (schedule.frequency === 'hourly') return `Hourly · :${String(minutes).padStart(2, '0')}`;
  if (schedule.frequency === 'daily') return `Daily · ${hhmm}`;
  const days = [...(schedule.weekdays ?? [])].sort((a, b) => a - b);
  return `${days.map((d) => WEEKDAY_SHORT[d]).join(', ')} · ${hhmm}`;
}
