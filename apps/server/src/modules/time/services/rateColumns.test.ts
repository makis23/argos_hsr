// apps/server/src/modules/time/services/rateColumns.test.ts
import { describe, it, expect } from 'vitest';
import { rateColumnsFor } from './rateColumns';

describe('rateColumnsFor', () => {
  it('omits cost_rate for a caller without canViewCost', () => {
    const cols = rateColumnsFor(false);
    expect(cols).not.toContain('cost_rate');
  });

  it('omits billable_rate for a caller without canViewCost', () => {
    const cols = rateColumnsFor(false);
    expect(cols).not.toContain('billable_rate');
  });

  it('includes cost_rate for a caller with canViewCost', () => {
    const cols = rateColumnsFor(true);
    expect(cols).toContain('cost_rate');
  });

  it('includes billable_rate for a caller with canViewCost', () => {
    const cols = rateColumnsFor(true);
    expect(cols).toContain('billable_rate');
  });

  it('still includes the five non-cost columns the response needs when cost is omitted', () => {
    const cols = rateColumnsFor(false);
    expect(cols).toContain('id');
    expect(cols).toContain('profile_id');
    expect(cols).toContain('effective_from');
    expect(cols).toContain('role_name');
    expect(cols).toContain('expected_weekly_hours');
  });
});
