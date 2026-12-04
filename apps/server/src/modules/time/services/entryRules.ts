// apps/server/src/modules/time/services/entryRules.ts
import type {
  BillabilityClearInput,
  BillabilityOverrideInput,
  EntryCreateInput,
  EntryUpdateInput,
  TimerStartInput,
  TimerStopDecision,
  TimerStopInput,
  TimesheetWeekStatus,
  TimerAppendVerdict,
} from '@argos/types';
import { ValidationError } from './writeErrors';
import { decideWeekTouch } from './weekTouchRules';
import { parseLocalDateParam } from '../parseLocalDateParam';
import { MAX_TIMER_MINUTES } from './timer';
import { MAX_AUDIT_REASON_LENGTH } from './audit';

/** `time_entry.note` is TEXT, whose maximum is 65,535 bytes. Checked here so
 *  an over-long note is a 400 naming the field rather than a driver
 *  out-of-range error surfacing as a 500. */
export const MAX_NOTE_LENGTH = 65535;

/** `chk_te_minutes` allows 1..1440, and TE-09 caps a single entry at 24 hours.
 *  Checked in the app layer as well as the constraint so the caller gets a
 *  message naming the rule instead of a constraint violation. */
export const MAX_ENTRY_MINUTES = 1440;

/**
 * The span above which a timer stop asks the member to confirm.
 *
 * Deliberately 24 hours rather than `MAX_TIMER_MINUTES`: the timer left running
 * over a weekend is the case that actually happens, and a prompt that only
 * fired after a month would never see it. Above this the member confirms the
 * split as-is, supplies the real duration, or discards. Above
 * `MAX_TIMER_MINUTES` confirming is refused, because `splitTimerSpan` cannot
 * produce the segments.
 */
export const TIMER_CONFIRM_MINUTES = 1440;

/**
 * The reason cap, taken from `MAX_AUDIT_REASON_LENGTH` rather than redeclared.
 *
 * `time_entry.billability_override_reason` and `time_audit_event.reason` are both
 * VARCHAR(500), and every reason this module validates is written to the audit
 * event whether or not the record also has a column for it. Deriving the bound
 * from the audit constant means the two cannot drift apart.
 */
const MAX_REASON_LENGTH = MAX_AUDIT_REASON_LENGTH;

function asObject(input: unknown, label: string): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new ValidationError(`${label} must be an object`);
  }
  return input as Record<string, unknown>;
}

function requireId(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new ValidationError(`${field} must be a positive integer`);
  }
  return value;
}

/**
 * Minutes as stored: a positive whole number no greater than 24 hours.
 *
 * Zero and negatives are rejected per ME-04, and the fractional check matters
 * because `SMALLINT UNSIGNED` would silently round 90.5 to 91 — a duration the
 * member never entered.
 */
function requireMinutes(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ValidationError('minutes must be a number');
  }
  if (!Number.isInteger(value)) {
    throw new ValidationError('minutes must be a whole number');
  }
  if (value <= 0) {
    throw new ValidationError('minutes must be greater than zero');
  }
  if (value > MAX_ENTRY_MINUTES) {
    throw new ValidationError(`a single entry cannot exceed ${MAX_ENTRY_MINUTES} minutes`);
  }
  return value;
}

/**
 * An optional note as it will be stored.
 *
 * Whitespace-only collapses to null rather than being stored: a note column
 * holding three spaces reads as "there is a note" everywhere downstream, which
 * is worse than an honest absence.
 */
function normaliseNote(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new ValidationError('note must be a string');
  }
  if (value.length > MAX_NOTE_LENGTH) {
    throw new ValidationError(`note exceeds ${MAX_NOTE_LENGTH} characters`);
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function requireReason(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ValidationError('reason is required');
  }
  const trimmed = value.trim();
  if (trimmed.length > MAX_REASON_LENGTH) {
    throw new ValidationError(`reason exceeds ${MAX_REASON_LENGTH} characters`);
  }
  return trimmed;
}

function requireLocalDate(value: unknown, field: string): string {
  const parsed = parseLocalDateParam(value);
  if (parsed === null) {
    throw new ValidationError(`${field} must be a real date as YYYY-MM-DD`);
  }
  return parsed;
}

export function validateEntryCreate(input: unknown): EntryCreateInput {
  const raw = asObject(input, 'entry');
  return {
    localWorkDate: requireLocalDate(raw.localWorkDate, 'localWorkDate'),
    clientRecordId: requireId(raw.clientRecordId, 'clientRecordId'),
    categoryId: requireId(raw.categoryId, 'categoryId'),
    minutes: requireMinutes(raw.minutes),
    note: normaliseNote(raw.note),
  };
}

/** The fields an update may carry. Listed as a constant and checked against the
 *  request's own keys, so a caller who sends `costRateSnapshot` gets a 400
 *  naming it rather than having it silently dropped — an entry's snapshots are
 *  not the caller's to set. */
const UPDATABLE_FIELDS = [
  'localWorkDate', 'clientRecordId', 'categoryId', 'minutes', 'note',
] as const;

