// apps/server/src/modules/dev-tools/feed-data-tool/activity.service.ts

import { argosPool } from '../../../config/database';
import { RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import { isMissingParentRow } from './mysql-errors';
import type { ActivityType, ActivityLogEntry } from '@argos/types';
import { log } from '../../../utils/log';

 


export interface FeedActivityLogRow extends RowDataPacket {
  id: number;
  data_collection_id: number;
  activity_type: ActivityType;
  description: string;
  item_count: number | null;
  status: 'completed' | 'failed';
  user_id: number | null;
  created_at: Date;
  user_name?: string;
  user_picture?: string;
}


export class FeedActivityService {
  async logActivity(
    dataCollectionId: number,
    activityType: ActivityType,
    description: string,
    options?: {
      itemCount?: number;
      status?: 'completed' | 'failed';
      userId?: number;
    }
  ): Promise<number | null> {
    try {
      const [result] = await argosPool.query<ResultSetHeader>(
        `INSERT INTO feed_activity_log (data_collection_id, activity_type, description, item_count, status, user_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          dataCollectionId,
          activityType,
          description,
          options?.itemCount ?? null,
          options?.status ?? 'completed',
          options?.userId ?? null,
        ]
      );
      return result.insertId;
    } catch (error: any) {
      // Collections are hard-deleted, which leaves imports and exports pointing
      // at nothing. This is an audit write: when the collection it describes is
      // gone there is nothing to record and nothing the caller can do, so it
      // must not take down the work that just completed. Every other failure
      // still throws — a bad column or a dropped connection is a real defect
      // and swallowing it here would hide it at all 22 call sites.
      if (isMissingParentRow(error)) {
        log.warn('FeedActivity', `Skipped ${activityType} entry: data collection ` +
          `${dataCollectionId} no longer exists`);
        return null;
      }
      throw error;
    }
  }

  async getActivities(dataCollectionId: number, limit: number = 20): Promise<ActivityLogEntry[]> {
    const [rows] = await argosPool.query<FeedActivityLogRow[]>(
      `SELECT 
        a.id,
        a.data_collection_id,
        a.activity_type,
        a.description,
        a.item_count,
        a.status,
        a.user_id,
        a.created_at,
        u.name as user_name,
        u.profile_picture as user_picture
      FROM feed_activity_log a
      LEFT JOIN user u ON u.id = a.user_id
      WHERE a.data_collection_id = ?
      ORDER BY a.created_at DESC
      LIMIT ?`,
      [dataCollectionId, limit]
    );

    return rows.map(row => ({
      id: row.id,
      dataCollectionId: row.data_collection_id,
      activityType: row.activity_type,
      description: row.description,
      itemCount: row.item_count,
      status: row.status,
      userId: row.user_id,
      userName: row.user_name || null,
      userPicture: row.user_picture || null,
      createdAt: row.created_at,
    }));
  }

  async getCollectionStats(dataCollectionId: number): Promise<{
    totalSkus: number;
    importsScheduled: number;
    exportsScheduled: number;
  }> {
    // SKUs are the collection's materialized rows (what Data View shows).
    // "Scheduled" is the same rule collection health uses: enabled, with its
    // schedule switched on.
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT
         (SELECT COUNT(*) FROM feed_materialized_row
           WHERE data_collection_id = ?) AS total_skus,
         (SELECT COUNT(*) FROM feed_import
           WHERE data_collection_id = ? AND is_enabled = 1 AND is_schedule_enabled = 1) AS imports_scheduled,
         (SELECT COUNT(*) FROM feed_export
           WHERE data_collection_id = ? AND is_enabled = 1 AND is_schedule_enabled = 1) AS exports_scheduled`,
      [dataCollectionId, dataCollectionId, dataCollectionId]
    );
    const row = rows[0];

    return {
      totalSkus: Number(row?.total_skus ?? 0),
      importsScheduled: Number(row?.imports_scheduled ?? 0),
      exportsScheduled: Number(row?.exports_scheduled ?? 0),
    };
  }

  async hasMainFeed(dataCollectionId: number): Promise<boolean> {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT id FROM feed_import WHERE data_collection_id = ? AND type IN ('data_feed', 'main') LIMIT 1`,
      [dataCollectionId]
    );
    return rows.length > 0;
  }
 
}

export const feedActivityService = new FeedActivityService();