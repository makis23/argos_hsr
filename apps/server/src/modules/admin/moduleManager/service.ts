// apps/server/src/modules/admin/moduleManager/service.ts
import pool from '../../../config/database';
import type { RowDataPacket } from 'mysql2/promise';
import { ModuleData } from '@argos/types';
import type { PermissionChangeDelta } from '@argos/types';
import { recordPermissionChanges } from '../modulePermissions/changeLog';
import { log } from '../../../utils/log';

interface CreateModuleData {
  name: string;
  slug: string;
}

export class ModuleManagerService {
  async getModules(): Promise<ModuleData[]> {
    try {
      const [modules] = await pool.query(`
        SELECT 
          id,
          name,
          slug
        FROM module
        ORDER BY name ASC
      `);

      return modules as ModuleData[];
    } catch (error) {
      log.error('moduleManager', 'Database error in getModules:', error);
      throw error;
    }
  }

  async getAllUsers(): Promise<{ id: number }[]> {
    try {
      const [users] = await pool.query('SELECT id FROM user');
      return users as { id: number }[];
    } catch (error) {
      log.error('moduleManager', 'Database error in getAllUsers:', error);
      throw error;
    }
  }

  async createModule(moduleData: CreateModuleData): Promise<ModuleData> {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      // Insert the new module
      const [result] = await connection.query(
        `INSERT INTO module (
          name,
          slug
        ) VALUES (?, ?)`,
        [
          moduleData.name,
          moduleData.slug
        ]
      );

      const moduleId = (result as any).insertId;

      // Get all users to add permissions
      const users = await this.getAllUsers();

      // Create module_user_rel entries for all users
      if (users.length > 0) {
        const values = users.map(user => [user.id, moduleId, 0, 0]);
        
        const placeholders = values.map(() => '(?, ?, ?, ?)').join(', ');
        const flatValues = values.flat();
        
        await connection.query(
          `INSERT INTO module_user_rel 
           (user_id, module_id, permission_access, permission_admin) 
           VALUES ${placeholders}`,
          flatValues
        );
      }

      await connection.commit();

      return {
        id: moduleId,
        ...moduleData
      };
    } catch (error) {
      await connection.rollback();
      log.error('moduleManager', 'Database error in createModule:', error);
      throw error;
    } finally {
      connection.release();
    }
  }

  async updateModule(id: number, moduleData: CreateModuleData): Promise<void> {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      await connection.query(
        `UPDATE module 
         SET name = ?,
             slug = ?
         WHERE id = ?`,
        [
          moduleData.name,
          moduleData.slug,
          id
        ]
      );

      await connection.commit();
    } catch (error) {
      await connection.rollback();
      log.error('moduleManager', 'Database error in updateModule:', error);
      throw error;
    } finally {
      connection.release();
    }
  }

  async deleteModule(id: number, deletedBy: number | null): Promise<void> {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      // Read what is about to be revoked, before the DELETE removes it.
      // Only rows that actually granted something are worth logging — a
      // module deletion otherwise produces one row per user in the system.
      const [held] = await connection.query<RowDataPacket[]>(
        `SELECT user_id, permission_access, permission_admin
           FROM module_user_rel
          WHERE module_id = ?
            AND (permission_access = 1 OR permission_admin = 1)`,
        [id],
      );

      const deltas: PermissionChangeDelta[] = held.map((row) => ({
        userId: Number(row.user_id),
        moduleId: id,
        priorAccess: Boolean(row.permission_access),
        priorAdmin: Boolean(row.permission_admin),
        newAccess: false,
        newAdmin: false,
      }));

      // First delete related records in module_user_rel
      await connection.query('DELETE FROM module_user_rel WHERE module_id = ?', [id]);

      // Then delete the module
      await connection.query('DELETE FROM module WHERE id = ?', [id]);

      await recordPermissionChanges(connection, deltas, deletedBy, 'module_deleted');

      await connection.commit();
    } catch (error) {
      await connection.rollback();
      log.error('moduleManager', 'Database error in deleteModule:', error);
      throw error;
    } finally {
      connection.release();
    }
  }
}

export const moduleManagerService = new ModuleManagerService();