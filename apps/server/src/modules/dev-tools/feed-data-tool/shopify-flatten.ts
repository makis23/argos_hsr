// apps/server/src/modules/dev-tools/feed-data-tool/shopify-flatten.ts
//


import { extractGidNumber, wants, DEFAULT_PARENT_FIELD_DESCRIPTORS, EXTRA_PARENT_FIELD_DESCRIPTORS } from './shopify-graphql';
import type { ShopifyPullOptions, AssembledProduct, FlatVariantRow, ColumnProjectionInput } from '@argos/types';


/** Column-safe key: lowercase, non-alphanumerics collapsed to underscores. */
export function sanitizeColumnKey(raw: string): string {
  return String(raw)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function metafieldColumnName(prefix: string, namespace: string, key: string): string {
  return `${prefix}_${sanitizeColumnKey(namespace)}_${sanitizeColumnKey(key)}`;
}

function toJsonBlob(value: any): string | null {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value) && value.length === 0) return null;
  return JSON.stringify(value);
}

// ─── Product-level projection (shared by every variant of the product) ───────

function projectParentFields(product: AssembledProduct, opts: ShopifyPullOptions): Record<string, any> {
  const out: Record<string, any> = {};

  out.id = extractGidNumber(product.id);
  out.title = product.title ?? null;
  out.handle = product.handle ?? null;
  out.body_html = product.descriptionHtml ?? null;
  out.vendor = product.vendor ?? null;
  out.product_type = product.productType ?? null;
  out.tags = Array.isArray(product.tags) ? product.tags.join(', ') : (product.tags ?? null);
  out.status = product.status ? String(product.status).toLowerCase() : null;
  out.created_at = product.createdAt ?? null;
  out.updated_at = product.updatedAt ?? null;
  out.published_at = product.publishedAt ?? null;
  out.product_url = product.onlineStoreUrl ?? null;

  // Featured image
  out.image_id = product.featuredImage ? extractGidNumber(product.featuredImage.id) : null;
  out.image_src = product.featuredImage?.url ?? null;
  out.image_alt = product.featuredImage?.altText ?? null;

  // Every image except the featured one, comma joined — the shape GMC's
  // additional_image_link expects.
  const allImages: string[] = (product.images ?? [])
    .map((i: any) => i?.url)
    .filter((u: unknown): u is string => typeof u === 'string');
  const additional = allImages.filter(u => u !== out.image_src);
  out.additional_image_links = additional.length > 0 ? additional.join(',') : null;
  out.image_count = allImages.length;

  // Option definitions (names only — values live on the variant).
  const options = (product.options ?? [])
    .slice()
    .sort((a: any, b: any) => (a?.position ?? 0) - (b?.position ?? 0));
  out.option1_name = options[0]?.name ?? null;
  out.option2_name = options[1]?.name ?? null;
  out.option3_name = options[2]?.name ?? null;

  // Opt-in extras
  for (const key of opts.extraParentFields) {
    switch (key) {
      case 'template_suffix':          out.template_suffix = product.templateSuffix ?? null; break;
      case 'description':              out.description = product.description ?? null; break;
      case 'total_inventory':          out.total_inventory = product.totalInventory ?? null; break;
      case 'tracks_inventory':         out.tracks_inventory = product.tracksInventory ?? null; break;
      case 'is_gift_card':             out.is_gift_card = product.isGiftCard ?? null; break;
      case 'requires_selling_plan':    out.requires_selling_plan = product.requiresSellingPlan ?? null; break;
      case 'has_only_default_variant': out.has_only_default_variant = product.hasOnlyDefaultVariant ?? null; break;
      case 'legacy_resource_id':       out.legacy_resource_id = product.legacyResourceId ?? null; break;
      case 'combined_listing_role':    out.combined_listing_role = product.combinedListingRole ?? null; break;
      case 'gift_card_template_suffix':out.gift_card_template_suffix = product.giftCardTemplateSuffix ?? null; break;
      case 'seo':
        out.seo_title = product.seo?.title ?? null;
        out.seo_description = product.seo?.description ?? null;
        break;
      case 'category':
        out.category_id = product.category ? extractGidNumber(product.category.id) : null;
        out.category_name = product.category?.fullName ?? null;
        break;
      default: break;
    }
  }

  // ── collections ────────────────────────────────────────────────────────────
  // Membership, not a standalone collection row set. This is the whole reason
  // anyone pulls collections into a feed (category mapping).
  if (wants(opts, 'collections')) {
    const colls = product.collections ?? [];
    out.collection_ids = colls.map((c: any) => extractGidNumber(c.id)).filter(Boolean).join(',') || null;
    out.collection_handles = colls.map((c: any) => c.handle).filter(Boolean).join(',') || null;
    out.collection_titles = colls.map((c: any) => c.title).filter(Boolean).join(',') || null;

    if (wants(opts, 'collections_meta')) {
      if (opts.metafieldsSplitColumns) {
        // Last collection wins on a namespace/key collision — deterministic
        // because bulk output preserves collection order.
        for (const c of colls) {
          for (const mf of c.metafields ?? []) {
            out[metafieldColumnName('collection_metafield', mf.namespace, mf.key)] = mf.value ?? null;
          }
        }
      } else {
        const blob = colls
          .filter((c: any) => (c.metafields ?? []).length > 0)
          .map((c: any) => ({
            collection_id: extractGidNumber(c.id),
            handle: c.handle,
            metafields: (c.metafields ?? []).map((m: any) => ({
              namespace: m.namespace, key: m.key, value: m.value, type: m.type,
            })),
          }));
        out.collection_metafields = toJsonBlob(blob);
      }
    }
  }

  // ── product metafields ─────────────────────────────────────────────────────
  if (wants(opts, 'meta')) {
    const mfs = product.metafields ?? [];
    if (opts.metafieldsSplitColumns) {
      for (const mf of mfs) {
        out[metafieldColumnName('metafield', mf.namespace, mf.key)] = mf.value ?? null;
      }
    } else {
      out.metafields = toJsonBlob(
        mfs.map((m: any) => ({ namespace: m.namespace, key: m.key, value: m.value, type: m.type }))
      );
    }
  }

  return out;
}

