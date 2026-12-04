// apps/server/src/modules/time/services/timerPause.test.ts
import { describe, it, expect } from 'vitest';
import { decideTimerPause, decideTimerResume, effectiveEndIso } from './timerPause';

describe('decideTimerPause', () => {
  it('pauses a running timer', () => {
    expect(decideTimerPause(null)).toBe('ok');
  });

  it('refuses to pause a timer that is already paused', () => {
    expect(decideTimerPause('2026-08-25T14:00:00Z')).toBe('alreadyPaused');
  });
});

describe('decideTimerResume', () => {
  it('resumes a paused timer', () => {
    expect(decideTimerResume('2026-08-25T14:00:00Z')).toBe('ok');
  });

  it('refuses to resume a timer that is already running', () => {
    expect(decideTimerResume(null)).toBe('notPaused');
  });
});

describe('effectiveEndIso', () => {
  it('ends a running timer at now', () => {
    expect(effectiveEndIso('2026-08-25T15:30:00Z', null)).toBe('2026-08-25T15:30:00Z');
  });

  it('ends a paused timer at the pause, so paused minutes are never recorded', () => {
    expect(effectiveEndIso('2026-08-25T15:30:00Z', '2026-08-25T14:00:00Z'))
      .toBe('2026-08-25T14:00:00Z');
  });

  it('returns the given string unchanged rather than reformatting it', () => {
    // The explicit-Z substrate DATE_FORMAT produces must survive this function
    // untouched — see the substrate note in timerWrites.ts.
    const now = '2026-08-25T15:30:00Z';
    expect(effectiveEndIso(now, null)).toBe(now);
  });
});
