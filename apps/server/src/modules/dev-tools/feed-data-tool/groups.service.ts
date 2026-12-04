// apps/server/src/modules/dev-tools/feed-data-tool/groups.service.ts

import { argosPool } from '../../../config/database';
import { RowDataPacket, ResultSetHeader } from 'mysql2/promise';

export interface FeedGroupRow extends RowDataPacket {
  id: number;
  client_id: number;
  name: string;
  created_at: Date;
  updated_at: Date;
}

export class FeedGroupsService {
  async getGroups(): Promise<FeedGroupRow[]> {
    const [rows] = await argosPool.query<FeedGroupRow[]>(
      `SELECT * FROM feed_group ORDER BY name ASC`
    );
    return rows;
  }


  async createGroup(name: string): Promise<FeedGroupRow> {
    const [result] = await argosPool.query<ResultSetHeader>(
      `INSERT INTO feed_group (name, client_id) VALUES (?, ?)`,
      [name, 'default']
    );
    const [rows] = await argosPool.query<FeedGroupRow[]>(
      `SELECT * FROM feed_group WHERE id = ?`,
      [result.insertId]
    );
    return rows[0]!;
  }

  
  async updateGroup(groupId: number, name: string): Promise<FeedGroupRow> {
    await argosPool.query(
      `UPDATE feed_group SET name = ?, updated_at = NOW() WHERE id = ?`,
      [name, groupId]
    );
    const [rows] = await argosPool.query<FeedGroupRow[]>(
      `SELECT * FROM feed_group WHERE id = ?`,
      [groupId]
    );
    return rows[0]!;
  }

  async deleteGroup(groupId: number): Promise<void> {
    await argosPool.query(`DELETE FROM feed_group WHERE id = ?`, [groupId]);
  }
}

export const feedGroupsService = new FeedGroupsService();