// apps/server/src/modules/dev-tools/feed-data-tool/destinations/file.ts

import path from 'path';
import { PassThrough, Readable, Transform, pipeline } from 'stream';
import { createGzip } from 'zlib';
import { DestinationAdapter, DestinationError, DestinationPushInput, registerDestinationAdapter } from './destination-adapter';
import {
  fileHeaders,
  normalizeFileConfig,
  remoteFilePath,
  renderFileRow,
  validateFileConfig,
} from './file-config';
import { openUploader, type OpenUploader } from './file-transport/uploader';
import { feedFileLines } from '../pipelines/feed-file-writer';
import type { DestinationPushResult } from '@argos/types';

/**
 * Writes the whole feed as one CSV/TSV/XML file (optionally gzipped) and uploads it
 * over SFTP, FTP or FTPS. Streams straight from the rendered rows into the
 * upload, so the worker never holds the file in memory or on disk.
 *
 * Uploads to `<path>.tmp` and renames over `<path>` so a partner polling the
 * folder never picks up a half-written file.
 */
export async function pushFile(
  input: DestinationPushInput,
  open: OpenUploader = openUploader
): Promise<DestinationPushResult> {
  const validation = validateFileConfig(input.exportConfig);
  if (!validation.valid) {
    throw new DestinationError(validation.errors.join('; '), 'permanent');
  }
  const config = normalizeFileConfig(input.exportConfig);
  const finalPath = remoteFilePath(config);
  const tmpPath = `${finalPath}.tmp`;
  const dir = path.posix.dirname(finalPath);
  const headers = fileHeaders(config);
  const confirmedKeys: string[] = [];
  let bytes = 0;

  async function* records() {
    for await (const row of input.upserts) {
      confirmedKeys.push(row.unifiedRowKey);
      yield row.renderedPayload ?? renderFileRow(row.payload, config.columns);
    }
  }

  const uploader = await open(config);
  try {
    if (!(await uploader.dirExists(dir))) {
      throw new DestinationError(`Folder "${dir}" does not exist on ${config.host}.`, 'permanent');
    }

    const source = Readable.from(feedFileLines(headers, records(), 'file', config));
    const counter = new Transform({
      transform(chunk, _enc, cb) { bytes += chunk.length; cb(null, chunk); },
    });
    const body = new PassThrough();
    const onPipelineError = (err: NodeJS.ErrnoException | null) => { if (err) body.destroy(err); };
    if (config.compression === 'gzip') {
      pipeline(source, createGzip(), counter, body, onPipelineError);
    } else {
      pipeline(source, counter, body, onPipelineError);
    }

    input.onProgress?.(`Uploading ${finalPath} to ${config.protocol}://${config.host}:${config.port}`);
    try {
      await uploader.upload(body, tmpPath);
    } catch (error) {
      await uploader.remove(tmpPath).catch(() => {});
      throw error;
    }
    await uploader.replace(tmpPath, finalPath);
  } finally {
    await uploader.close();
  }

  // Rows that left the feed are simply absent from the new file.
  const confirmedDeleteKeys: string[] = [];
  for await (const d of input.deletes) confirmedDeleteKeys.push(d.unifiedRowKey);

  input.onProgress?.(`Uploaded ${confirmedKeys.length.toLocaleString()} rows (${bytes.toLocaleString()} bytes) to ${finalPath}`);

  return {
    upserted: confirmedKeys.length,
    deleted: confirmedDeleteKeys.length,
    perRowErrors: [],
    confirmedKeys,
    confirmedDeleteKeys,
    skipped: [],
    externalResponseSummary: {
      destination: 'file',
      protocol: config.protocol,
      host: config.host,
      remotePath: finalPath,
      bytes,
      rows: confirmedKeys.length,
    },
  };
}

export const fileDestinationAdapter: DestinationAdapter = {
  key: 'file',
  displayName: 'File (FTP/SFTP)',
  configFields: [
    { key: 'protocol', label: 'Protocol', required: true },
    { key: 'host', label: 'Host', required: true },
    { key: 'port', label: 'Port', required: false },
    { key: 'username', label: 'Username', required: true },
    { key: 'password', label: 'Password', required: true },
    { key: 'filePath', label: 'File name', required: true },
    { key: 'format', label: 'Format', required: true },
    { key: 'compression', label: 'Compression', required: true },
  ],
  alwaysFullPush: true,

  validateConfig: (config) => validateFileConfig(config),

  isMapped: (config) => fileHeaders(normalizeFileConfig(config)).length > 0,

  delimitedHeaders: (config) => fileHeaders(normalizeFileConfig(config)),

  renderRow(row, config) {
    const columns = normalizeFileConfig(config).columns;
    if (columns.length === 0) return { payload: null, skipReason: 'no_file_columns' };
    return { payload: renderFileRow(row.payload, columns) };
  },

  push: (input) => pushFile(input),
};

registerDestinationAdapter(fileDestinationAdapter);
