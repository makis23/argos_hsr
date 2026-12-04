// apps/server/src/modules/dev-tools/feed-data-tool/test-run/test-run-preview-writer.ts

import fs from 'fs';
import path from 'path';
import os from 'os';
import env from '../../../../config/env';
import { storageService } from '../../../../services/storageService';
import type { TestRunPreviewPayload } from '@argos/types';

// §5.2 Phase C (manual_test): serialize the would-be-pushed payload and store
// it for user review. Production → GCS via storageService; dev → local
// uploads dir. The returned path is stored on
// feed_export_run.test_run_preview_gcs_path and proxied by a routes.ts
// download endpoint (phase 8 backend surface).


/**
 * A full-content preview serializes every row in one JSON.stringify, so an
 * unbounded feed is a real memory risk on the worker. Cap it and say so, rather
 * than either dying or silently shipping a partial file that looks whole.
 */
export const TEST_RUN_PREVIEW_MAX_ROWS = 50000;

const GCS_PREFIX = 'feed-test-runs';

export async function writeTestRunPreview(payload: TestRunPreviewPayload): Promise<string> {
  const fileName = `${payload.runId}.json`;
  const serialized = JSON.stringify(payload);

  if (env.NODE_ENV === 'production') {
    const tempPath = path.join(os.tmpdir(), `feed-test-run-${fileName}`);
    const gcsPath = `${GCS_PREFIX}/${fileName}`;
    fs.writeFileSync(tempPath, serialized, 'utf8');
    try {
      await storageService.uploadFile(tempPath, gcsPath);
    } finally {
      try { fs.unlinkSync(tempPath); } catch { /* best-effort cleanup */ }
    }
    return gcsPath;
  }

  const localDir = path.join(env.UPLOADS_DIR, 'feed-data-tool', GCS_PREFIX);
  if (!fs.existsSync(localDir)) fs.mkdirSync(localDir, { recursive: true });
  const localPath = path.join(localDir, fileName);
  fs.writeFileSync(localPath, serialized, 'utf8');
  return `${GCS_PREFIX}/${fileName}`;
}