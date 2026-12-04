// apps/server/src/modules/monitoring/routes.ts
import express, { Router } from 'express';
import { monitoringService } from './service';
import { checkModulePermission } from '../modulePermissions/middleware';
import { activityRoutes } from './routes/activityRoutes';

const router: Router = express.Router();
const MONITORING_MODULE_ID = "admin";

router.get('/sessions', checkModulePermission(MONITORING_MODULE_ID, 'access'), async (req, res) => {
  try {
    const sessions = await monitoringService.getSessions();
    return res.json({ success: true, data: sessions });
  } catch (error) {
    return res.status(500).json({ success: false, error: 'Failed to fetch sessions' });
  }
});

router.get('/user-activity', checkModulePermission(MONITORING_MODULE_ID, 'access'), async (req, res) => {
  try {
    const startDate = req.query.startDate as string | undefined;
    const endDate = req.query.endDate as string | undefined;
    const userActivity = await monitoringService.getUserActivity(startDate, endDate);
    return res.json({ success: true, data: userActivity });
  } catch (error) {
    return res.status(500).json({ success: false, error: 'Failed to fetch user activity data' });
  }
});
router.get('/feature-activity', checkModulePermission(MONITORING_MODULE_ID, 'access'), async (req, res) => {
  try {
    const startDate = req.query.startDate as string | undefined;
    const endDate = req.query.endDate as string | undefined;
    const featureActivity = await monitoringService.getFeatureActivity(startDate, endDate);
    return res.json({ success: true, data: featureActivity });
  } catch (error) {
    return res.status(500).json({ success: false, error: 'Failed to fetch feature activity data' });
  }
});








router.delete('/sessions/:sessionId', 
  checkModulePermission(MONITORING_MODULE_ID, 'admin'), 
  async (req, res) => {
    const sessionId = req.params.sessionId;
    if (!sessionId) {
      return res.status(400).json({ success: false, error: 'Session ID is required' });
    }
    
    try {
      await monitoringService.revokeSession(sessionId);
      return res.json({ success: true, message: 'Session revoked successfully' });
    } catch (error) {
      return res.status(500).json({ success: false, error: 'Failed to revoke session' });
    }
  }
);

router.use('/user-activity', activityRoutes);

export const monitoringRoutes: Router = router;