// ─── Variant-level projection ────────────────────────────────────────────────

function projectVariant(
  variant: any,
  product: AssembledProduct,
  opts: ShopifyPullOptions,
  taxRates: Record<string, number | null>
): Record<string, any> {
  const out: Record<string, any> = {};

  const variantId = extractGidNumber(variant.id);
  const productId = extractGidNumber(product.id);

  out.variant_id = variantId;
  out.variant_title = variant.title ?? null;
  out.sku = variant.sku ?? null;
  out.barcode = variant.barcode ?? null;
  out.price = variant.price ?? null;
  out.compare_at_price = variant.compareAtPrice ?? null;
  out.inventory_quantity = variant.inventoryQuantity ?? null;
  out.available_for_sale = variant.availableForSale ?? null;
  out.variant_position = variant.position ?? null;
  out.taxable = variant.taxable ?? null;
  out.variant_created_at = variant.createdAt ?? null;
  out.variant_updated_at = variant.updatedAt ?? null;

  out.variant_image_src = variant.image?.url ?? null;
  out.variant_image_alt = variant.image?.altText ?? null;

  // Deep link with the variant preselected — required for a correct GMC `link`.
  out.variant_url = product.onlineStoreUrl && variantId
    ? `${product.onlineStoreUrl}?variant=${variantId}`
    : null;

  // The grouping key every channel needs.
  out.item_group_id = productId;

  // Weight always travels with the variant (measurement moved onto inventoryItem
  // in recent API versions).
  out.weight = variant.inventoryItem?.measurement?.weight?.value ?? null;
  out.weight_unit = variant.inventoryItem?.measurement?.weight?.unit
    ? String(variant.inventoryItem.measurement.weight.unit).toLowerCase()
    : null;

  // ── variant option values ──────────────────────────────────────────────────
  const selected: Array<{ name: string; value: string }> = variant.selectedOptions ?? [];
  if (opts.variantNamesSplitColumns) {
    // One column per option NAME, e.g. `Color` → `color`, `Size` → `size`.
    for (const so of selected) {
      if (!so?.name) continue;
      out[sanitizeColumnKey(so.name)] = so.value ?? null;
    }
  } else {
    out.variant_names = toJsonBlob(selected.map(s => ({ name: s.name, value: s.value })));
  }
  // Positional columns are always present so mappings stay stable even when a
  // product uses different option names to its siblings.
  out.option1_value = selected[0]?.value ?? null;
  out.option2_value = selected[1]?.value ?? null;
  out.option3_value = selected[2]?.value ?? null;

  // ── inventory_item ─────────────────────────────────────────────────────────
  const inv = variant.inventoryItem;
  out.inventory_item_id = inv ? extractGidNumber(inv.id) : null;

  if (wants(opts, 'inventory_item') && inv) {
    out.inventory_item_sku = inv.sku ?? null;
    out.cost = inv.unitCost?.amount ?? null;
    out.cost_currency = inv.unitCost?.currencyCode ?? null;
    out.country_code_of_origin = inv.countryCodeOfOrigin ?? null;
    out.province_code_of_origin = inv.provinceCodeOfOrigin ?? null;
    out.harmonized_system_code = inv.harmonizedSystemCode ?? null;
    out.tracked = inv.tracked ?? null;
    out.requires_shipping = inv.requiresShipping ?? null;
    out.inventory_item_created_at = inv.createdAt ?? null;
    out.inventory_item_updated_at = inv.updatedAt ?? null;
  }

  // ── inventory_level ────────────────────────────────────────────────────────
  if (wants(opts, 'inventory_level')) {
    const levels = (inv?.inventoryLevels ?? []).map((lvl: any) => {
      const availableEntry = (lvl.quantities ?? []).find((q: any) => q.name === 'available');
      return {
        location_id: extractGidNumber(lvl.location?.id),
        location_name: lvl.location?.name ?? null,
        available: availableEntry?.quantity ?? null,
        updated_at: lvl.updatedAt ?? null,
      };
    });

    if (opts.inventoryLevelExplode) {
      // One column per location, named from the location so mappings are
      // readable: `inventory_warehouse_a`.
      let total = 0;
      for (const lvl of levels) {
        const suffix = lvl.location_name
          ? sanitizeColumnKey(lvl.location_name)
          : String(lvl.location_id ?? 'unknown');
        out[`inventory_${suffix}`] = lvl.available;
        if (typeof lvl.available === 'number') total += lvl.available;
      }
      out.inventory_total_available = total;
    } else {
      out.inventory_levels = toJsonBlob(levels);
      out.inventory_total_available = levels.reduce(
        (sum: number, l: any) => sum + (typeof l.available === 'number' ? l.available : 0),
        0
      );
    }
  }

  // ── variant metafields ─────────────────────────────────────────────────────
  if (wants(opts, 'meta')) {
    const mfs = variant.metafields ?? [];
    if (opts.metafieldsSplitColumns) {
      for (const mf of mfs) {
        out[metafieldColumnName('variant_metafield', mf.namespace, mf.key)] = mf.value ?? null;
      }
    } else {
      out.variant_metafields = toJsonBlob(
        mfs.map((m: any) => ({ namespace: m.namespace, key: m.key, value: m.value, type: m.type }))
      );
    }
  }

  // ── presentment prices ─────────────────────────────────────────────────────
  if (opts.includePresentmentPrices) {
    for (const pp of variant.presentmentPrices ?? []) {
      const cur = pp?.price?.currencyCode;
      if (!cur) continue;
      out[`presentment_price_${sanitizeColumnKey(cur)}`] = pp.price?.amount ?? null;
      out[`presentment_compare_at_price_${sanitizeColumnKey(cur)}`] = pp.compareAtPrice?.amount ?? null;
    }
  }

  // ── tax rates ──────────────────────────────────────────────────────────────
  for (const [code, rate] of Object.entries(taxRates)) {
    out[`tax_${sanitizeColumnKey(code)}`] = variant.taxable === false ? 0 : rate;
  }

  // ── GMC transition ID ──────────────────────────────────────────────────────
  // Matches the item ID Shopify's own Google channel emits, so switching a
  // merchant onto this feed does not orphan their existing GMC history.
  if (opts.useGmcTransitionId && productId && variantId) {
    out.gmc_transition_id =
      `shopify_${opts.gmcTransitionCountry}_${productId}_${variantId}`;
  }

  return out;
}

