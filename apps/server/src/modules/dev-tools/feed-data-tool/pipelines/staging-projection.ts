// apps/server/src/modules/dev-tools/feed-data-tool/pipelines/staging-projection.ts

/**
 * SQL fragments that let materialize read staging without shipping or parsing
 * whole payloads.
 *
 * Staging rows carry every field the source produced, but a data view selects
 * only some of them — Mojo's metafields join stages 733 MB to contribute 4 of
 * its 47 columns. Selecting `raw_payload` means MySQL ships all 733 MB and Node
 * JSON.parses all of it to keep 4 fields. Projecting in SQL ships only what the
 * view asked for, and Node parses one small object per row instead.
 *
 * Every field name reaches SQL as a bound parameter, never interpolated: source
 * column names come from customer feeds and routinely contain quotes, spaces
 * and backslashes.
 */

/** Marker used by the field mapping layer for fields that transformers fill in at export time. */
import type { FeedDataToolSqlFragment as SqlFragment } from '@argos/types';

const CUSTOM_FIELD_PREFIX = '__custom__:';


/** `$."field"`, with the two characters that are special inside a quoted JSON path escaped. */
function jsonPath(sourceField: string): string {
  return `$."${sourceField.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function sourceFieldFor(internalField: string, internalToSource: Map<string, string>): string {
  return internalToSource.get(internalField) ?? internalField;
}

/**
 * A JSON object of just the wanted fields, keyed by INTERNAL field name, so the
 * generator can hand the parsed result straight to the merge with no per-field
 * remapping in Node.
 *
 * Custom fields are emitted as empty strings rather than looked up, matching the
 * previous in-Node behaviour: transformers populate them at export time.
 */
export function buildPayloadProjection(
  wanted: string[],
  internalToSource: Map<string, string>
): SqlFragment {
  if (wanted.length === 0) return { sql: `CAST('{}' AS JSON)`, params: [] };

  const pieces: string[] = [];
  const params: unknown[] = [];

  for (const internalField of wanted) {
    const source = sourceFieldFor(internalField, internalToSource);
    if (source.startsWith(CUSTOM_FIELD_PREFIX)) {
      pieces.push('?, ?');
      params.push(internalField, '');
    } else {
      pieces.push('?, JSON_EXTRACT(raw_payload, ?)');
      params.push(internalField, jsonPath(source));
    }
  }

  return { sql: `JSON_OBJECT(${pieces.join(', ')})`, params };
}

/**
 * The row's unified key, as a string.
 *
 * Mirrors MaterializeService.resolveRowKey exactly — primary key field, then
 * the join column, then `id`, then the external row key, each skipped when
 * absent or blank after trimming, and returned UNTRIMMED once chosen.
 *
 * It has to be exact: the bucket a row is assigned to is derived from this
 * value, so two rows that must merge have to produce the same string here or
 * they would land in different buckets and never meet. The generator therefore
 * returns this column and the merge uses it verbatim rather than recomputing
 * the key in Node, which makes divergence structurally impossible.
 */
export function buildRowKeyExpression(
  wanted: string[],
  internalToSource: Map<string, string>,
  primaryKeyField: string | null,
  joinKeyField: string | null
): SqlFragment {
  const wantedSet = new Set(wanted);
  const candidates: string[] = [];
  const params: unknown[] = [];

  const pushCandidate = (internalField: string | null) => {
    if (!internalField || !wantedSet.has(internalField)) return;
    const source = sourceFieldFor(internalField, internalToSource);
    if (source.startsWith(CUSTOM_FIELD_PREFIX)) return; // always '' — never a key
    // Evaluated twice so the emptiness test can trim without the result being trimmed.
    candidates.push(
      `CASE WHEN JSON_UNQUOTE(JSON_EXTRACT(raw_payload, ?)) IS NOT NULL
             AND TRIM(JSON_UNQUOTE(JSON_EXTRACT(raw_payload, ?))) <> ''
            THEN JSON_UNQUOTE(JSON_EXTRACT(raw_payload, ?)) END`
    );
    const path = jsonPath(source);
    params.push(path, path, path);
  };

  pushCandidate(primaryKeyField);
  if (joinKeyField !== primaryKeyField) pushCandidate(joinKeyField);
  if (primaryKeyField !== 'id' && joinKeyField !== 'id') pushCandidate('id');

  candidates.push('external_row_key');
  return { sql: `COALESCE(${candidates.join(', ')})`, params };
}

/**
 * How many passes to split a collection's merge into.
 *
 * One bucket reproduces the previous single-pass behaviour exactly, and most
 * collections stay there. Every extra bucket re-scans EVERY staging table in
 * the collection, so the cost is (buckets - 1) additional passes over the
 * largest table — which is what these numbers are calibrated against, not the
 * memory saving alone.
 *
 * Measured after the first production deploy: at 150 MB/bucket, MyBinding
 * (1,234 MB of staging) chose 8 passes and its hourly materialize went from a
 * steady 61-108s to 203-380s. Re-reading its 984 MB metadata import — 21 KB
 * JSON per row — eight times over dominated everything the bucketing saved.
 * It only needed peak heap under ~3 GB, which two or three passes already buy.
 *
 * So: bucket late and coarsely. Mojo measured ~3,338 MB of heap against
 * 1,669 MB of staging (roughly 2x), with the cap at 3,584 MB — so pressure
 * only becomes real above ~1.5 GB of staging, and a 600 MB target keeps each
 * pass near 1.2 GB of heap with a wide margin.
 */
// Calibrated so that NO collection in production buckets today: the largest is
// coll 87 at 1,693 MB of staging, below the floor. Every collection therefore
// takes the single-pass path, which is byte-for-byte the behaviour that ran
// before any of this — the regression above came only from bucketing, and the
// memory headroom it buys has never actually been needed (no OOM since the
// 4Gi/3584 bump on 2026-08-18).
//
// It stays in the code, gently tuned, so a collection that grows past the floor
// splits into at most a handful of passes rather than hitting the heap cap. Do
// not lower these without re-measuring against a real multi-import collection:
// the cost is (buckets - 1) extra scans of EVERY staging table in the
// collection, not just the large one.
const TARGET_BUCKET_MB = 900;
const MAX_BUCKETS = 4;
const BUCKET_FLOOR_MB = 1800;

export function chooseBucketCount(totalStagingMb: number): number {
  if (!Number.isFinite(totalStagingMb) || totalStagingMb <= BUCKET_FLOOR_MB) return 1;
  return Math.max(1, Math.min(MAX_BUCKETS, Math.ceil(totalStagingMb / TARGET_BUCKET_MB)));
}
