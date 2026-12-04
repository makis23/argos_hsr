// apps/server/src/modules/time/parseLocalDateParam.test.ts
import { describe, it, expect } from 'vitest';
import { parseLocalDateParam } from './parseLocalDateParam';

describe('parseLocalDateParam', () => {
  it('accepts a real date and returns it unchanged', () => {
    expect(parseLocalDateParam('2026-09-01')).toBe('2026-09-01');
  });

  it('rejects a wrong-shape string rather than trying to interpret it', () => {
    expect(parseLocalDateParam('2026-9-1')).toBeNull();
    expect(parseLocalDateParam('09/01/2026')).toBeNull();
    expect(parseLocalDateParam('2026-09-01T00:00:00Z')).toBeNull();
    expect(parseLocalDateParam('')).toBeNull();
  });

  it('rejects a non-existent calendar date that the shape check alone would pass', () => {
    // Date.UTC rolls 2026-02-30 forward to March 2 rather than rejecting it,
    // which is why the round trip is compared and not just the regex.
    expect(parseLocalDateParam('2026-02-30')).toBeNull();
    expect(parseLocalDateParam('2026-13-01')).toBeNull();
    expect(parseLocalDateParam('2026-00-10')).toBeNull();
  });

  it('accepts a real leap day', () => {
    expect(parseLocalDateParam('2028-02-29')).toBe('2028-02-29');
  });

  it('rejects a leap day in a non-leap year', () => {
    expect(parseLocalDateParam('2026-02-29')).toBeNull();
  });

  it('returns null for undefined, so the caller decides what missing means', () => {
    expect(parseLocalDateParam(undefined)).toBeNull();
  });

  it('returns null for a non-string, including the array Express gives a repeated param', () => {
    expect(parseLocalDateParam(['2026-09-01'])).toBeNull();
    expect(parseLocalDateParam(20260901)).toBeNull();
    expect(parseLocalDateParam(null)).toBeNull();
    expect(parseLocalDateParam({ asOf: '2026-09-01' })).toBeNull();
  });
});
