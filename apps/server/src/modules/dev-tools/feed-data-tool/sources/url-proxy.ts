// apps/server/src/modules/dev-tools/feed-data-tool/sources/url-proxy.ts

import { GoogleAuth } from 'google-auth-library';
import type { UrlFetchProxyRequest, UrlFetchProxyResponse } from '@argos/types';
import env from '../../../../config/env';
import { SourceError } from './source-adapter';
import {
  fetchUrlStream,
  decompressIfNeeded,
  readRedirectInfo,
  MAX_SAMPLE_BYTES,
} from './url';
import { log } from '../../../../utils/log';



const PROXY_TIMEOUT_MS = 150_000; 

export interface UrlSampleResult {
  buffer: Buffer;

  status: number;
  finalUrl: string | null;
  redirectCount: number | null;
  truncated: boolean;
}

let authClientPromise: Promise<any> | null = null;

/** ID-token client for the worker's audience. Cached — minting is a network call. */
function getWorkerClient(): Promise<any> {
  if (!authClientPromise) {
    authClientPromise = new GoogleAuth().getIdTokenClient(env.FEED_WORKER_URL).catch(error => {
      authClientPromise = null; // let the next call retry
      throw error;
    });
  }
  return authClientPromise;
}

/** True when this process is the worker, or when there is no worker to call. */
function shouldFetchInProcess(): boolean {
  return env.NODE_ENV !== 'production' || process.env.FEED_RUNTIME === 'worker';
}

async function fetchInProcess(cfg: UrlFetchProxyRequest, limit: number): Promise<UrlSampleResult> {
  const response = await fetchUrlStream({
    url: cfg.url,
    urlUsername: cfg.username,
    urlPassword: cfg.password,
  });
  const { finalUrl, redirectCount } = readRedirectInfo(response);

  if (response.status !== 200) {
    response.data.destroy();
    return { buffer: Buffer.alloc(0), status: response.status, finalUrl, redirectCount, truncated: false };
  }

  const decompressed = decompressIfNeeded(response, cfg.url);
  const chunks: Buffer[] = [];
  let length = 0;
  let truncated = false;

  for await (const chunk of decompressed) {
    chunks.push(chunk as Buffer);
    length += (chunk as Buffer).length;
    if (length >= limit) {
      truncated = true;
      decompressed.destroy();
      break;
    }
  }

  return {
    buffer: Buffer.concat(chunks).subarray(0, limit),
    status: response.status,
    finalUrl,
    redirectCount,
    truncated,
  };
}

/**
 * Reads the first bytes of a customer feed URL, through the worker in
 * production. Throws a retryable SourceError if the worker itself is
 * unreachable 
 */
export async function fetchUrlSample(cfg: UrlFetchProxyRequest): Promise<UrlSampleResult> {
  const limit = Math.min(
    typeof cfg.maxBytes === 'number' && cfg.maxBytes > 0 ? cfg.maxBytes : MAX_SAMPLE_BYTES,
    MAX_SAMPLE_BYTES
  );

  if (shouldFetchInProcess()) {
    return fetchInProcess(cfg, limit);
  }

  let payload: UrlFetchProxyResponse;
  try {
    const client = await getWorkerClient();
    const body: UrlFetchProxyRequest = {
      url: cfg.url,
      username: cfg.username,
      password: cfg.password,
      maxBytes: limit,
    };
    const result = await client.request({
      url: `${env.FEED_WORKER_URL}/fetch/url`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      data: body,
      timeout: PROXY_TIMEOUT_MS,
    });
    payload = result.data as UrlFetchProxyResponse;
  } catch (error: any) {
    const status = error?.response?.status;
    const detail = status ? `HTTP ${status}` : (error?.message ?? 'unknown error');
    log.error('url proxy', `Worker call failed for ${cfg.url}: ${detail}`);
    throw new SourceError(
      `Could not reach the Argos feed worker to check this URL (${detail}). This is an Argos-side problem, not a problem with the feed URL — try again shortly.`,
      'retryable'
    );
  }

  if (payload?.networkError) {
    throw new SourceError(`Failed to reach URL: ${payload.networkError}`, 'retryable');
  }

  return {
    buffer: Buffer.from(payload.bodyBase64 ?? '', 'base64'),
    status: payload.status,
    finalUrl: payload.finalUrl ?? null,
    redirectCount: payload.redirectCount ?? null,
    truncated: !!payload.truncated,
  };
}
