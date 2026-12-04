// apps/server/src/modules/dev-tools/feed-data-tool/sources/gmc.ts

import type { MerchantApiProduct, SourceConfig, SourceFetchContext, SourceValidationResult, RawSourceRow } from '@argos/types';
import { MerchantApiError, listProducts } from '../../../../services/merchant-api';
import { SourceAdapter, SourceError, registerSourceAdapter } from './source-adapter';

function classifyGmcError(error: unknown, merchantId: string): never {
  if (error instanceof MerchantApiError) {
    if (error.isNoAccess) {
      throw new SourceError(
        `GMC access denied: the Argos service account is not a user on Merchant Center account ${merchantId}. Add it in Merchant Center → People and access.`,
        'permanent'
      );
    }
    if (error.statusCode === 401 || error.statusCode === 403) {
      throw new SourceError(
        `GMC authentication/permission failure: ${error.message}. Verify credentials and merchant access.`,
        'permanent'
      );
    }
    if (error.isNotFound) {
      throw new SourceError(
        `GMC merchant not found: ${error.message}. Verify the Merchant ID.`,
        'permanent'
      );
    }
    // 429 / 5xx — retryable via Cloud Tasks backoff.
    throw new SourceError(`GMC fetch failed: ${error.message}`, 'retryable');
  }

  const message = error instanceof Error && error.message ? error.message : 'Unknown GMC error';
  // Network failures — retryable via Cloud Tasks backoff.
  throw new SourceError(`GMC fetch failed: ${message}`, 'retryable');
}

/**
 * A Merchant API v1 product as one staging row. Values stay in their v1 form
 * (`IN_STOCK`, price `{ amountMicros, currencyCode }`, `gtins` array), but
 * `productAttributes` is lifted to the top level: materialize reads top-level
 * payload keys only (staging-projection.ts), so a nested object would leave
 * every attribute unmappable. Status is left out — v2.1 products.list never
 * carried it and it is not feed data.
 */
export function gmcProductToPayload(product: MerchantApiProduct): Record<string, any> {
  return {
    ...(product.productAttributes ?? {}),
    name: product.name,
    offerId: product.offerId,
    contentLanguage: product.contentLanguage,
    feedLabel: product.feedLabel,
    dataSource: product.dataSource,
    ...(product.customAttributes ? { customAttributes: product.customAttributes } : {}),
  };
}

export const gmcSourceAdapter: SourceAdapter = {
  key: 'gmc',
  displayName: 'Google Merchant Center',

  validateConfig(config: SourceConfig): SourceValidationResult {
    const errors: string[] = [];
    if (!config?.merchantId) errors.push('Merchant ID is not configured');
    return { valid: errors.length === 0, errors };
  },

  async *fetch(ctx: SourceFetchContext): AsyncGenerator<RawSourceRow, void, undefined> {
    const validation = this.validateConfig(ctx.config);
    if (!validation.valid) {
      throw new SourceError(validation.errors.join('; '), 'permanent');
    }

    const merchantId = ctx.config.merchantId!;

    try {
      let pageNumber = 0;
      let totalFetched = 0;

      ctx.onProgress?.(`Fetching GMC page 1...`);
      for await (const products of listProducts(merchantId)) {
        pageNumber++;

        for (const product of products) {
          if (!product.name) continue;
          totalFetched++;
          yield {
            externalRowKey: `gmc_${product.name}`,
            payload: {
              ...gmcProductToPayload(product),
              _dataType: 'gmc_products',
              _source: 'gmc',
            },
          };
        }

        ctx.onProgress?.(`Fetched ${totalFetched.toLocaleString()} GMC products (page ${pageNumber})...`);
      }
    } catch (error) {
      if (error instanceof SourceError) throw error;
      classifyGmcError(error, merchantId);
    }
  },
};

registerSourceAdapter(gmcSourceAdapter);
