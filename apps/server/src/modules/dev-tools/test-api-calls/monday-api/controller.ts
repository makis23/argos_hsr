// apps/server/src/modules/dev-tools/monday-api/controller.ts
import { Request, Response } from 'express';
import { mondayApiService } from './service';
import { log } from '../../../../utils/log';

class MondayApiController {
  
  async getBoards(req: Request, res: Response): Promise<void> {
    try {
      const result = await mondayApiService.getBoards();
      res.status(result.success ? 200 : (result.error?.status || 500)).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getBoards:', error);
      res.status(500).json({
        success: false,
        error: {
          message: error instanceof Error ? error.message : 'Internal server error'
        }
      });
    }
  }

  async getBoardColumns(req: Request, res: Response): Promise<void> {
    try {
      const { boardId } = req.params;

      if (!boardId) {
        res.status(400).json({
          success: false,
          error: { message: 'Missing required parameter: boardId' }
        });
        return;
      }

      const result = await mondayApiService.getBoardColumns(boardId);
      res.status(result.success ? 200 : (result.error?.status || 500)).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getBoardColumns:', error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' }
      });
    }
  }

  async getTasks(req: Request, res: Response): Promise<void> {
    try {
      const { boardId } = req.body;

      if (!boardId) {
        res.status(400).json({
          success: false,
          error: {
            message: 'Missing required parameter: boardId'
          }
        });
        return;
      }

      const result = await mondayApiService.getTasks(boardId);
      res.status(result.success ? 200 : (result.error?.status || 500)).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getTasks:', error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' }
      });
    }
  }

  async saveSnapshot(req: Request, res: Response): Promise<void> {
    try {
      const { boardId } = req.body;

      if (!boardId) {
        res.status(400).json({
          success: false,
          error: {
            message: 'Missing required parameter: boardId'
          }
        });
        return;
      }

      const result = await mondayApiService.saveDailySnapshot(boardId);
      res.status(result.success ? 200 : (result.error?.status || 500)).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in saveSnapshot:', error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' }
      });
    }
  }
}

export const mondayApiController = new MondayApiController();