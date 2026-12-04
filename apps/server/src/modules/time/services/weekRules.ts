// apps/server/src/modules/time/services/weekRules.ts

import type { LocalDate, WeekExceptionFlags } from '@argos/types';
import { isLongEntry, isHighWeek } from './validation';

/**
 * Derives a week's review flags (TE-10) by composing the existing per-entry
 * and per-week rules from `./validation`. Pure and side-effect free — no
 * import here may reach `config/database` or `config/env`, because
 * `env.ts` calls `process.exit(1)` at import time and would kill the whole
 * test run.
 */
export function computeWeekExceptions(input: {
  entryMinutes: number[];
  minutesByDate: Record<LocalDate, number>;
  expectedWeeklyHours: number;
}): WeekExceptionFlags {
  const { entryMinutes, minutesByDate, expectedWeeklyHours } = input;

  const hasLongEntry = entryMinutes.some((minutes) => isLongEntry(minutes));

  const weekTotal = entryMinutes.reduce((sum, minutes) => sum + minutes, 0);
  const highWeek = isHighWeek(weekTotal, expectedWeeklyHours);

  // Reads the per-date map, not the week total: a week can exceed 1440
  // minutes in aggregate (e.g. a legitimate 60-hour week spread over seven
  // days) without any single calendar date breaching the 24-hour cap.
  const hasOverCapDay = Object.values(minutesByDate).some((minutes) => minutes > 1440);

  return {
    hasLongEntry,
    isHighWeek: highWeek,
    hasOverCapDay,
  };
}

/**
 * Whether `weekStart` falls before a profile's `tracking_start_date` — i.e.
 * imported Harvest history rather than a week the member is expected to
 * submit (TS-12, HM-08).
 *
 * Both dates are 'YYYY-MM-DD', so plain string comparison is chronological
 * (lexical order on a fixed-width, zero-padded ISO date matches calendar
 * order). This is not a coincidence to be "fixed" later — it is the format
 * guarantee `LocalDate` documents.
 *
 * `null` means the profile has no tracking start date recorded, so there is
 * nothing for any week to be before.
 */
export function isHistoricalWeek(
  weekStart: LocalDate,
  trackingStartDate: LocalDate | null,
): boolean {
  if (trackingStartDate === null) return false;
  return weekStart < trackingStartDate;
}
