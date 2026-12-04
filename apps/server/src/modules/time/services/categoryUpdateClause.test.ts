// apps/server/src/modules/time/services/categoryUpdateClause.test.ts
import { describe, it, expect } from 'vitest';
import { buildCategoryUpdateClause } from './categoryUpdateClause';

describe('buildCategoryUpdateClause', () => {
  it('builds a single-field assignment and value', () => {
    const { assignments, values } = buildCategoryUpdateClause({ displayName: 'Renamed' });
    expect(assignments).toBe('display_name = ?');
    expect(values).toEqual(['Renamed']);
  });

  it('keeps assignments and values positionally aligned for a multi-field patch', () => {
    const { assignments, values } = buildCategoryUpdateClause({
      displayName: 'Renamed',
      systemArea: 'SEM',
      displayOrder: 3,
    });
    const columns = assignments.split(', ');
    expect(columns).toEqual(['display_name = ?', 'system_area = ?', 'display_order = ?']);
    expect(values).toEqual(['Renamed', 'SEM', 3]);
  });

  it('coerces isSelectable true to 1', () => {
    const { assignments, values } = buildCategoryUpdateClause({ isSelectable: true });
    expect(assignments).toBe('is_selectable = ?');
    expect(values).toEqual([1]);
  });

  it('coerces isSelectable false to 0', () => {
    const { assignments, values } = buildCategoryUpdateClause({ isSelectable: false });
    expect(assignments).toBe('is_selectable = ?');
    expect(values).toEqual([0]);
  });

  it('passes a null systemArea through unchanged', () => {
    const { values } = buildCategoryUpdateClause({ systemArea: null });
    expect(values).toEqual([null]);
  });
});
