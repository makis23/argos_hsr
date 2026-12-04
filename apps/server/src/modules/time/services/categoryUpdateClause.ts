// apps/server/src/modules/time/services/categoryUpdateClause.ts
import type { CategoryUpdateInput } from '@argos/types';

/**
 * Patch field -> column. The only place this mapping exists.
 *
 * Kept in its own database-free file, alongside the pure function that uses
 * it, so it can be unit tested without pulling in argosPool — importing
 * categoryWrites.ts (or anything that imports config/database.ts) triggers
 * that module's env validation as a side effect.
 */
const COLUMN_FOR: Record<keyof CategoryUpdateInput, string> = {
  displayName: 'display_name',
  categoryType: 'category_type',
  systemArea: 'system_area',
  isSelectable: 'is_selectable',
  displayOrder: 'display_order',
};

/**
 * Turn a validated patch into a parameterised `SET` clause and its values.
 *
 * `assignments` is built from `COLUMN_FOR`, a module-level whitelist keyed by
 * an already-validated field name, so no request value reaches the SQL text.
 * `assignments` and `values` come from one pass over the same entries so the
 * positional correspondence between them — required for the `?` placeholders
 * to bind to the right column — cannot drift out of sync.
 */
export function buildCategoryUpdateClause(
  patch: CategoryUpdateInput,
): { assignments: string; values: (string | number | null)[] } {
  const columns: string[] = [];
  const values: (string | number | null)[] = [];

  for (const [field, value] of Object.entries(patch) as [keyof CategoryUpdateInput, unknown][]) {
    columns.push(`${COLUMN_FOR[field]} = ?`);
    values.push(field === 'isSelectable' ? (value === true ? 1 : 0) : (value as string | number | null));
  }

  return { assignments: columns.join(', '), values };
}
