// apps/server/src/modules/dev-tools/feed-data-tool/shopify-connections.ts
//
// Shopify caps a bulk query at 5 connections. Go over and the whole operation
// is rejected up front with "Bulk queries cannot contain more than 5
// connections" — which is worse than it sounds, because Phase A truncates
// staging before it fetches, so the import ends up contributing zero rows and
// the torn-read guard then blocks every other import on the same collection
// from materializing. One over-budget config can stall a whole data view.
//
// Rather than restate the rules in a second table that would drift, the count
// comes from the query the importer actually sends: build it, then count the
// connections in it. Attribution works the same way — rebuild with one option
// turned off and see which connections disappear.

import { buildBulkProductQuery, resolveShopifyPullOptions } from './shopify-graphql';
import type { ShopifyConnection, ShopifyConnectionBudget, ShopifyConnectionCause, ShopifyCapabilities, ShopifyPullOptions } from '@argos/types';

/** Shopify's own ceiling. Not ours, and not configurable. */
export const SHOPIFY_CONNECTION_LIMIT = 5;

/**
 * Every field that pages. The root `products` counts toward the 5 alongside the
 * nested ones — the only reading consistent with what the API actually accepts.
 */
const CONNECTION_RE = /(\w+)\s*(?:\([^)]*\))?\s*\{\s*edges\s*\{\s*node/g;

function connectionNames(query: string): string[] {
  const names: string[] = [];
  let m: RegExpExecArray | null;
  CONNECTION_RE.lastIndex = 0;
  while ((m = CONNECTION_RE.exec(query)) !== null) {
    if (m[1]) names.push(m[1]);
  }
  return names;
}

function tally(names: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
  return counts;
}

/** The same options with one cause switched off, for differential attribution. */
function without(opts: ShopifyPullOptions, cause: ShopifyConnectionCause): ShopifyPullOptions {
  if (cause === 'includePresentmentPrices') {
    return resolveShopifyPullOptions({ ...opts, includePresentmentPrices: false });
  }
  return resolveShopifyPullOptions({
    ...opts,
    dataTypes: opts.dataTypes.filter(t => t !== cause),
  });
}

const ATTRIBUTABLE: ShopifyConnectionCause[] = [
  'meta',
  'collections_meta',
  'collections',
  'inventory_level',
  'inventory_item',
  'includePresentmentPrices',
];

export function countShopifyConnections(
  opts: ShopifyPullOptions,
  capabilities?: ShopifyCapabilities
): ShopifyConnectionBudget {
  const names = connectionNames(buildBulkProductQuery(opts, capabilities));
  const full = tally(names);

  // Each cause claims the connections that vanish when it is switched off.
  // collections_meta is attributed before collections, so dropping Collections
  // wholesale does not get credited with its nested metafields twice.
  const claimed = new Map<string, ShopifyConnectionCause>();
  const remainingByName = new Map(full);

  for (const cause of ATTRIBUTABLE) {
    const reduced = tally(connectionNames(buildBulkProductQuery(without(opts, cause), capabilities)));
    for (const [name, count] of full) {
      const lost = count - (reduced.get(name) ?? 0);
      if (lost <= 0) continue;
      const stillUnclaimed = remainingByName.get(name) ?? 0;
      if (stillUnclaimed <= 0) continue;
      if (!claimed.has(name)) claimed.set(name, cause);
      remainingByName.set(name, stillUnclaimed - Math.min(lost, stillUnclaimed));
    }
  }

  // Walk the names in query order so duplicates land on the right cause: the
  // first `metafields` is the product-level one, the second the variant's, and
  // both are charged to whichever option asked for them.
  const seen = new Map<string, number>();
  const connections: ShopifyConnection[] = names.map(name => {
    const nth = (seen.get(name) ?? 0);
    seen.set(name, nth + 1);
    const unattributed = remainingByName.get(name) ?? 0;
    // Unattributed instances of a name are the baseline ones; they come first.
    const cause = nth < unattributed ? 'baseline' : (claimed.get(name) ?? 'baseline');
    return { name, cause };
  });

  const total = names.length;
  return {
    total,
    limit: SHOPIFY_CONNECTION_LIMIT,
    remaining: Math.max(0, SHOPIFY_CONNECTION_LIMIT - total),
    isOverLimit: total > SHOPIFY_CONNECTION_LIMIT,
    overBy: Math.max(0, total - SHOPIFY_CONNECTION_LIMIT),
    connections,
    names,
  };
}

/**
 * What one option costs on its own, for the "+1 connection" labels in the
 * config panel. Measured the same way — build with it, build without it, diff —
 * so the labels cannot disagree with the meter above them.
 */
export function describeConnectionCost(
  cause: ShopifyConnectionCause | 'products',
  capabilities?: ShopifyCapabilities
): number {
  if (cause === 'products' || cause === 'baseline') return 0;

  // collections_meta is only honoured alongside collections, so it has to be
  // priced against a base that already has Collections switched on.
  const base = cause === 'collections_meta'
    ? { dataTypes: ['products', 'collections'] }
    : { dataTypes: ['products'] };

  const withIt = cause === 'includePresentmentPrices'
    ? { ...base, includePresentmentPrices: true }
    : { ...base, dataTypes: [...base.dataTypes, cause] };

  const a = connectionNames(buildBulkProductQuery(resolveShopifyPullOptions(base), capabilities));
  const b = connectionNames(buildBulkProductQuery(resolveShopifyPullOptions(withIt), capabilities));
  return b.length - a.length;
}
