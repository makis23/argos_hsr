// apps/server/src/modules/jobs/alerts/high-percentage-limited-products/services/revenue.ts
import { BigQuery } from '@google-cloud/bigquery';
import { GoogleAdsApi } from 'google-ads-api';
import env from '../../../../../config/env';
import { listProducts } from '../../../../../services/merchant-api';

export const getRevenueFromAffectedProducts = async (
  merchantId: string,
  googleAccountId: string,
  bqClient: BigQuery,
  adsClient: GoogleAdsApi,
): Promise<number | null> => {
  // 1. Fetch demoted offer_ids from the GMC BigQuery export
  const [bqRows] = await bqClient.query({
    query: `
      SELECT offer_id
      FROM \`feed-storage.google_merchant_center.Products_${merchantId}\`
      WHERE DATE(_PARTITIONTIME) = DATE_SUB(CURRENT_DATE(), INTERVAL 1 DAY)
        AND EXISTS (
          SELECT 1 FROM UNNEST(issues) issue
          WHERE issue.servability = 'demoted'
            AND issue.destination = 'Shopping'
        )
    `,
  });

  if (!bqRows || bqRows.length === 0) return null;

  const demotedOfferIds = new Set<string>(bqRows.map((r: any) => (r.offer_id as string).toLowerCase()));

  // 2. Fetch per-product conversion values from Google Ads shopping_performance_view
  const customer = adsClient.Customer({
    customer_id: googleAccountId,
    login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID.replace(/-/g, ''),
    refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
  });

  const gaqlRows = await customer.query(`
    SELECT
      segments.product_item_id,
      metrics.conversions_value
    FROM shopping_performance_view
    WHERE segments.date DURING LAST_30_DAYS
      AND metrics.impressions > 0
  `);

  // 3. Sum conversions_value for products that appear in the demoted set
  let total = 0;
  for (const row of gaqlRows) {
    const itemId: string = (row as any).segments?.product_item_id ?? '';
    if (demotedOfferIds.has(itemId)) {
      total += Number((row as any).metrics?.conversions_value ?? 0);
    }
  }

  return Math.round(total * 100) / 100;
};

export const getRevenueFromAffectedProductsPaginated = async (
  merchantId: string,
  googleAccountId: string,
  adsClient: GoogleAdsApi,
): Promise<number | null> => {
  // 1. Page through every product to collect demoted offer IDs — each v1
  //    product carries its own status, and its offerId as a plain field.
  const demotedOfferIds = new Set<string>();

  for await (const products of listProducts(merchantId)) {
    for (const product of products) {
      const isDemoted = (product.productStatus?.itemLevelIssues ?? []).some(
        issue => issue.severity === 'DEMOTED'
      );
      if (isDemoted && product.offerId) demotedOfferIds.add(product.offerId.toLowerCase());
    }
  }

  if (demotedOfferIds.size === 0) return null;

  // 2. Fetch per-product conversion values from Google Ads
  const customer = adsClient.Customer({
    customer_id: googleAccountId,
    login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID.replace(/-/g, ''),
    refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
  });

  const gaqlRows = await customer.query(`
    SELECT
      segments.product_item_id,
      metrics.conversions_value
    FROM shopping_performance_view
    WHERE segments.date DURING LAST_30_DAYS
      AND metrics.impressions > 0
  `);

  // 3. Sum conversions_value for matched demoted products
  let total = 0;
  for (const row of gaqlRows) {
    const itemId: string = (row as any).segments?.product_item_id ?? '';
    if (demotedOfferIds.has(itemId)) {
      total += Number((row as any).metrics?.conversions_value ?? 0);
    }
  }

  return Math.round(total * 100) / 100;
};