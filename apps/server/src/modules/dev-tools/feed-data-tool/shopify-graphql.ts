// apps/server/src/modules/dev-tools/feed-data-tool/shopify-graphql.ts
//

import axios, { AxiosError } from 'axios';
import type { Readable } from 'stream';
import type { ShopifyDataType, ShopifyProductFilter, ShopifyPullOptions, ShopifyCapabilities, ShopifyMissingScope, ShopifyGraphQLClientOpts, ShopifyRequestOptions, ShopifyRequestResult, ShopifyMetafieldDefinition, ShopifyShopSummary } from '@argos/types';

const SHOPIFY_API_VERSION = '2025-01';
const COST_LOW_WATER_MARK = 250;
const MAX_BACKOFF_MS = 10_000;
const MAX_RETRIES = 5;
// A rotation writes the new token to the DB within a second or two of the old
// one dying, so re-reading twice with a short gap covers the handover. More
// than that is waiting on the 30-minute refresh cron, which is the caller's
// problem to classify, not this loop's to sit through.
const MAX_TOKEN_REFRESHES = 2;
const TOKEN_REFRESH_BACKOFF_MS = [2_000, 10_000];

// ─── Data types (Feedonomics naming, exactly) ────────────────────────────────

export const SHOPIFY_DATA_TYPES: ShopifyDataType[] = [
  'products',
  'collections',
  'collections_meta',
  'inventory_item',
  'inventory_level',
  'meta',
];


/**
 * Normalizes whatever is stored in source_config into a complete options object.
 * Every consumer (adapter, schema discovery, preview) MUST go through this so
 * defaults can never drift between them.
 */
export function resolveShopifyPullOptions(config: any): ShopifyPullOptions {
  const raw: string[] = Array.isArray(config?.dataTypes) ? config.dataTypes : [];

  
  // Back-compat: pre-parity configs used plural names and 'metafields'.
  const LEGACY_ALIASES: Record<string, ShopifyDataType> = {
    inventory_items: 'inventory_item',
    inventory_levels: 'inventory_level',
    metafields: 'meta',
  };
 
  const dataTypes = Array.from(
    new Set(
      raw
        .map(t => (LEGACY_ALIASES[t] ?? t) as ShopifyDataType)
        .filter(t => SHOPIFY_DATA_TYPES.includes(t))
    )
  );
 
  // 'products' is the base row set — it is never optional.
  if (!dataTypes.includes('products')) dataTypes.unshift('products');
 
  const normalizedDataTypes = dataTypes.includes('collections')
    ? dataTypes
    : dataTypes.filter(t => t !== 'collections_meta');
 
  const wantsMetafields =
    normalizedDataTypes.includes('meta') || normalizedDataTypes.includes('collections_meta');
  const wantsInventoryLevel = normalizedDataTypes.includes('inventory_level');
 
  return {
    dataTypes: normalizedDataTypes,
    extraParentFields: (Array.isArray(config?.extraParentFields) ? config.extraParentFields : [])
      .filter((f: unknown): f is string => typeof f === 'string' && f in EXTRA_PARENT_FIELD_DESCRIPTORS),
    productFilters: (Array.isArray(config?.productFilters) ? config.productFilters : [])
      .filter((f: any) => f && typeof f.filter === 'string' && String(f.value ?? '').length > 0)
      .map((f: any) => ({ filter: String(f.filter), value: String(f.value) })),
    metafieldsSplitColumns: config?.metafieldsSplitColumns === true && wantsMetafields,
    variantNamesSplitColumns: config?.variantNamesSplitColumns === true,
    inventoryLevelExplode: config?.inventoryLevelExplode === true && wantsInventoryLevel,
    includePresentmentPrices: config?.includePresentmentPrices === true,
    useGmcTransitionId: config?.useGmcTransitionId === true,
    gmcTransitionCountry: String(config?.gmcTransitionCountry || 'US').toUpperCase(),
    taxRates: (Array.isArray(config?.taxRates) ? config.taxRates : [])
      .map((c: unknown) => String(c).trim().toUpperCase())
      .filter((c: string) => c.length > 0),
  };

}

export function wants(opts: ShopifyPullOptions, type: ShopifyDataType): boolean {
  return opts.dataTypes.includes(type);
}

