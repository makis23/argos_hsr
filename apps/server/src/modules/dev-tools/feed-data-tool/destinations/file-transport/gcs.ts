// apps/server/src/modules/dev-tools/feed-data-tool/destinations/file-transport/gcs.ts

import path from 'path';
import { Storage } from '@google-cloud/storage';
import type { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import type { FileDestinationConfig } from '@argos/types';
import env from '../../../../../config/env';
import { DestinationError } from '../destination-adapter';
import type { RemoteUploader } from './uploader';
import { classifyUploadError } from './classify';

/** The slice of @google-cloud/storage's Bucket this uploader uses — injectable for tests. */
export interface BucketLike {
  file(name: string): {
    createWriteStream(opts: object): NodeJS.WritableStream;
    move(dest: string): Promise<unknown>;
    delete(opts?: { ignoreNotFound?: boolean }): Promise<unknown>;
  };
}

/**
 * Object key for a path inside a hosted export's folder. SFTPGo serves
 * `exports/<username>/` as that login's root, so a leading `/` or `./` means the
 * folder root and `..` is refused — a path must never reach another export.
 */
export function hostedObjectKey(username: string, remotePath: string): string {
  const segments = remotePath.split('/').filter(s => s !== '' && s !== '.');
  if (segments.includes('..')) {
    throw new DestinationError(`File path "${remotePath}" may not contain "..".`, 'permanent');
  }
  return path.posix.join('exports', username, ...segments);
}

/** The MIME type GCS should serve the object as, from the export's own format/compression. */
function contentTypeFor(config: FileDestinationConfig): string {
  if (config.compression === 'gzip') return 'application/gzip';
  if (config.format === 'xml') return 'application/xml';
  return config.format === 'tsv' ? 'text/tab-separated-values' : 'text/csv';
}

/** GCS errors carry numeric HTTP codes; map the client-fixable ones to permanent. */
function classifyGcsError(error: unknown, remotePath: string): DestinationError {
  const code = (error as { code?: unknown })?.code;
  if (code === 403 || code === 401 || code === 404) {
    return new DestinationError(
      `StatBid SFTP storage refused ${remotePath} (${code}): ${(error as Error)?.message ?? error}`,
      'permanent'
    );
  }
  return classifyUploadError(error, { protocol: 'statbid_sftp', host: env.HOSTED_SFTP_HOST, path: remotePath });
}

export async function openGcsUploader(
  config: FileDestinationConfig,
  bucket?: BucketLike
): Promise<RemoteUploader> {
  if (!bucket && !env.HOSTED_SFTP_BUCKET) {
    throw new DestinationError('Hosted SFTP is not configured on this environment.', 'permanent');
  }
  const b: BucketLike = bucket ?? (new Storage().bucket(env.HOSTED_SFTP_BUCKET!) as unknown as BucketLike);
  const key = (p: string) => hostedObjectKey(config.username, p);

  const run = async <T>(remotePath: string, fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (error) {
      throw error instanceof DestinationError ? error : classifyGcsError(error, remotePath);
    }
  };

  return {
    // Object storage has no directories; any prefix "exists".
    dirExists: async () => true,
    upload: (source: Readable, remotePath) => run(remotePath, async () => {
      await pipeline(
        source,
        b.file(key(remotePath)).createWriteStream({ resumable: false, contentType: contentTypeFor(config) })
      );
    }),
    replace: (tmpPath, finalPath) => run(finalPath, async () => {
      await b.file(key(tmpPath)).move(key(finalPath));
    }),
    remove: (remotePath, opts) => run(remotePath, async () => {
      await b.file(key(remotePath)).delete({ ignoreNotFound: !opts?.strict });
    }),
    close: async () => {},
  };
}
