// apps/server/src/modules/time/services/seed/categorySeed.test.ts
import { describe, it, expect } from 'vitest';
import { TIME_CATEGORY_SEED } from '../categories';
import { buildCategoryUpsert } from './categorySeed';

describe('buildCategoryUpsert', () => {
  const { sql, params } = buildCategoryUpsert(TIME_CATEGORY_SEED);

  it('writes one placeholder group per category', () => {
    expect(sql.match(/\(\?, \?, \?, \?, \?, \?\)/g)).toHaveLength(21);
  });

  it('passes six parameters per category and nothing more', () => {
    expect(params).toHaveLength(21 * 6);
  });

  it('never interpolates a value into the statement', () => {
    // Every value must arrive as a parameter. Category names contain
    // apostrophes and ampersands, so interpolation would be a live injection
    // risk as well as a quoting bug.
    expect(sql).not.toContain('Business Development');
    expect(sql).not.toContain('unclassified_legacy');
  });

  it('upserts on the code, so re-running updates rather than duplicating', () => {
    expect(sql).toContain('ON DUPLICATE KEY UPDATE');
    expect(sql).toContain('display_name = VALUES(display_name)');
    expect(sql).toContain('is_selectable = VALUES(is_selectable)');
  });

  it('never updates the code column, which is the identity being matched on', () => {
    expect(sql).not.toMatch(/code\s*=\s*VALUES\(code\)/);
  });

  it('orders parameters to match the column list', () => {
    // First category is business_development at display_order 10.
    expect(params.slice(0, 6)).toEqual([
      'business_development', 'Business Development', 'module', 'Inputs', 1, 10,
    ]);
  });

  it('passes is_selectable as 1/0 rather than a boolean', () => {
    // TINYINT(1) accepts booleans through mysql2, but 1/0 keeps the stored
    // value unambiguous and matches every other write in this codebase.
    const legacy = params.slice(-6);
    expect(legacy[0]).toBe('unclassified_legacy');
    expect(legacy[4]).toBe(0);
  });

  it('throws on an empty seed rather than producing invalid SQL', () => {
    expect(() => buildCategoryUpsert([])).toThrow('no categories to seed');
  });
});
