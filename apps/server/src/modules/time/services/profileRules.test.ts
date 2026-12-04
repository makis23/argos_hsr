// apps/server/src/modules/time/services/profileRules.test.ts
import { describe, it, expect } from 'vitest';
import type { ProfileUpdateInput } from '@argos/types';
import {
  isValidIanaTimezone, validateProfileCreate, validateProfileUpdate, EDITABLE_PROFILE_FIELDS,
} from './profileRules';

const valid = {
  userId: 5,
  displayName: 'Andrew Flicker',
  timezone: 'America/Los_Angeles',
  isPaidHourly: false,
  trackingStartDate: '2026-09-01',
};

describe('isValidIanaTimezone', () => {
  it('accepts a real zone', () => {
    expect(isValidIanaTimezone('America/New_York')).toBe(true);
  });

  it('rejects a made-up zone', () => {
    expect(isValidIanaTimezone('Mars/Olympus')).toBe(false);
  });

  it('rejects a UTC offset with negative sign, which is not a zone and does not track DST', () => {
    expect(isValidIanaTimezone('-07:00')).toBe(false);
  });

  it('rejects a UTC offset with positive sign and minutes, which does not track DST', () => {
    expect(isValidIanaTimezone('+05:30')).toBe(false);
  });

  it('accepts UTC, a valid zone with no slash', () => {
    expect(isValidIanaTimezone('UTC')).toBe(true);
  });

  it('accepts EST5EDT, a valid zone with no slash that observes DST', () => {
    expect(isValidIanaTimezone('EST5EDT')).toBe(true);
  });
});

describe('validateProfileCreate', () => {
  it('accepts a well-formed profile', () => {
    expect(validateProfileCreate(valid).displayName).toBe('Andrew Flicker');
  });

  it('accepts a null userId for departed staff', () => {
    expect(validateProfileCreate({ ...valid, userId: null }).userId).toBeNull();
  });

  it('rejects an invalid timezone', () => {
    expect(() => validateProfileCreate({ ...valid, timezone: 'InvalidZone' })).toThrow(/timezone/);
  });

  it('rejects a malformed tracking start date', () => {
    expect(() => validateProfileCreate({ ...valid, trackingStartDate: '2026-02-30' }))
      .toThrow(/trackingStartDate/);
  });

  it('accepts a null tracking start date', () => {
    expect(validateProfileCreate({ ...valid, trackingStartDate: null }).trackingStartDate).toBeNull();
  });

  it('defaults an omitted tracking start date to null, matching the optional type', () => {
    const { trackingStartDate: _omitted, ...rest } = valid;
    expect(validateProfileCreate(rest).trackingStartDate).toBeNull();
  });

  it('rejects a non-integer userId', () => {
    expect(() => validateProfileCreate({ ...valid, userId: 1.5 })).toThrow(/userId/);
  });

  it('rejects a string when an object is required', () => {
    expect(() => validateProfileCreate('not an object')).toThrow(/must be an object/);
  });

  it('rejects an array when an object is required', () => {
    expect(() => validateProfileCreate([1, 2, 3])).toThrow(/must be an object/);
  });
});

describe('validateProfileUpdate', () => {
  it('accepts deactivation on its own', () => {
    expect(validateProfileUpdate({ isActive: false })).toEqual({ isActive: false });
  });

  it('rejects an empty patch', () => {
    expect(() => validateProfileUpdate({})).toThrow(/no fields/);
  });

  it('accepts a userId as a first link for a history-only profile', () => {
    // The other half of the rule — that the profile is currently UNLINKED —
    // is enforced in profileWrites against the locked row; this validator is
    // pure and cannot see it.
    expect(validateProfileUpdate({ userId: 9 }).userId).toBe(9);
  });

  it('rejects clearing userId, which would orphan the history', () => {
    expect(() => validateProfileUpdate({ userId: null })).toThrow(/cannot be cleared/);
  });

  it('rejects a non-integer userId', () => {
    expect(() => validateProfileUpdate({ userId: 1.5 })).toThrow(/positive integer/);
  });

  it('rejects a zero or negative userId', () => {
    expect(() => validateProfileUpdate({ userId: 0 })).toThrow(/positive integer/);
    expect(() => validateProfileUpdate({ userId: -3 })).toThrow(/positive integer/);
  });

  it('rejects a numeric string userId rather than coercing it', () => {
    expect(() => validateProfileUpdate({ userId: '9' })).toThrow(/positive integer/);
  });

  it('rejects a string when an object is required', () => {
    expect(() => validateProfileUpdate('not an object')).toThrow(/must be an object/);
  });

  it('rejects an array when an object is required', () => {
    expect(() => validateProfileUpdate([1, 2, 3])).toThrow(/must be an object/);
  });

  it('rejects an unknown field rather than silently dropping it', () => {
    expect(() => validateProfileUpdate({ unknownField: 'value' })).toThrow(/unknownField/);
  });

  it('rejects displayName exceeding length limit in an update', () => {
    expect(() => validateProfileUpdate({ displayName: 'x'.repeat(129) })).toThrow(/exceeds 128/);
  });

  it('rejects an invalid timezone in an update', () => {
    expect(() => validateProfileUpdate({ timezone: 'InvalidZone' })).toThrow(/timezone/);
  });
});

describe('EDITABLE_PROFILE_FIELDS', () => {
  it('covers every key of ProfileUpdateInput', () => {
    const everyKey: Record<keyof ProfileUpdateInput, true> = {
      userId: true,
      displayName: true,
      timezone: true,
      isPaidHourly: true,
      isActive: true,
      trackingStartDate: true,
    };
    expect(new Set(EDITABLE_PROFILE_FIELDS)).toEqual(new Set(Object.keys(everyKey)));
  });
});
