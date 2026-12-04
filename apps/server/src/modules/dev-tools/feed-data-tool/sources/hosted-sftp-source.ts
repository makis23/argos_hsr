// apps/server/src/modules/dev-tools/feed-data-tool/sources/hosted-sftp-source.ts

import path from 'path';
import { Storage } from '@google-cloud/storage';
import type { Readable } from 'stream';
import type { SftpSourceConfig } from '@argos/types';
import { validateHostedFileName } from '@argos/types';
import env from '../../../../config/env';
import { SourceError } from './source-adapter';
import { IMPORT_USERNAME_RE } from '../destinations/hosted-sftp.service';

/** The slice of @google-cloud/storage's Bucket this source uses — injectable for tests. */
export interface HostedObjectBucket {
  file(name: string, opts?: { generation?: string }): {
    getMetadata(): Promise<[{ generation?: string | number; size?: string | number; updated?: string }]>;
    createReadStream(opts?: { start?: number; end?: number }): Readable;
  };
}

export type HostedImportStat =
  | { exists: false; objectPath: string }
  | { exists: true; objectPath: string; generation: string; size: number; updatedAt: string };

export function isHostedSftpConfig(config: SftpSourceConfig): boolean {
  return config?.sftpMode === 'statbid_hosted';
}

// Lives in @argos/types so the import wizard applies the same rule; re-exported for existing callers.
export { validateHostedFileName };

/**
 * Object key for an import's file. SFTPGo serves `imports/<username>/` as that
 * login's root, so a leading `/` or `./` means the folder root.
 */
export function hostedImportObjectKey(username: string, fileName: string): string {
  return path.posix.join('imports', username, fileName.trim().replace(/^(\.\/|\/)/, ''));
}

export function hostedImportBucket(): HostedObjectBucket {
  if (!env.HOSTED_SFTP_BUCKET) {
    throw new SourceError('Hosted SFTP is not configured on this environment.', 'permanent');
  }
  return new Storage().bucket(env.HOSTED_SFTP_BUCKET) as unknown as HostedObjectBucket;
}

/** GCS errors carry numeric HTTP codes; 401/403 are fixable only by us, anything else may pass. */
function classifyHostedError(error: unknown, objectPath: string): SourceError {
  const code = (error as { code?: unknown })?.code;
  const message = (error as Error)?.message ?? String(error);
  if (code === 401 || code === 403) {
    return new SourceError(`StatBid SFTP storage refused ${objectPath} (${code}): ${message}`, 'permanent');
  }
  return new SourceError(`Could not read ${objectPath} from StatBid SFTP storage: ${message}`, 'retryable');
}

function keyFor(cfg: SftpSourceConfig): string {
  // The adapter validates first, but these helpers are exported: never let a
  // path or username reach another client's folder.
  const fileError = validateHostedFileName(cfg.sftpPath);
  if (fileError) throw new SourceError(fileError, 'permanent');
  if (!IMPORT_USERNAME_RE.test(cfg.sftpUser ?? '')) {
    throw new SourceError('Username is not a StatBid hosted import login', 'permanent');
  }
  return hostedImportObjectKey(cfg.sftpUser!, cfg.sftpPath!);
}

export async function statHostedImportFile(
  cfg: SftpSourceConfig,
  bucket: HostedObjectBucket = hostedImportBucket()
): Promise<HostedImportStat> {
  const objectPath = keyFor(cfg);
  try {
    const [meta] = await bucket.file(objectPath).getMetadata();
    return {
      exists: true,
      objectPath,
      generation: String(meta.generation ?? ''),
      size: Number(meta.size ?? 0),
      updatedAt: meta.updated ?? '',
    };
  } catch (error) {
    if ((error as { code?: unknown })?.code === 404) return { exists: false, objectPath };
    throw classifyHostedError(error, objectPath);
  }
}

/** Opens the file pinned to `generation`, so a newer upload landing mid-run is never mixed in. */
export async function openHostedImportFile(
  cfg: SftpSourceConfig,
  generation: string,
  bucket: HostedObjectBucket = hostedImportBucket()
): Promise<Readable> {
  return bucket.file(keyFor(cfg), { generation }).createReadStream();
}

/** First `limit` bytes of the file, same shape as readCappedSftpBytes. */
export async function readHostedImportSample(
  cfg: SftpSourceConfig,
  limit: number,
  bucket: HostedObjectBucket = hostedImportBucket()
): Promise<{ buffer: Buffer; truncated: boolean }> {
  const stat = await statHostedImportFile(cfg, bucket);
  if (!stat.exists) {
    throw new SourceError(`File not found on StatBid SFTP: ${stat.objectPath}`, 'permanent');
  }
  if (limit <= 0 || stat.size === 0) return { buffer: Buffer.alloc(0), truncated: false };
  const chunks: Buffer[] = [];
  try {
    const stream = bucket.file(stat.objectPath, { generation: stat.generation }).createReadStream({ start: 0, end: limit - 1 });
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  } catch (error) {
    throw classifyHostedError(error, stat.objectPath);
  }
  return { buffer: Buffer.concat(chunks).subarray(0, limit), truncated: stat.size > limit };
}
