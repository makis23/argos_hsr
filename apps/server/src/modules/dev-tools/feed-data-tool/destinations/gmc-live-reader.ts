// apps/server/src/modules/dev-tools/feed-data-tool/destinations/gmc-live-reader.ts
//
// Reads the products a Merchant Center account is currently serving.
//
// The paging loop was previously inline in export-executor.service.ts's orphan
// scan, tangled with SSE writes so nothing else could reuse it. It is a plain
// async generator here: callers decide what to do with each product and how to
// report progress.
//
// Deliberately Merchant API v1 (`products/v1`), the same surface the push
// writes through — comparing against the retired Content API v2.1 dialect
// (`price:{value,currency}`, `availability:'in stock'`, singular `gtin`) would
// report differences that do not exist.

import {
  MERCHANT_API_BASE,
  GmcTokenManager,
  merchantApiFetch,
  withRetry,
} from './gmc-merchant-api';
import type { GmcProductIdentity, LiveGmcProduct, LiveGmcListOptions } from '@argos/types';





/**
 * Splits a product resource name into its identity tuple. Two forms exist:
 *
 *   accounts/123/products/en~US~SKU-1           — Merchant API v1 (no channel)
 *   accounts/123/products/online~en~US~SKU-1    — older products, channel first
 *
 * Every live product currently comes back in the first form. Only accepting
 * the second made every one of them unparseable, so the comparison and the
 * orphan scan silently saw an empty account.
 *
 * The channel prefix is recognised by value (`online` / `local`) rather than by
 * position: the offer id is the last segment and may itself contain `~`, so
 * counting separators cannot tell `en~US~A~B` (offer `A~B`) from a channelled
 * name. Content language codes are never `online` or `local`.
 *
 * Supersedes export-executor's `extractOfferIdFromProductName`, which returned
 * only the offer id — the comparison needs the whole tuple to tell "this export
 * does not own that product" from "this export would delete it".
 */
export function parseProductResourceName(name: string): GmcProductIdentity | null {
  if (!name) return null;
  const match = name.match(/products\/(?:(online|local)~)?([^~/]+)~([^~/]+)~(.+)$/);
  if (!match) return null;
  return {
    channel: match[1] ?? null,
    contentLanguage: match[2]!,
    feedLabel: match[3]!,
    offerId: match[4]!,
  };
}

/**
 * True when the product belongs to the export identified by `scope`. A product
 * whose name carries no channel matches any channel — v1 dropped the channel
 * from product identity, so there is nothing to compare it against.
 */
function inScope(
  identity: GmcProductIdentity,
  scope: LiveGmcListOptions['scope']
): boolean {
  if (!scope) return true;
  return (
    (identity.channel === null || identity.channel === scope.channel) &&
    identity.contentLanguage === scope.contentLanguage &&
    identity.feedLabel === scope.feedLabel
  );
}

/**
 * Yields every product in the account, page by page.
 *
 * Note this returns the *processed* product — what Merchant Center currently
 * serves, after supplemental feeds and Merchant Center rules. A difference
 * against our rendered output is therefore not automatically something this
 * export would change; callers must say so rather than implying otherwise.
 */
export async function* streamLiveGmcProducts(
  tokenManager: GmcTokenManager,
  opts: LiveGmcListOptions
): AsyncGenerator<LiveGmcProduct, void, undefined> {
  const pageSize = opts.pageSize ?? 1000;
  let pageToken: string | undefined;
  let scanned = 0;

  do {
    const url = new URL(`${MERCHANT_API_BASE}/products/v1/accounts/${opts.accountId}/products`);
    url.searchParams.set('pageSize', String(pageSize));
    if (pageToken) url.searchParams.set('pageToken', pageToken);

    const listResponse = await withRetry(
      (token) => merchantApiFetch(token, 'GET', url.toString()),
      tokenManager,
      'List Merchant Center products'
    );

    const products: any[] = listResponse.products || [];
    if (products.length === 0) break;

    scanned += products.length;
    opts.onProgress?.(scanned);

    for (const product of products) {
      const identity = parseProductResourceName(product.name);
      if (!identity) {
        opts.onSkipped?.('unparseable_name');
        continue;
      }
      if (!inScope(identity, opts.scope)) {
        opts.onSkipped?.('out_of_scope');
        continue;
      }
      // Only filter on data source when the resource actually carries one;
      // absent means "unknown", which must not be read as "not ours".
      if (opts.dataSource && product.dataSource && product.dataSource !== opts.dataSource) {
        opts.onSkipped?.('other_data_source');
        continue;
      }

      yield {
        ...identity,
        name: product.name,
        dataSource: product.dataSource,
        productAttributes: product.productAttributes ?? product.attributes ?? {},
        customAttributes: product.customAttributes,
      };
    }

    pageToken = listResponse.nextPageToken;
  } while (pageToken);
}
