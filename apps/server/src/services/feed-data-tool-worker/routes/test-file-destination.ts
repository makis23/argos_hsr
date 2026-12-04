// apps/server/src/services/feed-data-tool-worker/routes/test-file-destination.ts

import { Request, Response } from 'express';
import type { FileConnectionTestRequest } from '@argos/types';
import { testFileConnection } from '../../../modules/dev-tools/feed-data-tool/destinations/file-transport/test-connection';

// Test-connection on behalf of App Engine, which has no static egress IP —
// partner FTP/SFTP allowlists trust the worker's Cloud NAT address only.
// Always answers 200 with a FileConnectionTestResult; a non-200 means the
// worker itself failed.
export async function testFileDestinationHandler(req: Request, res: Response): Promise<void> {
  const result = await testFileConnection((req.body ?? {}) as FileConnectionTestRequest);
  console.log(`[worker file-destination-test] ${result.ok ? 'ok' : 'failed'} ${req.body?.host ?? ''}: ${result.message}`);
  res.status(200).json(result);
}
