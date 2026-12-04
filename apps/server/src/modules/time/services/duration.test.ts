// apps/server/src/modules/time/services/duration.test.ts
import { describe, it, expect } from 'vitest';
import { toMinutes, toDecimalHours, harvestHoursToMinutes } from './duration';

describe('toMinutes', () => {
  it('converts hours and minutes to a total', () => {
    expect(toMinutes(1, 30)).toBe(90);
  });

  it('accepts hours alone', () => {
    expect(toMinutes(8, 0)).toBe(480);
  });

  it('accepts minutes alone', () => {
    expect(toMinutes(0, 45)).toBe(45);
  });

  it('allows minutes above 59, since 0h 90m is a reasonable thing to type', () => {
    expect(toMinutes(0, 90)).toBe(90);
  });

  it('rejects a zero total', () => {
    expect(() => toMinutes(0, 0)).toThrow('Duration must be greater than zero');
  });

  it('rejects negative input', () => {
    expect(() => toMinutes(-1, 0)).toThrow('Duration must be greater than zero');
    expect(() => toMinutes(0, -30)).toThrow('Duration must be greater than zero');
  });

  it('rejects a total above 24 hours', () => {
    expect(() => toMinutes(24, 1)).toThrow('Duration cannot exceed 24 hours');
  });

  it('allows exactly 24 hours', () => {
    expect(toMinutes(24, 0)).toBe(1440);
  });

  it('rejects fractional input, because minutes are the unit of storage', () => {
    expect(() => toMinutes(1.5, 0)).toThrow('Duration must be whole hours and minutes');
  });
});

describe('toDecimalHours', () => {
  it('converts whole hours', () => {
    expect(toDecimalHours(480)).toBe(8);
  });

  it('converts a half hour', () => {
    expect(toDecimalHours(90)).toBe(1.5);
  });

  it('rounds to two places, the precision Harvest exports used', () => {
    // 25 minutes is 0.41666... hours
    expect(toDecimalHours(25)).toBe(0.42);
  });

  it('returns zero for zero', () => {
    expect(toDecimalHours(0)).toBe(0);
  });

  it('never returns a value that re-reads as a different number of minutes', () => {
    // Every minute count from 1..1440 must survive the round trip to within
    // the rounding tolerance, so exported decimals reconcile against stored minutes.
    for (let m = 1; m <= 1440; m += 1) {
      const back = Math.round(toDecimalHours(m) * 60);
      expect(Math.abs(back - m)).toBeLessThanOrEqual(1);
    }
  });
});

describe('harvestHoursToMinutes', () => {
  it('converts a clean decimal', () => {
    expect(harvestHoursToMinutes(1.5)).toBe(90);
  });

  it('converts the quarter-hour values that dominate the export', () => {
    expect(harvestHoursToMinutes(0.25)).toBe(15);
    expect(harvestHoursToMinutes(0.5)).toBe(30);
    expect(harvestHoursToMinutes(0.75)).toBe(45);
  });

  it('rounds a repeating decimal to the nearest minute', () => {
    // Harvest writes 0.67 for what was 40 minutes.
    expect(harvestHoursToMinutes(0.67)).toBe(40);
  });

  it('rounds a sub-minute value up to one minute rather than losing the entry', () => {
    expect(harvestHoursToMinutes(0.005)).toBe(1);
  });

  it('rejects zero, which would produce an entry that violates the minutes CHECK', () => {
    expect(() => harvestHoursToMinutes(0)).toThrow('Harvest hours must be greater than zero');
  });

  it('rejects negative hours', () => {
    expect(() => harvestHoursToMinutes(-1)).toThrow('Harvest hours must be greater than zero');
  });

  it('rejects a value above 24 hours', () => {
    expect(() => harvestHoursToMinutes(24.5)).toThrow('Harvest hours cannot exceed 24');
  });

  it('rejects NaN rather than silently producing zero minutes', () => {
    expect(() => harvestHoursToMinutes(Number.NaN)).toThrow('Harvest hours must be a finite number');
  });
});
