// apps/server/src/modules/time/services/timer.test.ts
import { describe, it, expect } from 'vitest';
import { localDateIn, splitTimerSpan } from './timer';

const LA = 'America/Los_Angeles';
const NY = 'America/New_York';

describe('localDateIn', () => {
  it('reports the local date, which can differ from the UTC date', () => {
    // 06:00Z on Mar 11 is 23:00 on Mar 10 in Los Angeles.
    expect(localDateIn(new Date('2026-03-11T06:00:00Z'), LA)).toBe('2026-03-10');
  });

  it('gives a different local date west of UTC at the same instant', () => {
    const instant = new Date('2026-03-11T04:00:00Z');
    expect(localDateIn(instant, LA)).toBe('2026-03-10');
    expect(localDateIn(instant, NY)).toBe('2026-03-11');
    expect(localDateIn(instant, 'UTC')).toBe('2026-03-11');
  });
});

describe('splitTimerSpan', () => {
  it('produces one segment when the span stays inside one local day', () => {
    expect(
      splitTimerSpan(
        new Date('2026-08-12T17:00:00Z'),
        new Date('2026-08-12T19:00:00Z'),
        LA,
      ),
    ).toEqual([{ localDate: '2026-08-12', minutes: 120 }]);
  });

  it('splits across local midnight into two segments', () => {
    // 23:00 Mar 10 -> 01:00 Mar 11, Los Angeles.
    expect(
      splitTimerSpan(
        new Date('2026-03-11T06:00:00Z'),
        new Date('2026-03-11T08:00:00Z'),
        LA,
      ),
    ).toEqual([
      { localDate: '2026-03-10', minutes: 60 },
      { localDate: '2026-03-11', minutes: 60 },
    ]);
  });

  it('counts real elapsed time across a DST spring-forward, not clock time', () => {
    // 2026-03-08 is the US DST transition. 09:00Z is 01:00 PST and 11:00Z is
    // 04:00 PDT: the wall clock advances 3 hours but only 2 hours elapse.
    expect(
      splitTimerSpan(
        new Date('2026-03-08T09:00:00Z'),
        new Date('2026-03-08T11:00:00Z'),
        LA,
      ),
    ).toEqual([{ localDate: '2026-03-08', minutes: 120 }]);
  });

  it('splits a forgotten multi-day timer across every local date it covers', () => {
    const segments = splitTimerSpan(
      new Date('2026-08-10T18:00:00Z'), // 11:00 Aug 10 LA
      new Date('2026-08-13T18:00:00Z'), // 11:00 Aug 13 LA
      LA,
    );
    expect(segments.map((s) => s.localDate)).toEqual([
      '2026-08-10',
      '2026-08-11',
      '2026-08-12',
      '2026-08-13',
    ]);
    expect(segments.reduce((sum, s) => sum + s.minutes, 0)).toBe(3 * 24 * 60);
  });

  it('rounds a sub-minute span up to one minute rather than losing it', () => {
    expect(
      splitTimerSpan(
        new Date('2026-08-12T17:00:00Z'),
        new Date('2026-08-12T17:00:40Z'),
        LA,
      ),
    ).toEqual([{ localDate: '2026-08-12', minutes: 1 }]);
  });

  it('returns an empty array when the timer stops at the instant it started', () => {
    const t = new Date('2026-08-12T17:00:00Z');
    expect(splitTimerSpan(t, t, LA)).toEqual([]);
  });

  it('throws when the end precedes the start', () => {
    expect(() =>
      splitTimerSpan(
        new Date('2026-08-12T19:00:00Z'),
        new Date('2026-08-12T17:00:00Z'),
        LA,
      ),
    ).toThrow('Timer end precedes start');
  });

  it('throws when the span exceeds the maximum of 31 days', () => {
    const start = new Date('2026-08-01T00:00:00Z');
    const end = new Date(start.getTime() + 40 * 24 * 60 * 60 * 1000);
    expect(() => splitTimerSpan(start, end, LA)).toThrow(
      'Timer span exceeds 44640 minutes',
    );
  });

  it('still succeeds for a 30-day span', () => {
    const start = new Date('2026-08-01T00:00:00Z');
    const end = new Date(start.getTime() + 30 * 24 * 60 * 60 * 1000);
    const segments = splitTimerSpan(start, end, LA);
    expect(segments.reduce((sum, s) => sum + s.minutes, 0)).toBe(30 * 24 * 60);
  });
});
