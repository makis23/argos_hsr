// apps/server/src/modules/checks/checks/empty-product-grouping/services/match.ts
//
// Does a product satisfy a listing group's conditions? This is Argos' reimplementation of
// Google's product matching: shopping_product carries no listing group field, so the check
// evaluates each node's dimension path itself. Pre-launch validation test 1 checks it.
import type { EpgCompiledCondition, EpgCondition, EpgDimensionKind, EpgProduct } from '@argos/types';

const ENUM_KINDS = new Set<EpgDimensionKind>(['channel', 'channel_exclusivity', 'condition']);

/** Text values compare trimmed and lowercased; enum names and category ids compare as-is. */
export function normalize(kind: EpgDimensionKind, value: string): string {
  return ENUM_KINDS.has(kind) || kind === 'category' ? value.trim() : value.trim().toLowerCase();
}

/** The product's value for one dimension, or null when the product doesn't carry it. */
export function productValue(product: EpgProduct, kind: EpgDimensionKind, level: number | null): string | null {
  switch (kind) {
    case 'brand':
      return product.brand;
    case 'item_id':
      return product.itemId;
    case 'product_type':
      return level ? product.productTypes[level - 1] ?? null : null;
    case 'custom_attribute':
      return level !== null ? product.customAttributes[level] ?? null : null;
    case 'category':
      return level ? product.categoryIds[level - 1] ?? null : null;
    case 'channel':
      return product.channel;
    case 'channel_exclusivity':
      return product.channelExclusivity;
    case 'condition':
      // Merchant Center only requires condition for used or refurbished items; a blank condition
      // is new, and shopping_product returns it blank.
      return product.condition ?? 'NEW';
  }
}

const norm = (kind: EpgDimensionKind, v: string | null): string | null =>
  v === null || v.trim() === '' ? null : normalize(kind, v);

/** A copy of the product with every dimension normalized once, for repeated matching. */
export function normalizeProduct(p: EpgProduct): EpgProduct {
  return {
    ...p,
    itemId: norm('item_id', p.itemId) ?? '',
    brand: norm('brand', p.brand),
    productTypes: p.productTypes.map((v) => norm('product_type', v)),
    customAttributes: p.customAttributes.map((v) => norm('custom_attribute', v)),
    categoryIds: p.categoryIds.map((v) => norm('category', v)),
    channel: norm('channel', p.channel),
    channelExclusivity: norm('channel_exclusivity', p.channelExclusivity),
    condition: norm('condition', p.condition ?? 'NEW'),
  };
}

export function compile(conditions: EpgCondition[]): EpgCompiledCondition[] {
  return conditions.map((c) => ({ kind: c.kind, level: c.level, op: c.op, values: new Set(c.values) }));
}

/** matches() for a product from normalizeProduct() and conditions from compile(). */
export function matchesNormalized(product: EpgProduct, conditions: EpgCompiledCondition[]): boolean {
  for (const c of conditions) {
    const value = productValue(product, c.kind, c.level);
    const listed = value !== null && value !== '' && c.values.has(value);
    if (c.op === 'eq' ? !listed : listed) return false;
  }
  return true;
}

/** Every condition must hold. A missing value never equals anything and is never "listed". */
export function matches(product: EpgProduct, conditions: EpgCondition[]): boolean {
  return matchesNormalized(normalizeProduct(product), compile(conditions));
}
