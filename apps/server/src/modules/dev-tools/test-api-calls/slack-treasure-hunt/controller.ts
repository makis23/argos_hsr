// apps/server/src/modules/dev-tools/slack-treasure-hunt/controller.ts

import { Request, Response } from 'express';
import { slackTreasureHuntService } from './service';
import { log } from '../../../../utils/log';


class SlackTreasureHuntController {
  async fetchMessages(req: Request, res: Response): Promise<void> {
    try {
      const { startDate, endDate } = req.body;

      if (!startDate || !endDate) {
        res.status(400).json({
          success: false,
          error: 'Start date and end date are required'
        });
        return;
      }

      log.info('Slack Treasure Hunt', 'Fetching messages from', startDate, 'to', endDate);

      const result = await slackTreasureHuntService.fetchMessages(startDate, endDate);

      res.json({
        success: true,
        messages: result.messages,
        summary: result.summary
      });
    } catch (error: any) {
      log.error('Slack Treasure Hunt', 'Error:', error);
      res.status(500).json({
        success: false,
        error: error.message || 'Failed to fetch Slack messages'
      });
    }
  }
}

export const slackTreasureHuntController = new SlackTreasureHuntController();