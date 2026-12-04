// apps/server/src/modules/dev-tools/feed-data-tool/sources/sftp-proxy.ts

import { GoogleAuth } from 'google-auth-library';
import type { SftpFetchProxyRequest, SftpFetchProxyResponse } from '@argos/types';
import env from '../../../../config/env';
import { SourceError } from './source-adapter';
import { MAX_SAMPLE_BYTES } from './url';
import { connectSftp, readCappedSftpBytes } from './sftp';
import { log } from '../../../../utils/log';

const PROXY_TIMEOUT_MS = 150_000;

export interface SftpSampleResult {
  buffer: Buffer;
  truncated: boolean;
}

let authClientPromise: Promise<any> | null = null;

/** ID-token client for the worker's audience. Cached — minting is a network call. */
export function getWorkerClient(): Promise<any> {
  if (!authClientPromise) {
    authClientPromise = new GoogleAuth().getIdTokenClient(env.FEED_WORKER_URL).catch(error => {
      authClientPromise = null; // let the next call retry
      throw error;
    });
  }
  return authClientPromise;
}

/** True when this process is the worker, or when there is no worker to call. */
export function shouldFetchInProcess(): boolean {
  return env.NODE_ENV !== 'production' || process.env.FEED_RUNTIME === 'worker';
}

async function fetchInProcess(cfg: SftpFetchProxyRequest, limit: number): Promise<SftpSampleResult> {
  const client = await connectSftp({
    sftpHost: cfg.host,
    sftpPort: cfg.port,
    sftpUser: cfg.username,
    sftpPassword: cfg.password,
  });
  try {
    return await readCappedSftpBytes(client, cfg.remotePath, limit);
  } finally {
    await client.end().catch(() => {});
  }
}

/**
 * Reads the first bytes of a customer SFTP file, through the worker in
 * production. Throws a retryable SourceError if the worker itself is
 * unreachable.
 */
export async function fetchSftpSample(cfg: SftpFetchProxyRequest): Promise<SftpSampleResult> {
  const limit = Math.min(
    typeof cfg.maxBytes === 'number' && cfg.maxBytes > 0 ? cfg.maxBytes : MAX_SAMPLE_BYTES,
    MAX_SAMPLE_BYTES
  );

  if (shouldFetchInProcess()) {
    return fetchInProcess(cfg, limit);
  }

  let payload: SftpFetchProxyResponse;
  try {
    const client = await getWorkerClient();
    const body: SftpFetchProxyRequest = {
      host: cfg.host,
      port: cfg.port,
      username: cfg.username,
      password: cfg.password,
      remotePath: cfg.remotePath,
      maxBytes: limit,
    };
    const result = await client.request({
      url: `${env.FEED_WORKER_URL}/fetch/sftp`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      data: body,
      timeout: PROXY_TIMEOUT_MS,
    });
    payload = result.data as SftpFetchProxyResponse;
  } catch (error: any) {
    const status = error?.response?.status;
    const detail = status ? `HTTP ${status}` : (error?.message ?? 'unknown error');
    log.error('sftp proxy', `Worker call failed for ${cfg.host}:${cfg.remotePath}: ${detail}`);
    throw new SourceError(
      `Could not reach the Argos feed worker to check this SFTP server (${detail}). This is an Argos-side problem, not a problem with the SFTP server — try again shortly.`,
      'retryable'
    );
  }

  if (payload?.status === 'error') {
    throw new SourceError(payload.networkError ?? 'SFTP request failed', payload.category ?? 'retryable');
  }

  return {
    buffer: Buffer.from(payload.bodyBase64 ?? '', 'base64'),
    truncated: !!payload.truncated,
  };
}
