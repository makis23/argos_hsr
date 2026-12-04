// apps/server/src/modules/dev-tools/feed-data-tool/comparison/comparison-artifact.ts
//
// Where a comparison result lives, and how it is encoded.
//
// A full-feed diff is far too big to hold in MySQL or to hand to the browser in
// one piece, so each run writes an immutable artifact set to GCS (the local
// uploads dir in dev) — the same prod/dev split writeTestRunPreview already
// uses. Three parts, split by how they are read:
//
//   manifest.json     run state, counts, field summary, fingerprint
//   index.ndjson.gz   ONE COMPACT LINE PER ITEM, in stream order
//   details-NNN.ndjson.gz   full per-item field diffs, SHARD_SIZE items each
//
// The table paginates, sorts and filters over the whole feed, so it reads only
// the index: one line is ~60 bytes and parses into typed arrays, which keeps a
// 100k-item feed at tens of MB rather than hundreds. The drawer needs one
// item's full values, so it reads exactly one shard — located by the shard
// number stored on that item's index line. That split is what keeps a page
// cheap: under an arbitrary sort, a 100-row page can span 50 shards, so a page
// must never need them.
//
// Artifacts are never mutated. A re-run writes a new comparisonId, which is why
// the read-side caches can key on it and never worry about invalidation.

import fs from 'fs';
import path from 'path';
import os from 'os';
import zlib from 'zlib';
import readline from 'readline';
import env from '../../../../config/env';
import { storageService } from '../../../../services/storageService';
import type { ExportComparisonManifest, ExportComparisonItemStatus, ComparisonIndexLine } from '@argos/types';

export const COMPARISON_PREFIX = 'feed-export-comparisons';
/** Items per detail shard. Small enough that one shard is a few MB. */
export const COMPARISON_SHARD_SIZE = 2000;

/** Status codes, as stored in the index. Order is part of the on-disk format. */
export const COMPARISON_STATUS_CODES: ExportComparisonItemStatus[] = [
  'unchanged',
  'changed',
  'new',
  'missing_in_export',
  'not_sendable',
];

export function statusToCode(status: ExportComparisonItemStatus): number {
  const i = COMPARISON_STATUS_CODES.indexOf(status);
  return i < 0 ? 0 : i;
}

export function codeToStatus(code: number): ExportComparisonItemStatus {
  return COMPARISON_STATUS_CODES[code] ?? 'unchanged';
}

// ─── Paths ───────────────────────────────────────────────────────────────────

export function comparisonDir(exportId: number, comparisonId: string): string {
  return `${COMPARISON_PREFIX}/export-${exportId}/${comparisonId}`;
}

export function comparisonPaths(exportId: number, comparisonId: string) {
  const dir = comparisonDir(exportId, comparisonId);
  return {
    dir,
    manifest: `${dir}/manifest.json`,
    index: `${dir}/index.ndjson.gz`,
    shard: (i: number) => `${dir}/details-${String(i).padStart(3, '0')}.ndjson.gz`,
  };
}

export function latestPointerPath(exportId: number): string {
  return `${COMPARISON_PREFIX}/export-${exportId}/latest.json`;
}

// ─── Storage primitives ──────────────────────────────────────────────────────
//
// storageService is shared and must not be modified, so everything here is
// built from its existing uploadFile / downloadFile / getFileContent surface.

function localPathFor(remotePath: string): string {
  return path.join(env.UPLOADS_DIR, 'feed-data-tool', remotePath);
}

const isProd = (): boolean => env.NODE_ENV === 'production';

export async function writeTextArtifact(remotePath: string, contents: string): Promise<void> {
  if (isProd()) {
    const temp = path.join(os.tmpdir(), `fdt-cmp-${path.basename(remotePath)}`);
    fs.writeFileSync(temp, contents, 'utf8');
    try {
      await storageService.uploadFile(temp, remotePath);
    } finally {
      try { fs.unlinkSync(temp); } catch { /* best effort */ }
    }
    return;
  }
  const local = localPathFor(remotePath);
  fs.mkdirSync(path.dirname(local), { recursive: true });
  fs.writeFileSync(local, contents, 'utf8');
}

export async function readTextArtifact(remotePath: string): Promise<string | null> {
  try {
    if (isProd()) return await storageService.getFileContent(remotePath);
    const local = localPathFor(remotePath);
    if (!fs.existsSync(local)) return null;
    return fs.readFileSync(local, 'utf8');
  } catch {
    return null;
  }
}

/** Uploads a local file (already gzipped) to its artifact path. */
export async function uploadArtifactFile(localPath: string, remotePath: string): Promise<void> {
  if (isProd()) {
    await storageService.uploadFile(localPath, remotePath);
    return;
  }
  const dest = localPathFor(remotePath);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(localPath, dest);
}

/**
 * Materializes a gzipped artifact locally and yields it line by line.
 *
 * storageService exposes no read stream, so in production the object is
 * downloaded to a temp file first rather than reaching into the shared service.
 */
export async function* readNdjsonGz<T>(remotePath: string): AsyncGenerator<T, void, undefined> {
  let localPath: string;
  let cleanup = false;

  if (isProd()) {
    localPath = path.join(os.tmpdir(), `fdt-cmp-read-${Date.now()}-${path.basename(remotePath)}`);
    await storageService.downloadFile(remotePath, localPath);
    cleanup = true;
  } else {
    localPath = localPathFor(remotePath);
    if (!fs.existsSync(localPath)) return;
  }

  try {
    const rl = readline.createInterface({
      input: fs.createReadStream(localPath).pipe(zlib.createGunzip()),
      crlfDelay: Infinity,
    });
    for await (const line of rl) {
      if (line.trim() === '') continue;
      yield JSON.parse(line) as T;
    }
  } finally {
    if (cleanup) {
      try { fs.unlinkSync(localPath); } catch { /* best effort */ }
    }
  }
}

