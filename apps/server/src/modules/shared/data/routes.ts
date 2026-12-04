// apps/server/src/modules/shared/data/routes.ts
import express, { Router, Request, Response } from 'express';
import { SharedLagService } from './LagService';
import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { log } from '../../../utils/log';

const router: Router = express.Router();

// Get Google account lag data for a client/website
router.post('/lag/google-accounts', async (req: Request, res: Response) => {
  try {
    const { clientId, websiteId } = req.body;
    
    if (!clientId) {
      return res.status(400).json({
        success: false,
        error: 'Client ID is required'
      });
    }

    // Get Google account IDs for the client/website
   let query = `
    SELECT g.id as googleAccountId
FROM google_accounts g
JOIN websites s ON g.site_id = s.id
WHERE g.start_date IS NOT NULL 
  AND CAST(g.start_date AS CHAR) != '<NA>'
  AND (g.end_date IS NULL OR CAST(g.end_date AS CHAR) = '<NA>')`
  
  ;
    
    const params: any[] = [];
    
    if (websiteId && websiteId !== 'ALL') {
      query += ' AND s.id = ?';
      params.push(websiteId);
    } else {
      query += ' AND s.client_id = ?';
      params.push(clientId);
    }
    
    const [accountRows] = await argosPool.query<RowDataPacket[]>(query, params);
    const accountIds = accountRows.map(row => row.googleAccountId.toString().replace(/-/g, ''));
    
    if (accountIds.length === 0) {
      return res.json({
        success: true,
        data: {}
      });
    }

    // Get lag adjustments using the shared service
    const lagService = SharedLagService.getInstance();
    const lagData = await lagService.getGoogleLagAdjustments(accountIds);
    
    res.json({
      success: true,
      data: lagData
    });
  } catch (error) {
    log.error('data', 'Error fetching Google lag data:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch lag data'
    });
  }
  return;
});







router.post('/lag/microsoft-accounts', async (req: Request, res: Response) => {
  try {
    const { clientId, websiteId } = req.body;
    
    if (!clientId) {
      return res.status(400).json({
        success: false,
        error: 'Client ID is required'
      });
    }
 
    let query = `
      SELECT b.id as bingAccountId
      FROM bing_accounts b
      JOIN websites s ON b.site_id = s.id
      WHERE b.start_date IS NOT NULL 
        AND CAST(b.start_date AS CHAR) != '<NA>'`;
    
    const params: any[] = [];
    
    if (websiteId && websiteId !== 'ALL') {
      query += ' AND s.id = ?';
      params.push(websiteId);
    } else {
      query += ' AND s.client_id = ?';
      params.push(clientId);
    }
    
    const [accountRows] = await argosPool.query<RowDataPacket[]>(query, params);
    const accountIds = accountRows.map(row => String(row.bingAccountId));
    
    if (accountIds.length === 0) {
      return res.json({
        success: true,
        data: {}
      });
    }
 
    const lagService = SharedLagService.getInstance();
    const lagData = await lagService.getMicrosoftLagAdjustments(accountIds);
    
    res.json({
      success: true,
      data: lagData
    });
  } catch (error) {
    log.error('data', 'Error fetching Microsoft lag data:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch Microsoft lag data'
    });
  }
  return;
});

router.post('/lag/by-account-ids', async (req: Request, res: Response) => {
  try {
    const { accountIds } = req.body;

    if (!Array.isArray(accountIds) || accountIds.length === 0) {
      return res.status(400).json({ success: false, error: 'accountIds array is required' });
    }

    const lagService = SharedLagService.getInstance();
    const lagData = await lagService.getGoogleLagAdjustments(accountIds);

    res.json({ success: true, data: lagData });
  } catch (error) {
    log.error('data', 'Error fetching lag data by account IDs:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch lag data' });
  }
  return;
});

export const dataRoutes = router;