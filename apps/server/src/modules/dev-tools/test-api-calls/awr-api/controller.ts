// apps/server/src/modules/dev-tools/awr-api/controller.ts
import { Request, Response } from 'express';
import { awrApiService } from './service';
import { log } from '../../../../utils/log';

class AwrApiController {
  
  // Get all projects
  async getProjects(req: Request, res: Response): Promise<void> {
    try {
      const result = await awrApiService.getProjects();
      res.json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getProjects:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error'
      });
    }
  }

  // Get keywords
  async getKeywords(req: Request, res: Response): Promise<void> {
    try {
      const { clientId, websiteId, startDate, endDate, comparison } = req.query as {
        clientId: string;
        websiteId: string;
        startDate: string;
        endDate: string;
        comparison: string;
      };

      if (!clientId || !websiteId) {
        res.status(400).json({
          success: false,
          error: 'clientId and websiteId are required'
        });
        return;
      }

      const result = await awrApiService.getKeywords({
        clientId,
        websiteId,
        startDate,
        endDate,
        comparison
      });

      res.json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getKeywords:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error'
      });
    }
  }

  // Get rankings
  async getRankings(req: Request, res: Response): Promise<void> {
    try {
      const { clientId, websiteId, startDate, endDate, comparison } = req.query as {
        clientId: string;
        websiteId: string;
        startDate: string;
        endDate: string;
        comparison: string;
      };

      if (!clientId || !websiteId) {
        res.status(400).json({
          success: false,
          error: 'clientId and websiteId are required'
        });
        return;
      }

      const result = await awrApiService.getRankings({
        clientId,
        websiteId,
        startDate,
        endDate,
        comparison
      });

      res.json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getRankings:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error'
      });
    }
  }

  // Get competitors
  async getCompetitors(req: Request, res: Response): Promise<void> {
    try {
      const { clientId, websiteId, startDate, endDate, comparison } = req.query as {
        clientId: string;
        websiteId: string;
        startDate: string;
        endDate: string;
        comparison: string;
      };

      if (!clientId || !websiteId) {
        res.status(400).json({
          success: false,
          error: 'clientId and websiteId are required'
        });
        return;
      }

      const result = await awrApiService.getCompetitors({
        clientId,
        websiteId,
        startDate,
        endDate,
        comparison
      });

      res.json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getCompetitors:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error'
      });
    }
  }

  // Get domains
  async getDomains(req: Request, res: Response): Promise<void> {
    try {
      const { clientId, websiteId, startDate, endDate, comparison } = req.query as {
        clientId: string;
        websiteId: string;
        startDate: string;
        endDate: string;
        comparison: string;
      };

      if (!clientId || !websiteId) {
        res.status(400).json({
          success: false,
          error: 'clientId and websiteId are required'
        });
        return;
      }

      const result = await awrApiService.getDomains({
        clientId,
        websiteId,
        startDate,
        endDate,
        comparison
      });

      res.json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getDomains:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error'
      });
    }
  }

  
  // Get reports
  async getReports(req: Request, res: Response): Promise<void> {
    try {
      const { clientId, websiteId, startDate, endDate, comparison } = req.query as {
        clientId: string;
        websiteId: string;
        startDate: string;
        endDate: string;
        comparison: string;
      };

      if (!clientId || !websiteId) {
        res.status(400).json({
          success: false,
          error: 'clientId and websiteId are required'
        });
        return;
      }

      const result = await awrApiService.getReports({
        clientId,
        websiteId,
        startDate,
        endDate,
        comparison
      });

      res.json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getReports:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error'
      });
    }
  }

  // Get visibility
  async getVisibility(req: Request, res: Response): Promise<void> {
    try {
      const { clientId, websiteId, startDate, endDate, comparison } = req.query as {
        clientId: string;
        websiteId: string;
        startDate: string;
        endDate: string;
        comparison: string;
      };

      if (!clientId || !websiteId) {
        res.status(400).json({
          success: false,
          error: 'clientId and websiteId are required'
        });
        return;
      }

      const result = await awrApiService.getVisibility({
        clientId,
        websiteId,
        startDate,
        endDate,
        comparison
      });

      res.json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getVisibility:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error'
      });
    }
  }

  // Get keyword difficulty
  async getKeywordDifficulty(req: Request, res: Response): Promise<void> {
    try {
      const { clientId, websiteId, startDate, endDate, comparison } = req.query as {
        clientId: string;
        websiteId: string;
        startDate: string;
        endDate: string;
        comparison: string;
      };

      if (!clientId || !websiteId) {
        res.status(400).json({
          success: false,
          error: 'clientId and websiteId are required'
        });
        return;
      }

      const result = await awrApiService.getKeywordDifficulty({
        clientId,
        websiteId,
        startDate,
        endDate,
        comparison
      });

      res.json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getKeywordDifficulty:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error'
      });
    }
  }
}

export const awrApiController = new AwrApiController();