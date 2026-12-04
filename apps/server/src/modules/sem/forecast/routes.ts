// apps/server/src/modules/sem/forecast/routes.ts
import express, { Router, Request, Response } from 'express';

import { semForecastService } from './service';
import { log } from '../../../utils/log';

const router: Router = express.Router();
router.post('/data', async (req: Request, res: Response) => {
  try {
    const { clientId, websiteId, forecastHorizon, modelVersion } = req.body;

    if (!clientId || !websiteId) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: clientId, websiteId'
      });
    }

    const horizon = forecastHorizon && typeof forecastHorizon === 'number' ? forecastHorizon : 26;
    const model = modelVersion && typeof modelVersion === 'string' ? modelVersion : 'v1'; // Default to v1
    
    log.info('SEM Forecast API', 'Received request:', { clientId, websiteId, forecastHorizon: horizon, modelVersion: model });

    // Pass the forecast horizon and model version to the service
    const forecastData = await semForecastService.getForecastData({
      clientId,
      websiteId,
    }, horizon, model);

    res.json({
      success: true,
      data: forecastData
    });

  } catch (error) {
    log.error('SEM Forecast API', 'Error:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'Internal server error'
    });
  }
  return;
});



export const semForecastRoutes = router;
