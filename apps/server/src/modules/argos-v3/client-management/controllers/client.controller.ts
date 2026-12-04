// apps/server/src/modules/argos-v3/client-management/controllers/client.controller.ts
import { Request, Response } from 'express';
import { clientService } from '../services';
import { log } from '../../../../utils/log';

class ClientController {
  /**
   * Get all clients
   */
  getClients = async (req: Request, res: Response) => {
    try {
      const clients = await clientService.getClients();

      res.json({
        success: true,
        data: clients,
      });
    } catch (error) {
      log.error('client-management', 'Error in getClients:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch clients',
      });
    }
  };

  /**
   * Create a new client
   */
  createClient = async (req: Request, res: Response) => {
    try {
      const { name, status, business_type } = req.body;
      const userId = req.user?.id ? parseInt(req.user.id) : undefined;

      if (!name || !status || !business_type) {
        return res.status(400).json({
          success: false,
          error: 'Missing required fields: name, status, business_type',
        });
      }

      const result = await clientService.createClient(
        {
          name,
          status,
          business_type,
        },
        userId,
      );

      res.json({
        success: true,
        data: result,
      });
    } catch (error) {
      log.error('client-management', 'Error in createClient:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to create client',
      });
    }
    return;
  };

  /**
   * Get all websites for a client
   */
  getClientWebsites = async (req: Request, res: Response) => {
    try {
      const { clientId } = req.params;

      if (!clientId) {
        return res.status(400).json({
          success: false,
          error: 'Client ID is required',
        });
      }

      const websites = await clientService.getClientWebsites(parseInt(clientId));

      res.json({
        success: true,
        data: websites,
      });
    } catch (error) {
      log.error('client-management', 'Error in getClientWebsites:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch websites',
      });
    }
    return;
  };

  /**
   * Create a new website
   */
  createWebsite = async (req: Request, res: Response) => {
    try {
      const { client_id, name, domain, platform, seo_only } = req.body;
      const userId = req.user?.id ? parseInt(req.user.id) : undefined;

      if (!client_id || !name || !domain || !platform) {
        return res.status(400).json({
          success: false,
          error: 'Missing required fields: client_id, name, domain, platform',
        });
      }

      const result = await clientService.createWebsite(
        {
          client_id: parseInt(client_id),
          name,
          domain,
          platform,
          seo_only,
        },
        userId,
      );

      res.json({
        success: true,
        data: result,
      });
    } catch (error) {
      log.error('client-management', 'Error in createWebsite:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to create website',
      });
    }
    return;
  };

  /**
   * Get onboarding status for a website
   */
  getOnboardingStatus = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: 'Website ID is required',
        });
      }

      const status = await clientService.getOnboardingStatus(parseInt(websiteId));

      res.json({
        success: true,
        data: status,
      });
    } catch (error) {
      log.error('client-management', 'Error in getOnboardingStatus:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch onboarding status',
      });
    }
    return;
  };

  /**
   * Update client status (Active/Inactive)
   */
  updateClientStatus = async (req: Request, res: Response) => {
    try {
      const { clientId } = req.params;
      const { status } = req.body;

      if (!clientId) {
        return res.status(400).json({
          success: false,
          error: 'Client ID is required',
        });
      }

      if (!status || !['Active', 'Inactive'].includes(status)) {
        return res.status(400).json({
          success: false,
          error: 'Valid status is required (Active or Inactive)',
        });
      }

      await clientService.updateClientStatus(parseInt(clientId), status);

      res.json({
        success: true,
      });
    } catch (error) {
      log.error('client-management', 'Error in updateClientStatus:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to update client status',
      });
    }
    return;
  };

  /**
   * Get website basic info
   */
  getWebsiteBasicInfo = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: 'Website ID is required',
        });
      }

      const websiteInfo = await clientService.getWebsiteBasicInfo(parseInt(websiteId));

      res.json({
        success: true,
        data: websiteInfo,
      });
    } catch (error) {
      log.error('client-management', 'Error in getWebsiteBasicInfo:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch website info',
      });
    }
    return;
  };

  /**
   * Save basic info for a website
   */
  saveBasicInfo = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;
      const { name, domain, platform, seo_only } = req.body;
      const userId = req.user?.id ? parseInt(req.user.id) : undefined;

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: 'Website ID is required',
        });
      }

      if (!name || !domain || !platform) {
        return res.status(400).json({
          success: false,
          error: 'Missing required fields: name, domain, platform',
        });
      }

      await clientService.updateWebsiteBasicInfo(
        parseInt(websiteId),
        {
          name,
          domain,
          platform,
          seo_only,
        },
        userId,
      );

      res.json({
        success: true,
      });
    } catch (error) {
      log.error('client-management', 'Error in saveBasicInfo:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to save basic info',
      });
    }
    return;
  };

  /**
   * Save SEO start date for a website
   */
  saveSeoStartDate = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;
      const { seo_start } = req.body;
      const userId = req.user?.id ? parseInt(req.user.id) : undefined;

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: 'Website ID is required',
        });
      }

      await clientService.updateSeoStartDate(parseInt(websiteId), seo_start, userId);

      res.json({
        success: true,
      });
    } catch (error) {
      log.error('client-management', 'Error in saveSeoStartDate:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to save SEO start date',
      });
    }
    return;
  };

  /**
   * Save SEO end date for a website
   */
  saveSeoEndDate = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;
      const { seo_end } = req.body;
      const userId = req.user?.id ? parseInt(req.user.id) : undefined;

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: 'Website ID is required',
        });
      }

      await clientService.updateSeoEndDate(parseInt(websiteId), seo_end, userId);

      res.json({
        success: true,
      });
    } catch (error) {
      log.error('client-management', 'Error in saveSeoEndDate:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to save SEO end date',
      });
    }
    return;
  };
}

export const clientController = new ClientController();