export const SHOPIFY_DATA_TYPE_SCOPES: Record<ShopifyDataType, string[]> = {
  products: ['read_products'],
  meta: ['read_products'],
  collections: ['read_products'],
  collections_meta: ['read_products'],
  inventory_item: ['read_inventory'],
  inventory_level: ['read_inventory', 'read_locations'],
};



export function hasGrantedScope(granted: string[] | null, scope: string): boolean {
  if (granted === null) return true;
  return granted.includes(scope) || granted.includes(scope.replace(/^read_/, 'write_'));
}

export async function fetchAccessScopes(client: ShopifyGraphQLClient): Promise<string[] | null> {
  try {
    const { data } = await client.request(
      `query { currentAppInstallation { accessScopes { handle } } }`,
      { tolerateAccessDenied: true }
    );
    const scopes = data?.currentAppInstallation?.accessScopes;
    if (!Array.isArray(scopes)) return null;
    const handles = scopes
      .map((s: any) => String(s?.handle ?? '').trim())
      .filter((h: string) => h.length > 0);
    return handles.length > 0 ? handles : null;
  } catch {
    return null;
  }
}

export async function fetchShopifyCapabilities(
  client: ShopifyGraphQLClient
): Promise<ShopifyCapabilities> {
  const grantedScopes = await fetchAccessScopes(client);
  return {
    grantedScopes,
    canReadProducts: hasGrantedScope(grantedScopes, 'read_products'),
    canReadInventory: hasGrantedScope(grantedScopes, 'read_inventory'),
    canReadLocations: hasGrantedScope(grantedScopes, 'read_locations'),
  };
}

export function missingScopesForDataTypes(
  dataTypes: ShopifyDataType[],
  granted: string[] | null
): ShopifyMissingScope[] {
  if (granted === null) return [];
  const out: ShopifyMissingScope[] = [];
  for (const dataType of dataTypes) {
    const missingScopes = (SHOPIFY_DATA_TYPE_SCOPES[dataType] ?? []).filter(
      scope => !hasGrantedScope(granted, scope)
    );
    if (missingScopes.length > 0) out.push({ dataType, missingScopes });
  }
  return out;
}

export function evaluateDataTypeScopes(
  granted: string[] | null
): Record<ShopifyDataType, { allowed: boolean; missingScopes: string[] }> {
  const out = {} as Record<ShopifyDataType, { allowed: boolean; missingScopes: string[] }>;
  for (const dataType of SHOPIFY_DATA_TYPES) {
    const missingScopes =
      granted === null
        ? []
        : (SHOPIFY_DATA_TYPE_SCOPES[dataType] ?? []).filter(
            scope => !hasGrantedScope(granted, scope)
          );
    out[dataType] = { allowed: missingScopes.length === 0, missingScopes };
  }
  return out;
}

export function describeMissingScopes(missing: ShopifyMissingScope[]): string {
  if (missing.length === 0) return '';
  const scopes = Array.from(new Set(missing.flatMap(m => m.missingScopes))).sort();
  const types = missing.map(m => m.dataType).join(', ');
  const scopeWord = scopes.length > 1 ? 'scopes' : 'scope';
  const typeWord = missing.length > 1 ? 'data types' : 'data type';
  return (
    `The Shopify access token for this shop is missing the ${scopes.join(' and ')} ${scopeWord}, ` +
    `required by the selected ${typeWord}: ${types}. ` +
    `Grant ${scopes.join(', ')} on the Shopify app and reinstall it, or turn off ${types} on this import.`
  );
}

export const SHOPIFY_DENIED_FIELD_SCOPES: Record<string, string> = {
  locations: 'read_locations',
  location: 'read_locations',
  inventoryItem: 'read_inventory',
  inventoryItems: 'read_inventory',
  inventoryLevel: 'read_inventory',
  inventoryLevels: 'read_inventory',
  inventoryQuantity: 'read_inventory',
  quantities: 'read_inventory',
  products: 'read_products',
  product: 'read_products',
  productsCount: 'read_products',
  variants: 'read_products',
  collections: 'read_products',
  metafields: 'read_products',
  metafieldDefinitions: 'read_products',
  publications: 'read_publications',
  markets: 'read_markets',
};

export function scopeForDeniedField(field: string): string | null {
  return SHOPIFY_DENIED_FIELD_SCOPES[field] ?? null;
}

// ─── GID helpers ─────────────────────────────────────────────────────────────

