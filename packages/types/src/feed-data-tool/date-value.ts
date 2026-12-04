// packages/types/src/feed-data-tool/date-value.ts
//
// The one definition of how a feed value becomes a calendar day, and of what
// "today" means to a transformer.
//
// EVERYTHING HERE IS UTC. Shopify stamps createdAt / updatedAt / publishedAt as
// UTC instants, so UTC is the timezone the data already speaks; converting to a
// store-local day would mean knowing each store's zone, storing it, and keeping
// it correct through DST — none of which the tool has. The consequence a user
// has to be told about is small but real: for a few hours either side of
// midnight UTC, "created today" means the UTC day, not their own.
//
// Comparison is by whole calendar day, never by instant. Two reasons, both
// load-bearing:
//   1. A rolling 24-hour window would make the same rule match different rows
//      depending on what time of day the export happened to run — the row set
//      would drift hour to hour with nothing on screen to explain it.
//   2. Day granularity is what makes an export's output stable for the whole
//      UTC day, which is the assumption the comparison staleness fingerprint
//      relies on (see comparison-fingerprint.ts). Move to instants and that
//      fingerprint becomes wrong, not merely coarse.
//
// Not merged with apps/server/src/modules/time/localToday.ts on purpose: that
// one is server-local by design and its own header says not to reuse it across
// contexts. Pick the substrate that matches the input — this input is UTC.

import type {
  TransformerOperator,
  TransformerCondition,
  TransformerConditionConfig,
  CompoundCondition,
} from './feed-transformer';
import { fieldPlaceholderRegex } from './field-placeholder';

/** A calendar day with no time and no zone, formatted 'YYYY-MM-DD'. */
export type UtcDay = string;

/** The literal a user writes instead of a date to mean "whichever day it is now". */
export const DATE_KEYWORD_TODAY = 'today';

const DAY_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Date plus time, with the zone optional. Accepts the 'T' separator and the
 * space MySQL emits, fractional seconds, 'Z', and a numeric offset with or
 * without its colon.
 */
const DATE_TIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(?:([Zz])|([+-])(\d{2}):?(\d{2}))?$/;

/** True only for a day that actually exists — '2026-02-30' does not. */
function isRealDay(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const probe = new Date(Date.UTC(y, m - 1, d));
  return (
    probe.getUTCFullYear() === y &&
    probe.getUTCMonth() === m - 1 &&
    probe.getUTCDate() === d
  );
}

