// apps/server/src/services/feed-data-tool-worker/routes/run-import.ts

import { Request, Response } from 'express';
import { importPipelineService } from '../../../modules/dev-tools/feed-data-tool/pipelines/import-pipeline.service';
import { classifyError, httpStatusFor } from '../lib/error-classifier';

// Cloud Tasks pushes: { importId, collectionId, runId }
export async function runImportHandler(req: Request, res: Response): Promise<void> {
  const { importId, collectionId, runId } = req.body ?? {};

  if (!Number.isInteger(importId) || !Number.isInteger(collectionId) || typeof runId !== 'string' || !runId) {
    // Malformed task body — retrying won't fix it.
    res.status(200).json({ error: 'Invalid task body: expected { importId, collectionId, runId }', dropped: true });
    return;
  }

  const workerInstanceId = `${process.env.K_REVISION ?? 'local'}:${process.pid}`;

  try {
    const outcome = await importPipelineService.run({ importId, collectionId, runId, workerInstanceId });
    res.status(outcome.httpStatus).json({
      runId: outcome.runId,
      status: outcome.status,
      message: outcome.message,
    });
  } catch (error) {
    // The pipeline handles its own errors; this catches only infrastructure
    // failures before/around it (e.g. DB down when writing the run row).
    const classified = classifyError(error);
    console.error(`[Worker] /run/import unhandled error (run ${runId}):`, error);
    res.status(httpStatusFor(classified.category)).json({ runId, status: 'failed', message: classified.message });
  }
}