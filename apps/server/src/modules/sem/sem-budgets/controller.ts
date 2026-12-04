// apps/server/src/modules/sem/sem-budgets/controller.ts
import { Request, Response } from 'express';
import { semBudgetsService } from './service';
import { log } from '../../../utils/log';

export const semBudgetsController = {
  async getBudgetData(req: Request, res: Response): Promise<void> {
    try {
      const { websiteId, clientId, startDate, endDate } = req.body;

      if (!websiteId || !clientId || !startDate || !endDate) {
        res.status(400).json({ success: false, error: 'websiteId, clientId, startDate, and endDate are required' });
        return;
      }

      const data = await semBudgetsService.getBudgetData({ websiteId, clientId, startDate, endDate });
      res.json({ success: true, data });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.error('SEM Budgets', 'Error in getBudgetData:', error);
      res.status(500).json({ success: false, error: message });
    }
  }
};
