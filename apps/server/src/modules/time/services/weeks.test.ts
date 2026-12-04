// apps/server/src/modules/time/services/weeks.test.ts
import { describe, it, expect } from 'vitest';
import { weekStartFor, weekEndFor, expectedWeekStarts } from './weeks';

describe('weekStartFor', () => {
  it('returns the same date when given a Monday', () => {
    expect(weekStartFor('2026-08-10')).toBe('2026-08-10');
  });

  it('returns the preceding Monday for a midweek date', () => {
    expect(weekStartFor('2026-08-12')).toBe('2026-08-10');
  });

  it('treats Sunday as the end of the week, not the start', () => {
    expect(weekStartFor('2026-08-16')).toBe('2026-08-10');
  });

  it('crosses a month boundary', () => {
    expect(weekStartFor('2026-11-01')).toBe('2026-10-26');
  });

  it('crosses a year boundary', () => {
    expect(weekStartFor('2026-01-01')).toBe('2025-12-29');
  });

  it('accepts a valid date', () => {
    expect(weekStartFor('2026-08-10')).toBe('2026-08-10');
  });

  it('rejects a date with an out-of-range day', () => {
    expect(() => weekStartFor('2026-02-30')).toThrow('Invalid LocalDate: 2026-02-30');
  });

  it('rejects a date with an out-of-range month', () => {
    expect(() => weekStartFor('2026-13-01')).toThrow('Invalid LocalDate: 2026-13-01');
  });

  it('rejects a two-digit year', () => {
    expect(() => weekStartFor('26-08-10')).toThrow('Invalid LocalDate: 26-08-10');
  });

  it('rejects an unpadded month or day', () => {
    expect(() => weekStartFor('2026-8-10')).toThrow('Invalid LocalDate: 2026-8-10');
  });
});

describe('weekEndFor', () => {
  it('returns the Sunday of the same week', () => {
    expect(weekEndFor('2026-08-12')).toBe('2026-08-16');
  });
});

describe('expectedWeekStarts', () => {
  it('lists every Monday in the range inclusive', () => {
    expect(expectedWeekStarts('2026-08-10', '2026-08-24')).toEqual([
      '2026-08-10',
      '2026-08-17',
      '2026-08-24',
    ]);
  });

  it('anchors to the Monday of the start date, not the start date itself', () => {
    expect(expectedWeekStarts('2026-08-12', '2026-08-18')).toEqual([
      '2026-08-10',
      '2026-08-17',
    ]);
  });

  it('returns a single week when the range sits inside one week', () => {
    expect(expectedWeekStarts('2026-08-11', '2026-08-13')).toEqual(['2026-08-10']);
  });

  it('returns an empty array when the range is inverted', () => {
    expect(expectedWeekStarts('2026-08-24', '2026-08-10')).toEqual([]);
  });
});
