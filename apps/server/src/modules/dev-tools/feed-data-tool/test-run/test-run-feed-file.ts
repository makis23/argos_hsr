// apps/server/src/modules/dev-tools/feed-data-tool/test-run/test-run-feed-file.ts

import fs from 'fs';
import path from 'path';
import { Readable, Transform } from 'stream';
import { pipeline } from 'stream/promises';
import env from '../../../../config/env';
import { storageService } from '../../../../services/storageService';
import type { FeedDownloadFormat, TestRunFeedFile } from '@argos/types';
import { feedFileFormat, feedFileLines, jsonLines, FEED_FILE_CONTENT_TYPES } from '../pipelines/feed-file-writer';
import { flattenRenderedPayload } from '../pipelines/export-render';

// A full test run's downloadable feed: every row, in the format the user asked
// for (the export's own by default), streamed to storage. Uncapped, unlike the
// JSON preview — this is the file the "Download feed" action hands the user.

export const TEST_RUN_FEED_FILE_PREFIX = 'feed-test-runs';

/** Dev stores feed files under the uploads dir, at the same relative path as GCS. */
export function testRunFeedFileLocalPath(storedPath: string): string {
  return path.join(env.UPLOADS_DIR, 'feed-data-tool', storedPath);
}

export async function writeTestRunFeedFile(opts: {
  runId: string;
  destination: string;
  destinationConfig: unknown;
  headers: string[];
  /** Rendered wire payloads: JSON writes them as they are, the rest flattened. */
  payloads: Iterable<Record<string, unknown>>;
  /** Null = the export's own format. */
  format: FeedDownloadFormat | null;
}): Promise<TestRunFeedFile> {
  const format = feedFileFormat(opts.destination, opts.destinationConfig, opts.format);
  const storedPath = `${TEST_RUN_FEED_FILE_PREFIX}/${opts.runId}-feed.${format}`;
  let rows = 0;
  let bytes = 0;

  async function* counted(flatten: boolean) {
    for (const payload of opts.payloads) {
      rows++;
      yield flatten ? flattenRenderedPayload(payload) : payload;
    }
  }
  const counter = new Transform({
    transform(chunk, _enc, cb) { bytes += chunk.length; cb(null, chunk); },
  });

  let sink: NodeJS.WritableStream;
  if (env.NODE_ENV === 'production') {
    sink = storageService.createWriteStream(storedPath, FEED_FILE_CONTENT_TYPES[format]);
  } else {
    const localPath = testRunFeedFileLocalPath(storedPath);
    fs.mkdirSync(path.dirname(localPath), { recursive: true });
    sink = fs.createWriteStream(localPath);
  }

  const lines = format === 'json'
    ? jsonLines(counted(false))
    : feedFileLines(opts.headers, counted(true), opts.destination, opts.destinationConfig, format);
  await pipeline(Readable.from(lines), counter, sink);
  return { path: storedPath, format, rows, bytes };
}
