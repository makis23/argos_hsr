// apps/server/src/modules/accountStatus/routes.ts
import express, { Router } from 'express';
import { accountStatusService } from './service';
import { checkModulePermission } from '../modulePermissions/middleware';
import { log } from '../../../utils/log';

const router: Router = express.Router();
const ADMIN_MODULE_ID = "admin";

// Fetch account statuses
router.get('/accounts/status', 
  checkModulePermission(ADMIN_MODULE_ID, 'access'), 
  async (req, res) => {
    try {
      const accounts = await accountStatusService.getAccountStatuses();
      return res.json({ 
        success: true, 
        data: accounts 
      });
    } catch (error) {
      log.error('accountStatus', 'Error fetching accounts:', error);
      return res.status(500).json({
        success: false,
        error: 'Failed to fetch account statuses',
        details: error instanceof Error ? error.message : 'Unknown error'
      });
    }
});

// Update account status
router.put('/accounts/:id/status',
  checkModulePermission(ADMIN_MODULE_ID, 'admin'),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body;

      if (!id || !status) {
        return res.status(400).json({
          success: false,
          error: 'Missing required fields' 
        });
      }

      await accountStatusService.updateAccountStatus(id, status);
      return res.json({ success: true });

    } catch (error) {
      log.error('accountStatus', 'Error updating status:', error);
      return res.status(500).json({
        success: false,
        error: 'Failed to update account status',
        details: error instanceof Error ? error.message : 'Unknown error'
      });
    }
});

export const accountStatusRoutes: Router = router;