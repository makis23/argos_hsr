// apps/server/src/modules/dev-tools/feed-data-tool/sources/shopify.ts


import { AxiosError } from 'axios';
import {
  ShopifyGraphQLClient,
  resolveShopifyPullOptions,
  buildBulkProductQuery,
  fetchCountryTaxRates,
  fetchShopifyCapabilities,
  missingScopesForDataTypes,
  describeMissingScopes,
  scopeForDeniedField,
} from '../shopify-graphql';
import { driveBulkQuery, streamBulkProducts, ShopifyBulkError } from '../shopify-bulk';
import { flattenProductToVariantRows } from '../shopify-flatten';
import { resolveLiveShopifyToken } from './shopify-store-token';
import { SourceAdapter, SourceError, SourceNotReady, registerSourceAdapter } from './source-adapter';
import type { SourceConfig, SourceFetchContext, SourceValidationResult, RawSourceRow } from '@argos/types';

/** Inline poll window for a caller that passes no budget and cannot suspend. */
const DETACHED_POLL_WINDOW_MS = 20 * 60 * 1000;


function accessDeniedScopeError(message: string): SourceError | null {
  if (!/ACCESS_DENIED|Access denied for/i.test(message)) return null;
 
  const fields: string[] = [];
  const re = /Access denied for (\w+)/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(message)) !== null) {
    if (match[1]) fields.push(match[1]);
  }
 
  const scopes = Array.from(
    new Set(
      fields
        .map(f => scopeForDeniedField(f))
        .filter((s): s is string => typeof s === 'string' && s.length > 0)
    )
  );
 
  const detail =
    scopes.length > 0
      ? `the token is missing the ${scopes.join(' and ')} scope${scopes.length > 1 ? 's' : ''}`
      : 'the token is missing an Admin API scope';
  const denied =
    fields.length > 0 ? ` Denied field${fields.length > 1 ? 's' : ''}: ${fields.join(', ')}.` : '';
 
  return new SourceError(
    `Shopify rejected part of the query — ${detail}.${denied} Grant the scope on the Shopify app and reinstall it.`,
    'permanent'
  );
}
 




interface ShopifyErrorContext {
  /** shopify_sessions.expires for this shop, when the store is one whose
   *  token we manage. Null for a frozen source_config token. */
  liveTokenExpiresAt: Date | null;
}

function classifyShopifyError(error: unknown, ctx: ShopifyErrorContext): never {
  const rawMessage = error instanceof Error ? error.message : '';
  const scopeError = accessDeniedScopeError(rawMessage);
  if (scopeError) throw scopeError;
 
  if (error instanceof ShopifyBulkError) {
    throw new SourceError(error.message, error.permanent ? 'permanent' : 'retryable');
  }
 
  const ax = error as AxiosError<any>;
  const status = ax?.response?.status;
 
  if (status === 401 || status === 403) {
    // A managed store's offline token lives 60 minutes and is rotated on a
    // schedule, so any import that runs long enough can outlive the token it
    // started with — and the client already tried to pick up a rotated one
    // before we got here. Reporting that as a credentials problem sends people
    // to check scopes that were never wrong; it is transient, so retry it.
    if (ctx.liveTokenExpiresAt) {
      const expired = ctx.liveTokenExpiresAt.getTime() <= Date.now();
      throw new SourceError(
        `Shopify rejected the access token${expired ? `, which expired at ${ctx.liveTokenExpiresAt.toISOString()}` : ''}. ` +
        `This store uses rotating offline tokens (60-minute lifetime), so a long import can outlive the one it began with. ` +
        `The import's configuration is not at fault — the run will be retried against the rotated token.`,
        'retryable'
      );
    }

    throw new SourceError(
      'Shopify authentication failed. Verify the access token and that the app has the read_products scope (plus read_inventory and read_locations when inventory data types are enabled).',
      'permanent'
    );
  }
  if (status === 404) {
    throw new SourceError('Shopify shop not found. Verify the shop name.', 'permanent');
  }
 
  let message = 'Unknown Shopify error';
  const respErrors = ax?.response?.data?.errors;
  if (respErrors) {
    message = typeof respErrors === 'string' ? respErrors : JSON.stringify(respErrors);
  } else if (error instanceof Error && error.message) {
    message = error.message;
  }
  throw new SourceError(`Shopify fetch failed: ${message}`, 'retryable');
}






