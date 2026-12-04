// apps/server/src/modules/time/services/calendarRules.test.ts
import { describe, it, expect } from 'vitest';
import { toDrafts, statesMatch } from './calendarRules';
import type { RawCalendarEvent } from '@argos/types';

const TZ = 'America/Los_Angeles';

/** A timed event on 2026-08-20 in Los Angeles (UTC-7 in August). */
const timed = (over: Partial<RawCalendarEvent> = {}): RawCalendarEvent => ({
  id: 'e1',
  summary: 'Revo weekly call',
  status: 'confirmed',
  start: { dateTime: '2026-08-20T16:00:00Z' },   // 09:00 local
  end: { dateTime: '2026-08-20T17:00:00Z' },     // 10:00 local
  ...over,
});

describe('toDrafts', () => {
  it('maps a timed event to a draft with whole minutes', () => {
    const [draft] = toDrafts([timed()], TZ, '2026-08-20');
    expect(draft).toEqual({
      eventId: 'e1',
      title: 'Revo weekly call',
      startUtc: '2026-08-20T16:00:00Z',
      endUtc: '2026-08-20T17:00:00Z',
      minutes: 60,
    });
  });

  it('excludes an all-day event, which has a date rather than a dateTime', () => {
    expect(toDrafts([timed({
      start: { date: '2026-08-20' }, end: { date: '2026-08-21' },
    })], TZ, '2026-08-20')).toEqual([]);
  });

  it('excludes an event this user declined', () => {
    expect(toDrafts([timed({
      attendees: [{ self: true, responseStatus: 'declined' }],
    })], TZ, '2026-08-20')).toEqual([]);
  });

  it('keeps a tentative or unanswered invitation', () => {
    // People who never RSVP to internal meetings would otherwise see nothing.
    expect(toDrafts([timed({
      attendees: [{ self: true, responseStatus: 'needsAction' }],
    })], TZ, '2026-08-20')).toHaveLength(1);
    expect(toDrafts([timed({
      attendees: [{ self: true, responseStatus: 'tentative' }],
    })], TZ, '2026-08-20')).toHaveLength(1);
  });

  it('ignores another attendee declining', () => {
    expect(toDrafts([timed({
      attendees: [{ self: false, responseStatus: 'declined' }],
    })], TZ, '2026-08-20')).toHaveLength(1);
  });

  it('excludes a cancelled event', () => {
    expect(toDrafts([timed({ status: 'cancelled' })], TZ, '2026-08-20')).toEqual([]);
  });

  it('excludes a zero-length event', () => {
    expect(toDrafts([timed({
      end: { dateTime: '2026-08-20T16:00:00Z' },
    })], TZ, '2026-08-20')).toEqual([]);
  });

  it('excludes an event longer than 24 hours, which could never be a valid entry', () => {
    // TE-09 caps a single entry at 24 hours, so a multi-day block is not
    // importable and offering it would only produce a rejected save.
    expect(toDrafts([timed({
      end: { dateTime: '2026-08-21T17:00:00Z' },
    })], TZ, '2026-08-20')).toEqual([]);
  });

  it('selects by the LOCAL day, not the UTC day', () => {
    // 2026-08-21T02:00Z is 19:00 on 2026-08-20 in Los Angeles. It belongs to
    // the 20th locally even though its UTC date is the 21st.
    const evening = timed({
      start: { dateTime: '2026-08-21T02:00:00Z' },
      end: { dateTime: '2026-08-21T03:00:00Z' },
    });
    expect(toDrafts([evening], TZ, '2026-08-20')).toHaveLength(1);
    expect(toDrafts([evening], TZ, '2026-08-21')).toEqual([]);
  });

  it('names an untitled event rather than emitting an empty string', () => {
    const [draft] = toDrafts([timed({ summary: null })], TZ, '2026-08-20');
    expect(draft?.title).toBe('(no title)');
  });

  it('rounds a part-minute duration to the nearest minute', () => {
    const [draft] = toDrafts([timed({
      end: { dateTime: '2026-08-20T16:00:40Z' },
    })], TZ, '2026-08-20');
    expect(draft?.minutes).toBe(1);
  });

  it('sorts by start time so the panel reads down the day', () => {
    const later = timed({ id: 'e2', start: { dateTime: '2026-08-20T18:00:00Z' }, end: { dateTime: '2026-08-20T19:00:00Z' } });
    expect(toDrafts([later, timed()], TZ, '2026-08-20').map((d) => d.eventId)).toEqual(['e1', 'e2']);
  });

  it('sorts chronologically across mixed UTC offsets, not as strings', () => {
    // '2026-08-20T09:00:00-07:00' is 16:00 UTC — later than '08:30:00Z' — but
    // string comparison puts it first because '-' sorts before 'Z'. Both fall
    // on the same local day in Los Angeles (UTC-7 in August).
    const earlyUtc = timed({
      id: 'e-early',
      start: { dateTime: '2026-08-20T08:30:00Z' },   // 01:30 local
      end: { dateTime: '2026-08-20T09:00:00Z' },
    });
    const laterOffset = timed({
      id: 'e-later',
      start: { dateTime: '2026-08-20T09:00:00-07:00' }, // 09:00 local, 16:00 UTC
      end: { dateTime: '2026-08-20T09:30:00-07:00' },
    });
    expect(
      toDrafts([laterOffset, earlyUtc], TZ, '2026-08-20').map((d) => d.eventId),
    ).toEqual(['e-early', 'e-later']);
  });

  it('skips an event with no id rather than emitting an unidentifiable row', () => {
    expect(toDrafts([timed({ id: null })], TZ, '2026-08-20')).toEqual([]);
  });
});

describe('statesMatch', () => {
  it('accepts an exact match', () => {
    expect(statesMatch('abc123', 'abc123')).toBe(true);
  });

  it('rejects a mismatch, a missing expectation and a missing value', () => {
    expect(statesMatch('abc123', 'abc124')).toBe(false);
    expect(statesMatch(undefined, 'abc123')).toBe(false);
    expect(statesMatch('abc123', undefined)).toBe(false);
    expect(statesMatch(undefined, undefined)).toBe(false);
  });

  it('rejects a different-length value without throwing', () => {
    expect(statesMatch('abc', 'abcdef')).toBe(false);
  });
});
