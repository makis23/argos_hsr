// apps/server/src/services/userService.ts
import {argosPool} from '../config/database';
import { User } from '@argos/types';
import { log } from '../utils/log';

export async function getFirstUser(): Promise<User | null> {
  try {
    const [rows] = await argosPool.query('SELECT id, email, name FROM user WHERE id = 1');
    const users = rows as any[];

    if (users.length === 0) {
      return null;
    }

    const user = users[0];
    return {
      id: user.id.toString(),
      email: user.email,
      name: user.name || 'Unknown'
    };
  } catch (error) {
    log.error('userService', 'Error fetching user:', error);
    throw error;
  }
}
