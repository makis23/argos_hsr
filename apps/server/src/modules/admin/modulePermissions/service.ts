// apps/server/src/modules/admin/modulePermissions/service.ts
import {argosPool} from '../../../config/database';
import { ModuleData, UserPermissionData } from '@argos/types';
import { RowDataPacket } from 'mysql2/promise';
import { diffPermissions } from './permissionDiff';
import { readPriorPermissions, recordPermissionChanges } from './changeLog';
import { log } from '../../../utils/log';

interface DbUser extends RowDataPacket {
 id: number;
 email: string;
 name: string | null;
 profile_picture: string | null;
}

interface DbPermission extends RowDataPacket {
 user_id: number;
 module_id: number;
 permission_access: number;
 permission_admin: number; 
}

interface PermissionUpdateData {
  userId: number;
  moduleId: number;
  access: boolean;
  admin: boolean;
}

export class PermissionService {
 async getUsers(): Promise<UserPermissionData[]> {
   try {
     const [users] = await argosPool.query<DbUser[]>(`
       SELECT u.id, u.email, u.name, u.profile_picture
       FROM user u
       ORDER BY u.name ASC, u.email ASC
     `);

     const [permissions] = await argosPool.query<DbPermission[]>(`
       SELECT user_id, module_id, permission_access, permission_admin 
       FROM module_user_rel
     `);

     log.info('modulePermissions', 'Users from DB:', users);
     log.info('modulePermissions', 'Permissions from DB:', permissions); 

     return users.map((user): UserPermissionData => {
       const userPermissions: { [key: string]: { access: boolean; admin: boolean } } = {};

       permissions
         .filter((p) => p.user_id === user.id)
         .forEach((p) => {
           userPermissions[p.module_id] = {
             access: Boolean(p.permission_access),
             admin: Boolean(p.permission_admin),
           };
         });

       return {
         id: user.id,
         email: user.email,
         name: user.name || '',
         profilePicture: user.profile_picture || undefined,
         modulePermissions: userPermissions, 
       };
     });
   } catch (error) {
     log.error('modulePermissions', 'Error in getUsers:', error);
     throw error;
   }
 }

 async getModules(): Promise<ModuleData[]> {
   try {
     const [modules] = await argosPool.query(`
       SELECT 
         id,
         name,
         slug,
         color_dark_primary as colorDarkPrimary,
         color_dark_secondary as colorDarkSecondary,
         color_light_primary as colorLightPrimary,
         color_light_secondary as colorLightSecondary
       FROM module
       ORDER BY name ASC
     `);

     return modules as ModuleData[];
   } catch (error) {
     log.error('modulePermissions', 'Error fetching modules:', error);
     throw error;
   }
 }

 async getUserModulePermissions(
   userId: string,
 ): Promise<Map<number, { access: boolean; admin: boolean }>> {
   try {
     const [permissions] = await argosPool.query<DbPermission[]>(
       `
       SELECT module_id, permission_access, permission_admin 
       FROM module_user_rel 
       WHERE user_id = ?
     `,
       [userId],
     );

     const permissionMap = new Map<number, { access: boolean; admin: boolean }>();
     permissions.forEach((p) => {
       permissionMap.set(p.module_id, {
         access: Boolean(p.permission_access),
         admin: Boolean(p.permission_admin),
       });
     });

     return permissionMap;
   } catch (error) {
     log.error('modulePermissions', 'Error fetching user permissions:', error);
     throw error;
   }
 }

 async updatePermissions(
   permissions: PermissionUpdateData[],
   changedBy: number,
 ): Promise<void> {
   const connection = await argosPool.getConnection();
   try {
     await connection.beginTransaction();

     // Read prior state inside the transaction, before writing, so the diff
     // is computed against exactly the state these writes replace.
     const userIds = [...new Set(permissions.map((p) => p.userId))];
     const prior = await readPriorPermissions(connection, userIds);

     const deltas = diffPermissions(
       prior,
       permissions.map((p) => ({
         userId: p.userId,
         moduleId: p.moduleId,
         access: p.access,
         admin: p.admin,
       })),
     );

     for (const permission of permissions) {
       await connection.query(
         `
         INSERT INTO module_user_rel (user_id, module_id, permission_access, permission_admin)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           permission_access = VALUES(permission_access),
           permission_admin = VALUES(permission_admin)
       `,
         [
           permission.userId,
           permission.moduleId,
           permission.access ? 1 : 0,
           permission.admin ? 1 : 0,
         ],
       );
     }

     await recordPermissionChanges(connection, deltas, changedBy, 'permission_manager');

     await connection.commit();
   } catch (error) {
     await connection.rollback();
     log.error('modulePermissions', 'Error updating permissions:', error);
     throw error;
   } finally {
     connection.release();
   }
 }
}

export const permissionService = new PermissionService();