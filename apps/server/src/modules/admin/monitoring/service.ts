// apps/server/src/modules/monitoring/service.ts
import argosPool from '../../../config/database';
import type { SessionData, FeatureActivity, UserActivity } from '@argos/types';
import { log } from '../../../utils/log';

function getMonday(): string {
  const d = new Date();
  const day = d.getDay();
  const diff = day === 0 ? 6 : day - 1;
  d.setDate(d.getDate() - diff);
  return d.toISOString().split('T')[0]!;
}

function getToday(): string {
  return new Date().toISOString().split('T')[0]!;
}






export class MonitoringService {
  async getSessions(): Promise<SessionData[]> {
    try {
      const [rows] = await argosPool.query(`
        SELECT 
          s.id,
          s.user_id,
          u.email as user_email,
          u.name as user_name,
          s.created_at,
          s.expires_at
        FROM session s
        JOIN user u ON s.user_id = u.id
        WHERE s.expires_at > NOW()
        ORDER BY s.created_at DESC
      `);

      return rows as SessionData[];
    } catch (error) {
      log.error('monitoring', 'Error fetching sessions:', error);
      throw error;
    }
  }

  async getUserActivity(startDate?: string, endDate?: string): Promise<UserActivity[]> {
    const effectiveStartDate = startDate || getMonday();
    const effectiveEndDate = endDate || getToday();
    try {
      // First, get all active users with session counts
     const [users] = await argosPool.query(`
        SELECT
          u.id,
          u.email,
          u.name,
          u.profile_picture,
          MAX(s.created_at) as last_active,
          COUNT(s.id) as session_count
        FROM user u
        LEFT JOIN session s ON u.id = s.user_id AND s.expires_at > NOW()
        GROUP BY u.id
        ORDER BY last_active DESC
      `);

      const userActivities: UserActivity[] = [];

      // For each user, get their sessions and feature usage
      for (const user of users as any[]) {
        // Get user's sessions
        const [sessions] = await argosPool.query(`
          SELECT
            id,
            user_id,
            created_at,
            expires_at
          FROM session
          WHERE user_id = ? AND expires_at > NOW()
          ORDER BY created_at DESC
        `, [user.id]);

        // Get user's feature usage with date filter
        let featureUsageQuery = `
          SELECT
            f.name as feature_name,
            m.name as module_name,
            COUNT(a.id) as visit_count,
            COALESCE(SUM(a.time_spent), 0) as total_time_spent,
            MAX(a.timestamp) as last_visited
          FROM user_activity a
          JOIN feature f ON a.feature_id = f.id
          JOIN module m ON f.module_id = m.id
          WHERE a.user_id = ?
        `;

        const queryParams: any[] = [user.id];

        featureUsageQuery += ` AND a.timestamp >= ? AND a.timestamp <= DATE_ADD(?, INTERVAL 1 DAY)`;
        queryParams.push(effectiveStartDate, effectiveEndDate);

        featureUsageQuery += `
          GROUP BY f.id
          ORDER BY last_visited DESC
        `;

        const [featureUsage] = await argosPool.query(featureUsageQuery, queryParams);

        // Get totals for this user with the same date filter
        let totalsQuery = `
          SELECT
            COUNT(a.id) as total_visits,
            COALESCE(SUM(a.time_spent), 0) as total_time_spent
          FROM user_activity a
          WHERE a.user_id = ?
        `;

        const totalsParams: any[] = [user.id];

        totalsQuery += ` AND a.timestamp >= ? AND a.timestamp <= DATE_ADD(?, INTERVAL 1 DAY)`;
        totalsParams.push(effectiveStartDate, effectiveEndDate);

        const [totalsResult] = await argosPool.query(totalsQuery, totalsParams);
        const totals = (totalsResult as any[])[0] || { total_visits: 0, total_time_spent: 0 };

        userActivities.push({
          id: user.id,
          email: user.email,
          name: user.name,
          profile_picture: user.profile_picture,
          last_active: user.last_active,
          session_count: user.session_count,
          sessions: sessions as any[],
          feature_usage: featureUsage as any[],
          total_visits: totals.total_visits,
          total_time_spent: totals.total_time_spent
        });
      }

      return userActivities;
    } catch (error) {
      log.error('monitoring', 'Error fetching user activity:', error);
      throw error;
    }
  }


async getFeatureActivity(startDate?: string, endDate?: string): Promise<FeatureActivity[]> {
  const effectiveStartDate = startDate || getMonday();
  const effectiveEndDate = endDate || getToday();
  try {
    let query = `
      SELECT
        f.name as feature_name,
        m.name as module_name,
        COUNT(DISTINCT a.user_id) as total_users,
        COUNT(a.id) as total_visits,
        COALESCE(SUM(a.time_spent), 0) as total_time_spent,
        CASE
          WHEN COUNT(a.id) > 0 THEN COALESCE(SUM(a.time_spent), 0) / COUNT(a.id)
          ELSE 0
        END as avg_time_per_visit,
        MAX(a.timestamp) as last_activity
      FROM user_activity a
      JOIN feature f ON a.feature_id = f.id
      JOIN module m ON f.module_id = m.id
    `;

    const params: any[] = [];

    query += ` WHERE a.timestamp >= ? AND a.timestamp <= DATE_ADD(?, INTERVAL 1 DAY)`;
    params.push(effectiveStartDate, effectiveEndDate);

    query += `
      GROUP BY f.id, m.id
      ORDER BY total_visits DESC
    `;

    const [rows] = await argosPool.query(query, params);
    return rows as FeatureActivity[];
  } catch (error) {
    log.error('monitoring', 'Error fetching feature activity:', error);
    throw error;
  }
}
    async revokeSession(sessionId: string): Promise<void> {
    try {
      // Delete the session from the database
      const [result] = await argosPool.query('DELETE FROM session WHERE id = ?', [sessionId]);
      
      if ((result as any).affectedRows === 0) {
        throw new Error('Session not found');
      }
    } catch (error) {
      log.error('monitoring', 'Error revoking session:', error);
      throw error;
    }
  }

  async revokeAllUserSessions(userId: number): Promise<void> {
    try {
      await argosPool.query('DELETE FROM session WHERE user_id = ?', [userId]);
    } catch (error) {
      log.error('monitoring', 'Error revoking all user sessions:', error);
      throw error;
    }
  }
}

export const monitoringService = new MonitoringService();