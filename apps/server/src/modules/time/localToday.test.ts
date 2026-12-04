// apps/server/src/modules/time/localToday.test.ts
import { describe, it, expect } from 'vitest';
import { today } from './localToday';

describe('today', () => {
  it('returns the server-local date as YYYY-MM-DD, not the UTC date', () => {
    const now = new Date();
    const expected = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, '0'),
      String(now.getDate()).padStart(2, '0'),
    ].join('-');

    const result = today();

    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(result).toBe(expected);
  });
});
