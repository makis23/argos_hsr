// apps/server/src/modules/jobs/alerts/high-percentage-limited-products/services/gmc.ts
import type { MerchantApiAggregateProductStatus } from '@argos/types';
import { argosPool } from '../../../../../config/database';
import env from '../../../../../config/env';
import { listAggregateProductStatuses } from '../../../../../services/merchant-api';

// v2.1's "Shopping" destination split into two v1 reporting contexts.
const CHANNEL_BY_CONTEXT: Record<string, 'online' | 'local'> = {
  SHOPPING_ADS: 'online',
  LOCAL_INVENTORY_ADS: 'local',
};

/** One aggregate-status row that belongs to the Shopping destination, tagged with its v2.1-style channel. */
export interface ShoppingEntry {
  channel: 'online' | 'local';
  status: MerchantApiAggregateProductStatus;
}

export interface GmcAccount {
  merchant_id: string;
  client_name: string;
  website_name: string;
  site_id: number;
  bq_dataset: string | null;
  google_account_id: number | null;
}

export const getGmcAccounts = async (): Promise<GmcAccount[]> => {
  const [rows] = await argosPool.query(`
    SELECT
      g.merchant_id,
      c.name AS client_name,
      w.name AS website_name,
      w.id AS site_id,
      w.bq_dataset,
      ga.id AS google_account_id
    FROM gmc_accounts g
    JOIN websites w ON g.site_id = w.id
    JOIN clients c ON w.client_id = c.id
    LEFT JOIN google_accounts ga ON ga.site_id = w.id AND ga.end_date IS NULL
    WHERE g.merchant_id IS NOT NULL
      AND c.status = 'active'
      AND w.ads_end IS NULL
  `);
  return rows as GmcAccount[];
};

export const getShoppingEntries = async (merchantId: string): Promise<ShoppingEntry[]> => {
  const statuses = await listAggregateProductStatuses(merchantId);
  return statuses.flatMap((status): ShoppingEntry[] => {
    const channel = CHANNEL_BY_CONTEXT[status.reportingContext];
    return channel ? [{ channel, status }] : [];
  });
};

export const getGmcCredentials = () => {
  return JSON.parse(env.GMC_CREDENTIALS);
};