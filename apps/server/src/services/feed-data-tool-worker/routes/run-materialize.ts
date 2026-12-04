// apps/server/src/services/feed-data-tool-worker/routes/run-materialize.ts

import { Request, Response } from 'express';
import { materializePipelineService } from '../../../modules/dev-tools/feed-data-tool/pipelines/materialize-pipeline.service';
import { classifyError, httpStatusFor } from '../lib/error-classifier';

// Cloud Tasks pushes: { collectionId, runId }
// No row id — materialize's unit of work is the whole collection.
export async function runMaterializeHandler(req: Request, res: Response): Promise<void> {
  const { collectionId, runId } = req.body ?? {};

  if (!Number.isInteger(collectionId) || typeof runId !== 'string' || !runId) {
    // Malformed task body — retrying won't fix it.
    res.status(200).json({ error: 'Invalid task body: expected { collectionId, runId }', dropped: true });
    return;
  }

  const workerInstanceId = `${process.env.K_REVISION ?? 'local'}:${process.pid}`;

  try {
    const outcome = await materializePipelineService.run({ collectionId, runId, workerInstanceId });
    res.status(outcome.httpStatus).json({
      runId: outcome.runId,
      status: outcome.status,
      message: outcome.message,
    });
  } catch (error) {
    // The pipeline handles its own errors; this catches only infrastructure
    // failures before/around it (e.g. DB down when writing the run row).
    const classified = classifyError(error);
    console.error(`[Worker] /run/materialize unhandled error (run ${runId}):`, error);
    res.status(httpStatusFor(classified.category)).json({ runId, status: 'failed', message: classified.message });
  }
}
