// apps/server/src/modules/time/services/import/fingerprint.test.ts
import { describe, it, expect } from 'vitest';
import type { HarvestRow } from '@argos/types';
import { fingerprintRow } from './fingerprint';

const base: HarvestRow = {
  date: '2026-01-01',
  client: 'StatBid',
  project: 'Operations (team management, support, coordination)',
  task: 'Team Communication',
  notes: '',
  hours: 4,
  billable: false,
  firstName: 'Shilo',
  lastName: 'Jones',
  roles: 'Strategist',
  billableRate: 0,
  costRate: 100,
};

describe('fingerprintRow', () => {
  it('produces a 64-character hex digest', () => {
    expect(fingerprintRow(base)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is stable across calls, so re-running an import is a no-op', () => {
    expect(fingerprintRow(base)).toBe(fingerprintRow({ ...base }));
  });

  it('changes when the notes change', () => {
    expect(fingerprintRow({ ...base, notes: 'standup' })).not.toBe(fingerprintRow(base));
  });

  it('changes when the hours change', () => {
    expect(fingerprintRow({ ...base, hours: 4.5 })).not.toBe(fingerprintRow(base));
  });

  it('changes when the person changes', () => {
    expect(fingerprintRow({ ...base, lastName: 'Smith' })).not.toBe(fingerprintRow(base));
  });

  it('ignores rate fields, which are metadata rather than identity', () => {
    expect(fingerprintRow({ ...base, costRate: 999 })).toBe(fingerprintRow(base));
  });

  it('does not collide when a value boundary shifts between fields', () => {
    // 'ab' + 'c' must not hash the same as 'a' + 'bc'.
    const a = fingerprintRow({ ...base, project: 'ab', task: 'c' });
    const b = fingerprintRow({ ...base, project: 'a', task: 'bc' });
    expect(a).not.toBe(b);
  });
});
