// apps/server/src/modules/dev-tools/feed-data-tool/destinations/file-transport/sftp.ts

import Client from 'ssh2-sftp-client';
import type { FileDestinationConfig } from '@argos/types';
import type { RemoteUploader } from './uploader';
import { classifyUploadError, isConnectionError } from './classify';

const SFTP_CONNECT_TIMEOUT_MS = 20_000;
// A stalled connection should error out instead of hanging a run.
const SFTP_KEEPALIVE_INTERVAL_MS = 10_000;
const SFTP_KEEPALIVE_COUNT_MAX = 3;

export async function openSftpUploader(config: FileDestinationConfig): Promise<RemoteUploader> {
  const ctx = { protocol: 'sftp' as const, host: config.host };
  const client = new Client();
  try {
    await client.connect({
      host: config.host,
      port: config.port,
      username: config.username,
      password: config.password,
      readyTimeout: SFTP_CONNECT_TIMEOUT_MS,
      keepaliveInterval: SFTP_KEEPALIVE_INTERVAL_MS,
      keepaliveCountMax: SFTP_KEEPALIVE_COUNT_MAX,
    });
  } catch (error) {
    await client.end().catch(() => {});
    throw classifyUploadError(error, ctx);
  }

  const run = async <T>(path: string, fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (error) {
      throw classifyUploadError(error, { ...ctx, path });
    }
  };

  return {
    dirExists: (dir) => run(dir, async () => (await client.exists(dir)) === 'd'),
    upload: (source, remotePath) => run(remotePath, async () => { await client.put(source, remotePath); }),
    replace: (tmpPath, finalPath) => run(finalPath, async () => {
      // posix-rename@openssh.com overwrites atomically; plain SFTP v3 rename
      // fails when the target exists, so fall back to delete + rename.
      try {
        await client.posixRename(tmpPath, finalPath);
      } catch (error) {
        if (isConnectionError(error)) throw error;
        await client.delete(finalPath, true);
        await client.rename(tmpPath, finalPath);
      }
    }),
    remove: (remotePath, opts) => run(remotePath, async () => {
      if (opts?.strict) await client.delete(remotePath);
      else await client.delete(remotePath, true);
    }),
    close: async () => { await client.end().catch(() => {}); },
  };
}
