// apps/server/src/services/feed-data-tool-worker/routes/run-comparison.ts

import { Request, Response } from 'express';
import { runExportGmcComparison } from '../../../modules/dev-tools/feed-data-tool/comparison/comparison-compute.service';
import { classifyError, httpStatusFor } from '../lib/error-classifier';

// Cloud Tasks pushes: { exportId, collectionId, comparisonId }
//
// Unlike the import and export handlers there is no run row to update — the
// compute service records status, progress and failure into the comparison's
// own manifest artifact, which is what the UI polls.
export async function runComparisonHandler(req: Request, res: Response): Promise<void> {
  const { exportId, collectionId, comparisonId } = req.body ?? {};

  if (
    !Number.isInteger(exportId) ||
    !Number.isInteger(collectionId) ||
    typeof comparisonId !== 'string' ||
    !comparisonId
  ) {
    res.status(200).json({
      error: 'Invalid task body: expected { exportId, collectionId, comparisonId }',
      dropped: true,
    });
    return;
  }

  try {
    const manifest = await runExportGmcComparison({ exportId, collectionId, comparisonId });
    res.status(200).json({
      comparisonId,
      status: manifest.status,
      counts: manifest.counts,
    });
  } catch (error) {
    const classified = classifyError(error);
    console.error(`[Worker] /run/compare unhandled error (comparison ${comparisonId}):`, error);
    res.status(httpStatusFor(classified.category)).json({
      comparisonId,
      status: 'failed',
      message: classified.message,
    });
  }
}