export function validateEntryUpdate(input: unknown): EntryUpdateInput {
  const raw = asObject(input, 'patch');

  for (const key of Object.keys(raw)) {
    if (!(UPDATABLE_FIELDS as readonly string[]).includes(key)) {
      throw new ValidationError(`${key} is not an editable field`);
    }
  }

  const patch: EntryUpdateInput = {};
  if (raw.localWorkDate !== undefined) {
    patch.localWorkDate = requireLocalDate(raw.localWorkDate, 'localWorkDate');
  }
  if (raw.clientRecordId !== undefined) {
    patch.clientRecordId = requireId(raw.clientRecordId, 'clientRecordId');
  }
  if (raw.categoryId !== undefined) {
    patch.categoryId = requireId(raw.categoryId, 'categoryId');
  }
  if (raw.minutes !== undefined) {
    patch.minutes = requireMinutes(raw.minutes);
  }
  // `note` is the one field whose explicit null is meaningful — it clears the
  // note — so it is keyed on presence rather than on being non-null.
  if ('note' in raw) {
    patch.note = normaliseNote(raw.note);
  }

  if (Object.keys(patch).length === 0) {
    throw new ValidationError('a patch must change at least one field');
  }
  return patch;
}

export function validateTimerStart(input: unknown): TimerStartInput {
  const raw = asObject(input, 'timer');
  return {
    clientRecordId: requireId(raw.clientRecordId, 'clientRecordId'),
    categoryId: requireId(raw.categoryId, 'categoryId'),
    note: normaliseNote(raw.note),
    // Absent and null both mean an ordinary timer. The three fields above stay
    // required even when this is set — the server overwrites them from the
    // target entry, and accepting a body without them would mean two shapes to
    // validate for one endpoint.
    ...(raw.targetEntryId === undefined || raw.targetEntryId === null
      ? {}
      : { targetEntryId: requireId(raw.targetEntryId, 'targetEntryId') }),
  };
}

export function validateTimerStop(input: unknown): TimerStopInput {
  // An empty POST body arrives as undefined or {} depending on the client; both
  // mean the ordinary stop.
  if (input === undefined || input === null) return {};
  const raw = asObject(input, 'stop');

  const stop: TimerStopInput = {};
  if (raw.confirm !== undefined) {
    if (typeof raw.confirm !== 'boolean') {
      throw new ValidationError('confirm must be a boolean');
    }
    if (raw.confirm) stop.confirm = true;
  }
  if (raw.correctedMinutes !== undefined) {
    stop.correctedMinutes = requireMinutes(raw.correctedMinutes);
  }
  if (stop.confirm !== undefined && stop.correctedMinutes !== undefined) {
    throw new ValidationError(
      'send confirm or correctedMinutes, not both — one accepts the elapsed span, the other replaces it',
    );
  }
  return stop;
}

export function validateOverride(input: unknown): BillabilityOverrideInput {
  const raw = asObject(input, 'override');
  if (typeof raw.effectiveBillable !== 'boolean') {
    throw new ValidationError('effectiveBillable must be true or false');
  }
  return {
    effectiveBillable: raw.effectiveBillable,
    reason: requireReason(raw.reason),
  };
}

export function validateClear(input: unknown): BillabilityClearInput {
  const raw = asObject(input, 'clear');
  return { reason: requireReason(raw.reason) };
}

/**
 * What to do with a timer stop of `spanMinutes` (BL-nothing; TM-04, TE-09).
 *
 * Order matters. A supplied duration wins over everything, because the member
 * has told us what actually happened and the elapsed span is then irrelevant —
 * including for a span too long to split. After that, an unsplittable span is
 * refused whether or not confirmation was sent, since confirming would ask
 * `splitTimerSpan` for segments it throws on.
 */
export function decideTimerStop(
  spanMinutes: number,
  input: TimerStopInput,
): TimerStopDecision {
  const canConfirm = spanMinutes <= MAX_TIMER_MINUTES;

  if (input.correctedMinutes !== undefined) {
    return { verdict: 'corrected', minutes: input.correctedMinutes, canConfirm };
  }
  if (!canConfirm) {
    return { verdict: 'tooLong', minutes: null, canConfirm };
  }
  if (spanMinutes <= TIMER_CONFIRM_MINUTES) {
    return { verdict: 'split', minutes: null, canConfirm };
  }
  return {
    verdict: input.confirm === true ? 'confirmed' : 'needsConfirm',
    minutes: null,
    canConfirm,
  };
}


export function decideTimerAppend(
  targetEntryId: number | null,
  targetWeekStatus: TimesheetWeekStatus | null,
): TimerAppendVerdict {
  if (targetEntryId === null) return 'noTarget';
  if (targetWeekStatus === null) return 'targetGone';
  // The shared verdict rather than a literal comparison to 'payment_locked',
  // so a future status that should also block a write blocks this path too —
  // the same reasoning `stopRunningTimerOnConnection` applies per segment.
  if (decideWeekTouch(targetWeekStatus) === 'reject') return 'targetLocked';
  return 'append';
}