function formatUtcDay(ms: number): UtcDay {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** True when `v` is exactly 'YYYY-MM-DD' and names a day that exists. */
export function isUtcDay(v: unknown): v is UtcDay {
  if (typeof v !== 'string') return false;
  const m = DAY_ONLY_RE.exec(v.trim());
  if (!m) return false;
  return isRealDay(Number(m[1]), Number(m[2]), Number(m[3]));
}

/**
 * Parse a feed value to the UTC calendar day it falls on, or null when the
 * value is not a date this function is willing to commit to.
 *
 * Accepted: 'YYYY-MM-DD', and ISO-8601-shaped date-times — 'T' or space
 * separator, optional seconds and fraction, optional 'Z' or +/-HH:MM offset.
 *
 * Deliberately NOT accepted: anything else, including '01/05/2026'. That is
 * either 5 January or 1 May depending on where the feed was authored, and there
 * is nothing in the value to say which. Guessing would put a silently wrong day
 * into a rule that looks like it works — the same failure mode as parsing an
 * ISO timestamp with parseFloat and comparing years. A caller that gets null
 * treats the comparison as unanswerable, which is false; the is_valid_date /
 * is_invalid_date operators exist so that outcome is diagnosable rather than
 * showing up as "0 rows matched, no idea why".
 *
 * A date-time with no zone is read as UTC, not as server-local. Date.parse()
 * does the opposite for that form, which would make the same feed produce
 * different days on a developer machine and on App Engine.
 */
export function parseFeedDateToUtcDay(value: unknown): UtcDay | null {
  if (value === null || value === undefined) return null;

  if (value instanceof Date) {
    const t = value.getTime();
    return Number.isNaN(t) ? null : formatUtcDay(t);
  }

  const raw = String(value).trim();
  if (raw === '') return null;

  const dayOnly = DAY_ONLY_RE.exec(raw);
  if (dayOnly) {
    // No instant involved: the value already IS a calendar day, so there is
    // nothing to convert and no zone to apply.
    return isRealDay(Number(dayOnly[1]), Number(dayOnly[2]), Number(dayOnly[3]))
      ? raw
      : null;
  }

  const m = DATE_TIME_RE.exec(raw);
  if (!m) return null;

  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  // Seconds may be 60 in a leap second; Date.UTC rolls that into the next
  // minute, which cannot change the day for any value Shopify emits.
  const second = m[6] === undefined ? 0 : Number(m[6]);

  if (!isRealDay(year, month, day)) return null;
  if (hour > 23 || minute > 59 || second > 60) return null;

  let offsetMinutes = 0;
  if (m[8] !== undefined) {
    const offHour = Number(m[9]);
    const offMinute = Number(m[10]);
    if (offHour > 23 || offMinute > 59) return null;
    offsetMinutes = (m[8] === '-' ? -1 : 1) * (offHour * 60 + offMinute);
  }

  // Computed rather than handed to Date.parse: Date.parse accepts
  // '2026-02-30T00:00:00Z' and silently answers 2 March, and reads a zone-less
  // date-time in the server timezone.
  const ms =
    Date.UTC(year, month - 1, day, hour, minute, second) - offsetMinutes * 60_000;
  return formatUtcDay(ms);
}

/**
 * Today, as a UTC calendar day.
 *
 * The single clock read in this file, and the only impure function in it. Call
 * it once per run and thread the result through — see TransformerEvalContext in
 * transformer-executor.service.ts. Calling it per row would let a large export
 * that happens to straddle midnight UTC evaluate its first rows against one day
 * and its last rows against the next.
 */
export function currentUtcDay(): UtcDay {
  return formatUtcDay(Date.now());
}

/**
 * Whole days from `from` to `to`, positive when `to` is the later day.
 *
 * Exact: both sides are UTC midnights, so there is no DST hour to lose and the
 * division is over whole days by construction.
 */
export function daysBetweenUtcDays(from: UtcDay, to: UtcDay): number {
  const a = DAY_ONLY_RE.exec(from);
  const b = DAY_ONLY_RE.exec(to);
  if (!a || !b) return NaN;
  const fromMs = Date.UTC(Number(a[1]), Number(a[2]) - 1, Number(a[3]));
  const toMs = Date.UTC(Number(b[1]), Number(b[2]) - 1, Number(b[3]));
  return Math.round((toMs - fromMs) / 86_400_000);
}

/**
 * Everything the transformer engine needs to know about "now", captured once
 * per run and threaded through every row.
 *
 * A struct rather than a bare string so the next run-scoped fact (a store
 * timezone, a run-start instant) has somewhere to go without changing every
 * signature between here and the evaluators again.
 */
export interface TransformerEvalContext {
  /** The UTC calendar day every date operator in this run compares against. */
  todayUtc: UtcDay;
}

/**
 * Build a run context. Reads the clock exactly once — the whole reason the
 * context exists. Pass `todayUtc` to pin it, which is what tests do.
 */
export function createEvalContext(todayUtc: UtcDay = currentUtcDay()): TransformerEvalContext {
  return { todayUtc };
}

/**
 * Resolve the right-hand side of date_before / date_after / date_equals.
 *
 * Either an absolute 'YYYY-MM-DD', or the keyword 'today' — which is the whole
 * point of the feature: comparing an item's created date against the day the
 * export runs, without anyone editing the rule every morning. `todayUtc` is
 * passed in rather than read from the clock so the caller controls it.
 */
export function resolveDateOperand(raw: unknown, todayUtc: UtcDay): UtcDay | null {
  if (typeof raw === 'string' && raw.trim().toLowerCase() === DATE_KEYWORD_TODAY) {
    return todayUtc;
  }
  return parseFeedDateToUtcDay(raw);
}

// ============================================================================
// OPERATOR CATALOGUE
// ============================================================================

/** Every operator whose meaning depends on a date. */
export const DATE_OPERATORS: TransformerOperator[] = [
  'date_within_last_days',
  'date_older_than_days',
  'date_before',
  'date_after',
  'date_equals',
  'is_valid_date',
  'is_invalid_date',
];

/** Date operators whose value is a whole number of days, not a date. */
export const DATE_DAY_COUNT_OPERATORS: TransformerOperator[] = [
  'date_within_last_days',
  'date_older_than_days',
];

/** Date operators whose value is a day, or the keyword 'today'. */
export const DATE_OPERAND_OPERATORS: TransformerOperator[] = [
  'date_before',
  'date_after',
  'date_equals',
];

/**
 * The subset whose meaning depends on TODAY, and whose output therefore changes
 * as the calendar advances with no edit to the rule. This — not DATE_OPERATORS —
 * is what the comparison fingerprint keys on: `[created_at] date_before
 * "2024-01-01"` is a date rule but a perfectly stable one, and invalidating its
 * stored comparison every midnight would be noise.
 */
export const TODAY_DEPENDENT_OPERATORS: TransformerOperator[] = [
  'date_within_last_days',
  'date_older_than_days',
];

/**
 * True when this leaf can change its answer purely because the date changed.
 *
 * A `{{token}}` in the operand also counts: it could resolve to a field holding
 * the word 'today', and this check runs statically with no row to resolve
 * against. Erring towards "yes" costs one extra re-run prompt; erring the other
 * way serves numbers that silently stopped being true.
 */
function leafIsTodayDependent(condition: TransformerCondition): boolean {
  const operator = condition.operator;
  if (TODAY_DEPENDENT_OPERATORS.includes(operator)) return true;
  if (!DATE_OPERAND_OPERATORS.includes(operator)) return false;

  const raw = condition.value;
  if (typeof raw !== 'string') return false;
  if (raw.trim().toLowerCase() === DATE_KEYWORD_TODAY) return true;
  return fieldPlaceholderRegex().test(raw);
}

/**
 * Walks a whole stored condition — leaf, group, or the ALWAYS sentinel — and
 * reports whether any part of it depends on today's date.
 */
export function conditionIsTodayDependent(
  condition: TransformerConditionConfig | null | undefined
): boolean {
  if (!condition || typeof condition !== 'object') return false;

  if ('logic' in condition) {
    const logic = (condition as { logic: string }).logic;
    if (logic === 'ALWAYS') return false;
    const children = (condition as CompoundCondition).conditions;
    if (!Array.isArray(children)) return false;
    return children.some((child) => conditionIsTodayDependent(child));
  }

  return leafIsTodayDependent(condition as TransformerCondition);
}
