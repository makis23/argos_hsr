// apps/server/src/modules/time/services/seed/categorySeed.ts

/**
 * Build the `time_category` upsert.
 *
 * Matched on `code`, which has a UNIQUE key. Re-running refreshes the display
 * name, area, selectability and order while leaving the assigned `id` — and
 * therefore every `time_entry.category_id` pointing at it — untouched. `code`
 * itself is never updated: it is the identity being matched on, and renaming
 * one would silently create a second category rather than rename the first.
 */
import type { TimeCategorySeed } from '@argos/types';

export function buildCategoryUpsert(
  seed: readonly TimeCategorySeed[],
): { sql: string; params: (string | number | null)[] } {
  if (seed.length === 0) {
    throw new Error('no categories to seed');
  }

  const values = seed.map(() => '(?, ?, ?, ?, ?, ?)').join(',\n         ');
  const params: (string | number | null)[] = [];

  for (const category of seed) {
    params.push(
      category.code,
      category.displayName,
      category.categoryType,
      category.systemArea,
      category.isSelectable ? 1 : 0,
      category.displayOrder,
    );
  }

  const sql = `
    INSERT INTO time_category
      (code, display_name, category_type, system_area, is_selectable, display_order)
    VALUES ${values}
    ON DUPLICATE KEY UPDATE
      display_name = VALUES(display_name),
      category_type = VALUES(category_type),
      system_area = VALUES(system_area),
      is_selectable = VALUES(is_selectable),
      display_order = VALUES(display_order)
  `;

  return { sql, params };
}