/**
 * One assembled product → one row per variant.
 *
 * Products with no variants still emit a single row so the product is not
 * silently dropped from the feed.
 */
export function flattenProductToVariantRows(
  product: AssembledProduct,
  opts: ShopifyPullOptions,
  taxRates: Record<string, number | null> = {}
): FlatVariantRow[] {
  const parent = projectParentFields(product, opts);
  const productId = extractGidNumber(product.id);
  const variants = product.variants ?? [];

  if (variants.length === 0) {
    return [{
      externalRowKey: `shopify_${productId}`,
      payload: { ...parent, variant_id: null, item_group_id: productId, _source: 'shopify' },
    }];
  }

  return variants.map((variant: any) => {
    const variantId = extractGidNumber(variant.id);
    return {
      externalRowKey: `shopify_${productId}_${variantId}`,
      payload: {
        ...parent,
        ...projectVariant(variant, product, opts, taxRates),
        _source: 'shopify',
      },
    };
  });
}

// ─── Static column projection (schema discovery) ─────────────────────────────
// Derives the column list from the CONFIG plus the shop summary, instead of
// sampling one product and hoping it is representative. This is what fixes the
// "field selection is not accurate" problem: the panel and the pipeline now
// read from the same function.


export function projectShopifyColumns(input: ColumnProjectionInput): string[] {
  const { opts } = input;
  const cols = new Set<string>();

  for (const d of Object.values(DEFAULT_PARENT_FIELD_DESCRIPTORS)) {
    d.columns.forEach(c => cols.add(c));
  }
  for (const key of opts.extraParentFields) {
    EXTRA_PARENT_FIELD_DESCRIPTORS[key]?.columns.forEach(c => cols.add(c));
  }

  [
    'variant_id', 'variant_title', 'sku', 'barcode', 'price', 'compare_at_price',
    'inventory_quantity', 'available_for_sale', 'variant_position', 'taxable',
    'variant_created_at', 'variant_updated_at', 'variant_image_src', 'variant_image_alt',
    'variant_url', 'item_group_id', 'weight', 'weight_unit',
    'option1_value', 'option2_value', 'option3_value',
    'inventory_item_id', '_source',
  ].forEach(c => cols.add(c));

  if (opts.variantNamesSplitColumns) {
    input.optionNames.forEach(n => cols.add(sanitizeColumnKey(n)));
  } else {
    cols.add('variant_names');
  }

  if (wants(opts, 'collections')) {
    ['collection_ids', 'collection_handles', 'collection_titles'].forEach(c => cols.add(c));
    if (wants(opts, 'collections_meta')) {
      if (opts.metafieldsSplitColumns) {
        input.metafieldDefinitions
          .filter(d => d.ownerType === 'COLLECTION')
          .forEach(d => cols.add(metafieldColumnName('collection_metafield', d.namespace, d.key)));
      } else {
        cols.add('collection_metafields');
      }
    }
  }

  if (wants(opts, 'inventory_item')) {
    [
      'inventory_item_sku', 'cost', 'cost_currency', 'country_code_of_origin',
      'province_code_of_origin', 'harmonized_system_code', 'tracked',
      'requires_shipping', 'inventory_item_created_at', 'inventory_item_updated_at',
    ].forEach(c => cols.add(c));
  }

  if (wants(opts, 'inventory_level')) {
    cols.add('inventory_total_available');
    if (opts.inventoryLevelExplode) {
      input.locations.forEach(l => cols.add(`inventory_${sanitizeColumnKey(l.name || l.id)}`));
    } else {
      cols.add('inventory_levels');
    }
  }

  if (wants(opts, 'meta')) {
    if (opts.metafieldsSplitColumns) {
      for (const d of input.metafieldDefinitions) {
        if (d.ownerType === 'PRODUCT') {
          cols.add(metafieldColumnName('metafield', d.namespace, d.key));
        } else if (d.ownerType === 'PRODUCTVARIANT') {
          cols.add(metafieldColumnName('variant_metafield', d.namespace, d.key));
        }
      }
    } else {
      cols.add('metafields');
      cols.add('variant_metafields');
    }
  }

  if (opts.includePresentmentPrices) {
    for (const cur of input.presentmentCurrencies) {
      cols.add(`presentment_price_${sanitizeColumnKey(cur)}`);
      cols.add(`presentment_compare_at_price_${sanitizeColumnKey(cur)}`);
    }
  }

  for (const code of opts.taxRates) {
    cols.add(`tax_${sanitizeColumnKey(code)}`);
  }

  if (opts.useGmcTransitionId) cols.add('gmc_transition_id');

  return Array.from(cols).sort();
}