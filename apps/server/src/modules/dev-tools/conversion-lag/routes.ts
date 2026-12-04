// apps/server/src/modules/dev-tools/conversion-lag/routes.ts
import express from 'express';
import { DevToolsGoogleAdsService } from './ConversionLagGoogleAdsService';
import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { log } from '../../../utils/log';

const router = express.Router();

router.post('/google-ads-query', async (req, res) => {
  try {
    const { websiteId, date } = req.body;

    if (!websiteId || !date) {
      return res.status(400).json({
        success: false,
        message: 'Website ID and date are required'
      });
    }

    const service = DevToolsGoogleAdsService.getInstance();
    const result = await service.getConversionLagData(websiteId, date);

    res.json(result);
  } catch (error)
  {
    log.error('conversion-lag', 'Error in dev-tools google-ads-query route:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
  return;
});

router.post('/process-all-websites', async (req, res) => {
  try {
    const { date } = req.body;

    if (!date) {
      return res.status(400).json({
        success: false,
        message: 'Date is required'
      });
    }

    const service = DevToolsGoogleAdsService.getInstance();
    const result = await service.processAllWebsites(date);

    res.json(result);
  } catch (error)
  {
    log.error('conversion-lag', 'Error in dev-tools process-all-websites route:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
  return;
});


router.post('/lag-comparison', async (req, res) => {
  try {
    const { clientId, websiteId } = req.body;

    // Build query to filter by client/website
    let baseQuery = `
      SELECT DISTINCT
         cla.account_id,
         w.name AS websiteName
       FROM conversion_lag_automation cla
       JOIN google_accounts g ON cla.account_id = g.id
       JOIN websites w ON g.site_id = w.id
    `;
    
    const whereClauses: string[] = [];
    const queryParams: string[] = [];

    if (clientId && clientId !== 'ALL') {
      whereClauses.push('w.client_id = ?');
      queryParams.push(clientId);
    }
    
    if (websiteId && websiteId !== 'ALL') {
      whereClauses.push('w.id = ?');
      queryParams.push(websiteId);
    }

    if (whereClauses.length > 0) {
      baseQuery += ' WHERE ' + whereClauses.join(' AND ');
    }
    
    baseQuery += ' ORDER BY w.name';

    // Get all account IDs and website names that have automation data
    const [automationAccountRows] = await argosPool.query<RowDataPacket[]>(
      baseQuery,
      queryParams
    );

    if (automationAccountRows.length === 0) {
      return res.json({
        success: true, 
        data: []
      });
    }

    const comparisonResults = [];

    for (const accountRow of automationAccountRows) {
      const accountId = accountRow.account_id;
      const websiteName = accountRow.websiteName;

      // Get automation data from argos pool (all 32 days)
      const [automationRows] = await argosPool.query<RowDataPacket[]>(
        `SELECT lag_days, search_lag, shopping_lag 
         FROM conversion_lag_automation 
         WHERE account_id = ? 
         ORDER BY lag_days`,
        [accountId]
      );

      // Create comparison data structure matching by lag_days
      const accountComparisonData = [];
      
      for (let lagDay = 0; lagDay < 32; lagDay++) {
        const automationRow = automationRows.find(row => row.lag_days === lagDay);

        accountComparisonData.push({
          lagDays: lagDay,
          automationSearchLag: automationRow?.search_lag || null,
          automationShoppingLag: automationRow?.shopping_lag || null,
        });
      }

      comparisonResults.push({
        accountId: accountId,
        websiteName: websiteName,
        data: accountComparisonData
      });
    }

    res.json({
      success: true,
      data: comparisonResults
    });

  } catch (error) {
    log.error('conversion-lag', 'Error in dev-tools lag-comparison route:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
  return;
});

export const conversionLagRoutes = router;