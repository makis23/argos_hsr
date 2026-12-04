// apps/server/src/modules/argos-v3/client-management/controllers/email-reporting.controller.ts
import { Request, Response } from 'express';
import { emailReportingService } from '../services/email-reporting.service';
import { log } from '../../../../utils/log';

class EmailReportingController {
  /**
   * Get email reporting configuration for a website
   */
  getEmailReporting = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: 'Website ID is required'
        });
      }

      const emailReporting = await emailReportingService.getEmailReporting(parseInt(websiteId));

      res.json({
        success: true,
        data: emailReporting
      });
    } catch (error) {
      log.error('client-management', 'Error in getEmailReporting:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch email reporting'
      });
    }  return;
  };

  /**
   * Save email reporting configuration for a website
   */
  saveEmailReporting = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;
      const { days, time, emails, product_category, no_reporting } = req.body;

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: 'Website ID is required'
        });
      }

      await emailReportingService.saveEmailReporting(parseInt(websiteId), {
        days: days || [],
        time: time || '',
        emails: emails || [],
        product_category: product_category || '',
        no_reporting: no_reporting || false
      });

      res.json({
        success: true
      });
    } catch (error) {
      log.error('client-management', 'Error in saveEmailReporting:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to save email reporting'
      });
    }  return;
  };
}

export const emailReportingController = new EmailReportingController();