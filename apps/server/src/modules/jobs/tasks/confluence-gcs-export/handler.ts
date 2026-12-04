// apps/server/src/modules/jobs/tasks/confluence-gcs-export/handler.ts
import { Request, Response } from 'express';

import { alertRunLogger } from '../../services/alertRunLogger';
import { confluenceGcsService } from '../../../../modules/dev-tools/test-api-calls/confluence-api/confluenceGcsService';

const TASK_ID = 'confluence_gcs_export';

export const confluenceGcsExportHandler = async (req: Request, res: Response) => {
  console.log(`[${new Date().toISOString()}] Starting Confluence GCS export task...`);
  const { runId, startTime: logStart } = await alertRunLogger.start(TASK_ID, '/confluence-gcs-export', 'live');

  try {
    // Upload all users export (no accountId = all)
    const result = await confluenceGcsService.uploadToGcs();

    if (!result.success) {
      throw new Error(result.error?.message || 'Upload to GCS failed');
    }

    const body = {
      success: true,
      message: `Exported ${result.data.recordCount} pages to GCS (${result.data.duration})`,
      filename: result.data.filename,
      recordCount: result.data.recordCount,
      duration: result.data.duration,
      timestamp: new Date().toISOString(),
    };

    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary: body,
      accountsChecked: result.data.recordCount,
      issuesFound: 0,
      errorsCount: 0,
    });

    console.log(`[ConfluenceGcsExportTask] Complete. ${result.data.recordCount} pages exported.`);
    return res.status(200).json(body);
  } catch (error: any) {
    console.error('❌ Confluence GCS export task failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'Confluence GCS export task failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'Confluence GCS export task failed',
      timestamp: new Date().toISOString(),
    });
  }
};