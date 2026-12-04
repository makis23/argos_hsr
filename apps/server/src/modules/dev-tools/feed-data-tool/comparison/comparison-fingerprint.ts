// apps/server/src/modules/dev-tools/feed-data-tool/comparison/comparison-fingerprint.ts
//
// The staleness fingerprint, defined once.
//
// The compute side stamps a fingerprint into the manifest; the read side
// recomputes it to decide whether a stored comparison still describes the
// current export. The two hashes have to agree byte for byte — if they ever
// drift, every completed comparison reports itself stale and the "re-run"
// prompt never goes away. Keeping the payload in two places made that drift a
// matter of time, so it lives here instead.
//
// This is a separate module rather than an export from the compute service on
// purpose: the read path runs on App Engine and must not pull in the compute
// service's GMC clients and render pipeline just to hash four cheap queries.

import crypto from 'crypto';
import { RowDataPacket } from 'mysql2/promise';
import { argosPool } from '../../../../config/database';
import { feedExportsService } from '../exports.service';
import type { TransformerConditionConfig, AttributeMappingConfig, ComparisonFingerprintInputs } from '@argos/types';
import { conditionIsTodayDependent, currentUtcDay } from '@argos/types';
import { transformerAppliesToExport } from '../transformers/scope-filter';


export async function gatherFingerprintInputs(
  exportId: number,
  collectionId: number
): Promise<ComparisonFingerprintInputs> {
  const [mappingConfig, exportFilter, transformerRows, materializeRows] = await Promise.all([
    feedExportsService.getAttributeMappingConfig(exportId),
    feedExportsService.getExportFilter(exportId),
    argosPool.query<RowDataPacket[]>(
      `SELECT id, updated_at, is_enabled, condition_config, export_scope
         FROM feed_transformer
        WHERE data_collection_id = ? ORDER BY id ASC`,
      [collectionId]
    ),
    argosPool.query<RowDataPacket[]>(
      `SELECT MAX(materialized_at) AS last FROM feed_materialized_row
        WHERE data_collection_id = ?`,
      [collectionId]
    ),
  ]);

  const transformerRowList = transformerRows[0] as RowDataPacket[];

  // Scoped and enabled-filtered, unlike the `transformers` hash below, which
  // deliberately covers every row in the collection. A daily re-run prompt is
  // worth paying only for rules that actually run in THIS export — otherwise
  // one date rule on one export would expire every sibling export's comparison
  // every midnight.
  const todayDependent = transformerRowList.some(r => {
    if (!r.is_enabled) return false;
    if (!transformerAppliesToExport({ export_scope: r.export_scope }, exportId)) return false;
    return conditionIsTodayDependent(parseConditionColumn(r.condition_config));
  }) || conditionIsTodayDependent(exportFilter);

  return {
    mappingConfig,
    exportFilter,
    transformers: transformerRowList.map(r => [r.id as number, String(r.updated_at)]),
    lastMaterialized: String((materializeRows[0] as RowDataPacket[])[0]?.last ?? ''),
    todayDependentDay: todayDependent ? currentUtcDay() : '',
  };
}

/**
 * Read a condition_config column without caring whether it decodes.
 *
 * Unreadable JSON is treated as "not date-dependent" rather than thrown: this
 * function exists to decide how often to offer a re-run, and a row the
 * executor cannot parse either is not the place to fail a staleness check.
 */
function parseConditionColumn(raw: unknown): TransformerConditionConfig | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') return raw as TransformerConditionConfig;
  try {
    return JSON.parse(raw) as TransformerConditionConfig;
  } catch {
    return null;
  }
}

/**
 * Hash the gathered inputs together with the export's destination config.
 *
 * Two things here are contract, not style. The key order is part of the hash,
 * because JSON.stringify emits keys in insertion order — reordering these
 * fields silently invalidates every stored fingerprint. And destinationConfig
 * must be the value produced by parseDestinationConfig on both sides: hashing
 * a decoded object on one side and a raw string on the other yields two
 * different digests for identical configuration.
 *
 * `todayDependentDay` is spread in conditionally for the same reason. Adding it
 * unconditionally would change the JSON for EVERY export — including the ones
 * with no date rule at all — and expire every stored comparison in the system
 * once, for nothing. Omitting the key when the value is empty keeps those
 * payloads byte-identical to what is already stamped in their manifests.
 */
export function fingerprintOf(
  inputs: ComparisonFingerprintInputs,
  destinationConfig: unknown
): string {
  const payload = JSON.stringify({
    mappings: inputs.mappingConfig.mappings,
    productDetails: inputs.mappingConfig.productDetails,
    destinationConfig,
    exportFilter: inputs.exportFilter,
    transformers: inputs.transformers,
    lastMaterialized: inputs.lastMaterialized,
    ...(inputs.todayDependentDay
      ? { todayDependentDay: inputs.todayDependentDay }
      : {}),
  });
  return crypto.createHash('sha1').update(payload).digest('hex');
}

/** Gather and hash in one step, for callers with nothing to reuse. */
export async function computeSourceFingerprint(
  exportId: number,
  collectionId: number,
  destinationConfig: unknown
): Promise<string> {
  const inputs = await gatherFingerprintInputs(exportId, collectionId);
  return fingerprintOf(inputs, destinationConfig);
}
