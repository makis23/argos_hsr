// apps/server/src/services/feed-data-tool-worker/routes/run-export.ts

import { Request, Response } from 'express';
import { exportPipelineService } from '../../../modules/dev-tools/feed-data-tool/pipelines/export-pipeline.service';
import { classifyError, httpStatusFor } from '../lib/error-classifier';

// Cloud Tasks pushes: { exportId, collectionId, runId }
export async function runExportHandler(req: Request, res: Response): Promise<void> {
  const { exportId, collectionId, runId } = req.body ?? {};

  if (!Number.isInteger(exportId) || !Number.isInteger(collectionId) || typeof runId !== 'string' || !runId) {
    res.status(200).json({ error: 'Invalid task body: expected { exportId, collectionId, runId }', dropped: true });
    return;
  }

  const workerInstanceId = `${process.env.K_REVISION ?? 'local'}:${process.pid}`;

  try {
    const outcome = await exportPipelineService.run({ exportId, collectionId, runId, workerInstanceId });
    res.status(outcome.httpStatus).json({
      runId: outcome.runId,
      status: outcome.status,
      message: outcome.message,
    });
  } catch (error) {
    const classified = classifyError(error);
    console.error(`[Worker] /run/export unhandled error (run ${runId}):`, error);
    res.status(httpStatusFor(classified.category)).json({ runId, status: 'failed', message: classified.message });
  }
}