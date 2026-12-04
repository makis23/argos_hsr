// apps/server/src/modules/dev-tools/engagement-reporting/routes.ts
import express, { Router, Request, Response } from 'express';
import { engagementReportingService } from './service';
import { webhookRoutes } from './webhookRoutes';
import { log } from '../../../utils/log';

const router: Router = express.Router();

/**
 * Get engagement report with pagination support
 */

/**
 * Get engagement report with pagination and data sync
 */
router.get('/report', async (req: Request, res: Response) => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 25;
    log.info('EngagementReporting', `GET /report - Page: ${page}, Limit: ${limit}`);
    
    const result = await engagementReportingService.getEngagementReport(page, limit);
    
    res.json({
      success: true,
      data: result
    });
  } catch (error) {
    log.error('EngagementReporting', 'Error in GET /report:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'Failed to fetch engagement report'
    });
  }
});



/**
 * Feedback endpoints for email tracking.
 * These endpoints now act as data collectors without a UI response.
 * They log the click and return a 204 No Content status.
 */
router.get('/feedback/thumbs_up', async (req: Request, res: Response) => {
  try {
    const emailId = req.query.email_id as string;
    
    if (emailId && emailId !== 'unknown' && emailId !== 'EMAIL_ID_PLACEHOLDER') {
      log.info('EngagementReporting', `Positive feedback received for internal email: ${emailId}`);
      await engagementReportingService.storeFeedbackClick(
        emailId,
        req.originalUrl,
        new Date().toISOString()
      );
    } else {
      log.warn('EngagementReporting', `Invalid or placeholder email_id received for thumbs_up: ${emailId}`);
    }
    
    // Respond with 204 No Content to confirm receipt without loading a new page.
    res.status(204).send();

  } catch (error) {
    log.error('EngagementReporting', 'Error processing positive feedback link:', error);
    // Ensure a response is sent even on error to prevent client timeout.
    res.status(500).send('Error processing feedback');
  }
});

router.get('/feedback/thumbs_down', async (req: Request, res: Response) => {
  try {
    const emailId = req.query.email_id as string;
    
 
    if (emailId && emailId !== 'unknown' && emailId !== 'EMAIL_ID_PLACEHOLDER') {
      log.info('EngagementReporting', `Negative feedback received for internal email: ${emailId}`);
      await engagementReportingService.storeFeedbackClick(
        emailId,
        req.originalUrl,
        new Date().toISOString()
      );
    } else {
      log.warn('EngagementReporting', `Invalid or placeholder email_id received for thumbs_down: ${emailId}`);
    }
    
    // Respond with 204 No Content.
    res.status(204).send();
  
  } catch (error) {
    log.error('EngagementReporting', 'Error processing negative feedback link:', error);
    res.status(500).send('Error processing feedback');
  }
});

export const engagementReportingRoutes = router;