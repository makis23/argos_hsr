// apps/server/src/modules/time/services/profileUpdateClause.test.ts
import { describe, it, expect } from 'vitest';
import { buildProfileUpdateClause } from './profileUpdateClause';

describe('buildProfileUpdateClause', () => {
  it('builds a single-field assignment and value', () => {
    const { assignments, values } = buildProfileUpdateClause({ displayName: 'Renamed' });
    expect(assignments).toBe('display_name = ?');
    expect(values).toEqual(['Renamed']);
  });

  it('keeps assignments and values positionally aligned for a multi-field patch', () => {
    const { assignments, values } = buildProfileUpdateClause({
      displayName: 'Renamed',
      timezone: 'America/Los_Angeles',
      isActive: false,
    });
    const columns = assignments.split(', ');
    expect(columns).toEqual(['display_name = ?', 'timezone = ?', 'is_active = ?']);
    expect(values).toEqual(['Renamed', 'America/Los_Angeles', 0]);
  });

  it('coerces isPaidHourly true to 1', () => {
    const { assignments, values } = buildProfileUpdateClause({ isPaidHourly: true });
    expect(assignments).toBe('is_paid_hourly = ?');
    expect(values).toEqual([1]);
  });

  it('coerces isActive false to 0', () => {
    const { assignments, values } = buildProfileUpdateClause({ isActive: false });
    expect(assignments).toBe('is_active = ?');
    expect(values).toEqual([0]);
  });

  it('passes a null trackingStartDate through unchanged', () => {
    const { values } = buildProfileUpdateClause({ trackingStartDate: null });
    expect(values).toEqual([null]);
  });

  it('maps userId to user_id and keeps it a number', () => {
    // Not in BOOLEAN_FIELDS, so it must pass through as the integer the
    // user_id column and its foreign key expect — a 1/0 coercion here would
    // link every profile to user 1.
    const { assignments, values } = buildProfileUpdateClause({ userId: 42 });
    expect(assignments).toBe('user_id = ?');
    expect(values).toEqual([42]);
  });
});