// ─── Manifest + latest pointer ───────────────────────────────────────────────

export async function writeManifest(
  exportId: number,
  manifest: ExportComparisonManifest
): Promise<void> {
  await writeTextArtifact(
    comparisonPaths(exportId, manifest.comparisonId).manifest,
    JSON.stringify(manifest)
  );
}

export async function readManifest(
  exportId: number,
  comparisonId: string
): Promise<ExportComparisonManifest | null> {
  const raw = await readTextArtifact(comparisonPaths(exportId, comparisonId).manifest);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ExportComparisonManifest;
  } catch {
    return null;
  }
}

/**
 * The pointer names the most recent run ATTEMPT, not the last success, and is
 * written as soon as a run starts.
 *
 * It has to be, because it is the only route from an export id to a manifest:
 * the status endpoint, the "already running" guard and the download all begin
 * by reading it. Writing it only after a run completed made every unfinished
 * run invisible — a run in flight reported "never run" so the view never even
 * started polling, and a failed run recorded its error into a manifest nothing
 * would ever look up.
 */
export async function writeLatestPointer(exportId: number, comparisonId: string): Promise<void> {
  await writeTextArtifact(
    latestPointerPath(exportId),
    JSON.stringify({ comparisonId, generatedAt: new Date().toISOString() })
  );
}

/**
 * A run whose heartbeat is older than this is treated as dead, not running.
 * The compute service beats every few seconds, so a gap this wide means the
 * worker went away — a Cloud Run timeout, an OOM kill, a revision swap —
 * without reaching its own failure handler.
 */
export const RUNNING_HEARTBEAT_GRACE_MS = 15 * 60 * 1000;

/**
 * True when a manifest still claims to be running but has stopped beating.
 * An unparseable heartbeat counts as stalled: a manifest we cannot date is
 * not evidence that work is still happening.
 */
export function isManifestStalled(manifest: ExportComparisonManifest): boolean {
  if (manifest.status !== 'running') return false;
  const beat = new Date(manifest.heartbeatAt).getTime();
  if (!Number.isFinite(beat)) return true;
  return Date.now() - beat > RUNNING_HEARTBEAT_GRACE_MS;
}

export async function readLatestPointer(exportId: number): Promise<string | null> {
  const raw = await readTextArtifact(latestPointerPath(exportId));
  if (!raw) return null;
  try {
    return (JSON.parse(raw) as { comparisonId?: string }).comparisonId ?? null;
  } catch {
    return null;
  }
}

// ─── Index encoding ──────────────────────────────────────────────────────────


/**
 * Column-oriented form of the whole index.
 *
 * Typed arrays rather than an array of objects: one object per item at 100k
 * items costs hundreds of MB in V8, where these columns cost tens.
 */
export interface ComparisonIndex {
  itemIds: string[];
  itemIdsLower: string[];
  status: Uint8Array;
  changed: Uint16Array;
  minor: Uint16Array;
  fieldStates: string[];
  shard: Uint16Array;
  fields: string[];
  count: number;
}

export async function loadComparisonIndex(
  exportId: number,
  comparisonId: string,
  fields: string[]
): Promise<ComparisonIndex> {
  const itemIds: string[] = [];
  const itemIdsLower: string[] = [];
  const fieldStates: string[] = [];
  const statusList: number[] = [];
  const changedList: number[] = [];
  const minorList: number[] = [];
  const shardList: number[] = [];

  const { index } = comparisonPaths(exportId, comparisonId);
  for await (const line of readNdjsonGz<ComparisonIndexLine>(index)) {
    itemIds.push(line.i);
    itemIdsLower.push(line.i.toLowerCase());
    statusList.push(line.s);
    changedList.push(line.c);
    minorList.push(line.m);
    fieldStates.push(line.f);
    shardList.push(line.d);
  }

  return {
    itemIds,
    itemIdsLower,
    status: Uint8Array.from(statusList),
    changed: Uint16Array.from(changedList),
    minor: Uint16Array.from(minorList),
    fieldStates,
    shard: Uint16Array.from(shardList),
    fields,
    count: itemIds.length,
  };
}

// ─── Detail records ──────────────────────────────────────────────────────────


/**
 * Appends gzipped NDJSON to a local file, one line per record.
 *
 * gzip is created per file rather than per line so the stream keeps its
 * dictionary across records — a feed's rows are highly repetitive, which is
 * where most of the compression comes from.
 */
export class NdjsonGzWriter {
  private readonly gzip = zlib.createGzip();
  private readonly out: fs.WriteStream;
  private readonly done: Promise<void>;

  constructor(public readonly localPath: string) {
    fs.mkdirSync(path.dirname(localPath), { recursive: true });
    this.out = fs.createWriteStream(localPath);
    this.gzip.pipe(this.out);
    this.done = new Promise((resolve, reject) => {
      this.out.on('finish', resolve);
      this.out.on('error', reject);
      this.gzip.on('error', reject);
    });
  }

  /** Resolves false when the caller should await `drain` before writing more. */
  write(record: unknown): boolean {
    return this.gzip.write(JSON.stringify(record) + '\n');
  }

  async drain(): Promise<void> {
    await new Promise<void>(resolve => this.gzip.once('drain', resolve));
  }

  async close(): Promise<void> {
    this.gzip.end();
    await this.done;
  }
}
