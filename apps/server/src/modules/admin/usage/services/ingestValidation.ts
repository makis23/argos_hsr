// apps/server/src/modules/admin/usage/services/ingestValidation.ts
//
// Bounds the interval batches the browser flushes.
//
// Deliberately free of the database import: this is the part worth testing,
// and importing the pool pulls in environment validation that exits the
// process outside a configured server.
//
// Everything arriving here is attacker-controlled: the payload comes from a
// page script over a route that needs only a login. The validator below is the
// only thing standing between that and the table, so it bounds every field
// rather than trusting the client's arithmetic.

import type { UsageIntervalInput } from '@argos/types';

/** Most intervals in one batch. A two-minute flush sends a handful. */
const MAX_INTERVALS_PER_BATCH = 240;

/**
 * Longest span one interval may cover. The hook flushes every two minutes; a
 * page-hide flush can be a little longer, and a suspended laptop can report a
 * span of hours. Anything past this is clamped rather than stored, so a sleep
 * cannot be read as a day of work.
 */
const MAX_INTERVAL_SPAN_SECONDS = 30 * 60;

/** `SMALLINT UNSIGNED` on both second columns. */
const MAX_SECONDS_COLUMN = 65535;

/** Guards against a clock that is wrong or a replayed batch. */
const MAX_FUTURE_SKEW_SECONDS = 5 * 60;
const MAX_BACKDATE_DAYS = 2;

export interface ValidatedInterval {
  featureSlug: string;
  path: string;
  startedAt: Date;
  endedAt: Date;
  activeSecs: number;
  idleSecs: number;
}

export interface ValidationOutcome {
  accepted: ValidatedInterval[];
  rejected: number;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(Math.round(value), low), high);
}

/**
 * Bound one interval, or reject it.
 *
 * `now` is a parameter so the rules can be tested against a fixed clock.
 */
export function validateInterval(
  raw: unknown,
  now: Date,
): ValidatedInterval | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const input = raw as Partial<UsageIntervalInput>;

  if (typeof input.featureSlug !== 'string' || input.featureSlug.trim() === '') return null;
  if (typeof input.startedAt !== 'string' || typeof input.endedAt !== 'string') return null;
  if (!isFiniteNumber(input.activeSecs) || !isFiniteNumber(input.idleSecs)) return null;
  if (input.activeSecs < 0 || input.idleSecs < 0) return null;

  const startedAt = new Date(input.startedAt);
  const endedAt = new Date(input.endedAt);
  if (Number.isNaN(startedAt.getTime()) || Number.isNaN(endedAt.getTime())) return null;
  if (endedAt <= startedAt) return null;

  // A timestamp meaningfully in the future, or older than a couple of days, is
  // a broken or forged clock rather than late-arriving data.
  if (startedAt.getTime() > now.getTime() + MAX_FUTURE_SKEW_SECONDS * 1000) return null;
  const oldestAllowed = now.getTime() - MAX_BACKDATE_DAYS * 24 * 3600 * 1000;
  if (startedAt.getTime() < oldestAllowed) return null;

  const spanSeconds = Math.min(
    (endedAt.getTime() - startedAt.getTime()) / 1000,
    MAX_INTERVAL_SPAN_SECONDS,
  );

  // Reported seconds can never exceed the span they are supposed to describe.
  const activeSecs = clamp(Math.min(input.activeSecs, spanSeconds), 0, MAX_SECONDS_COLUMN);
  const idleSecs = clamp(
    Math.min(input.idleSecs, Math.max(spanSeconds - activeSecs, 0)),
    0,
    MAX_SECONDS_COLUMN,
  );

  // A row that records no time at all is noise.
  if (activeSecs === 0 && idleSecs === 0) return null;

  const boundedEnd = new Date(startedAt.getTime() + spanSeconds * 1000);

  return {
    featureSlug: input.featureSlug.trim().slice(0, 255),
    path: typeof input.path === 'string' ? input.path.trim().slice(0, 255) : '',
    startedAt,
    endedAt: boundedEnd,
    activeSecs,
    idleSecs,
  };
}

export function validateBatch(raw: unknown, now: Date): ValidationOutcome {
  if (typeof raw !== 'object' || raw === null) return { accepted: [], rejected: 0 };
  const intervals = (raw as { intervals?: unknown }).intervals;
  if (!Array.isArray(intervals)) return { accepted: [], rejected: 0 };

  const considered = intervals.slice(0, MAX_INTERVALS_PER_BATCH);
  const accepted: ValidatedInterval[] = [];
  let rejected = intervals.length - considered.length;

  for (const candidate of considered) {
    const valid = validateInterval(candidate, now);
    if (valid) accepted.push(valid);
    else rejected += 1;
  }

  return { accepted, rejected };
}

