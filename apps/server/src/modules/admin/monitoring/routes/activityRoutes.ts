// apps/server/src/modules/admin/monitoring/routes/activityRoutes.ts
import express from 'express';
import { activityService } from '../services/activityService';
import { log } from '../../../../utils/log';

const router = express.Router();

// Simple status endpoint to check if activity tracking is available
router.get('/status', (req, res) => {
  res.json({ success: true, message: 'Activity tracking is available' });
});

// Track user activity
router.post('/track', async (req, res) => {
  try {
    const { featureSlug, timeSpent } = req.body;
    
    if (!featureSlug || typeof timeSpent !== 'number') {
      return res.status(400).json({ 
        success: false, 
        error: 'Invalid data. Required: featureSlug (string) and timeSpent (number)' 
      });
    }
    
    if (!req.user?.id) {
      return res.status(401).json({ success: false, error: 'User not authenticated' });
    }
    
    await activityService.trackActivity(
      parseInt(req.user.id), 
      featureSlug, 
      timeSpent
    );
    
    return res.json({ success: true });
  } catch (error) {
    log.error('monitoring', 'Error tracking activity:', error);
    return res.status(500).json({ success: false, error: 'Failed to track activity' });
  }
});

export const activityRoutes = router;