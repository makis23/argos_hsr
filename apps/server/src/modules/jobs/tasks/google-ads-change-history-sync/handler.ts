// apps/server/src/modules/jobs/tasks/google-ads-change-history-sync/handler.ts
import { Request, Response } from 'express';

import { alertRunLogger } from '../../services/alertRunLogger';
import { googleAdsChangeHistoryService } from '../../../../modules/dev-tools/test-api-calls/google-ads-change-history/service';

const TASK_ID = 'google_ads_change_history_sync';

export const googleAdsChangeHistorySyncHandler = async (req: Request, res: Response) => {
  console.log(`[${new Date().toISOString()}] Starting Google Ads change history smart sync task...`);
  const { runId, startTime: logStart } = await alertRunLogger.start(TASK_ID, '/google-ads-change-history-sync', 'live');

  try {
    const result = await googleAdsChangeHistoryService.smartSync();

    const body = {
      success: result.success,
      message: result.recordsInserted === 0 && result.recordsSkipped === 0
        ? 'Database is already up to date'
        : `Synced ${result.recordsInserted} new records (${result.recordsSkipped} skipped)`,
      recordsInserted: result.recordsInserted,
      recordsSkipped: result.recordsSkipped,
      accountsChecked: result.accountsChecked,
      accountsWithErrors: result.accountsWithErrors,
      dateRange: result.dateRange,
      durationSeconds: result.durationSeconds,
      timestamp: new Date().toISOString(),
    };

    await alertRunLogger.complete(runId, logStart, {
      success: result.success,
      summary: body,
      accountsChecked: result.accountsChecked,
      issuesFound: result.accountsWithErrors,
      errorsCount: result.accountsWithErrors,
    });

    console.log(`[GoogleAdsChangeHistorySyncTask] Complete. ${result.recordsInserted} inserted, ${result.accountsWithErrors} errors.`);
    return res.status(200).json(body);
  } catch (error: any) {
    console.error('❌ Google Ads change history sync task failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'Google Ads change history sync task failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'Google Ads change history sync task failed',
      timestamp: new Date().toISOString(),
    });
  }
};