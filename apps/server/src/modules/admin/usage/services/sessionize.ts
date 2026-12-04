// apps/server/src/modules/admin/usage/services/sessionize.ts
//
// Turns stored intervals into the two units the screens report: the day, and
// the work session inside a day.
//
// Pure. The gap and the timezone are the only tuning knobs, and both live in
// @argos/types so the browser and the server cannot drift apart.

import {
  USAGE_SESSION_GAP_SECONDS,
  type UsageFeatureSlice,
  type UsageModuleSlice,
  type UsagePersonDay,
  type UsageWorkSession,
} from '@argos/types';
import { companyDate } from './dates';

/** One stored interval, joined to whatever feature and module it resolves to. */
export interface UsageIntervalRow {
  featureSlug: string;
  featureName: string;
  moduleSlug: string | null;
  moduleName: string;
  startedAt: Date;
  endedAt: Date;
  activeSecs: number;
  idleSecs: number;
}

const SECONDS_PER_MINUTE = 60;

/** Rounds at the aggregate so a day total is not the sum of rounded parts. */
function toMinutes(seconds: number): number {
  return Math.round(seconds / SECONDS_PER_MINUTE);
}

function byStart(a: UsageIntervalRow, b: UsageIntervalRow): number {
  return a.startedAt.getTime() - b.startedAt.getTime();
}

/**
 * A new work session starts when the person was away for the gap, or when the
 * company-timezone date changes.
 *
 * The date check is what keeps a session from spanning midnight: without it,
 * someone working 23:50 to 00:10 would produce one session that belongs to
 * neither day cleanly.
 */
function startsNewSession(previous: UsageIntervalRow, current: UsageIntervalRow): boolean {
  const gapSeconds = (current.startedAt.getTime() - previous.endedAt.getTime()) / 1000;
  if (gapSeconds >= USAGE_SESSION_GAP_SECONDS) return true;
  return companyDate(current.startedAt) !== companyDate(previous.startedAt);
}

function sliceFeatures(rows: UsageIntervalRow[]): UsageFeatureSlice[] {
  const bySlug = new Map<string, UsageFeatureSlice & { seconds: number }>();
  for (const row of rows) {
    const existing = bySlug.get(row.featureSlug);
    if (existing) {
      existing.seconds += row.activeSecs;
      continue;
    }
    bySlug.set(row.featureSlug, {
      featureSlug: row.featureSlug,
      featureName: row.featureName,
      moduleSlug: row.moduleSlug,
      minutes: 0,
      seconds: row.activeSecs,
    });
  }
  return [...bySlug.values()]
    .map(({ seconds, ...slice }) => ({ ...slice, minutes: toMinutes(seconds) }))
    .filter((slice) => slice.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes);
}

function sliceModules(rows: UsageIntervalRow[]): UsageModuleSlice[] {
  const byModule = new Map<string, UsageModuleSlice & { seconds: number }>();
  for (const row of rows) {
    const key = row.moduleSlug ?? '';
    const existing = byModule.get(key);
    if (existing) {
      existing.seconds += row.activeSecs;
      continue;
    }
    byModule.set(key, {
      moduleSlug: row.moduleSlug,
      moduleName: row.moduleName,
      minutes: 0,
      seconds: row.activeSecs,
    });
  }
  return [...byModule.values()]
    .map(({ seconds, ...slice }) => ({ ...slice, minutes: toMinutes(seconds) }))
    .filter((slice) => slice.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes);
}

/**
 * Group one person's intervals into work sessions.
 *
 * A session with no active seconds is dropped. Those are pages that sat open
 * and were never touched, which is a fact about the page rather than a run of
 * work; the Features tab reports them as idle time instead.
 */
export function groupIntoWorkSessions(rows: UsageIntervalRow[]): UsageWorkSession[] {
  if (rows.length === 0) return [];
  const ordered = [...rows].sort(byStart);

  const groups: UsageIntervalRow[][] = [];
  let current: UsageIntervalRow[] = [ordered[0]!];
  for (let i = 1; i < ordered.length; i += 1) {
    const row = ordered[i]!;
    const previous = current[current.length - 1]!;
    if (startsNewSession(previous, row)) {
      groups.push(current);
      current = [row];
    } else {
      current.push(row);
    }
  }
  groups.push(current);

  return groups
    .map((group) => {
      const activeSecs = group.reduce((sum, row) => sum + row.activeSecs, 0);
      // The last row by start order is not always the last to end.
      const endedAt = group.reduce(
        (latest, row) => (row.endedAt > latest ? row.endedAt : latest),
        group[0]!.endedAt,
      );
      return {
        startedAt: group[0]!.startedAt.toISOString(),
        endedAt: endedAt.toISOString(),
        activeMinutes: toMinutes(activeSecs),
        features: sliceFeatures(group),
      };
    })
    .filter((session) => session.activeMinutes > 0);
}

/**
 * Roll one person's intervals up to company-timezone days.
 *
 * An interval is credited to the day it started on. Splitting one across
 * midnight would need per-second attribution the stored rows do not carry, and
 * at a two-minute flush the error is at most two minutes a day.
 */
export function rollUpDays(rows: UsageIntervalRow[]): UsagePersonDay[] {
  const byDate = new Map<string, UsageIntervalRow[]>();
  for (const row of rows) {
    const date = companyDate(row.startedAt);
    const bucket = byDate.get(date);
    if (bucket) bucket.push(row);
    else byDate.set(date, [row]);
  }

  return [...byDate.entries()]
    .map(([date, dayRows]) => ({
      date,
      activeMinutes: toMinutes(dayRows.reduce((sum, row) => sum + row.activeSecs, 0)),
      modules: sliceModules(dayRows),
    }))
    .filter((day) => day.activeMinutes > 0)
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

/** The work sessions inside one company-timezone day. */
export function workSessionsForDay(
  rows: UsageIntervalRow[],
  date: string,
): UsageWorkSession[] {
  return groupIntoWorkSessions(rows.filter((row) => companyDate(row.startedAt) === date));
}
