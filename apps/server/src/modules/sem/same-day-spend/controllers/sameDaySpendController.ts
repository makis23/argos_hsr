// apps/server/src/modules/sem/same-day-spend/controllers/sameDaySpendController.ts
import { Request, Response } from 'express';
import { SameDaySpendService } from '../services/SameDaySpendService';
import { SameDaySpendFilters } from '@argos/types';
import { log } from '../../../../utils/log';

const sameDaySpendService = new SameDaySpendService();

export const getSameDaySpendData = async (req: Request, res: Response) => {
  try {
    const filters: SameDaySpendFilters = {
      clientId: req.body.clientId,
      websiteId: req.body.websiteId,
      platform: req.body.platform,
      selectedDay: req.body.selectedDay,
      labels: req.body.labels || [],  // Changed from tiers
      adFormats: req.body.adFormats || [],
      metric: req.body.metric || 'cost',
      compareTo: req.body.compareTo || 'previous_day'
    };

    // Validate required fields
    if (!filters.clientId || !filters.websiteId || !filters.selectedDay) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: clientId, websiteId, or selectedDay'
      });
    }

    // Validate labels
    if (!filters.labels || filters.labels.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Please select at least one label'
      });
    }

    // Validate ad formats
    if (!filters.adFormats || filters.adFormats.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Please select at least one ad format'
      });
    }

    const data = await sameDaySpendService.getSameDayData(filters);

    res.json({
      success: true,
      data
    });
  } catch (error) {
    log.error('same-day-spend', 'Error in getSameDaySpendData controller:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'Internal server error'
    });
  }
  return;
};






