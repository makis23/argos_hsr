// apps/server/src/modules/time/services/rateColumns.ts

/** Rate columns every caller may see. */
const RATE_COLUMNS = ['id', 'profile_id', 'effective_from', 'role_name', 'expected_weekly_hours'] as const;
/** Added only for a caller with `canViewCost` (spec §2.2). */
const RATE_COST_COLUMNS = ['cost_rate', 'billable_rate'] as const;

/**
 * The `time_profile_rate` column list for one caller, chosen before any row
 * is read (spec §2.2, "enforced by omission"). Kept pure and importing
 * nothing that reaches `config/database` so the column choice itself — not
 * just the mapper's key omission — has a direct test, independent of the
 * no-mocks rule that keeps `profiles.ts` untested.
 */
export function rateColumnsFor(includeCost: boolean): readonly string[] {
  return includeCost ? [...RATE_COLUMNS, ...RATE_COST_COLUMNS] : [...RATE_COLUMNS];
}
