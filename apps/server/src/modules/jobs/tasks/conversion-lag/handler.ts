// apps/server/src/modules/jobs/tasks/conversion-lag/handler.ts
import { Request, Response } from 'express';
import { DevToolsGoogleAdsService } from '../../../dev-tools/conversion-lag/ConversionLagGoogleAdsService';
import { alertRunLogger } from '../../services/alertRunLogger';

const TASK_ID = 'conversion_lag_process';

export const conversionLagTaskHandler = async (req: Request, res: Response) => {
  console.log(`[${new Date().toISOString()}] Starting conversion lag processing task...`);
  const { runId, startTime: logStart } = await alertRunLogger.start(TASK_ID, '/conversion-lag', 'live');

  try {
    const service = DevToolsGoogleAdsService.getInstance();
    const today = new Date().toISOString().split('T')[0]!;
    const result = await service.processAllWebsites(today);

    const body = {
      success: result.success,
      message: result.message,
      totalProcessed: result.totalProcessed ?? 0,
      successCount: result.successCount ?? 0,
      failureCount: result.failureCount ?? 0,
      timestamp: new Date().toISOString(),
    };

    await alertRunLogger.complete(runId, logStart, {
      success: result.success,
      summary: body,
      accountsChecked: result.totalProcessed ?? 0,
      issuesFound: result.failureCount ?? 0,
      errorsCount: result.failureCount ?? 0,
      errorMessage: result.success ? undefined : result.message,
    });

    console.log(`[ConversionLagTask] Complete. ${result.successCount ?? 0} succeeded, ${result.failureCount ?? 0} failed.`);
    return res.status(200).json(body);
  } catch (error: any) {
    console.error('❌ Conversion lag processing task failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'Conversion lag processing task failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'Conversion lag processing task failed',
      timestamp: new Date().toISOString(),
    });
  }
};