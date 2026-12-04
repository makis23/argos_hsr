// apps/server/src/modules/dev-tools/feed-data-tool/destinations/file-transport/test-connection.ts

import path from 'path';
import { Readable } from 'stream';
import type { FileConnectionTestRequest, FileConnectionTestResult } from '@argos/types';
import env from '../../../../../config/env';
import { DestinationError } from '../destination-adapter';
import { normalizeFileConfig, remoteFilePath, validateFileConfig } from '../file-config';
import { openUploader, type OpenUploader } from './uploader';
import { getWorkerClient, shouldFetchInProcess } from '../../sources/sftp-proxy';
import { log } from '../../../../../utils/log';

const PROXY_TIMEOUT_MS = 90_000;

/**
 * Connects, checks the target folder exists, and proves it is writable by
 * writing then deleting a tiny probe file. Never touches the real feed file.
 */
export async function testFileConnection(
  req: FileConnectionTestRequest,
  open: OpenUploader = openUploader
): Promise<FileConnectionTestResult> {
  const validation = validateFileConfig(req, { requireColumns: false });
  if (!validation.valid) {
    return { ok: false, message: validation.errors.join('; '), category: 'permanent' };
  }
  const config = normalizeFileConfig(req);
  const dir = path.posix.dirname(remoteFilePath(config));
  const probe = path.posix.join(dir, `.argos-connection-test-${Date.now()}.tmp`);

  try {
    const uploader = await open(config);
    try {
      if (!(await uploader.dirExists(dir))) {
        return { ok: false, message: `Connected, but folder "${dir}" does not exist on ${config.host}.`, category: 'permanent' };
      }
      await uploader.upload(Readable.from(['argos connection test\n']), probe);
      // Strict cleanup: a server that lets us upload but silently refuses (or
      // fails) to delete should not report a passing test.
      await uploader.remove(probe, { strict: true });
      return { ok: true, message: `Connected to ${config.host}:${config.port} and can write to "${dir}".` };
    } finally {
      await uploader.close();
    }
  } catch (error) {
    const e = error instanceof DestinationError ? error : new DestinationError(String((error as Error)?.message ?? error), 'retryable');
    return { ok: false, message: e.message, category: e.category };
  }
}

/** Same check, run from the worker in production so it leaves via the allowlisted egress IP. */
export async function testFileConnectionViaWorker(req: FileConnectionTestRequest): Promise<FileConnectionTestResult> {
  if (shouldFetchInProcess()) return testFileConnection(req);
  try {
    const client = await getWorkerClient();
    const result = await client.request({
      url: `${env.FEED_WORKER_URL}/fetch/file-destination-test`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      data: req,
      timeout: PROXY_TIMEOUT_MS,
    });
    return result.data as FileConnectionTestResult;
  } catch (error: any) {
    const status = error?.response?.status;
    const detail = status ? `HTTP ${status}` : (error?.message ?? 'unknown error');
    log.error('file export', `Worker test-connection call failed for ${req.host}: ${detail}`);
    return {
      ok: false,
      message: `Could not reach the Argos feed worker to test this server (${detail}). This is an Argos-side problem — try again shortly.`,
      category: 'retryable',
    };
  }
}
