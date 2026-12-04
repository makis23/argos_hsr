// apps/server/src/modules/time/services/categoryRules.ts
import type { CategoryCreateInput, CategoryUpdateInput, TimeCategory, TimeCategoryType } from '@argos/types';
import { ValidationError } from './writeErrors';

const CATEGORY_TYPES: readonly TimeCategoryType[] = ['module', 'leave', 'legacy'];
const CODE_PATTERN = /^[a-z][a-z0-9_]*$/;

/**
 * Fields an admin may change after creation.
 *
 * `code` is deliberately absent. time_import_rule maps Harvest project/task
 * pairs to categories by code and the reconciliation figures are keyed on it,
 * so changing one silently invalidates the migration audit trail (spec §6a.1).
 *
 * Built from a `Record<keyof CategoryUpdateInput, true>` rather than a bare
 * array satisfying `readonly (keyof CategoryUpdateInput)[]`: `satisfies` on an
 * array only checks that every listed key is a valid key of the type, not
 * that every key of the type is listed, so adding a field to
 * `CategoryUpdateInput` and its `COLUMN_FOR` map (categoryUpdateClause.ts)
 * while forgetting to add it here would silently reject it at runtime with
 * "is not an editable field" instead of failing to compile. The `Record` form
 * requires every key, so a forgotten field is a compile error here too.
 */
const EDITABLE_CATEGORY_FIELD_SET: Record<keyof CategoryUpdateInput, true> = {
  displayName: true,
  categoryType: true,
  systemArea: true,
  isSelectable: true,
  displayOrder: true,
};
export const EDITABLE_CATEGORY_FIELDS = Object.keys(
  EDITABLE_CATEGORY_FIELD_SET,
) as (keyof CategoryUpdateInput)[];

function asRecord(input: unknown, what: string): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new ValidationError(`${what} must be an object`);
  }
  return input as Record<string, unknown>;
}

function requireText(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ValidationError(`${field} must be a non-empty string`);
  }
  if (value.length > max) throw new ValidationError(`${field} exceeds ${max} characters`);
  return value.trim();
}

function requireOrder(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new ValidationError('displayOrder must be a non-negative integer');
  }
  return value;
}

function requireType(value: unknown): TimeCategoryType {
  if (typeof value !== 'string' || !CATEGORY_TYPES.includes(value as TimeCategoryType)) {
    throw new ValidationError(`categoryType must be one of ${CATEGORY_TYPES.join(', ')}`);
  }
  return value as TimeCategoryType;
}

function optionalArea(value: unknown): string | null {
  if (value === null) return null;
  return requireText(value, 'systemArea', 64);
}

function requireBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') {
    throw new ValidationError(`${field} must be a boolean`);
  }
  return value;
}

export function validateCategoryCreate(input: unknown): CategoryCreateInput {
  const raw = asRecord(input, 'category');
  const code = requireText(raw.code, 'code', 64);
  if (!CODE_PATTERN.test(code)) {
    throw new ValidationError('code must be lower snake case, starting with a letter');
  }
  return {
    code,
    displayName: requireText(raw.displayName, 'displayName', 128),
    categoryType: requireType(raw.categoryType),
    systemArea: optionalArea(raw.systemArea),
    isSelectable: requireBoolean(raw.isSelectable, 'isSelectable'),
    displayOrder: requireOrder(raw.displayOrder),
  };
}

export function validateCategoryUpdate(input: unknown): CategoryUpdateInput {
  const raw = asRecord(input, 'patch');

  if ('code' in raw) {
    throw new ValidationError('code cannot be changed: import rules and reconciliation figures are keyed on it');
  }
  for (const key of Object.keys(raw)) {
    if (!(EDITABLE_CATEGORY_FIELDS as readonly string[]).includes(key)) {
      throw new ValidationError(`${key} is not an editable field`);
    }
  }

  const patch: CategoryUpdateInput = {};
  if ('displayName' in raw) patch.displayName = requireText(raw.displayName, 'displayName', 128);
  if ('categoryType' in raw) patch.categoryType = requireType(raw.categoryType);
  if ('systemArea' in raw) patch.systemArea = optionalArea(raw.systemArea);
  if ('displayOrder' in raw) patch.displayOrder = requireOrder(raw.displayOrder);
  if ('isSelectable' in raw) patch.isSelectable = requireBoolean(raw.isSelectable, 'isSelectable');

  if (Object.keys(patch).length === 0) {
    throw new ValidationError('no fields to update');
  }
  return patch;
}

export function isCodeTaken(code: string, existing: readonly Pick<TimeCategory, 'code'>[]): boolean {
  return existing.some((c) => c.code === code);
}
