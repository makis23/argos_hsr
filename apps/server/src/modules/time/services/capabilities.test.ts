// apps/server/src/modules/time/services/capabilities.test.ts
import { describe, it, expect } from 'vitest';
import { resolveCapabilities, exportColumnsFor, COST_COLUMNS } from './capabilities';

const member = resolveCapabilities({ access: true, admin: false });
const admin = resolveCapabilities({ access: true, admin: true });
const outsider = resolveCapabilities({ access: false, admin: false });

describe('resolveCapabilities', () => {
  it('grants a plain team member baseline access and nothing restricted', () => {
    expect(member).toEqual({
      canViewTime: true,
      canViewCost: false,
      canViewSubmissions: false,
      canLockPayment: false,
      canEditOthersTime: false,
      canOverrideBillability: false,
      canManageProfiles: false,
    });
  });

  it('grants an admin every capability', () => {
    expect(Object.values(admin).every(Boolean)).toBe(true);
  });

  it('grants nothing without module access, even if the admin flag is set', () => {
    // A stale admin grant on a revoked module must not confer capabilities.
    expect(Object.values(resolveCapabilities({ access: false, admin: true })).some(Boolean)).toBe(
      false,
    );
    expect(Object.values(outsider).some(Boolean)).toBe(false);
  });
});

describe('exportColumnsFor', () => {
  it('gives a team member the general column set for team time', () => {
    const columns = exportColumnsFor('team-time', member);
    expect(columns).toContain('local_work_date');
    expect(columns).toContain('client_name');
    expect(columns).toContain('billable_status');
  });

  it('gives a team member client-labor hours without any cost columns', () => {
    const columns = exportColumnsFor('client-labor', member);
    expect(columns).toContain('client_name');
    expect(columns).toContain('duration_hours');
    for (const column of COST_COLUMNS) {
      expect(columns).not.toContain(column);
    }
  });

  it('includes cost columns for an admin on a cost-restricted view', () => {
    const columns = exportColumnsFor('client-labor', admin);
    expect(columns).toContain('cost_rate_snapshot');
    expect(columns).toContain('labor_cost');
  });

  it('labels the derived revenue-ish column billable_amount, never revenue', () => {
    // Requirements §7.2: this is not recognised revenue and must not be named
    // as though it were.
    const columns = exportColumnsFor('client-labor', admin);
    expect(columns).toContain('billable_amount');
    expect(columns.some((c) => c.includes('revenue'))).toBe(false);
  });

  it('returns no columns at all for a caller without access', () => {
    expect(exportColumnsFor('team-time', outsider)).toEqual([]);
  });

  it('withholds the submission-status view from a team member', () => {
    expect(exportColumnsFor('submission-status', member)).toEqual([]);
    expect(exportColumnsFor('submission-status', admin).length).toBeGreaterThan(0);
  });

  it('withholds the payment-prep view from a team member', () => {
    expect(exportColumnsFor('payment-prep', member)).toEqual([]);
  });

  it('denies admin-only views to a team member but not cost-restricted ones', () => {
    expect(exportColumnsFor('payment-prep', member)).toEqual([]);
    expect(exportColumnsFor('submission-status', member)).toEqual([]);
    expect(exportColumnsFor('client-labor', member).length).toBeGreaterThan(0);
  });
});

describe('exportColumnsFor — paid-leave cost opt-in (design D1, §6.4 decision 1)', () => {
  const admin = resolveCapabilities({ access: true, admin: true });
  const member = resolveCapabilities({ access: true, admin: false });

  it('gives an admin no cost columns by default', () => {
    const columns = exportColumnsFor('paid-leave', admin);
    for (const costColumn of COST_COLUMNS) {
      expect(columns).not.toContain(costColumn);
    }
  });

  it('gives an admin no cost columns when the opt-in is explicitly off', () => {
    const columns = exportColumnsFor('paid-leave', admin, { includeCost: false });
    for (const costColumn of COST_COLUMNS) {
      expect(columns).not.toContain(costColumn);
    }
  });

  it('adds the cost columns for an admin who opts in', () => {
    const columns = exportColumnsFor('paid-leave', admin, { includeCost: true });
    for (const costColumn of COST_COLUMNS) {
      expect(columns).toContain(costColumn);
    }
  });

  it('ignores the opt-in for a member who may not see cost', () => {
    // The toggle widens nothing the caller was not already entitled to.
    const columns = exportColumnsFor('paid-leave', member, { includeCost: true });
    for (const costColumn of COST_COLUMNS) {
      expect(columns).not.toContain(costColumn);
    }
  });

  it('leaves the general columns in place either way', () => {
    const withoutCost = exportColumnsFor('paid-leave', admin);
    const withCost = exportColumnsFor('paid-leave', admin, { includeCost: true });
    expect(withCost.slice(0, withoutCost.length)).toEqual(withoutCost);
  });

  it('does not let the opt-in add cost to a view that has none', () => {
    // team-time is unrestricted precisely because it carries no cost columns;
    // the paid-leave toggle must not become a general-purpose cost switch.
    const columns = exportColumnsFor('team-time', admin, { includeCost: true });
    for (const costColumn of COST_COLUMNS) {
      expect(columns).not.toContain(costColumn);
    }
  });
});
