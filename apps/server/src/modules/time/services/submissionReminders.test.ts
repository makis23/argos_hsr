// apps/server/src/modules/time/services/submissionReminders.test.ts
import type { LocalDate } from '@argos/types';
import { describe, expect, it } from 'vitest';
import {
  hasReachedSundayEvening,
  previousMonday,
  reminderSendWindow,
} from './submissionReminderSchedule';

describe('previousMonday', () => {
  it('shifts a Monday back seven days', () => {
    expect(previousMonday('2026-04-13' as LocalDate)).toBe('2026-04-06');
  });
});

describe('reminderSendWindow', () => {
  it('matches Friday 19:00 America/Los_Angeles', () => {
    // 2026-04-10 19:00 PDT = 2026-04-11 02:00 UTC
    const now = new Date('2026-04-11T02:00:00.000Z');
    const w = reminderSendWindow(now, 'America/Los_Angeles', false);
    expect(w.shouldRemind).toBe(true);
    expect(w.isSundayEscalation).toBe(false);
  });

  it('matches Sunday 19:00 for escalation', () => {
    // 2026-04-12 19:00 PDT = 2026-04-13 02:00 UTC
    const now = new Date('2026-04-13T02:00:00.000Z');
    const w = reminderSendWindow(now, 'America/Los_Angeles', false);
    expect(w.shouldRemind).toBe(true);
    expect(w.isSundayEscalation).toBe(true);
  });

  it('skips Friday at other hours', () => {
    // 2026-04-10 18:00 PDT = 2026-04-11 01:00 UTC
    const now = new Date('2026-04-11T01:00:00.000Z');
    const w = reminderSendWindow(now, 'America/Los_Angeles', false);
    expect(w.shouldRemind).toBe(false);
  });

  it('force enables remind outside the window', () => {
    const now = new Date('2026-04-08T18:00:00.000Z'); // Wed
    const w = reminderSendWindow(now, 'America/Los_Angeles', true);
    expect(w.shouldRemind).toBe(true);
    expect(w.isSundayEscalation).toBe(false);
  });

  it('force on Sunday marks escalation', () => {
    const now = new Date('2026-04-13T02:00:00.000Z');
    const w = reminderSendWindow(now, 'America/Los_Angeles', true);
    expect(w.shouldRemind).toBe(true);
    expect(w.isSundayEscalation).toBe(true);
  });
});

describe('hasReachedSundayEvening', () => {
  it('false before Sunday 19:00 in the given timezone', () => {
    // 2026-04-12 18:00 PDT = 2026-04-13 01:00 UTC
    const now = new Date('2026-04-13T01:00:00.000Z');
    expect(hasReachedSundayEvening(now, 'America/Los_Angeles')).toBe(false);
  });

  it('true at Sunday 19:00 in the given timezone', () => {
    // 2026-04-12 19:00 PDT = 2026-04-13 02:00 UTC
    const now = new Date('2026-04-13T02:00:00.000Z');
    expect(hasReachedSundayEvening(now, 'America/Los_Angeles')).toBe(true);
  });

  it('stays true later in the same Sunday evening, unlike reminderSendWindow', () => {
    // 2026-04-12 22:00 PDT = 2026-04-13 05:00 UTC
    const now = new Date('2026-04-13T05:00:00.000Z');
    expect(hasReachedSundayEvening(now, 'America/Los_Angeles')).toBe(true);
    expect(reminderSendWindow(now, 'America/Los_Angeles', false).shouldRemind).toBe(false);
  });

  it('false once the day rolls to Monday', () => {
    // 2026-04-13 00:30 PDT = 2026-04-13 07:30 UTC
    const now = new Date('2026-04-13T07:30:00.000Z');
    expect(hasReachedSundayEvening(now, 'America/Los_Angeles')).toBe(false);
  });

  it('false on other weekdays even past hour 19', () => {
    const now = new Date('2026-04-08T03:00:00.000Z'); // Tue 20:00 PDT
    expect(hasReachedSundayEvening(now, 'America/Los_Angeles')).toBe(false);
  });
});
