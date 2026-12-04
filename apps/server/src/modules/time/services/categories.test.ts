// apps/server/src/modules/time/services/categories.test.ts
import { describe, it, expect } from 'vitest';
import type { ImportRule } from '@argos/types';
import {
  TIME_CATEGORY_SEED,
  UNCLASSIFIED_LEGACY_CODE,
  findCategorySeed,
  selectableCategoryCodes,
} from './categories';
import harvestRules from '../../../../scripts/harvest-rules-seed.json';

describe('TIME_CATEGORY_SEED', () => {
  it('has the 21 categories the requirements describe (plus training and process improvement)', () => {
    expect(TIME_CATEGORY_SEED).toHaveLength(21);
  });

  it('splits into 15 modules, 5 leave types, and 1 migration-only category', () => {
    const count = (type: string) =>
      TIME_CATEGORY_SEED.filter((c) => c.categoryType === type).length;

    expect(count('module')).toBe(15);
    expect(count('leave')).toBe(5);
    expect(count('legacy')).toBe(1);
  });

  it('uses a unique code for every category', () => {
    const codes = TIME_CATEGORY_SEED.map((c) => c.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('uses a unique display name for every category', () => {
    const names = TIME_CATEGORY_SEED.map((c) => c.displayName);
    expect(new Set(names).size).toBe(names.length);
  });

  it('uses snake_case codes, since they are joined on downstream', () => {
    for (const category of TIME_CATEGORY_SEED) {
      expect(category.code).toMatch(/^[a-z][a-z0-9_]*$/);
    }
  });

  it('orders every category distinctly so the dropdown is stable', () => {
    const orders = TIME_CATEGORY_SEED.map((c) => c.displayOrder);
    expect(new Set(orders).size).toBe(orders.length);
  });

  it('lists modules before leave, and leave before the migration category', () => {
    const maxOrder = (type: string) =>
      Math.max(...TIME_CATEGORY_SEED.filter((c) => c.categoryType === type).map((c) => c.displayOrder));
    const minOrder = (type: string) =>
      Math.min(...TIME_CATEGORY_SEED.filter((c) => c.categoryType === type).map((c) => c.displayOrder));

    expect(maxOrder('module')).toBeLessThan(minOrder('leave'));
    expect(maxOrder('leave')).toBeLessThan(minOrder('legacy'));
  });

  it('gives every module and leave type a system area, and the legacy category none', () => {
    for (const category of TIME_CATEGORY_SEED) {
      if (category.categoryType === 'legacy') {
        expect(category.systemArea).toBeNull();
      } else {
        expect(category.systemArea).toBeTruthy();
      }
    }
  });
});

describe('selectability', () => {
  it('marks Unclassified Legacy unselectable, so it cannot take new time', () => {
    const legacy = findCategorySeed(UNCLASSIFIED_LEGACY_CODE);
    expect(legacy).toBeDefined();
    expect(legacy!.isSelectable).toBe(false);
    expect(legacy!.categoryType).toBe('legacy');
  });

  it('marks every module and leave type selectable', () => {
    for (const category of TIME_CATEGORY_SEED) {
      if (category.categoryType !== 'legacy') {
        expect(category.isSelectable).toBe(true);
      }
    }
  });

  it('offers exactly 20 categories for new time', () => {
    expect(selectableCategoryCodes()).toHaveLength(20);
    expect(selectableCategoryCodes()).not.toContain(UNCLASSIFIED_LEGACY_CODE);
  });
});

describe('findCategorySeed', () => {
  it('resolves a known code', () => {
    expect(findCategorySeed('seo_module')?.displayName).toBe('SEO Module');
  });

  it('returns undefined for an unknown code rather than guessing', () => {
    expect(findCategorySeed('not_a_category')).toBeUndefined();
  });
});

describe('consistency with the Harvest mapping rules', () => {
  // The rule seed points at categories by code. If the two drift apart, the
  // importer resolves nothing and every row silently lands in review — so the
  // link is asserted here rather than discovered during a migration.
  const rules = harvestRules as ImportRule[];

  it('resolves every category code the rule seed references', () => {
    const referenced = [...new Set(rules.map((r) => r.categoryCode).filter(Boolean))] as string[];

    expect(referenced.length).toBeGreaterThan(0);

    const unresolved = referenced.filter((code) => findCategorySeed(code) === undefined);
    expect(unresolved).toEqual([]);
  });

  it('never points a rule at the migration-only category', () => {
    // Unclassified Legacy is where unresolved rows land, not something a rule
    // should assign directly.
    const codes = rules.map((r) => r.categoryCode);
    expect(codes).not.toContain(UNCLASSIFIED_LEGACY_CODE);
  });

  it('only assigns categories that accept new time when a rule names one', () => {
    for (const rule of rules) {
      if (!rule.categoryCode) continue;
      expect(findCategorySeed(rule.categoryCode)?.isSelectable).toBe(true);
    }
  });
});
