// apps/server/src/modules/dev-tools/google-ads-change-history/database.service.ts

import { argosPool } from '../../../../config/database';
import { RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import type { ChangeHistoryRecord, FetchFilters } from '@argos/types';
import { log } from '../../../../utils/log';


export interface SyncMetadata {
  id?: number;
  sync_type: 'manual' | 'scheduled';
  start_date: string;
  end_date: string;
  accounts_checked: number;
  accounts_with_errors: number;
  records_inserted: number;
  records_skipped: number;
  duration_seconds?: number;
  status: 'running' | 'completed' | 'failed';
  error_message?: string;
}

export interface DateCoverage {
  account_id: string;
  client_name: string;
  website_name: string;
  earliest_date: string;
  latest_date: string;
  total_records: number;
}


class GoogleAdsChangeHistoryDatabaseService {
  /**
   * Insert multiple change history records (with ON DUPLICATE KEY to handle duplicates)
   */
  async insertRecords(
    records: ChangeHistoryRecord[],
  ): Promise<{ inserted: number; skipped: number }> {
    if (records.length === 0) {
      return { inserted: 0, skipped: 0 };
    }

    const query = `
      INSERT INTO google_ads_change_history (
        change_date_time, client_id, client_name, website_id, website_name,
        account_id, resource_type, resource_name, resource_id, operation_type,
        change_description, user_email, asset_type, changed_fields, old_value, new_value,
        campaign_id, campaign_name, channel_type
      ) VALUES ?
      ON DUPLICATE KEY UPDATE
        campaign_id = COALESCE(campaign_id, VALUES(campaign_id)),
        campaign_name = COALESCE(campaign_name, VALUES(campaign_name)),
        channel_type = COALESCE(channel_type, VALUES(channel_type)),
        created_at = created_at
    `;

    const values = records.map((r) => [
      r.change_date_time,
      r.client_id || null,
      r.client_name,
      r.website_id || null,
      r.website_name,
      r.account_id,
      r.resource_type,
      r.resource_name.substring(0, 500),
      r.resource_id,
      r.operation_type,
      r.change_description || '',
      r.user_email || '',
      r.asset_type || null,
      r.changed_fields || null,
      r.old_value || null,
      r.new_value || null,
      r.campaign_id ?? null,
      r.campaign_name ? String(r.campaign_name).substring(0, 255) : null,
      r.channel_type ? String(r.channel_type).substring(0, 50) : null,
    ]);

    try {
      const [result] = await argosPool.query<ResultSetHeader>(query, [values]);

      // affectedRows: 1 for new insert, 2 for duplicate (touched but not changed)
      const inserted = result.affectedRows - result.warningStatus;
      const skipped = records.length - inserted;

      return { inserted: Math.max(0, inserted), skipped: Math.max(0, skipped) };
    } catch (error) {
      log.error('GoogleAdsChangeHistoryDB', 'Insert error:', error);
      throw error;
    }
  }
  /**
   * Fetch records with various filters
   */
  async fetchRecords(filters: FetchFilters): Promise<ChangeHistoryRecord[]> {
    const conditions: string[] = [];
    const params: any[] = [];

    if (filters.startDate) {
      conditions.push('change_date_time >= ?');
      params.push(`${filters.startDate} 00:00:00`);
    }

    if (filters.endDate) {
      conditions.push('change_date_time <= ?');
      params.push(`${filters.endDate} 23:59:59`);
    }

    if (filters.clientId) {
      conditions.push('client_id = ?');
      params.push(filters.clientId);
    }

    if (filters.websiteId) {
      conditions.push('website_id = ?');
      params.push(filters.websiteId);
    }

    if (filters.accountId) {
      conditions.push('account_id = ?');
      params.push(filters.accountId);
    }

    if (filters.resourceType && filters.resourceType !== 'ALL') {
      conditions.push('resource_type = ?');
      params.push(filters.resourceType);
    }

    if (filters.operationType) {
      conditions.push('operation_type = ?');
      params.push(filters.operationType);
    }

    if (filters.assetType) {
      conditions.push('asset_type = ?');
      params.push(filters.assetType);
    }

    if (filters.userEmail) {
      conditions.push('user_email LIKE ?');
      params.push(`%${filters.userEmail}%`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limitClause = filters.limit ? `LIMIT ${filters.limit}` : '';
    const offsetClause = filters.offset ? `OFFSET ${filters.offset}` : '';

    const query = `
      SELECT
        change_date_time, client_id, client_name, website_id, website_name,
        account_id, resource_type, resource_name, resource_id, operation_type,
        change_description, user_email, asset_type, changed_fields, old_value, new_value
      FROM google_ads_change_history
      ${whereClause}
      ORDER BY change_date_time DESC
      ${limitClause} ${offsetClause}
    `.trim();

    const [rows] = await argosPool.query<RowDataPacket[]>(query, params);
    return rows as ChangeHistoryRecord[];
  }

  /**
   * Get the date coverage for all accounts (to know what data we already have)
   */
  async getDateCoverage(): Promise<DateCoverage[]> {
    const query = `
      SELECT 
        account_id,
        client_name,
        website_name,
        DATE(MIN(change_date_time)) as earliest_date,
        DATE(MAX(change_date_time)) as latest_date,
        COUNT(*) as total_records
      FROM google_ads_change_history
      GROUP BY account_id, client_name, website_name
      ORDER BY client_name, website_name
    `;

    const [rows] = await argosPool.query<RowDataPacket[]>(query);
    return rows as DateCoverage[];
  }

  /**
   * Get the latest change date in the database (to know where to start syncing from)
   */
  async getLatestChangeDate(): Promise<string | null> {
    const query = `
      SELECT DATE(MAX(change_date_time)) as latest_date 
      FROM google_ads_change_history
    `;

    const [rows] = await argosPool.query<RowDataPacket[]>(query);
    return rows[0]?.latest_date || null;
  }

  /**
   * Get the earliest change date in the database
   */
  async getEarliestChangeDate(): Promise<string | null> {
    const query = `
      SELECT DATE(MIN(change_date_time)) as earliest_date 
      FROM google_ads_change_history
    `;

    const [rows] = await argosPool.query<RowDataPacket[]>(query);
    return rows[0]?.earliest_date || null;
  }

  /**
   * Get summary statistics
   */
  async getSummaryStats(): Promise<{
    totalRecords: number;
    earliestDate: string | null;
    latestDate: string | null;
    uniqueClients: number;
    uniqueWebsites: number;
    uniqueAccounts: number;
  }> {
    const query = `
      SELECT 
        COUNT(*) as total_records,
        DATE(MIN(change_date_time)) as earliest_date,
        DATE(MAX(change_date_time)) as latest_date,
        COUNT(DISTINCT client_id) as unique_clients,
        COUNT(DISTINCT website_id) as unique_websites,
        COUNT(DISTINCT account_id) as unique_accounts
      FROM google_ads_change_history
    `;

    const [rows] = await argosPool.query<RowDataPacket[]>(query);
    const row = rows[0]! || {};

    return {
      totalRecords: row.total_records || 0,
      earliestDate: row.earliest_date || null,
      latestDate: row.latest_date || null,
      uniqueClients: row.unique_clients || 0,
      uniqueWebsites: row.unique_websites || 0,
      uniqueAccounts: row.unique_accounts || 0,
    };
  }

  /**
   * Create a sync metadata record
   */
  async createSyncRecord(metadata: Omit<SyncMetadata, 'id'>): Promise<number> {
    const query = `
      INSERT INTO google_ads_change_history_sync 
      (sync_type, start_date, end_date, accounts_checked, accounts_with_errors, 
       records_inserted, records_skipped, status, error_message)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

    const [result] = await argosPool.query<ResultSetHeader>(query, [
      metadata.sync_type,
      metadata.start_date,
      metadata.end_date,
      metadata.accounts_checked,
      metadata.accounts_with_errors,
      metadata.records_inserted,
      metadata.records_skipped,
      metadata.status,
      metadata.error_message || null,
    ]);

    return result.insertId;
  }

  /**
   * Update a sync metadata record
   */
  async updateSyncRecord(id: number, updates: Partial<SyncMetadata>): Promise<void> {
    const setClauses: string[] = [];
    const params: any[] = [];

    if (updates.accounts_checked !== undefined) {
      setClauses.push('accounts_checked = ?');
      params.push(updates.accounts_checked);
    }

    if (updates.accounts_with_errors !== undefined) {
      setClauses.push('accounts_with_errors = ?');
      params.push(updates.accounts_with_errors);
    }

    if (updates.records_inserted !== undefined) {
      setClauses.push('records_inserted = ?');
      params.push(updates.records_inserted);
    }

    if (updates.records_skipped !== undefined) {
      setClauses.push('records_skipped = ?');
      params.push(updates.records_skipped);
    }

    if (updates.duration_seconds !== undefined) {
      setClauses.push('duration_seconds = ?');
      params.push(updates.duration_seconds);
    }

    if (updates.status !== undefined) {
      setClauses.push('status = ?');
      params.push(updates.status);

      if (updates.status === 'completed' || updates.status === 'failed') {
        setClauses.push('completed_at = NOW()');
      }
    }

    if (updates.error_message !== undefined) {
      setClauses.push('error_message = ?');
      params.push(updates.error_message);
    }

    if (setClauses.length === 0) return;

    params.push(id);
    const query = `UPDATE google_ads_change_history_sync SET ${setClauses.join(', ')} WHERE id = ?`;
    await argosPool.query(query, params);
  }

  /**
   * Get recent sync history
   */
  async getSyncHistory(limit: number = 10): Promise<SyncMetadata[]> {
    const query = `
      SELECT * FROM google_ads_change_history_sync 
      ORDER BY created_at DESC 
      LIMIT ?
    `;

    const [rows] = await argosPool.query<RowDataPacket[]>(query, [limit]);
    return rows as SyncMetadata[];
  }

  /**
   * Check if data exists for a specific date range
   */
  async hasDataForDateRange(startDate: string, endDate: string): Promise<boolean> {
    const query = `
      SELECT COUNT(*) as count 
      FROM google_ads_change_history 
      WHERE DATE(change_date_time) BETWEEN ? AND ?
    `;

    const [rows] = await argosPool.query<RowDataPacket[]>(query, [startDate, endDate]);
    return (rows[0]?.count || 0) > 0;
  }

  /**
   * Get record count for a date range
   */
  async getRecordCountForDateRange(startDate: string, endDate: string): Promise<number> {
    const query = `
      SELECT COUNT(*) as count 
      FROM google_ads_change_history 
      WHERE DATE(change_date_time) BETWEEN ? AND ?
    `;

    const [rows] = await argosPool.query<RowDataPacket[]>(query, [startDate, endDate]);
    return rows[0]?.count || 0;
  }

  /**
   * Get breakdown by resource type for a date range
   */
  async getResourceTypeBreakdown(
    startDate: string,
    endDate: string,
  ): Promise<{ resource_type: string; count: number }[]> {
    const query = `
      SELECT resource_type, COUNT(*) as count 
      FROM google_ads_change_history 
      WHERE DATE(change_date_time) BETWEEN ? AND ?
      GROUP BY resource_type
      ORDER BY count DESC
    `;

    const [rows] = await argosPool.query<RowDataPacket[]>(query, [startDate, endDate]);
    return rows as { resource_type: string; count: number }[];
  }

  /**
   * Delete records older than a specified date (for cleanup if needed)
   */
  async deleteRecordsOlderThan(date: string): Promise<number> {
    const query = `DELETE FROM google_ads_change_history WHERE DATE(change_date_time) < ?`;
    const [result] = await argosPool.query<ResultSetHeader>(query, [date]);
    return result.affectedRows;
  }
}

export const googleAdsChangeHistoryDatabaseService = new GoogleAdsChangeHistoryDatabaseService();