export const shopifySourceAdapter: SourceAdapter = {
  key: 'shopify',
  displayName: 'Shopify',

  validateConfig(config: SourceConfig): SourceValidationResult {
    const errors: string[] = [];
    if (!config?.shopName) errors.push('Shop name is not configured');
    if (!config?.accessToken) errors.push('Access token is not configured');
 
    return { valid: errors.length === 0, errors };
  },



  async *fetch(ctx: SourceFetchContext): AsyncGenerator<RawSourceRow, void, undefined> {
    const validation = this.validateConfig(ctx.config);
    if (!validation.valid) {
      throw new SourceError(validation.errors.join('; '), 'permanent');
    }
 
    const opts = resolveShopifyPullOptions(ctx.config);
    const shopName = ctx.config.shopName!;
    const liveToken = await resolveLiveShopifyToken(shopName);
    const client = new ShopifyGraphQLClient({
      shopName,
      accessToken: liveToken?.accessToken ?? ctx.config.accessToken!,
      // Only worth re-reading for a store whose token we actually manage; a
      // frozen source_config token has nothing fresher behind it.
      refreshAccessToken: liveToken
        ? async () => (await resolveLiveShopifyToken(shopName))?.accessToken ?? null
        : undefined,
    });
 
    try {
      const capabilities = await fetchShopifyCapabilities(client);
      const missing = missingScopesForDataTypes(opts.dataTypes, capabilities.grantedScopes);
      if (missing.length > 0) {
        throw new SourceError(describeMissingScopes(missing), 'permanent');
      }
 
      // Tax rates are shop-wide, so they are resolved once and stamped onto
      // every variant row rather than re-fetched per product.
      const taxRates = opts.taxRates.length > 0
        ? await fetchCountryTaxRates(client, opts.taxRates)
        : {};
 
      const query = buildBulkProductQuery(opts, capabilities);

      // The bulk operation is built on Shopify's side and can take longer than
      // any single request. Each call advances it as far as the window allows;
      // 'pending' hands control back to the pipeline, which checks back later
      // against the operation ID recorded on the run. Without a handle (a
      // caller that cannot suspend) the ID lives only for this call.
      let detachedOperationId: string | null = null;
      const handle = ctx.sourceOperation ?? {
        id: null,
        save: async (id: string | null) => { detachedOperationId = id; },
      };
      const step = await driveBulkQuery(client, query, {
        operationId: handle.id ?? detachedOperationId,
        saveOperationId: handle.save,
        pollWindowMs: ctx.budgetMs ?? DETACHED_POLL_WINDOW_MS,
        metrics: ctx.metrics,
        onProgress: ctx.onProgress,
        onMetric: ctx.onMetric,
      });

      if (step.kind === 'pending') {
        if (!ctx.sourceOperation) {
          throw new SourceError(`${step.reason} This caller cannot wait for it; try again later.`, 'retryable');
        }
        throw new SourceNotReady(step.reason, step.resumeAfterMs);
      }
      const resultUrl = step.url;

      if (!resultUrl) {
        // COMPLETED with no matching objects. Almost always an over-tight
        // product filter, so say so instead of reporting a successful empty run.
        const hasFilters = opts.productFilters.length > 0;
        ctx.onProgress?.(
          hasFilters
            ? 'Shopify returned no products. Check the product filters on this import.'
            : 'Shopify returned no products.'
        );
        return;
      }
 
      let products = 0;
      let rows = 0;
 
      for await (const product of streamBulkProducts(client, resultUrl)) {
        products++;
        for (const row of flattenProductToVariantRows(product, opts, taxRates)) {
          rows++;
          yield row;
        }
        if (products % 500 === 0) {
          ctx.onProgress?.(
            `Processed ${products.toLocaleString()} products → ${rows.toLocaleString()} variant rows...`
          );
        }
      }
 
      ctx.onProgress?.(
        `Done: ${products.toLocaleString()} products → ${rows.toLocaleString()} variant rows.` +
        (client.tokenRotatedMidFlight ? ' (picked up a rotated Shopify token mid-run)' : '')
      );
    } catch (error) {
      if (error instanceof SourceError || error instanceof SourceNotReady) throw error;
      classifyShopifyError(error, { liveTokenExpiresAt: liveToken?.expiresAt ?? null });
    }
  },
 





};

registerSourceAdapter(shopifySourceAdapter);