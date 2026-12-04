// apps/server/src/services/merchant-api/resources.ts
//
// One function per Merchant API v1 resource Argos reads. Content API v2.1
// equivalents, for anyone porting code:
//
//   accounts.get                           → getAccount
//   accountstatuses.get .websiteClaimed    → getHomepage().claimed
//   accountstatuses.get .accountLevelIssues→ listAccountIssues
//   accountstatuses.get .products[]        → listAggregateProductStatuses
//   products.list / productstatuses.list   → listProducts (status is on each product)
//   shippingsettings.get                   → getShippingSettings
//
// `accountId` is the numeric Merchant Center ID, as stored in gmc_accounts.merchant_id.

import type {
  MerchantApiAccount,
  MerchantApiAccountIssue,
  MerchantApiAggregateProductStatus,
  MerchantApiHomepage,
  MerchantApiProduct,
  MerchantApiShippingSettings,
} from '@argos/types';
import { merchantApiGet, merchantApiListAll, merchantApiPaginate } from './client';

/** products/v1 caps pageSize at 1000. */
const PRODUCTS_MAX_PAGE_SIZE = 1000;

export function getAccount(accountId: string | number): Promise<MerchantApiAccount> {
  return merchantApiGet<MerchantApiAccount>(`accounts/v1/accounts/${accountId}`);
}

export function getHomepage(accountId: string | number): Promise<MerchantApiHomepage> {
  return merchantApiGet<MerchantApiHomepage>(`accounts/v1/accounts/${accountId}/homepage`);
}

/** Account-level issues. The API returns an empty body when there are none. */
export function listAccountIssues(
  accountId: string | number,
  languageCode: string = 'en-US'
): Promise<MerchantApiAccountIssue[]> {
  return merchantApiListAll<MerchantApiAccountIssue>(
    `accounts/v1/accounts/${accountId}/issues`,
    'accountIssues',
    { pageSize: 100, languageCode }
  );
}

/**
 * Product counts and aggregated item-level issues per reporting context and
 * country — one row per (context, country), e.g. SHOPPING_ADS~US.
 */
export function listAggregateProductStatuses(accountId: string | number): Promise<MerchantApiAggregateProductStatus[]> {
  return merchantApiListAll<MerchantApiAggregateProductStatus>(
    `issueresolution/v1/accounts/${accountId}/aggregateProductStatuses`,
    'aggregateProductStatuses',
    { pageSize: 100 }
  );
}

/**
 * Every processed product in the account, page by page. Each product carries
 * its attributes and its status (item-level issues, per-destination approval),
 * so this also covers what v2.1 split across products.list and productstatuses.list.
 */
export function listProducts(
  accountId: string | number,
  pageSize: number = PRODUCTS_MAX_PAGE_SIZE
): AsyncGenerator<MerchantApiProduct[], void, undefined> {
  return merchantApiPaginate<MerchantApiProduct>(
    `products/v1/accounts/${accountId}/products`,
    'products',
    { pageSize: Math.min(pageSize, PRODUCTS_MAX_PAGE_SIZE) }
  );
}

export function getShippingSettings(accountId: string | number): Promise<MerchantApiShippingSettings> {
  return merchantApiGet<MerchantApiShippingSettings>(`accounts/v1/accounts/${accountId}/shippingSettings`);
}

/** `"349990000"` → `349.99`. Returns null for a missing amount. */
export function microsToAmount(amountMicros: string | undefined | null): number | null {
  if (amountMicros === undefined || amountMicros === null || amountMicros === '') return null;
  const micros = Number(amountMicros);
  return Number.isFinite(micros) ? micros / 1_000_000 : null;
}

/** API counts arrive as int64 strings and are omitted when zero. */
export function toCount(value: string | undefined | null): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}
