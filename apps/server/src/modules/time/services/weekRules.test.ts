// apps/server/src/modules/time/services/weekRules.test.ts
import { describe, it, expect } from 'vitest';
import { computeWeekExceptions, isHistoricalWeek } from './weekRules';

describe('computeWeekExceptions', () => {
  it('returns all false for a normal week', () => {
    expect(
      computeWeekExceptions({
        entryMinutes: [480, 480],
        minutesByDate: { '2026-08-03': 480, '2026-08-04': 480 },
        expectedWeeklyHours: 35,
      }),
    ).toEqual({
      hasLongEntry: false,
      isHighWeek: false,
      hasOverCapDay: false,
    });
  });

  describe('hasLongEntry', () => {
    it('is true when a single entry exceeds 960 minutes', () => {
      expect(
        computeWeekExceptions({
          entryMinutes: [961],
          minutesByDate: { '2026-08-03': 961 },
          expectedWeeklyHours: 35,
        }).hasLongEntry,
      ).toBe(true);
    });

    it('is false at exactly 960 minutes', () => {
      expect(
        computeWeekExceptions({
          entryMinutes: [960],
          minutesByDate: { '2026-08-03': 960 },
          expectedWeeklyHours: 35,
        }).hasLongEntry,
      ).toBe(false);
    });
  });

  describe('isHighWeek', () => {
    it('is true above 2520 minutes for 35 expected hours', () => {
      expect(
        computeWeekExceptions({
          entryMinutes: [2521],
          minutesByDate: { '2026-08-03': 2521 },
          expectedWeeklyHours: 35,
        }).isHighWeek,
      ).toBe(true);
    });

    it('is false at exactly 2520 minutes', () => {
      expect(
        computeWeekExceptions({
          entryMinutes: [2520],
          minutesByDate: { '2026-08-03': 2520 },
          expectedWeeklyHours: 35,
        }).isHighWeek,
      ).toBe(false);
    });

    it('is false when expectedWeeklyHours is 0, whatever the total', () => {
      expect(
        computeWeekExceptions({
          entryMinutes: [10000],
          minutesByDate: { '2026-08-03': 10000 },
          expectedWeeklyHours: 0,
        }).isHighWeek,
      ).toBe(false);
    });
  });

  describe('hasOverCapDay', () => {
    it('is true when one date exceeds 1440 minutes', () => {
      expect(
        computeWeekExceptions({
          entryMinutes: [1441],
          minutesByDate: { '2026-08-03': 1441 },
          expectedWeeklyHours: 35,
        }).hasOverCapDay,
      ).toBe(true);
    });

    it('is false at exactly 1440 minutes', () => {
      expect(
        computeWeekExceptions({
          entryMinutes: [1440],
          minutesByDate: { '2026-08-03': 1440 },
          expectedWeeklyHours: 35,
        }).hasOverCapDay,
      ).toBe(false);
    });

    it('is false for a week totalling more than 1440 spread across days, proving it reads the map not the sum', () => {
      expect(
        computeWeekExceptions({
          entryMinutes: [300, 300, 300, 300, 300, 300],
          minutesByDate: {
            '2026-08-03': 300,
            '2026-08-04': 300,
            '2026-08-05': 300,
            '2026-08-06': 300,
            '2026-08-07': 300,
            '2026-08-08': 300,
          },
          expectedWeeklyHours: 35,
        }).hasOverCapDay,
      ).toBe(false);
    });
  });
});

describe('isHistoricalWeek', () => {
  it('is true when weekStart is strictly before trackingStartDate', () => {
    expect(isHistoricalWeek('2026-07-27', '2026-08-03')).toBe(true);
  });

  it('is false when weekStart equals trackingStartDate', () => {
    expect(isHistoricalWeek('2026-08-03', '2026-08-03')).toBe(false);
  });

  it('is false when trackingStartDate is null', () => {
    expect(isHistoricalWeek('2026-07-27', null)).toBe(false);
  });
});
