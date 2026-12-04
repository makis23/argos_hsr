// apps/server/src/modules/time/services/rateRules.test.ts
import { describe, it, expect } from 'vitest';
import { validateRateCreate, canDeleteRate } from './rateRules';

const valid = {
  effectiveFrom: '2026-09-01',
  roleName: 'Strategist',
  expectedWeeklyHours: 40,
  costRate: 55,
  billableRate: 120,
};

describe('validateRateCreate', () => {
  it('accepts a well-formed rate', () => {
    expect(validateRateCreate(valid).costRate).toBe(55);
  });

  it('rejects non-object input such as a string', () => {
    expect(() => validateRateCreate('not an object')).toThrow(/rate/);
  });

  it('rejects non-object input such as an array', () => {
    expect(() => validateRateCreate([1, 2, 3])).toThrow(/rate/);
  });

  it('rejects a non-existent calendar date', () => {
    expect(() => validateRateCreate({ ...valid, effectiveFrom: '2026-02-30' }))
      .toThrow(/effectiveFrom/);
  });

  it('rejects a negative cost rate', () => {
    expect(() => validateRateCreate({ ...valid, costRate: -1 })).toThrow(/costRate/);
  });

  it('accepts a zero cost rate, which is a real case for unpaid roles', () => {
    expect(validateRateCreate({ ...valid, costRate: 0 }).costRate).toBe(0);
  });

  it('rejects a negative billable rate', () => {
    expect(() => validateRateCreate({ ...valid, billableRate: -1 })).toThrow(/billableRate/);
  });

  it('accepts a zero billable rate, which is a real case for unpaid roles', () => {
    expect(validateRateCreate({ ...valid, billableRate: 0 }).billableRate).toBe(0);
  });

  it('rejects a billable rate with more than two decimal places', () => {
    expect(() => validateRateCreate({ ...valid, billableRate: 120.555 })).toThrow(/billableRate/);
  });

  it('rejects expected weekly hours above the hours in a week', () => {
    expect(() => validateRateCreate({ ...valid, expectedWeeklyHours: 169 }))
      .toThrow(/expectedWeeklyHours/);
  });

  it('rejects expected weekly hours that is negative', () => {
    expect(() => validateRateCreate({ ...valid, expectedWeeklyHours: -1 }))
      .toThrow(/expectedWeeklyHours/);
  });

  it('rejects expected weekly hours that is non-numeric', () => {
    expect(() => validateRateCreate({ ...valid, expectedWeeklyHours: 'forty' }))
      .toThrow(/expectedWeeklyHours/);
  });

  it('rejects a rate with more than two decimal places, which the column would round', () => {
    expect(() => validateRateCreate({ ...valid, costRate: 55.555 })).toThrow(/costRate/);
  });

  it('accepts a cost rate at the DECIMAL(10,2) upper bound', () => {
    expect(validateRateCreate({ ...valid, costRate: 99999999.99 }).costRate).toBe(99999999.99);
  });

  it('rejects a cost rate above the DECIMAL(10,2) upper bound', () => {
    expect(() => validateRateCreate({ ...valid, costRate: 100000000 })).toThrow(/costRate/);
  });

  it('rejects a billable rate above the DECIMAL(10,2) upper bound', () => {
    expect(() => validateRateCreate({ ...valid, billableRate: 100000000 })).toThrow(/billableRate/);
  });

  it('rejects an empty role name', () => {
    expect(() => validateRateCreate({ ...valid, roleName: ' ' })).toThrow(/roleName/);
  });

  it('rejects a role name exceeding 64 characters', () => {
    const longName = 'a'.repeat(65);
    expect(() => validateRateCreate({ ...valid, roleName: longName })).toThrow(/roleName/);
  });
});

describe('canDeleteRate', () => {
  it('permits deleting a rate that has costed nothing', () => {
    expect(canDeleteRate(0)).toEqual({ ok: true });
  });

  it('refuses once an entry exists on or after the effective date', () => {
    const verdict = canDeleteRate(1);
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.reason).toMatch(/1 time entry/);
      expect(verdict.reason).toMatch(/add a later rate/i);
    }
  });

  it('pluralises the refusal for several entries', () => {
    const verdict = canDeleteRate(4);
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.reason).toMatch(/4 time entries/);
      expect(verdict.reason).toMatch(/add a later rate/i);
    }
  });
});
