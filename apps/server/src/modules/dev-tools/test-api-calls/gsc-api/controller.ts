// apps/server/src/modules/dev-tools/gsc-api/controller.ts
import { Request, Response } from 'express';
import { gscApiService } from './service';
import { log } from '../../../../utils/log';

class GscApiController {
  
  // Get all sites
  async getSites(req: Request, res: Response): Promise<void> {
    try {
      const result = await gscApiService.getSites();
      res.json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getSites:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error'
      });
    }
  }

  // Get search analytics (GET method)
  async getSearchAnalytics(req: Request, res: Response): Promise<void> {
    try {
      const { clientId, websiteId, startDate, endDate, dimensions } = req.query as {
        clientId: string;
        websiteId: string;
        startDate: string;
        endDate: string;
        dimensions: string;
      };

      if (!clientId || !websiteId) {
        res.status(400).json({
          success: false,
          error: 'clientId and websiteId are required'
        });
        return;
      }

      // Parse dimensions if provided as comma-separated string
      const parsedDimensions = dimensions ? dimensions.split(',') : ['query'];

      const result = await gscApiService.getSearchAnalytics({
        clientId,
        websiteId,
        startDate,
        endDate,
        dimensions: parsedDimensions
      });

      res.json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getSearchAnalytics:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error'
      });
    }
  }



  async getMarketingDashboard(req: Request, res: Response): Promise<void> {
    try {
      const { clientId, websiteId, startDate, endDate, comparison } = req.body;
  
      if (!clientId || !websiteId || !startDate || !endDate) {
        res.status(400).json({
          success: false,
          error: 'clientId, websiteId, startDate, and endDate are required'
        });
        return;
      }
  
      const result = await gscApiService.getMarketingDashboardData({
        clientId,
        websiteId,
        startDate,
        endDate,
        comparison: comparison || 'year'
      });
  
      res.json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getMarketingDashboard:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error'
      });
    }
  }
  
  
  
  
  
  
  




  // Post search analytics (POST method with body)
  async postSearchAnalytics(req: Request, res: Response): Promise<void> {
    try {
      const { clientId, websiteId, startDate, endDate, dimensions, searchType, rowLimit, startRow } = req.body;

      if (!clientId || !websiteId) {
        res.status(400).json({
          success: false,
          error: 'clientId and websiteId are required'
        });
        return;
      }

      const result = await gscApiService.postSearchAnalytics({
        clientId,
        websiteId,
        startDate,
        endDate,
        dimensions: dimensions || ['query'],
        searchType: searchType || 'web',
        rowLimit: rowLimit || 1000,
        startRow: startRow || 0
      });

      res.json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in postSearchAnalytics:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error'
      });
    }
  }












  // Get sitemaps
  async getSitemaps(req: Request, res: Response): Promise<void> {
    try {
      const { clientId, websiteId } = req.query as {
        clientId: string;
        websiteId: string;
      };

      if (!clientId || !websiteId) {
        res.status(400).json({
          success: false,
          error: 'clientId and websiteId are required'
        });
        return;
      }

      const result = await gscApiService.getSitemaps({
        clientId,
        websiteId
      });

      res.json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getSitemaps:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error'
      });
    }
  }

  // Get URL inspection (GET method)
  async getUrlInspection(req: Request, res: Response): Promise<void> {
    try {
      const { clientId, websiteId, inspectionUrl } = req.query as {
        clientId: string;
        websiteId: string;
        inspectionUrl: string;
      };

      if (!clientId || !websiteId || !inspectionUrl) {
        res.status(400).json({
          success: false,
          error: 'clientId, websiteId, and inspectionUrl are required'
        });
        return;
      }

      const result = await gscApiService.getUrlInspection({
        clientId,
        websiteId,
        inspectionUrl
      });

      res.json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getUrlInspection:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error'
      });
    }
  }

  // Post URL inspection (POST method with body)
  async postUrlInspection(req: Request, res: Response): Promise<void> {
    try {
      const { clientId, websiteId, inspectionUrl, ...additionalParams } = req.body;

      if (!clientId || !websiteId || !inspectionUrl) {
        res.status(400).json({
          success: false,
          error: 'clientId, websiteId, and inspectionUrl are required'
        });
        return;
      }

      const result = await gscApiService.getUrlInspection({
        clientId,
        websiteId,
        inspectionUrl,
        ...additionalParams
      });

      res.json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in postUrlInspection:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error'
      });
    }
  }
}

export const gscApiController = new GscApiController();