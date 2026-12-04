// apps/server/src/modules/dev-tools/feed-data-tool/transformer-executor/condition-evaluators/date.evaluator.ts
//
// Date comparison, in whole UTC calendar days.
//
// "Today" is never read from the clock here. It arrives on `options.today`,
// captured once per run by the caller (TransformerEvalContext in
// transformer-executor.service.ts), so every row of one export answers against
// the same day — a 200k-row render that starts at 23:58 UTC must not classify
// its first rows against one day and its last rows against the next.
//
// An unreadable field value or operand makes the comparison unanswerable, which
// is false — the convention every numeric evaluator here already follows for
// NaN. Note the consequence: date_within_last_days and date_older_than_days are
// NOT strict complements, because a row whose date will not parse is false for
// both. is_valid_date / is_invalid_date are how you find those rows.

import {
  parseFeedDateToUtcDay,
  resolveDateOperand,
  daysBetweenUtcDays,
  currentUtcDay,
  type UtcDay,
} from '@argos/types';
import { registerEvaluator } from './index';

/**
 * The run's day, or a fresh read if a caller reached the registry without one.
 *
 * The fallback is a safety net, not a supported path: it keeps a direct
 * `conditionEvaluators.evaluate()` call (a test, a future caller) from silently
 * comparing against `undefined` and answering false for every row.
 */
function todayFrom(options?: Record<string, any>): UtcDay {
  const supplied = options?.today;
  return typeof supplied === 'string' && supplied !== '' ? supplied : currentUtcDay();
}

/** Whole days between the field's day and today; NaN when the field will not parse. */
function daysAgo(fieldValue: any, options?: Record<string, any>): number {
  const day = parseFeedDateToUtcDay(fieldValue);
  if (day === null) return NaN;
  return daysBetweenUtcDays(day, todayFrom(options));
}

/**
 * The N of a "last N days" window, or NaN if the operand is not one.
 *
 * Digits only, deliberately: `Number('')` is 0, so a blank operand would
 * otherwise read as a valid window of zero days and quietly match everything
 * created today. conditionProblem rejects a blank at save time, but a
 * hand-edited condition_config and a `{{token}}` that resolves to empty both
 * arrive here without passing through it.
 */
function dayCountOperand(conditionValue: any): number {
  if (conditionValue === null || conditionValue === undefined) return NaN;
  const trimmed = String(conditionValue).trim();
  if (!/^\d+$/.test(trimmed)) return NaN;
  return Number(trimmed);
}

/**
 * Within the last N days, counting today as 0.
 *
 * N=0 is "created today", N=7 is today plus the seven days before it. The lower
 * bound matters: a future-dated value has a negative distance and does not
 * match, because it is not in the last anything. Shopify never back- or
 * forward-dates createdAt, so in practice a negative distance is a data problem
 * — use date_after for deliberately future-dated fields.
 */
registerEvaluator('date_within_last_days', (fieldValue, conditionValue, options) => {
  const distance = daysAgo(fieldValue, options);
  if (Number.isNaN(distance)) return false;

  const n = dayCountOperand(conditionValue);
  if (Number.isNaN(n)) return false;

  return distance >= 0 && distance <= n;
});

/** Strictly more than N days ago. The complement of the above for parseable past dates only. */
registerEvaluator('date_older_than_days', (fieldValue, conditionValue, options) => {
  const distance = daysAgo(fieldValue, options);
  if (Number.isNaN(distance)) return false;

  const n = dayCountOperand(conditionValue);
  if (Number.isNaN(n)) return false;

  return distance > n;
});

/** Compare the field's day against an absolute day or the keyword 'today'. */
function compareDays(
  fieldValue: any,
  conditionValue: any,
  options: Record<string, any> | undefined,
  decide: (fieldDay: UtcDay, operandDay: UtcDay) => boolean
): boolean {
  const fieldDay = parseFeedDateToUtcDay(fieldValue);
  if (fieldDay === null) return false;

  const operandDay = resolveDateOperand(conditionValue, todayFrom(options));
  if (operandDay === null) return false;

  return decide(fieldDay, operandDay);
}

// Both sides are zero-padded 'YYYY-MM-DD', so lexicographic order IS
// chronological order and no arithmetic is needed for the strict comparisons.
registerEvaluator('date_before', (fieldValue, conditionValue, options) =>
  compareDays(fieldValue, conditionValue, options, (a, b) => a < b)
);

registerEvaluator('date_after', (fieldValue, conditionValue, options) =>
  compareDays(fieldValue, conditionValue, options, (a, b) => a > b)
);

/**
 * Falls on the given day. `date_equals "today"` is the direct answer to
 * "is this item brand new" — the created day IS the day the export is running.
 */
registerEvaluator('date_equals', (fieldValue, conditionValue, options) =>
  compareDays(fieldValue, conditionValue, options, (a, b) => a === b)
);

// Diagnostics for the silent-false case above. Same reason is_valid_gtin
// exists: without them, a feed whose dates are in a format the parser refuses
// looks identical to a feed with no matching rows.
registerEvaluator('is_valid_date', (fieldValue) => parseFeedDateToUtcDay(fieldValue) !== null);

// An empty field counts as invalid, matching is_invalid_gtin. Pair it with
// is_not_empty when you want only the rows that hold something unparseable.
registerEvaluator('is_invalid_date', (fieldValue) => parseFeedDateToUtcDay(fieldValue) === null);
