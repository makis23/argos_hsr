// apps/server/src/modules/dev-tools/google-ads-change-history/controller.ts

import { Request, Response } from 'express';
import { googleAdsChangeHistoryService } from './service';
import { log } from '../../../../utils/log';

class GoogleAdsChangeHistoryController {
  
  /**
   * Fetch change history from API (original endpoint - does not save to DB)
   */
  async fetchChangeHistory(req: Request, res: Response): Promise<void> {
    try {
      const { selectedDate, startDate, endDate, changeType } = req.body;

      let effectiveStartDate = startDate;
      let effectiveEndDate = endDate;

      if (!effectiveStartDate && selectedDate) {
        effectiveStartDate = selectedDate;
      }
      if (!effectiveEndDate && selectedDate) {
        effectiveEndDate = selectedDate;
      }

      if (!effectiveStartDate || !effectiveEndDate) {
        res.status(400).json({
          success: false,
          error: 'Date selection is required'
        });
        return;
      }

      log.info('Google Ads Change History', 'Fetching from API:', effectiveStartDate, 'to:', effectiveEndDate);

      const result = await googleAdsChangeHistoryService.fetchChangeHistory(
        effectiveStartDate, 
        effectiveEndDate, 
        changeType
      );

      res.json({
        success: true,
        data: result.changes,
        summary: result.summary
      });
    } catch (error: any) {
      log.error('Google Ads Change History', 'Error:', error);
      res.status(500).json({
        success: false,
        error: error.message || 'Failed to fetch change history'
      });
    }
  }

  /**
   * Sync change history from API to database
   */
  async syncToDatabase(req: Request, res: Response): Promise<void> {
    try {
      const { startDate, endDate, changeType } = req.body;

      if (!startDate || !endDate) {
        res.status(400).json({
          success: false,
          error: 'startDate and endDate are required'
        });
        return;
      }

      // Validate date range (API only allows 30 days)
      const start = new Date(startDate);
      const end = new Date(endDate);
      const diffDays = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
      
      if (diffDays > 30) {
        res.status(400).json({
          success: false,
          error: 'Date range cannot exceed 30 days (Google Ads API limitation)'
        });
        return;
      }

      // Set longer timeout for sync operations
      req.setTimeout(10 * 60 * 1000); // 10 minutes
      res.setTimeout(10 * 60 * 1000);

      log.info('Google Ads Change History', 'Syncing to database:', startDate, 'to:', endDate);

      const result = await googleAdsChangeHistoryService.syncToDatabase(
        startDate, 
        endDate, 
        changeType || 'ALL'
      );

      res.json({
        success: true,
        data: result
      });
    } catch (error: any) {
      log.error('Google Ads Change History', 'Sync error:', error);
      res.status(500).json({
        success: false,
        error: error.message || 'Failed to sync change history'
      });
    }
  }

  /**
   * Smart sync - only fetches data we don't already have
   */
  async smartSync(req: Request, res: Response): Promise<void> {
    try {
      // Set longer timeout for sync operations
      req.setTimeout(10 * 60 * 1000);
      res.setTimeout(10 * 60 * 1000);

      log.info('Google Ads Change History', 'Starting smart sync');

      const result = await googleAdsChangeHistoryService.smartSync();

      res.json({
        success: true,
        data: result
      });
    } catch (error: any) {
      log.error('Google Ads Change History', 'Smart sync error:', error);
      res.status(500).json({
        success: false,
        error: error.message || 'Failed to perform smart sync'
      });
    }
  }

  /**
   * Fetch stored records from database
   */
  async fetchFromDatabase(req: Request, res: Response): Promise<void> {
    try {
      const { 
        startDate, 
        endDate, 
        clientId, 
        websiteId, 
        accountId,
        resourceType, 
        operationType,
        assetType,
        userEmail,
        limit,
        offset 
      } = req.body;

      const filters = {
        startDate,
        endDate,
        clientId: clientId ? parseInt(clientId) : undefined,
        websiteId: websiteId ? parseInt(websiteId) : undefined,
        accountId,
        resourceType,
        operationType,
        assetType,
        userEmail,
        limit: limit ? parseInt(limit) : undefined, // No limit for database queries
        offset: offset ? parseInt(offset) : 0
      };

      const result = await googleAdsChangeHistoryService.fetchFromDatabase(filters);

      res.json({
        success: true,
        data: result.changes,
        summary: result.summary
      });
    } catch (error: any) {
      log.error('Google Ads Change History', 'Database fetch error:', error);
      res.status(500).json({
        success: false,
        error: error.message || 'Failed to fetch from database'
      });
    }
  }

  /**
   * Get database statistics
   */
  async getDatabaseStats(req: Request, res: Response): Promise<void> {
    try {
      const stats = await googleAdsChangeHistoryService.getDatabaseStats();

      res.json({
        success: true,
        data: stats
      });
    } catch (error: any) {
      log.error('Google Ads Change History', 'Stats error:', error);
      res.status(500).json({
        success: false,
        error: error.message || 'Failed to get database stats'
      });
    }
  }

  /**
   * Get sync history
   */
  async getSyncHistory(req: Request, res: Response): Promise<void> {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string) : 10;
      const history = await googleAdsChangeHistoryService.getSyncHistory(limit);

      res.json({
        success: true,
        data: history
      });
    } catch (error: any) {
      log.error('Google Ads Change History', 'Sync history error:', error);
      res.status(500).json({
        success: false,
        error: error.message || 'Failed to get sync history'
      });
    }
  }

  /**
   * Get date coverage information
   */
  async getDateCoverage(req: Request, res: Response): Promise<void> {
    try {
      const coverage = await googleAdsChangeHistoryService.getDateCoverage();

      res.json({
        success: true,
        data: coverage
      });
    } catch (error: any) {
      log.error('Google Ads Change History', 'Coverage error:', error);
      res.status(500).json({
        success: false,
        error: error.message || 'Failed to get date coverage'
      });
     }
  } 
}

export const googleAdsChangeHistoryController = new GoogleAdsChangeHistoryController();