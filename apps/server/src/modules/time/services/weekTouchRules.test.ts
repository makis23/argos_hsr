// apps/server/src/modules/time/services/weekTouchRules.test.ts
import { describe, it, expect } from 'vitest';
import { decideForceSubmit, decideWeekTouch } from './weekTouchRules';

describe('decideWeekTouch', () => {
  it('does nothing for an open week, which has no row at all', () => {
    expect(decideWeekTouch('open')).toBe('none');
  });

  it('does nothing for a week already requiring resubmission', () => {
    expect(decideWeekTouch('resubmission_required')).toBe('none');
  });

  it('flips a submitted week so the member must resubmit (TS-06)', () => {
    expect(decideWeekTouch('submitted')).toBe('flip');
  });

  it('rejects a write to a payment-locked week (TS-10)', () => {
    expect(decideWeekTouch('payment_locked')).toBe('reject');
  });
});

describe('decideForceSubmit', () => {
  it('allows forcing an open week', () => {
    expect(decideForceSubmit('open')).toBe('ok');
  });

  it('allows forcing a week flagged for resubmission', () => {
    expect(decideForceSubmit('resubmission_required')).toBe('ok');
  });

  it('refuses a week already submitted — nothing to force', () => {
    expect(decideForceSubmit('submitted')).toBe('alreadySubmitted');
  });

  it('refuses a payment-locked week — must be reopened first', () => {
    expect(decideForceSubmit('payment_locked')).toBe('paymentLocked');
  });
});
