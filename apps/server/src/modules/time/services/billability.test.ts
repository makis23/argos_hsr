// apps/server/src/modules/time/services/billability.test.ts
import { describe, it, expect } from 'vitest';
import { defaultBillableFor, deriveBillable, effectiveBillable } from './billability';

describe('defaultBillableFor', () => {
  it('makes external clients billable', () => {
    expect(defaultBillableFor('external')).toBe(true);
  });

  it('makes StatBid itself nonbillable', () => {
    expect(defaultBillableFor('internal')).toBe(false);
  });

  it('makes the Poolaroo lab nonbillable', () => {
    expect(defaultBillableFor('lab')).toBe(false);
  });
});

describe('deriveBillable', () => {
  it('follows the entity default for module work', () => {
    expect(deriveBillable('module', true)).toBe(true);
    expect(deriveBillable('module', false)).toBe(false);
  });

  it('is always false for paid leave, whatever the entity default says', () => {
    expect(deriveBillable('leave', true)).toBe(false);
    expect(deriveBillable('leave', false)).toBe(false);
  });

  it('follows the entity default for migration-only legacy entries', () => {
    // HM-10: imported history keeps Harvest's billability, so the legacy
    // category must not force a value of its own.
    expect(deriveBillable('legacy', true)).toBe(true);
  });
});

describe('effectiveBillable', () => {
  it('uses the derived value when there is no override', () => {
    expect(effectiveBillable(true, null)).toBe(true);
    expect(effectiveBillable(false, null)).toBe(false);
  });

  it('uses the override when one is present', () => {
    expect(effectiveBillable(false, true)).toBe(true);
    expect(effectiveBillable(true, false)).toBe(false);
  });

  it('honours an override that matches the derived value', () => {
    expect(effectiveBillable(true, true)).toBe(true);
  });
});
