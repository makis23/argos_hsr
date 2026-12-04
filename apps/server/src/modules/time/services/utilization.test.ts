// apps/server/src/modules/time/services/utilization.test.ts
import { describe, it, expect } from 'vitest';
import { adjustedExpectedHours, calculateUtilization } from './utilization';

describe('adjustedExpectedHours', () => {
  it('subtracts paid leave from expected hours', () => {
    expect(adjustedExpectedHours(40, 8)).toBe(32);
  });

  it('floors at zero when leave exceeds expected hours', () => {
    expect(adjustedExpectedHours(40, 48)).toBe(0);
  });

  it('returns expected hours unchanged when there is no leave', () => {
    expect(adjustedExpectedHours(40, 0)).toBe(40);
  });
});

describe('calculateUtilization', () => {
  it('divides billable hours by the leave-adjusted denominator', () => {
    expect(
      calculateUtilization({ billableHours: 24, expectedWeeklyHours: 40, paidLeaveHours: 8 }),
    ).toBeCloseTo(0.75);
  });

  it('is not capped at 100 percent', () => {
    expect(
      calculateUtilization({ billableHours: 52, expectedWeeklyHours: 40, paidLeaveHours: 0 }),
    ).toBeCloseTo(1.3);
  });

  it('returns null when the denominator is zero, for display as N/A', () => {
    expect(
      calculateUtilization({ billableHours: 0, expectedWeeklyHours: 40, paidLeaveHours: 40 }),
    ).toBeNull();
  });

  it('returns null rather than infinity when billable time exists in a fully-leave week', () => {
    expect(
      calculateUtilization({ billableHours: 4, expectedWeeklyHours: 40, paidLeaveHours: 40 }),
    ).toBeNull();
  });

  it('returns zero for a week with no billable time', () => {
    expect(
      calculateUtilization({ billableHours: 0, expectedWeeklyHours: 40, paidLeaveHours: 0 }),
    ).toBe(0);
  });
});
