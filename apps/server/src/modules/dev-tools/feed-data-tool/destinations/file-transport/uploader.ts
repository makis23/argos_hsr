// apps/server/src/modules/dev-tools/feed-data-tool/destinations/file-transport/uploader.ts

import type { Readable } from 'stream';
import type { FileDestinationConfig } from '@argos/types';
import { openSftpUploader } from './sftp';
import { openFtpUploader } from './ftp';
import { openGcsUploader } from './gcs';

/** The four remote operations a file export needs, identical across protocols.
 *  Every method throws a classified DestinationError. */
export interface RemoteUploader {
  dirExists(dir: string): Promise<boolean>;
  upload(source: Readable, remotePath: string): Promise<void>;
  /** Move `tmpPath` over `finalPath`, replacing it if it exists. */
  replace(tmpPath: string, finalPath: string): Promise<void>;
  /** Delete a file; a missing file is not an error, unless `opts.strict` is set,
   *  in which case any failure (including one the server reports as success but
   *  didn't actually perform) propagates. */
  remove(remotePath: string, opts?: { strict?: boolean }): Promise<void>;
  close(): Promise<void>;
}

export type OpenUploader = (config: FileDestinationConfig) => Promise<RemoteUploader>;

export const openUploader: OpenUploader = (config) => {
  switch (config.protocol) {
    case 'sftp': return openSftpUploader(config);
    case 'statbid_sftp': return openGcsUploader(config);
    default: return openFtpUploader(config);
  }
};
