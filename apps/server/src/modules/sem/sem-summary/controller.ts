// apps/server/src/modules/sem/summary/controller.ts
import { Request, Response } from 'express';
import SemSummaryService from './service';
import { log } from '../../../utils/log';
class SemSummaryController {
  private semSummaryService: SemSummaryService;

  constructor() {
    this.semSummaryService = new SemSummaryService();
  }

  /**
   * Retrieves summary data.
   */
  getSummaryData = async (req: Request, res: Response) => {
    try {
      // Destructure request body and provide a default value for 'comparison'
      const { clientId, websiteId, startDate, endDate, comparison = 'year' } = req.body;

      // Check for required parameters.
      if (!clientId || !websiteId || !startDate || !endDate) {
        return res.status(400).json({
          success: false,
          error: 'Missing required parameters'
        });
      }

      //  START OF CACHE-BUSTING IMPLEMENTATION 
      // Set headers to explicitly forbid caching by browsers, proxies, and load balancers.
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      //  END OF CACHE-BUSTING IMPLEMENTATION 


      // Call the service with a type-safe filters object.
      const data = await this.semSummaryService.getSummaryData({
        clientId,
        websiteId,
        startDate,
        endDate,
        comparison
      });

      res.json({
        success: true,
        data
      });
    } catch (error) {
      log.error('sem-summary', 'Error in getSummaryData:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch summary data'
      });
    }
    return;
  }



  /**
   * Retrieves targets for a given website.
   * Changed to an arrow function to preserve 'this' context.
   */
  getTargets = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: 'Website ID is required'
        });
      }

      const targets = await this.semSummaryService.getReportingTargets(websiteId);

      res.json({
        success: true,
        data: targets
      });
    } catch (error) {
      log.error('sem-summary', 'Error in getTargets:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch targets'
      });
    }return;
  }

  /**
   * Retrieves reporting targets for a given website.
   */
  getReportingTargets = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: 'Website ID is required'
        });
      }

      const reportingTargets = await this.semSummaryService.getReportingTargets(websiteId);

      res.json({
        success: true,
        data: reportingTargets
      });
    } catch (error) {
      log.error('sem-summary', 'Error in getReportingTargets:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch reporting targets'
      });
    }
    return;
  }
}







export const semSummaryController = new SemSummaryController();