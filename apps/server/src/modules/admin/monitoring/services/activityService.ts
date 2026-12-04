// apps/server/src/services/activityService.ts
import argosPool from '../../../../config/database';
import { log } from '../../../../utils/log';

export class ActivityService {
  /**
   * Track user activity on a feature
   * @param userId User ID
   * @param featureSlug Feature slug
   * @param timeSpent Time spent in seconds
   */
  async trackActivity(userId: number, featureSlug: string, timeSpent: number): Promise<void> {
    try {
      // First get the feature ID
      const [features] = await argosPool.query(
        'SELECT id FROM feature WHERE slug = ?',
        [featureSlug]
      );
      
      const featureRows = features as any[];
      
      if (featureRows.length === 0) {
        throw new Error(`Feature with slug '${featureSlug}' not found`);
      }
      
      const featureId = featureRows[0].id;
      
      // Record the activity
      await argosPool.query(
        `INSERT INTO user_activity (user_id, feature_id, time_spent)
         VALUES (?, ?, ?)`,
        [userId, featureId, timeSpent]
      );
    } catch (error) {
      log.error('monitoring', 'Error tracking user activity:', error);
      throw error;
    }
  }
}

export const activityService = new ActivityService();