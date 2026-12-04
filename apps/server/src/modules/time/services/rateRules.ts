// apps/server/src/modules/time/services/rateRules.ts
import type { RateCreateInput } from '@argos/types';
import { ValidationError } from './writeErrors';
import { parseLocalDateParam } from '../parseLocalDateParam';

/** cost_rate and billable_rate are DECIMAL(10,2); expected_weekly_hours is
 *  DECIMAL(5,2). All three keep two decimal places. */
const MAX_DECIMALS = 2;
/** There are 168 hours in a week; anything above it is a typo. */
const MAX_WEEKLY_HOURS = 168;
/** The largest value DECIMAL(10,2) can hold: 8 integer digits, 2 decimal.
 *  Above this, the driver would reject the INSERT with an out-of-range error
 *  under strict mode — a 500 — for what is really a caller mistake, so it is
 *  checked here to become a 400 instead. */
const MAX_MONEY = 99999999.99;

function requireMoney(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new ValidationError(`${field} must be a number of zero or more`);
  }
  if (value > MAX_MONEY) {
    throw new ValidationError(`${field} cannot exceed ${MAX_MONEY}`);
  }
  if (Number(value.toFixed(MAX_DECIMALS)) !== value) {
    throw new ValidationError(`${field} has more than ${MAX_DECIMALS} decimal places and would be rounded`);
  }
  return value;
}

export function validateRateCreate(input: unknown): RateCreateInput {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new ValidationError('rate must be an object');
  }
  const raw = input as Record<string, unknown>;

  const effectiveFrom = parseLocalDateParam(raw.effectiveFrom);
  if (effectiveFrom === null) {
    throw new ValidationError('effectiveFrom must be a real date as YYYY-MM-DD');
  }
  if (typeof raw.roleName !== 'string' || raw.roleName.trim() === '') {
    throw new ValidationError('roleName must be a non-empty string');
  }
  if (raw.roleName.length > 64) throw new ValidationError('roleName exceeds 64 characters');

  const expectedWeeklyHours = requireMoney(raw.expectedWeeklyHours, 'expectedWeeklyHours');
  if (expectedWeeklyHours > MAX_WEEKLY_HOURS) {
    throw new ValidationError(`expectedWeeklyHours cannot exceed ${MAX_WEEKLY_HOURS}`);
  }

  return {
    effectiveFrom,
    roleName: raw.roleName.trim(),
    expectedWeeklyHours,
    costRate: requireMoney(raw.costRate, 'costRate'),
    billableRate: requireMoney(raw.billableRate, 'billableRate'),
  };
}

/**
 * Whether a rate row may be deleted.
 *
 * Rates are supersede-only once they have costed something: a correction to a
 * rate that entries were written against would silently disagree with the cost
 * those entries snapshotted. Before any entry falls on or after the effective
 * date there is nothing to disagree with, so a launch-week typo stays fixable.
 */
export function canDeleteRate(
  entriesOnOrAfter: number,
): { ok: true } | { ok: false; reason: string } {
  if (entriesOnOrAfter === 0) return { ok: true };
  const plural = entriesOnOrAfter === 1 ? '1 time entry' : `${entriesOnOrAfter} time entries`;
  return {
    ok: false,
    reason: `${plural} already fall on or after this date. Add a later rate instead of changing this one.`,
  };
}
