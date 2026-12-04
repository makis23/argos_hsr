// apps/server/src/modules/dev-tools/email-sender/routes.ts
import express, { Router, Request, Response } from 'express';
import { emailSenderService } from './service';
import { chartRoutes } from './chartRoutes';
import { log } from '../../../utils/log';

const router: Router = express.Router();

// Mount chart serving routes
router.use('/', chartRoutes);


router.post('/generate-report', async (req: Request, res: Response) => {
  try {
    const { clientId, websiteId, startDate, endDate, comparison, reportType, reportPeriod, categoryType } = req.body;

    if (!clientId || !websiteId || !startDate || !endDate || !reportType) {
      return res.status(400).json({
        success: false,
        error: 'Client ID, Website ID, start date, end date, and report type are required'
      });
    }

    // Validate reportPeriod if provided
    if (reportPeriod && !['weekly', 'monthly'].includes(reportPeriod)) {
      return res.status(400).json({
        success: false,
        error: 'Report period must be either "weekly" or "monthly"'
      });
    }

    const reportData = await emailSenderService.generateReportData({
      clientId,
      websiteId,
      startDate,
      endDate,
      comparison,
      reportType,
      reportPeriod,
      categoryType // Pass through category type
    });

    res.json({
      success: true,
      data: reportData
    });
  } catch (error) {
    log.error('email-sender', 'Error generating report:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'Failed to generate report'
    });
  }
  return;
});



router.post('/send-report', async (req: Request, res: Response) => {
  try {
    const { to, reportData, reportDataArray } = req.body;

    if (!to) {
      return res.status(400).json({
        success: false,
        error: 'Recipient email is required'
      });
    }

    // Check if this is a multi-report request
    if (reportDataArray && Array.isArray(reportDataArray)) {
      if (reportDataArray.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'Report data array cannot be empty'
        });
      }

      const result = await emailSenderService.sendReportEmail({
        to,
        reportDataArray,
      });

      res.json(result);
    } else {
      // Single report (existing logic)
      if (!reportData) {
        return res.status(400).json({
          success: false,
          error: 'Report data is required'
        });
      }
      
      const result = await emailSenderService.sendReportEmail({
        to,
        reportData,
      });

      res.json(result);
    }
  } catch (error) {
    log.error('email-sender', 'Error sending report email:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'Failed to send report email'
    });
  }
  return;
});

export const emailSenderRoutes = router;