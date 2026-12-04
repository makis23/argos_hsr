// apps/server/src/modules/dev-tools/confluence-api/controller.ts
import { Request, Response } from 'express';
import { confluenceApiService } from './service';
import { confluenceGcsService } from './confluenceGcsService';
import { log } from '../../../../utils/log';

class ConfluenceApiController {
  
  async getUsers(req: Request, res: Response): Promise<void> {
    try {
      const result = await confluenceApiService.getStoredUsers();
      res.status(result.success ? 200 : (result.error?.status || 500)).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getUsers:', error);
      res.status(500).json({
        success: false,
        error: {
          message: error instanceof Error ? error.message : 'Internal server error'
        }
      });
    }
  }

  async refreshPages(req: Request, res: Response): Promise<void> {
    try {
      const result = await confluenceApiService.refreshPagesAndUsers();
      res.status(result.success ? 200 : (result.error?.status || 500)).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in refreshPages:', error);
      res.status(500).json({
        success: false,
        error: {
          message: error instanceof Error ? error.message : 'Internal server error'
        }
      });
    }
  }

  async getUserReport(req: Request, res: Response): Promise<void> {
    try {
      const { accountId } = req.body;

      if (!accountId) {
        res.status(400).json({
          success: false,
          error: {
            message: 'Missing required parameter: accountId'
          }
        });
        return;
      }

      const result = await confluenceApiService.generateUserReport(accountId);
      res.status(result.success ? 200 : (result.error?.status || 500)).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getUserReport:', error);
      res.status(500).json({
        success: false,
        error: {
          message: error instanceof Error ? error.message : 'Internal server error'
        }
      });
    }
  }

  async getExportData(req: Request, res: Response): Promise<void> {
    try {
      const { accountId } = req.body;

      // Set timeout to 40 minutes
      req.setTimeout(40 * 60 * 1000);
      res.setTimeout(40 * 60 * 1000);

      const result = await confluenceApiService.getExportData(accountId);
      res.status(result.success ? 200 : (result.error?.status || 500)).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getExportData:', error);
      res.status(500).json({
        success: false,
        error: {
          message: error instanceof Error ? error.message : 'Internal server error'
        }
      });
    }
  }





async uploadToGcs(req: Request, res: Response): Promise<void> {
  try {
    const { accountId } = req.body;

    // Set no timeout - let it run as long as needed
    req.setTimeout(0);
    res.setTimeout(0);

    const result = await confluenceGcsService.uploadToGcs(accountId);
    res.status(result.success ? 200 : (result.error?.status || 500)).json(result);

  } catch (error) {
    log.error('test-api-calls', 'Error in uploadToGcs:', error);
    res.status(500).json({
      success: false,
      error: {
        message: error instanceof Error ? error.message : 'Internal server error'
      }
    });
  }
}












  async downloadFromGcs(req: Request, res: Response): Promise<void> {
    try {
      const { accountId } = req.body;

      const result = await confluenceGcsService.downloadFromGcs(accountId);
      res.status(result.success ? 200 : (result.error?.status || 500)).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in downloadFromGcs:', error);
      res.status(500).json({
        success: false,
        error: {
          message: error instanceof Error ? error.message : 'Internal server error'
        }
      });
    }
  }

  async processLabels(req: Request, res: Response): Promise<void> {
    try {
      const result = await confluenceApiService.processLabels();
      res.status(result.success ? 200 : (result.error?.status || 500)).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in processLabels:', error);
      res.status(500).json({
        success: false,
        error: {
          message: error instanceof Error ? error.message : 'Internal server error'
        }
      });
    }
  }

  async getSinglePageExport(req: Request, res: Response): Promise<void> {
    try {
      const { pageId } = req.body;

      if (!pageId) {
        res.status(400).json({ success: false, error: { message: 'Missing required parameter: pageId' } });
        return;
      }

      const result = await confluenceApiService.getSinglePageExportData(pageId);
      res.status(result.success ? 200 : (result.error?.status || 500)).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getSinglePageExport:', error);
      res.status(500).json({ success: false, error: { message: error instanceof Error ? error.message : 'Internal server error' } });
    }
  }

  async checkUploadStatus(req: Request, res: Response): Promise<void> {
    try {
      const { accountId } = req.body;

      // Try to check if file exists in GCS
      const result = await confluenceGcsService.checkFileExists(accountId);
      res.status(200).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in checkUploadStatus:', error);
      res.status(500).json({
        success: false,
        error: {
          message: error instanceof Error ? error.message : 'Internal server error'
        }
      });
    }
  }
}

export const confluenceApiController = new ConfluenceApiController();