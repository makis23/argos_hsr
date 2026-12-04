// apps/server/src/modules/time/services/entryPlan.test.ts
import { describe, it, expect } from 'vitest';
import type { EntryPlanInput, TimeProfileRate } from '@argos/types';
import { resolveEntityForCategory, planEntry } from './entryPlan';
import { ValidationError } from './writeErrors';

const JULY_RATE: TimeProfileRate = {
  id: 1,
  profileId: 5,
  effectiveFrom: '2026-07-01',
  roleName: 'Analyst',
  expectedWeeklyHours: 40,
  costRate: 45,
  billableRate: 120,
};

const AUGUST_RATE: TimeProfileRate = {
  id: 2,
  profileId: 5,
  effectiveFrom: '2026-08-01',
  roleName: 'Senior Analyst',
  expectedWeeklyHours: 40,
  costRate: 52.5,
  billableRate: 150,
};

function input(overrides: Partial<EntryPlanInput> = {}): EntryPlanInput {
  return {
    entryMethod: 'manual',
    localWorkDate: '2026-08-18',
    clientRecordId: 42,
    categoryId: 7,
    categoryType: 'module',
    categoryIsSelectable: true,
    entityDefaultBillable: true,
    rates: [JULY_RATE, AUGUST_RATE],
    existingMinutes: 0,
    minutes: 120,
    ...overrides,
  };
}

describe('resolveEntityForCategory', () => {
  it('leaves a module entry on the entity the member chose', () => {
    expect(resolveEntityForCategory('module', 42, 91)).toBe(42);
  });

  it('moves a leave entry onto the internal entity whatever was sent (decision 12)', () => {
    expect(resolveEntityForCategory('leave', 42, 91)).toBe(91);
  });

  it('leaves a legacy entry alone — it is never created by this path anyway', () => {
    expect(resolveEntityForCategory('legacy', 42, 91)).toBe(42);
  });

  it('refuses a leave entry when no internal entity exists (BA-12 not done)', () => {
    expect(() => resolveEntityForCategory('leave', 42, null)).toThrow(ValidationError);
    expect(() => resolveEntityForCategory('leave', 42, null)).toThrow(/StatBid/);
  });

  it('does not need an internal entity for a non-leave entry', () => {
    expect(resolveEntityForCategory('module', 42, null)).toBe(42);
  });
});

describe('planEntry snapshots', () => {
  it('snapshots the rate effective on the work date, not the newest one', () => {
    const plan = planEntry(input({ localWorkDate: '2026-07-15' }));
    expect(plan.roleSnapshot).toBe('Analyst');
    expect(plan.costRateSnapshot).toBe(45);
    expect(plan.billableRateSnapshot).toBe(120);
  });

  it('snapshots the newer rate for a date on its effective day', () => {
    const plan = planEntry(input({ localWorkDate: '2026-08-01' }));
    expect(plan.roleSnapshot).toBe('Senior Analyst');
    expect(plan.costRateSnapshot).toBe(52.5);
  });

  it('is unaffected by the order the rate rows arrive in', () => {
    const forwards = planEntry(input({ rates: [JULY_RATE, AUGUST_RATE] }));
    const backwards = planEntry(input({ rates: [AUGUST_RATE, JULY_RATE] }));
    expect(backwards).toEqual(forwards);
  });

  it('refuses an entry dated before every rate row rather than defaulting', () => {
    expect(() => planEntry(input({ localWorkDate: '2026-06-30' })))
      .toThrow(/no rate/i);
    expect(() => planEntry(input({ rates: [] }))).toThrow(ValidationError);
  });
});

describe('planEntry billability', () => {
  it('is billable for a module entry against a billable entity (BL-02)', () => {
    const plan = planEntry(input());
    expect(plan.derivedBillable).toBe(true);
    expect(plan.effectiveBillable).toBe(true);
  });

  it('is nonbillable for a module entry against a nonbillable entity', () => {
    const plan = planEntry(input({ entityDefaultBillable: false }));
    expect(plan.derivedBillable).toBe(false);
    expect(plan.effectiveBillable).toBe(false);
  });

  it('is nonbillable for paid leave even against a billable entity (BL-02)', () => {
    const plan = planEntry(input({ categoryType: 'leave', entityDefaultBillable: true }));
    expect(plan.derivedBillable).toBe(false);
    expect(plan.effectiveBillable).toBe(false);
  });

  it('sets effectiveBillable equal to derived — an override never arrives here', () => {
    const plan = planEntry(input({ entityDefaultBillable: false }));
    expect(plan.effectiveBillable).toBe(plan.derivedBillable);
  });
});

describe('planEntry selectability', () => {
  it('refuses a non-selectable category server-side (AC-15)', () => {
    expect(() => planEntry(input({ categoryIsSelectable: false, categoryType: 'legacy' })))
      .toThrow(/cannot be selected/);
  });
});

describe('planEntry daily cap', () => {
  it('permits a manual entry that fits the day', () => {
    const plan = planEntry(input({ existingMinutes: 1000, minutes: 200 }));
    expect(plan.exceedsDailyCap).toBe(false);
    expect(plan.totalMinutesForDate).toBe(1200);
  });

  it('permits a manual entry landing exactly on 24 hours', () => {
    const plan = planEntry(input({ existingMinutes: 1380, minutes: 60 }));
    expect(plan.exceedsDailyCap).toBe(false);
    expect(plan.totalMinutesForDate).toBe(1440);
  });

  it('rejects a manual entry one minute over the cap, naming the overage (TE-09)', () => {
    expect(() => planEntry(input({ existingMinutes: 1380, minutes: 61 })))
      .toThrow(/1 minute/);
  });

  it('saves and flags a timer entry over the cap rather than discarding tracked time', () => {
    const plan = planEntry(input({ entryMethod: 'timer', existingMinutes: 1380, minutes: 120 }));
    expect(plan.exceedsDailyCap).toBe(true);
    expect(plan.totalMinutesForDate).toBe(1500);
  });

  it('treats an imported entry like a timer entry, not like a manual one', () => {
    const plan = planEntry(input({ entryMethod: 'import', existingMinutes: 1380, minutes: 120 }));
    expect(plan.exceedsDailyCap).toBe(true);
  });

  it('carries the coerced entity and minutes through onto the plan', () => {
    const plan = planEntry(input({ clientRecordId: 91, minutes: 45 }));
    expect(plan.clientRecordId).toBe(91);
    expect(plan.minutes).toBe(45);
  });
});
