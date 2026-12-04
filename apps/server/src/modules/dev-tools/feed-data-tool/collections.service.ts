// apps/server/src/modules/dev-tools/feed-data-tool/collections.service.ts

import { argosPool } from '../../../config/database';
import { RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import {
  deleteExportsCascade,
  deleteCollectionStrays,
  exportIdsForCollection,
} from './export-cascade';

export interface FeedDataCollectionRow extends RowDataPacket {
  id: number;
  client_id: number;
  group_id: number | null;
  name: string;
  created_at: Date;
  updated_at: Date;
  group_name?: string;
}

export class FeedCollectionsService {
  async getDataCollections(): Promise<FeedDataCollectionRow[]> {
    const [rows] = await argosPool.query<FeedDataCollectionRow[]>(
      `SELECT dc.*, g.name as group_name 
       FROM feed_data_collection dc
       LEFT JOIN feed_group g ON dc.group_id = g.id
       ORDER BY g.name ASC, dc.name ASC`
    );
    return rows;
  }

  async getDataCollection(collectionId: number): Promise<FeedDataCollectionRow | null> {
    const [rows] = await argosPool.query<FeedDataCollectionRow[]>(
      `SELECT dc.*, g.name as group_name 
       FROM feed_data_collection dc
       LEFT JOIN feed_group g ON dc.group_id = g.id
       WHERE dc.id = ?`,
      [collectionId]
    );
    return rows[0] || null;
  }

  async createDataCollection(name: string, groupId?: number | null): Promise<FeedDataCollectionRow> {
    const [result] = await argosPool.query<ResultSetHeader>(
      `INSERT INTO feed_data_collection (client_id, group_id, name) VALUES (1, ?, ?)`,
      [groupId !== undefined ? groupId : null, name]
    );
    const [rows] = await argosPool.query<FeedDataCollectionRow[]>(
      `SELECT dc.*, g.name as group_name 
       FROM feed_data_collection dc
       LEFT JOIN feed_group g ON dc.group_id = g.id
       WHERE dc.id = ?`,
      [result.insertId]
    );
    return rows[0]!;
  }

  async updateDataCollection(collectionId: number, name: string, groupId?: number | null): Promise<FeedDataCollectionRow> {
    await argosPool.query(
      `UPDATE feed_data_collection SET name = ?, group_id = ?, updated_at = NOW() WHERE id = ?`,
      [name, groupId !== undefined ? groupId : null, collectionId]
    );
    const [rows] = await argosPool.query<FeedDataCollectionRow[]>(
      `SELECT dc.*, g.name as group_name 
       FROM feed_data_collection dc
       LEFT JOIN feed_group g ON dc.group_id = g.id
       WHERE dc.id = ?`,
      [collectionId]
    );
    return rows[0]!;
  }

  /**
   * Delete a collection and everything that belongs to it.
   *
   * This used to be the single DELETE below. feed_export has no foreign key to
   * feed_data_collection — unlike the seven tables that do and cascade on their
   * own — so its exports survived the collection and kept running on schedule
   * against data that no longer existed. The same is true of the three stray
   * tables. All of it goes in one transaction: a half-applied cascade would
   * produce exactly the orphans this exists to prevent.
   */
  async deleteDataCollection(collectionId: number): Promise<void> {
    const connection = await argosPool.getConnection();
    try {
      await connection.beginTransaction();

      const exportIds = await exportIdsForCollection(connection, collectionId);
      await deleteExportsCascade(connection, exportIds);
      await deleteCollectionStrays(connection, collectionId);

      await connection.query(`DELETE FROM feed_data_collection WHERE id = ?`, [collectionId]);

      await connection.commit();
    } catch (error) {
      // A rollback that itself fails must not mask the original error, and must
      // not skip the release below.
      try {
        await connection.rollback();
      } catch {
        // Intentionally ignored — the error being thrown is the useful one.
      }
      throw error;
    } finally {
      connection.release();
    }
  }
}

export const feedCollectionsService = new FeedCollectionsService();