// apps/server/src/modules/dev-tools/alert-monitor/routes.ts
import express from 'express';
import { alertRunLogger, ChannelMode } from '../../jobs/services/alertRunLogger';

const router = express.Router();

const validModes: ChannelMode[] = ['uat', 'test', 'live'];

router.get('/latest', async (req, res) => {
  try {
    const mode = validModes.includes(req.query.mode as ChannelMode) ? req.query.mode as ChannelMode : undefined;
    const runs = await alertRunLogger.getLatestRuns(mode);
    res.json({ success: true, data: runs });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get('/stats', async (req, res) => {
  try {
    const mode = validModes.includes(req.query.mode as ChannelMode) ? req.query.mode as ChannelMode : undefined;
    const stats = await alertRunLogger.getStats(mode);
    res.json({ success: true, data: stats });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get('/channel-counts', async (_req, res) => {
  try {
    const counts = await alertRunLogger.getChannelModeCounts();
    res.json({ success: true, data: counts });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get('/history/:alertRuleId', async (req, res) => {
  try {
    const limit = parseInt(req.query.limit as string) || 20;
    const runs = await alertRunLogger.getRunHistory(req.params.alertRuleId, limit);
    res.json({ success: true, data: runs });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get('/run/:runId', async (req, res) => {
  try {
    const run = await alertRunLogger.getRunDetail(parseInt(req.params.runId));
    if (!run) {
      return res.status(404).json({ success: false, error: 'Run not found' });
    }
    res.json({ success: true, data: run });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
  return;
});

export const alertMonitorRoutes = router;