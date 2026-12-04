// apps/server/src/modules/time/services/rateSelection.test.ts
import { describe, it, expect } from 'vitest';
import type { RowDataPacket } from 'mysql2/promise';
import { pickLatestRateRow } from './rateSelection';

function row(profileId: number, effectiveFrom: string): RowDataPacket {
  return { profile_id: profileId, effective_from: effectiveFrom } as RowDataPacket;
}

describe('pickLatestRateRow', () => {
  it('returns null for a profile with no rows', () => {
    expect(pickLatestRateRow([], 1)).toBeNull();
  });

  it('returns null when no row in the set belongs to this profile', () => {
    const rows = [row(2, '2026-01-01'), row(3, '2026-02-01')];
    expect(pickLatestRateRow(rows, 1)).toBeNull();
  });

  it('returns the single row for a profile with exactly one', () => {
    const only = row(1, '2026-01-01');
    expect(pickLatestRateRow([only], 1)).toBe(only);
  });

  it('picks the last row in order when several belong to the profile', () => {
    const first = row(1, '2026-01-01');
    const second = row(1, '2026-06-01');
    const third = row(1, '2026-09-01');
    // Mirrors listProfiles's ORDER BY profile_id, effective_from: rows arrive
    // pre-sorted ascending by date, and "last in order" is what wins.
    expect(pickLatestRateRow([first, second, third], 1)).toBe(third);
  });

  it('ignores rows belonging to a different profile even if they sort last', () => {
    const mine = row(1, '2026-01-01');
    const other = row(2, '2026-12-01');
    expect(pickLatestRateRow([mine, other], 1)).toBe(mine);
  });

  it('picks correctly out of a mixed set of several profiles', () => {
    const p1a = row(1, '2026-01-01');
    const p2a = row(2, '2026-01-15');
    const p1b = row(1, '2026-03-01');
    const p2b = row(2, '2026-04-01');
    const rows = [p1a, p2a, p1b, p2b];
    expect(pickLatestRateRow(rows, 1)).toBe(p1b);
    expect(pickLatestRateRow(rows, 2)).toBe(p2b);
  });

  it('matches profile_id numerically even if the driver returns it as a string', () => {
    const mine = { profile_id: '1', effective_from: '2026-01-01' } as unknown as RowDataPacket;
    expect(pickLatestRateRow([mine], 1)).toBe(mine);
  });
});
