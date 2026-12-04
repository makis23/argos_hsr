// apps/server/src/modules/dev-tools/revenue-synthesis/schemaCaps.ts
import type { RowDataPacket } from 'mysql2';
import { argosPool } from '../../../config/database';
import type { SynthesisSchemaCaps } from '@argos/types';

let cached: SynthesisSchemaCaps | null = null;

/** Detect Ruben DDL on the connected DB (cached per process). */
export async function getSynthesisSchemaCaps(force = false): Promise<SynthesisSchemaCaps> {
  if (cached && !force) return cached;

  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT TABLE_NAME, COLUMN_NAME
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND (
           (TABLE_NAME = 'google_ads_change_history' AND COLUMN_NAME IN (
             'campaign_id', 'campaign_name', 'channel_type'
           ))
           OR (TABLE_NAME = 'job_execution_logs' AND COLUMN_NAME = 'website_id')
           OR (TABLE_NAME = 'ab_timeseries_results' AND COLUMN_NAME = 'id')
           OR (TABLE_NAME = 'ga4_website_daily' AND COLUMN_NAME = 'website_id')
         )`,
    );
    const keys = new Set(
      (rows || []).map((r) => `${String(r.TABLE_NAME)}.${String(r.COLUMN_NAME)}`),
    );
    cached = {
      changeHistoryCampaignId: keys.has('google_ads_change_history.campaign_id'),
      changeHistoryCampaignName: keys.has('google_ads_change_history.campaign_name'),
      changeHistoryChannelType: keys.has('google_ads_change_history.channel_type'),
      alertLogWebsiteId: keys.has('job_execution_logs.website_id'),
      abTimeseriesResults: keys.has('ab_timeseries_results.id'),
      ga4WebsiteDaily: keys.has('ga4_website_daily.website_id'),
    };
    return cached;
  } finally {
    connection.release();
  }
}

export function resetSynthesisSchemaCapsCache(): void {
  cached = null;
}
