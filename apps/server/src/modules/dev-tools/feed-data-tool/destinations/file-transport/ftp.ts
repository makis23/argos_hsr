// apps/server/src/modules/dev-tools/feed-data-tool/destinations/file-transport/ftp.ts

import { Client as FtpClient } from 'basic-ftp';
import type { FileDestinationConfig } from '@argos/types';
import type { RemoteUploader } from './uploader';
import { classifyUploadError, isConnectionError } from './classify';

const FTP_TIMEOUT_MS = 30_000;

export async function openFtpUploader(config: FileDestinationConfig): Promise<RemoteUploader> {
  const ctx = { protocol: config.protocol, host: config.host };
  const client = new FtpClient(FTP_TIMEOUT_MS);
  try {
    await client.access({
      host: config.host,
      port: config.port,
      user: config.username,
      password: config.password,
      secure: config.protocol === 'ftps',
    });
  } catch (error) {
    client.close();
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
    dirExists: (dir) => run(dir, async () => {
      const previous = await client.pwd();
      try {
        await client.cd(dir);
        return true;
      } catch (error: any) {
        if (error?.code === 550) return false;
        throw error;
      } finally {
        await client.cd(previous).catch(() => {});
      }
    }),
    upload: (source, remotePath) => run(remotePath, async () => { await client.uploadFrom(source, remotePath); }),
    replace: (tmpPath, finalPath) => run(finalPath, async () => {
      // Most servers overwrite on RNTO; some refuse when the target exists.
      try {
        await client.rename(tmpPath, finalPath);
      } catch (error) {
        if (isConnectionError(error)) throw error;
        await client.remove(finalPath, true);
        await client.rename(tmpPath, finalPath);
      }
    }),
    remove: (remotePath, opts) => run(remotePath, async () => {
      if (opts?.strict) await client.remove(remotePath);
      else await client.remove(remotePath, true);
    }),
    close: async () => { client.close(); },
  };
}
