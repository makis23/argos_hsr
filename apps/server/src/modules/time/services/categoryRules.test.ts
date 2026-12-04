// apps/server/src/modules/time/services/categoryRules.test.ts
import { describe, it, expect } from 'vitest';
import type { CategoryUpdateInput } from '@argos/types';
import {
  validateCategoryCreate, validateCategoryUpdate, isCodeTaken, EDITABLE_CATEGORY_FIELDS,
} from './categoryRules';

const valid = {
  code: 'client_strategy',
  displayName: 'Client Strategy',
  categoryType: 'module',
  systemArea: 'SEM',
  isSelectable: true,
  displayOrder: 20,
};

describe('validateCategoryCreate', () => {
  it('accepts a well-formed category', () => {
    expect(validateCategoryCreate(valid).code).toBe('client_strategy');
  });

  it('rejects a code that is not lower snake case', () => {
    expect(() => validateCategoryCreate({ ...valid, code: 'Client Strategy' })).toThrow(/code/);
  });

  it('rejects an empty display name', () => {
    expect(() => validateCategoryCreate({ ...valid, displayName: '  ' })).toThrow(/displayName/);
  });

  it('rejects a category type outside the enum', () => {
    expect(() => validateCategoryCreate({ ...valid, categoryType: 'billable' })).toThrow(/categoryType/);
  });

  it('accepts a null system area', () => {
    expect(validateCategoryCreate({ ...valid, systemArea: null }).systemArea).toBeNull();
  });

  it('rejects a negative display order', () => {
    expect(() => validateCategoryCreate({ ...valid, displayOrder: -1 })).toThrow(/displayOrder/);
  });

  it('rejects a non-boolean isSelectable', () => {
    expect(() => validateCategoryCreate({ ...valid, isSelectable: 'yes' })).toThrow(/isSelectable/);
  });

  it('rejects a string input instead of an object', () => {
    expect(() => validateCategoryCreate('not an object')).toThrow(/must be an object/);
  });

  it('rejects an array input instead of an object', () => {
    expect(() => validateCategoryCreate(['not', 'an', 'object'])).toThrow(/must be an object/);
  });
});

describe('validateCategoryUpdate', () => {
  it('accepts a single changed field', () => {
    expect(validateCategoryUpdate({ displayName: 'Renamed' })).toEqual({ displayName: 'Renamed' });
  });

  it('rejects an attempt to change the code', () => {
    expect(() => validateCategoryUpdate({ code: 'something_else' })).toThrow(/code/);
  });

  it('rejects an empty patch, which would write an audit event for no change', () => {
    expect(() => validateCategoryUpdate({})).toThrow(/no fields/);
  });

  it('rejects an unknown field rather than silently dropping it', () => {
    expect(() => validateCategoryUpdate({ colour: 'red' })).toThrow(/colour/);
  });

  it('allows retiring a category by clearing isSelectable', () => {
    expect(validateCategoryUpdate({ isSelectable: false })).toEqual({ isSelectable: false });
  });

  it('rejects categoryType outside the enum in an update', () => {
    expect(() => validateCategoryUpdate({ categoryType: 'billable' })).toThrow(/categoryType/);
  });

  it('rejects negative displayOrder in an update', () => {
    expect(() => validateCategoryUpdate({ displayOrder: -1 })).toThrow(/displayOrder/);
  });

  it('rejects non-integer displayOrder in an update', () => {
    expect(() => validateCategoryUpdate({ displayOrder: 3.14 })).toThrow(/displayOrder/);
  });

  it('rejects non-boolean isSelectable in an update', () => {
    expect(() => validateCategoryUpdate({ isSelectable: 'no' })).toThrow(/isSelectable/);
  });

  it('rejects systemArea with a non-string, non-null value in an update', () => {
    expect(() => validateCategoryUpdate({ systemArea: 123 })).toThrow(/systemArea/);
  });

  it('rejects displayName exceeding length limit in an update', () => {
    expect(() => validateCategoryUpdate({ displayName: 'x'.repeat(129) })).toThrow(/exceeds 128/);
  });

  it('rejects a string input instead of an object in an update', () => {
    expect(() => validateCategoryUpdate('not an object')).toThrow(/must be an object/);
  });

  it('rejects an array input instead of an object in an update', () => {
    expect(() => validateCategoryUpdate(['not', 'an', 'object'])).toThrow(/must be an object/);
  });
});

describe('EDITABLE_CATEGORY_FIELDS', () => {
  it('covers every key of CategoryUpdateInput', () => {
    const everyKey: Record<keyof CategoryUpdateInput, true> = {
      displayName: true,
      categoryType: true,
      systemArea: true,
      isSelectable: true,
      displayOrder: true,
    };
    expect(new Set(EDITABLE_CATEGORY_FIELDS)).toEqual(new Set(Object.keys(everyKey)));
  });
});

describe('isCodeTaken', () => {
  it('is true for an existing code', () => {
    expect(isCodeTaken('paid_leave', [{ code: 'paid_leave' }])).toBe(true);
  });

  it('is false for a free code', () => {
    expect(isCodeTaken('new_code', [{ code: 'paid_leave' }])).toBe(false);
  });
});
