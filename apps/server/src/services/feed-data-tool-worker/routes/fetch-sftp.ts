// apps/server/src/services/feed-data-tool-worker/routes/fetch-sftp.ts

import { Request, Response } from 'express';
import type { SftpFetchProxyRequest, SftpFetchProxyResponse } from '@argos/types';
import { connectSftp, readCappedSftpBytes, classifySftpError } from '../../../modules/dev-tools/feed-data-tool/sources/sftp';
import { MAX_SAMPLE_BYTES } from '../../../modules/dev-tools/feed-data-tool/sources/url';
import { SourceError } from '../../../modules/dev-tools/feed-data-tool/sources/source-adapter';

// Fetch-on-behalf-of route. App Engine has no static egress IP, so the
// wizard's SFTP check and schema discovery proxy their connections here —
// the worker is the only process that leaves through the Cloud NAT address
// merchant SFTP servers allowlist.
//
// This route only ever returns a *prefix* of the file. Full imports stream
// through /run/import and never touch this handler.

export async function fetchSftpHandler(req: Request, res: Response): Promise<void> {
  const body = (req.body ?? {}) as SftpFetchProxyRequest;
  const host = typeof body.host === 'string' ? body.host.trim() : '';
  const username = typeof body.username === 'string' ? body.username : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const remotePath = typeof body.remotePath === 'string' ? body.remotePath.trim() : '';

  if (!host || !username || !password || !remotePath) {
    res.status(400).json({ error: 'host, username, password, and remotePath are all required.' });
    return;
  }

  const limit = Math.min(
    typeof body.maxBytes === 'number' && body.maxBytes > 0 ? body.maxBytes : MAX_SAMPLE_BYTES,
    MAX_SAMPLE_BYTES
  );

  let client;
  try {
    client = await connectSftp({ sftpHost: host, sftpPort: body.port, sftpUser: username, sftpPassword: password });
  } catch (error) {
    respondWithFailure(res, error, host, remotePath);
    return;
  }

  try {
    const { buffer, truncated } = await readCappedSftpBytes(client, remotePath, limit);
    const payload: SftpFetchProxyResponse = {
      status: 'ok',
      bodyBase64: buffer.toString('base64'),
      truncated,
    };
    console.log(`[worker fetch-sftp] ok ${host}:${remotePath} — ${buffer.length} bytes${truncated ? ' (truncated)' : ''}`);
    res.status(200).json(payload);
  } catch (error) {
    respondWithFailure(res, error, host, remotePath);
  } finally {
    await client.end().catch(() => {});
  }
}

// Errors here (including a bad path/permission/auth failure) still answer
// HTTP 200: the caller distinguishes this from an IAM/transport failure of
// the worker itself by the presence of `status: 'error'`.
function respondWithFailure(res: Response, error: unknown, host: string, remotePath: string): void {
  const sourceError = error instanceof SourceError ? error : classifySftpError(error, { host, path: remotePath });
  console.error(`[worker fetch-sftp] failed ${host}:${remotePath}: ${sourceError.message}`);
  const payload: SftpFetchProxyResponse = {
    status: 'error',
    bodyBase64: '',
    truncated: false,
    networkError: sourceError.message,
    category: sourceError.category,
  };
  res.status(200).json(payload);
}
