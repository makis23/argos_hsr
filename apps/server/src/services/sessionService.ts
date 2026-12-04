// apps/server/src/services/sessionService.ts
import { createHash } from 'crypto';
import {argosPool} from '../config/database';
import env from '../config/env';

export class SessionService {
  private generateToken(): string {
    return createHash('sha256')
      .update(`${Date.now()}-${Math.random()}-${env.SESSION_SECRET}`)
      .digest('hex');
  }

  async createSession(userId: number): Promise<string> {
    const token = this.generateToken();
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7); // 7 days from now

    await argosPool.query(
      'INSERT INTO session (user_id, session_token, expires_at) VALUES (?, ?, ?)',
      [userId, token, expiresAt]
    );

    return token;
  }

  async validateSession(token: string): Promise<number | null> {
    const [sessions] = await argosPool.query<any[]>(
      'SELECT user_id FROM session WHERE session_token = ? AND expires_at > NOW()',
      [token]
    );

    return sessions.length > 0 ? sessions[0].user_id : null;
  }

  async deleteSession(token: string): Promise<void> {
    await argosPool.query('DELETE FROM session WHERE session_token = ?', [token]);
  }

  async deleteUserSessions(userId: number): Promise<void> {
    await argosPool.query('DELETE FROM session WHERE user_id = ?', [userId]);
  }

  async cleanExpiredSessions(): Promise<void> {
    await argosPool.query('DELETE FROM session WHERE expires_at <= NOW()');
  }
}

export const sessionService = new SessionService();