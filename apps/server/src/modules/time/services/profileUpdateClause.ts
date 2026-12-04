// apps/server/src/modules/time/services/profileUpdateClause.ts
import type { ProfileUpdateInput } from '@argos/types';

/**
 * Patch field -> column. The only place this mapping exists.
 *
 * Kept in its own database-free file, alongside the pure function that uses
 * it, so it can be unit tested without pulling in argosPool — importing
 * profileWrites.ts (or anything that imports config/database.ts) triggers
 * that module's env validation as a side effect.
 */
const COLUMN_FOR: Record<keyof ProfileUpdateInput, string> = {
  userId: 'user_id',
  displayName: 'display_name',
  timezone: 'timezone',
  isPaidHourly: 'is_paid_hourly',
  isActive: 'is_active',
  trackingStartDate: 'tracking_start_date',
};

const BOOLEAN_FIELDS = new Set<keyof ProfileUpdateInput>(['isPaidHourly', 'isActive']);

/**
 * Turn a validated patch into a parameterised `SET` clause and its values.
 *
 * `assignments` is built from `COLUMN_FOR`, a module-level whitelist keyed by
 * an already-validated field name, so no request value reaches the SQL text.
 * `assignments` and `values` come from one pass over the same entries so the
 * positional correspondence between them — required for the `?` placeholders
 * to bind to the right column — cannot drift out of sync.
 */
export function buildProfileUpdateClause(
  patch: ProfileUpdateInput,
): { assignments: string; values: (string | number | null)[] } {
  const columns: string[] = [];
  const values: (string | number | null)[] = [];

  for (const [field, value] of Object.entries(patch) as [keyof ProfileUpdateInput, unknown][]) {
    columns.push(`${COLUMN_FOR[field]} = ?`);
    values.push(
      BOOLEAN_FIELDS.has(field)
        ? (value === true ? 1 : 0)
        : (value as string | number | null),
    );
  }

  return { assignments: columns.join(', '), values };
}
