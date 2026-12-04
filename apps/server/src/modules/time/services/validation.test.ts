// apps/server/src/modules/time/services/validation.test.ts
import { describe, it, expect } from 'vitest';
import { checkDailyCap, isLongEntry, isHighWeek, LONG_ENTRY_MINUTES } from './validation';

describe('checkDailyCap', () => {
  it('permits an entry that fits inside the day', () => {
    expect(checkDailyCap(240, 120)).toEqual({
      withinCap: true,
      totalMinutes: 360,
      overageMinutes: 0,
    });
  });

  it('permits an entry that lands exactly on 24 hours', () => {
    expect(checkDailyCap(1380, 60)).toEqual({
      withinCap: true,
      totalMinutes: 1440,
      overageMinutes: 0,
    });
  });

  it('reports the overage when the day would be exceeded', () => {
    expect(checkDailyCap(1380, 120)).toEqual({
      withinCap: false,
      totalMinutes: 1500,
      overageMinutes: 60,
    });
  });

  it('handles the first entry of a day', () => {
    expect(checkDailyCap(0, 480).withinCap).toBe(true);
  });

  it('reports rather than throws, so the caller decides', () => {
    // TE-09 rejects a manual entry that breaches the cap, but a timer stop
    // saves and flags instead — the rule cannot decide that for itself.
    expect(() => checkDailyCap(1440, 60)).not.toThrow();
    expect(checkDailyCap(1440, 60).withinCap).toBe(false);
  });

  it('excludes the entry being edited by taking the existing total without it', () => {
    // An 8h entry edited to 9h on a day already holding 10h of other work:
    // the caller passes the other work only, not the pre-edit value.
    expect(checkDailyCap(600, 540)).toEqual({
      withinCap: true,
      totalMinutes: 1140,
      overageMinutes: 0,
    });
  });

  it('rejects negative inputs, which would mask a breach', () => {
    expect(() => checkDailyCap(-60, 120)).toThrow('Minutes cannot be negative');
    expect(() => checkDailyCap(60, -120)).toThrow('Minutes cannot be negative');
  });
});

describe('isLongEntry', () => {
  it('does not flag an ordinary day', () => {
    expect(isLongEntry(480)).toBe(false);
  });

  it('does not flag exactly 16 hours', () => {
    expect(isLongEntry(LONG_ENTRY_MINUTES)).toBe(false);
  });

  it('flags anything above 16 hours', () => {
    expect(isLongEntry(LONG_ENTRY_MINUTES + 1)).toBe(true);
  });

  it('flags a full 24-hour entry', () => {
    expect(isLongEntry(1440)).toBe(true);
  });
});

describe('isHighWeek', () => {
  it('does not flag a normal week', () => {
    expect(isHighWeek(40 * 60, 40)).toBe(false);
  });

  it('does not flag a week exactly on the 120% threshold', () => {
    expect(isHighWeek(48 * 60, 40)).toBe(false);
  });

  it('flags a week above 120% of expected', () => {
    expect(isHighWeek(48 * 60 + 1, 40)).toBe(true);
  });

  it('flags a heavily over-run week', () => {
    expect(isHighWeek(70 * 60, 40)).toBe(true);
  });

  it('does not flag a week for someone with no expected hours', () => {
    // Expected hours of zero makes "120% of expected" meaningless, the same
    // reason utilization renders N/A rather than infinity.
    expect(isHighWeek(20 * 60, 0)).toBe(false);
  });

  it('does not flag an empty week', () => {
    expect(isHighWeek(0, 40)).toBe(false);
  });

  it('scales with a part-time expectation rather than assuming 40', () => {
    // 120% of a 20-hour week is 24 hours, so the boundary sits there and not
    // at the 48 hours a full-time expectation would imply.
    expect(isHighWeek(24 * 60, 20)).toBe(false);
    expect(isHighWeek(24 * 60 + 1, 20)).toBe(true);
    expect(isHighWeek(30 * 60, 20)).toBe(true);
  });
});
