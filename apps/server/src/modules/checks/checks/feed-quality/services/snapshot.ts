// apps/server/src/modules/checks/checks/feed-quality/services/snapshot.ts
//
// Loads a Merchant Center account's products from the latest BigQuery export snapshot
// (feed-storage.google_merchant_center.Products_<merchantId>) as FeedItems — the same shape the
// Feed Quality Check rules read. `id` is the export's product_id (online:en:US:offer), the form
// the rules were written against (IdChecker strips "online:en:", duplicates need the feed label).
//
// The export keeps text fields as submitted (title, description, product_type, brand, mpn) but
// normalizes others: gtin is always zero-padded to 14 digits and google_product_category is
// Google's own assignment. Rules on those fields (GTIN length, category not set) need the raw
// feed and can't run on this data.

import { BigQuery } from '@google-cloud/bigquery';
import type { FeedItem, FeedQualityColumn } from '@argos/types';
import env from '../../../../../config/env';

let client: BigQuery | null = null;
function bq(): BigQuery {
  client ??= new BigQuery({ projectId: 'feed-storage', credentials: JSON.parse(env.GMC_CREDENTIALS) });
  return client;
}

/** BigQuery expression for each FeedItem field, as the rules expect it (strings). */
const COLUMN_SQL: Record<FeedQualityColumn, string> = {
  description: 'description',
  image_link: 'image_link',
  price: 'CAST(price.value AS STRING)',
  availability: 'availability',
  brand: 'brand',
  condition: 'condition',
  mpn: 'mpn',
  gtin: 'gtin',
  google_product_category: 'CAST(google_product_category AS STRING)',
  product_type: 'product_type',
  color: 'color',
  gender: 'gender',
  age_group: 'age_group',
};

export class NoExportError extends Error {}

function table(merchantId: string): string {
  if (!/^\d+$/.test(merchantId)) throw new Error(`Invalid merchant id "${merchantId}"`);
  return `\`feed-storage.google_merchant_center.Products_${merchantId}\``;
}

export interface FeedSnapshot {
  date: string;
  items: FeedItem[];
  /** offer_id per product_id, for samples. */
  offerIds: Map<string, string>;
}

export async function loadFeedSnapshot(merchantId: string, columns: FeedQualityColumn[]): Promise<FeedSnapshot> {
  let date: string | undefined;
  try {
    const [rows] = await bq().query({
      query: `SELECT CAST(MAX(DATE(_PARTITIONTIME)) AS STRING) AS d FROM ${table(merchantId)}
               WHERE _PARTITIONTIME >= TIMESTAMP(DATE_SUB(CURRENT_DATE(), INTERVAL 7 DAY))`,
    });
    date = rows[0]?.d;
  } catch (error: any) {
    if (/not found: table/i.test(String(error?.message))) throw new NoExportError(`No BigQuery product export for ${merchantId}`);
    throw error;
  }
  if (!date) throw new NoExportError(`No BigQuery snapshot in the last 7 days for ${merchantId}`);

  const extra = [...new Set(columns)].map((c) => `${COLUMN_SQL[c]} AS ${c}`).join(', ');
  const [rows] = await bq().query({
    query: `SELECT product_id, offer_id, title, link${extra ? `, ${extra}` : ''}
              FROM ${table(merchantId)}
             WHERE DATE(_PARTITIONTIME) = DATE(@date)`,
    params: { date },
  });

  const offerIds = new Map<string, string>();
  const items: FeedItem[] = rows.map((row: Record<string, unknown>) => {
    const item: Record<string, string> = { id: String(row.product_id) };
    for (const [key, value] of Object.entries(row)) {
      if (key === 'product_id' || key === 'offer_id' || value === null || value === undefined) continue;
      item[key] = String(value);
    }
    offerIds.set(String(row.product_id), String(row.offer_id ?? ''));
    return item as unknown as FeedItem;
  });
  return { date, items, offerIds };
}
