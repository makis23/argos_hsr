// apps/server/src/modules/time/services/rates.test.ts
import { describe, it, expect } from 'vitest';
import type { TimeProfileRate } from '@argos/types';
import { resolveRateFor } from './rates';

function rate(id: number, effectiveFrom: string, costRate: number): TimeProfileRate {
  return {
    id,
    profileId: 1,
    effectiveFrom,
    roleName: `role-${id}`,
    expectedWeeklyHours: 40,
    costRate,
    billableRate: 0,
  };
}

const rates = [rate(1, '2026-01-01', 100), rate(3, '2026-07-01', 120), rate(2, '2026-04-01', 110)];

describe('resolveRateFor', () => {
  it('picks the row effective on the work date', () => {
    expect(resolveRateFor(rates, '2026-05-15')?.costRate).toBe(110);
  });

  it('picks the row whose effective_from equals the work date', () => {
    expect(resolveRateFor(rates, '2026-07-01')?.costRate).toBe(120);
  });

  it('uses the historical rate for a backdated entry, not the latest', () => {
    // The whole point of decision 5: entering March time in August must not
    // price it at August's rate.
    expect(resolveRateFor(rates, '2026-03-31')?.costRate).toBe(100);
  });

  it('uses the most recent rate for a date after every effective_from', () => {
    expect(resolveRateFor(rates, '2026-12-31')?.costRate).toBe(120);
  });

  it('returns null for a date before any rate exists', () => {
    expect(resolveRateFor(rates, '2025-12-31')).toBeNull();
  });

  it('returns null when there are no rates at all', () => {
    expect(resolveRateFor([], '2026-05-15')).toBeNull();
  });

  it('does not mutate the caller array', () => {
    const input = [rate(1, '2026-01-01', 100), rate(2, '2026-04-01', 110)];
    const before = input.map((r) => r.id);
    resolveRateFor(input, '2026-05-15');
    expect(input.map((r) => r.id)).toEqual(before);
  });
});
