// apps/server/src/modules/argos-v3/client-management/controllers/competitors.controller.ts
import { Request, Response } from 'express';
import { competitorsService } from '../services';
import { log } from '../../../../utils/log';

class CompetitorsController {
  getCompetitors = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;
      if (!websiteId) {
        return res.status(400).json({ success: false, error: 'Website ID is required' });
      }
      const competitors = await competitorsService.getCompetitors(parseInt(websiteId));
      res.json({ success: true, data: competitors });
    } catch (error) {
      log.error('client-management', 'Error in getCompetitors:', error);
      res.status(500).json({ success: false, error: 'Failed to fetch competitors' });
    }
    return;
  };

  addCompetitor = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;
      const { domain, domains } = req.body;

      if (!websiteId) {
        return res.status(400).json({ success: false, error: 'Website ID is required' });
      }

      // Handle both single domain (legacy) and array of domains
      const domainsList: string[] = Array.isArray(domains) 
        ? domains 
        : domain ? [domain] : [];

      if (domainsList.length === 0) {
        return res.status(400).json({ success: false, error: 'At least one domain is required' });
      }

      const result = await competitorsService.addCompetitors(parseInt(websiteId), domainsList);

      res.json({ success: true, data: result });
    } catch (error) {
      log.error('client-management', 'Error in addCompetitor:', error);
      res.status(500).json({ success: false, error: 'Failed to add competitor(s)' });
    }
    return;
  };

  toggleIsPrimary = async (req: Request, res: Response) => {
    try {
      const { competitorId } = req.params;
      if (!competitorId) {
        return res.status(400).json({ success: false, error: 'Competitor ID is required' });
      }
      const result = await competitorsService.toggleIsPrimary(parseInt(competitorId));
      res.json({ success: true, data: result });
    } catch (error) {
      log.error('client-management', 'Error in toggleIsPrimary:', error);
      res.status(500).json({ success: false, error: 'Failed to toggle is_primary' });
    }
    return;
  };

  removeCompetitor = async (req: Request, res: Response) => {
    try {
      const { competitorId } = req.params;
      if (!competitorId) {
        return res.status(400).json({ success: false, error: 'Competitor ID is required' });
      }
      await competitorsService.removeCompetitor(parseInt(competitorId));
      res.json({ success: true });
    } catch (error) {
      log.error('client-management', 'Error in removeCompetitor:', error);
      res.status(500).json({ success: false, error: 'Failed to remove competitor' });
    }
    return;
  };
}

export const competitorsController = new CompetitorsController();