export function extractGidNumber(gid: string | null | undefined): string | null {
  if (!gid) return null;
  const m = String(gid).match(/\/(\d+)(?:\?|$)/);
  return m ? m[1]! : String(gid);
}

/** `gid://shopify/ProductVariant/123` → `ProductVariant` */
export function extractGidType(gid: string | null | undefined): string | null {
  if (!gid) return null;
  const m = String(gid).match(/^gid:\/\/shopify\/([A-Za-z]+)\//);
  return m ? m[1]! : null;
}

// ─── Parent (product) field descriptors ──────────────────────────────────────
// Feedonomics pulls a fixed default set and exposes everything else through
// `extra_parent_fields`. We mirror that split exactly: DEFAULT is always in the
// query, EXTRA is opt-in per import.

interface ParentFieldDescriptor {
  /** GraphQL selection injected into the bulk query. */
  fragment: string;
  /** Column names this field contributes to the flat row (for schema discovery). */
  columns: string[];
  label: string;
}

export const DEFAULT_PARENT_FIELD_DESCRIPTORS: Record<string, ParentFieldDescriptor> = {
  id:            { fragment: 'id',              columns: ['id'],                       label: 'Product ID' },
  title:         { fragment: 'title',           columns: ['title'],                    label: 'Title' },
  handle:        { fragment: 'handle',          columns: ['handle'],                   label: 'Handle' },
  body_html:     { fragment: 'descriptionHtml', columns: ['body_html'],                label: 'Body (HTML)' },
  vendor:        { fragment: 'vendor',          columns: ['vendor'],                   label: 'Vendor' },
  product_type:  { fragment: 'productType',     columns: ['product_type'],             label: 'Product type' },
  tags:          { fragment: 'tags',            columns: ['tags'],                     label: 'Tags' },
  status:        { fragment: 'status',          columns: ['status'],                   label: 'Status' },
  created_at:    { fragment: 'createdAt',       columns: ['created_at'],               label: 'Created at' },
  updated_at:    { fragment: 'updatedAt',       columns: ['updated_at'],               label: 'Updated at' },
  published_at:  { fragment: 'publishedAt',     columns: ['published_at'],             label: 'Published at' },
  product_url:   { fragment: 'onlineStoreUrl',  columns: ['product_url'],              label: 'Online store URL' },
  image: {
    fragment: 'featuredImage { id url altText }',
    columns: ['image_id', 'image_src', 'image_alt'],
    label: 'Featured image',
  },
  images: {
    fragment: 'images { edges { node { id url altText } } }',
    columns: ['additional_image_links', 'image_count'],
    label: 'All images',
  },
  options: {
    fragment: 'options { id name position values }',
    columns: ['option1_name', 'option2_name', 'option3_name'],
    label: 'Option definitions',
  },
};

export const EXTRA_PARENT_FIELD_DESCRIPTORS: Record<string, ParentFieldDescriptor> = {
  template_suffix:         { fragment: 'templateSuffix',        columns: ['template_suffix'],         label: 'Template suffix' },
  description:             { fragment: 'description',           columns: ['description'],             label: 'Body (plain text)' },
  total_inventory:         { fragment: 'totalInventory',        columns: ['total_inventory'],         label: 'Total inventory' },
  tracks_inventory:        { fragment: 'tracksInventory',       columns: ['tracks_inventory'],        label: 'Tracks inventory' },
  is_gift_card:            { fragment: 'isGiftCard',            columns: ['is_gift_card'],            label: 'Is gift card' },
  requires_selling_plan:   { fragment: 'requiresSellingPlan',   columns: ['requires_selling_plan'],   label: 'Requires selling plan' },
  has_only_default_variant:{ fragment: 'hasOnlyDefaultVariant', columns: ['has_only_default_variant'],label: 'Has only default variant' },
  legacy_resource_id:      { fragment: 'legacyResourceId',      columns: ['legacy_resource_id'],      label: 'Legacy resource ID' },
  seo:                     { fragment: 'seo { title description }', columns: ['seo_title', 'seo_description'], label: 'SEO title & description' },
  category:                { fragment: 'category { id fullName }',  columns: ['category_id', 'category_name'], label: 'Taxonomy category' },
  combined_listing_role:   { fragment: 'combinedListingRole',   columns: ['combined_listing_role'],   label: 'Combined listing role' },
  gift_card_template_suffix:{ fragment: 'giftCardTemplateSuffix', columns: ['gift_card_template_suffix'], label: 'Gift card template suffix' },
};

/** Everything the config panel can offer under "extra parent fields". */
export function listExtraParentFields(): Array<{ key: string; label: string }> {
  return Object.entries(EXTRA_PARENT_FIELD_DESCRIPTORS).map(([key, d]) => ({ key, label: d.label }));
}

// ─── Product search filters ──────────────────────────────────────────────────
// Feedonomics `product_filters` is [{filter, value}]. Shopify's products
// connection takes a search string, so we translate. Unknown filter keys are
// passed through verbatim — Feedonomics is permissive here too.

export const SUPPORTED_PRODUCT_FILTERS: Array<{ key: string; label: string; hint: string }> = [
  { key: 'published_status', label: 'Published status', hint: 'published | unpublished | any' },
  { key: 'status',           label: 'Status',           hint: 'active | archived | draft' },
  { key: 'vendor',           label: 'Vendor',           hint: 'Exact vendor name' },
  { key: 'product_type',     label: 'Product type',     hint: 'Exact product type' },
  { key: 'tag',              label: 'Has tag',          hint: 'Single tag' },
  { key: 'tag_not',          label: 'Does not have tag',hint: 'Single tag' },
  { key: 'gift_card',        label: 'Gift card',        hint: 'true | false' },
  { key: 'created_at',       label: 'Created at',       hint: '>2024-01-01 or <2024-01-01' },
  { key: 'updated_at',       label: 'Updated at',       hint: '>2024-01-01 or <2024-01-01' },
  { key: 'inventory_total',  label: 'Inventory total',  hint: '>0' },
  { key: 'sku',              label: 'SKU',              hint: 'Exact or prefix*' },
  { key: 'title',            label: 'Title',            hint: 'Exact or prefix*' },
];

function escapeSearchValue(value: string): string {
  const v = value.trim();
  // Comparison / wildcard / already-quoted values pass through untouched.
  if (/^[<>]=?/.test(v) || v.includes('*') || /^['"].*['"]$/.test(v)) return v;
  if (/[\s:()]/.test(v)) return `'${v.replace(/'/g, "\\'")}'`;
  return v;
}

export function buildProductSearchQuery(filters: ShopifyProductFilter[]): string | null {
  if (!filters || filters.length === 0) return null;
  const terms = filters
    .map(f => {
      const key = f.filter.trim();
      const value = escapeSearchValue(String(f.value));
      if (!key || !value) return null;
      return `${key}:${value}`;
    })
    .filter((t): t is string => t !== null);
  return terms.length > 0 ? terms.join(' AND ') : null;
}

// ─── Bulk query construction ─────────────────────────────────────────────────
// Bulk operations have no query-cost ceiling and no pagination arguments on
// nested connections, which is the only way to pull every variant, image and
// metafield without the 100/250-item truncation the old paginated query had.

const VARIANT_SELECTION = (
  opts: ShopifyPullOptions,
  capabilities?: ShopifyCapabilities
): string => {
  const canReadInventory = capabilities?.canReadInventory !== false;
  const canReadLocations = capabilities?.canReadLocations !== false;

  const parts: string[] = [
    'id',
    'legacyResourceId',
    'title',
    'sku',
    'barcode',
    'price',
    'compareAtPrice',
    'inventoryQuantity',
    'availableForSale',
    'position',
    'taxable',
    'createdAt',
    'updatedAt',
    'image { id url altText }',
    'selectedOptions { name value }',
  ];

  // inventoryItem is an inline object (not a connection), so it is cheap and we
  // always take the id + weight. The full field set is opt-in via inventory_item.
  //
  // The id + weight selection is deliberately NOT gated on read_inventory:
  // Shopify serves `inventoryItem.measurement.weight` under read_products alone,
  // and read_inventory governs levels and quantities instead. Gating it meant a
  // store granted only read_products dropped the whole inventoryItem block and
  // silently materialized every weight and weight_unit as null — a successful
  // run that quietly emptied the column.
  const invParts: string[] = ['id', 'measurement { weight { value unit } }'];
  if (canReadInventory) {
    if (wants(opts, 'inventory_item')) {
      invParts.push(
        'sku',
        'unitCost { amount currencyCode }',
        'countryCodeOfOrigin',
        'provinceCodeOfOrigin',
        'harmonizedSystemCode',
        'tracked',
        'requiresShipping',
        'createdAt',
        'updatedAt'
      );
    }
    if (wants(opts, 'inventory_level') && canReadLocations) {
      invParts.push(
        'inventoryLevels { edges { node { id location { id name } quantities(names: ["available"]) { name quantity } updatedAt } } }'
      );
    }
  }
  parts.push(`inventoryItem { ${invParts.join('\n')} }`);

  if (wants(opts, 'meta')) {
    parts.push('metafields { edges { node { id namespace key value type } } }');
  }
  if (opts.includePresentmentPrices) {
    parts.push(
      'presentmentPrices { edges { node { price { amount currencyCode } compareAtPrice { amount currencyCode } } } }'
    );
  }

  return parts.join('\n');
};

export function buildBulkProductQuery(
  opts: ShopifyPullOptions,
  capabilities?: ShopifyCapabilities
): string {
  const fragments = new Set<string>();

  for (const d of Object.values(DEFAULT_PARENT_FIELD_DESCRIPTORS)) fragments.add(d.fragment);
  for (const key of opts.extraParentFields) {
    const d = EXTRA_PARENT_FIELD_DESCRIPTORS[key];
    if (d) fragments.add(d.fragment);
  }

  if (wants(opts, 'meta')) {
    fragments.add('metafields { edges { node { id namespace key value type } } }');
  }
  if (wants(opts, 'collections')) {
    const collParts = ['id', 'handle', 'title', 'updatedAt', 'sortOrder', 'templateSuffix'];
    if (wants(opts, 'collections_meta')) {
      collParts.push('metafields { edges { node { id namespace key value type } } }');
    }
    fragments.add(`collections { edges { node { ${collParts.join('\n')} } } }`);
  }

  fragments.add(`variants { edges { node { ${VARIANT_SELECTION(opts, capabilities)} } } }`);

  const search = buildProductSearchQuery(opts.productFilters);
  const args = search ? `(query: ${JSON.stringify(search)})` : '';

  return `
    {
      products${args} {
        edges {
          node {
            ${Array.from(fragments).join('\n')}
          }
        }
      }
    }
  `;
}

// ─── Client ──────────────────────────────────────────────────────────────────




export class ShopifyGraphQLClient {
  private endpoint: string;
  private accessToken: string;
  private refreshAccessToken?: () => Promise<string | null>;
  private rotatedMidFlight = false;
  readonly shopHost: string;

  constructor(opts: ShopifyGraphQLClientOpts) {
    const host = opts.shopName.includes('.myshopify.com')
      ? opts.shopName
      : `${opts.shopName}.myshopify.com`;
    this.shopHost = host;
    this.endpoint = `https://${host}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`;
    this.accessToken = opts.accessToken;
    this.refreshAccessToken = opts.refreshAccessToken;
  }

  /** True once a 401/403 was recovered by picking up a rotated token. Lets the
   *  caller report "the token rotated mid-run" instead of blaming the config. */
  get tokenRotatedMidFlight(): boolean {
    return this.rotatedMidFlight;
  }

  async request(
    query: string,
    options: ShopifyRequestOptions = {}
  ): Promise<ShopifyRequestResult> {
    let attempt = 0;
    let tokenRefreshes = 0;
    while (true) {
      try {
        const response = await axios.post(
          this.endpoint,
          { query },
          {
            headers: {
              'X-Shopify-Access-Token': this.accessToken,
              'Content-Type': 'application/json',
            },
            timeout: 60_000,
          }
        );

        const body = response.data;
        if (body.errors && body.errors.length > 0) {
          const isThrottle = body.errors.some(
            (e: any) => String(e?.extensions?.code || '').toUpperCase() === 'THROTTLED'
          );
          if (isThrottle && attempt < MAX_RETRIES) {
            await this.sleep(Math.min(MAX_BACKOFF_MS, 1000 * Math.pow(2, attempt)));
            attempt++;
            continue;
          }

          const allAccessDenied = body.errors.every(
            (e: any) => String(e?.extensions?.code || '').toUpperCase() === 'ACCESS_DENIED'
          );
          if (options.tolerateAccessDenied && allAccessDenied) {
            const deniedPaths = body.errors.map((e: any) =>
              Array.isArray(e?.path) ? e.path.join('.') : String(e?.path ?? '')
            );
            const deniedCost = body.extensions?.cost;
            await this.maybeBackoff(deniedCost);
            return { data: body.data ?? {}, cost: deniedCost, deniedPaths };
          }

          throw new Error(`GraphQL errors: ${JSON.stringify(body.errors)}`);
        }

        const cost = body.extensions?.cost;
        await this.maybeBackoff(cost);
        return { data: body.data, cost, deniedPaths: [] };
      } catch (err) {
        const ax = err as AxiosError;
        const status = ax.response?.status;

        // Expired token, most likely — the shop's offline token rotates on a
        // schedule and this client may have been holding the previous one
        // since the run started. Pick up whatever is current and try again
        // before treating it as a credentials problem.
        if ((status === 401 || status === 403) && this.refreshAccessToken && tokenRefreshes < MAX_TOKEN_REFRESHES) {
          const backoffMs = TOKEN_REFRESH_BACKOFF_MS[tokenRefreshes] ?? 0;
          tokenRefreshes++;
          if (backoffMs > 0) await this.sleep(backoffMs);

          const fresh = await this.refreshAccessToken();
          if (fresh && fresh !== this.accessToken) {
            this.accessToken = fresh;
            this.rotatedMidFlight = true;
            continue;
          }
          // Nothing newer stored yet — fall through and let the caller decide.
        }

        if ((status === 429 || (status && status >= 500)) && attempt < MAX_RETRIES) {
          const retryAfter =
            Number((ax.response?.headers as any)?.['retry-after']) || Math.pow(2, attempt);
          await this.sleep(Math.min(MAX_BACKOFF_MS, retryAfter * 1000));
          attempt++;
          continue;
        }
        throw err;
      }
    }
  }

  /** Streams an arbitrary URL (used for the bulk operation JSONL result). */
  async getStream(url: string): Promise<Readable> {
    const res = await axios.get<Readable>(url, {
      responseType: 'stream',
      timeout: 120_000,
      maxRedirects: 5,
    });
    return res.data;
  }

  private async maybeBackoff(cost: any): Promise<void> {
    const throttle = cost?.throttleStatus;
    if (!throttle) return;
    const available = Number(throttle.currentlyAvailable ?? 1000);
    const restoreRate = Number(throttle.restoreRate ?? 50);
    if (available < COST_LOW_WATER_MARK && restoreRate > 0) {
      const needed = COST_LOW_WATER_MARK - available;
      const waitMs = Math.ceil((needed / restoreRate) * 1000);
      await this.sleep(Math.min(MAX_BACKOFF_MS, waitMs));
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(r => setTimeout(r, ms));
  }
}

// ─── Shop summary — the `request_type=list` equivalent ───────────────────────
// This is what makes the config panel and schema discovery accurate without
// sampling a product and hoping it is representative. Metafield definitions
// give us every namespace/key, locations give us every inventory column.




async function fetchMetafieldDefinitions(
  client: ShopifyGraphQLClient,
  ownerType: 'PRODUCT' | 'PRODUCTVARIANT' | 'COLLECTION'
): Promise<ShopifyMetafieldDefinition[]> {
  const out: ShopifyMetafieldDefinition[] = [];
  let cursor: string | null = null;

  while (true) {
    const args = [`first: 250`, `ownerType: ${ownerType}`];
    if (cursor) args.push(`after: "${cursor}"`);
    const query = `
      query {
        metafieldDefinitions(${args.join(', ')}) {
          edges { cursor node { namespace key name type { name } } }
          pageInfo { hasNextPage endCursor }
        }
      }
    `;

    let result: ShopifyRequestResult;
    try {
      result = await client.request(query, { tolerateAccessDenied: true });
    } catch {
      break;
    }
    if (result.deniedPaths.length > 0) break;

    const conn = result.data?.metafieldDefinitions;
    for (const e of conn?.edges ?? []) {
      out.push({
        namespace: e.node.namespace,
        key: e.node.key,
        name: e.node.name,
        type: e.node.type?.name ?? 'single_line_text_field',
        ownerType,
      });
    }
    if (!conn?.pageInfo?.hasNextPage) break;
    cursor = conn.pageInfo.endCursor;
  }

  return out;
}

export async function fetchShopSummary(
  client: ShopifyGraphQLClient,
  capabilities?: ShopifyCapabilities
): Promise<ShopifyShopSummary> {
  const caps = capabilities ?? (await fetchShopifyCapabilities(client));
  const deniedFields = new Set<string>();

  const selections: string[] = [
    `shop {
        name
        myshopifyDomain
        currencyCode
        enabledPresentmentCurrencies
      }`,
    `productsCount { count }`,
  ];
  if (caps.canReadLocations) {
    selections.push(`locations(first: 250) { edges { node { id name } } }`);
  } else {
    deniedFields.add('locations');
  }

  const { data, deniedPaths } = await client.request(
    `query { ${selections.join('\n')} }`,
    { tolerateAccessDenied: true }
  );
  for (const p of deniedPaths) deniedFields.add(p.split('.')[0] || p);

  const locationsAvailable = caps.canReadLocations && !deniedFields.has('locations');

  const [productDefs, variantDefs, collectionDefs] = await Promise.all([
    fetchMetafieldDefinitions(client, 'PRODUCT'),
    fetchMetafieldDefinitions(client, 'PRODUCTVARIANT'),
    fetchMetafieldDefinitions(client, 'COLLECTION'),
  ]);

  // Option names cannot be listed shop-wide, so sample a small page of products.
  // This is display-only: it drives the "variant names split columns" preview.
  const optionNames = new Set<string>();
  try {
    const { data: optData } = await client.request(`
      query { products(first: 50) { edges { node { options { name } } } } }
    `);
    for (const e of optData?.products?.edges ?? []) {
      for (const o of e.node?.options ?? []) {
        if (o?.name) optionNames.add(String(o.name));
      }
    }
  } catch {
    // Non-fatal — the panel just shows no option preview.
  }

  return {
    shopName: data?.shop?.name ?? '',
    shopDomain: data?.shop?.myshopifyDomain ?? client.shopHost,
    currencyCode: data?.shop?.currencyCode ?? 'USD',
    enabledPresentmentCurrencies: data?.shop?.enabledPresentmentCurrencies ?? [],
    productCount: typeof data?.productsCount?.count === 'number' ? data.productsCount.count : null,
    locations: locationsAvailable
      ? (data?.locations?.edges ?? []).map((e: any) => ({
          id: extractGidNumber(e.node.id) ?? e.node.id,
          name: e.node.name,
        }))
      : [],
    metafieldDefinitions: [...productDefs, ...variantDefs, ...collectionDefs],
    productOptionNames: Array.from(optionNames),
    grantedScopes: caps.grantedScopes,
    canReadProducts: caps.canReadProducts,
    canReadInventory: caps.canReadInventory,
    canReadLocations: locationsAvailable,
    deniedFields: Array.from(deniedFields),
  };
}

/** Country tax rates — backs the Feedonomics `tax_rates` flag. */
export async function fetchCountryTaxRates(
  client: ShopifyGraphQLClient,
  countryCodes: string[]
): Promise<Record<string, number | null>> {
  if (countryCodes.length === 0) return {};

  const query = `
    query {
      shop {
        taxShipping
        countriesInShippingZones { countryCodes includeRestOfWorld }
      }
      markets(first: 250) {
        edges { node { id name regions(first: 250) { edges { node { ... on MarketRegionCountry { code } } } } } }
      }
    }
  `;

  // Tax rates are not exposed on the GraphQL Admin API shop object, so the
  // authoritative source stays the REST countries endpoint. Keeping it isolated
  // here means the rest of the connector is pure GraphQL.
  try {
    const res = await axios.get(
      `https://${client.shopHost}/admin/api/${SHOPIFY_API_VERSION}/countries.json`,
      {
        headers: { 'X-Shopify-Access-Token': (client as any).accessToken },
        timeout: 30_000,
      }
    );
    const out: Record<string, number | null> = {};
    const countries: any[] = res.data?.countries ?? [];
    for (const code of countryCodes) {
      const match = countries.find(c => String(c.code).toUpperCase() === code);
      out[code] = match ? Number(match.tax) : null;
    }
    return out;
  } catch {
    void query;
    // Missing read_shipping scope or REST disabled — emit empty columns rather
    // than failing the whole import over an optional enrichment.
    return Object.fromEntries(countryCodes.map(c => [c, null]));
  }
}