// apps/server/src/modules/dev-tools/feed-data-tool/pipelines/export-render.ts

/**
 * The one place a materialized row becomes a destination payload.
 *
 * Read → export-scoped transformers → exclusion filter → destination render.
 * The export pipeline hashes what comes out of here to compute its delta, the
 * test-run preview writes it, and the feed download serializes it. Because all
 * three consume the same generator, change detection, the file you download,
 * and the bytes the destination receives cannot disagree.
 *
 * This is the fix for the class of bug where the delta hashed the *unified row*
 * while the destination payload was built later, from config the hash never
 * saw: re-pointing `shopping_title → title` left every hash identical, so the
 * run reported success with 0 upserted and GMC kept the old value.
 */

import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { FeedTransformer, TransformerConditionConfig, TransformerEvalContext, AttributeMappingEntry, ProductDetailMappingEntry, RenderedExportRow, ExportRenderStats } from '@argos/types';
import { createEvalContext } from '@argos/types';
import { feedExportsService } from '../exports.service';
import { transformerExecutorService } from '../transformer-executor.service';
import { computeMappedHash } from './materialize.service';
import { DestinationAdapter, getDestinationAdapter } from '../destinations/destination-adapter';

// Adapters self-register on import. This lives here — beside the only call to
// `getDestinationAdapter` — rather than in the export pipeline, so every entry
// point that renders rows (the pipeline, the on-demand feed download, the
// test-run preview) resolves 'gmc' instead of failing with
// "No destination adapter registered".
import '../destinations/gmc';
import '../destinations/file';

const READ_BATCH_SIZE = 2000;

/**
 * Everything the render stream needs, resolved once per run. Loading this up
 * front — rather than after the delta, as the pipeline used to — is what makes
 * config changes visible to change detection.
 */
export interface ExportRenderContext {
  collectionId: number;
  exportId: number;
  adapter: DestinationAdapter;
  destinationConfig: unknown;
  attributeMapping: AttributeMappingEntry[];
  productDetails: ProductDetailMappingEntry[];
  scopedTransformers: FeedTransformer[];
  exportFilter: TransformerConditionConfig | null;
  /**
   * The run's fixed notion of "today", for the date operators.
   *
   * Resolved once here, with the rest of the config, and passed to every row
   * below. Letting each row read the clock instead would let a render that
   * crosses midnight UTC classify its first rows as "created today" and its
   * last rows as "created yesterday" from the same data — and the delta would
   * then report a change on rows nothing had touched.
   */
  evalContext: TransformerEvalContext;
}



/**
 * Resolve the render context for an export. `destinationConfig` is the already
 * parsed `feed_export.destination_config` — the caller has the export row.
 */
export async function buildExportRenderContext(opts: {
  collectionId: number;
  exportId: number;
  destination: string;
  destinationConfig: unknown;
}): Promise<ExportRenderContext> {
  const [scopedTransformers, exportFilter, attributeMappingConfig] = await Promise.all([
    transformerExecutorService.loadScopedTransformers(opts.collectionId, opts.exportId),
    feedExportsService.getExportFilter(opts.exportId),
    feedExportsService.getAttributeMappingConfig(opts.exportId),
  ]);

  return {
    collectionId: opts.collectionId,
    exportId: opts.exportId,
    adapter: getDestinationAdapter(opts.destination),
    destinationConfig: opts.destinationConfig,
    attributeMapping: attributeMappingConfig.mappings,
    productDetails: attributeMappingConfig.productDetails,
    scopedTransformers,
    exportFilter,
    evalContext: createEvalContext(),
  };
}

/**
 * Stream every row of the collection through the export's transformer chain,
 * exclusion filter and destination renderer.
 *
 * `stats` is mutated as the generator advances, so it is only complete once the
 * stream is exhausted.
 */
export async function* streamRenderedExportRows(
  ctx: ExportRenderContext,
  stats: ExportRenderStats
): AsyncGenerator<RenderedExportRow, void, undefined> {
  for (const t of ctx.scopedTransformers) stats.transformerMatchCounts.set(t.id, 0);

  let lastId = 0;
  while (true) {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT materialized_id, unified_row_key, mapped_payload
         FROM feed_materialized_row
        WHERE data_collection_id = ? AND materialized_id > ?
        ORDER BY materialized_id ASC LIMIT ?`,
      [ctx.collectionId, lastId, READ_BATCH_SIZE]
    );
    if (rows.length === 0) break;

    for (const row of rows) {
      lastId = row.materialized_id;
      stats.rowsEvaluated++;

      let payload: Record<string, any>;
      try {
        payload = typeof row.mapped_payload === 'string'
          ? JSON.parse(row.mapped_payload)
          : row.mapped_payload;
      } catch {
        continue;
      }

      const result = transformerExecutorService.applyTransformersToRowMulti(
        payload,
        ctx.scopedTransformers,
        ctx.evalContext
      );

      for (const id of result.matchedIds) {
        stats.transformerMatchCounts.set(id, (stats.transformerMatchCounts.get(id) ?? 0) + 1);
      }

      if (result.rows.length === 0) {
        stats.rowsExcludedByTransformers++;
        continue; // excluded rows fall out of the stream → delta emits a destination delete
      }

      if (result.rows.length > 1) {
        stats.rowsGeneratedByExpansion += result.rows.length - 1;
      }

      for (const variant of result.rows) {
        // Exclusion filter runs like a delete_row transformer: a row that
        // MATCHES the filter is dropped from this export.
        if (transformerExecutorService.isExcludedByFilter(variant.row, ctx.exportFilter, ctx.evalContext)) {
          stats.rowsExcludedByFilter++;
          continue;
        }
        const unifiedRowKey = variant.keySuffix
          ? `${row.unified_row_key}${variant.keySuffix}`
          : row.unified_row_key;

        const rendered = ctx.adapter.renderRow(
          { unifiedRowKey, payload: variant.row },
          ctx.destinationConfig,
          ctx.attributeMapping,
          ctx.productDetails
        );

        yield {
          unifiedRowKey,
          unifiedPayload: variant.row,
          rendered,
          hash: rendered.payload ? computeMappedHash(rendered.payload) : null,
        };
      }
    }
  }
}

export function newExportRenderStats(): ExportRenderStats {
  return {
    rowsEvaluated: 0,
    rowsExcludedByTransformers: 0,
    rowsExcludedByFilter: 0,
    rowsGeneratedByExpansion: 0,
    transformerMatchCounts: new Map<number, number>(),
  };
}

/**
 * Whether the export has any mapping to render with. Adapters that keep their
 * mapping in destination_config (file exports) answer for themselves; GMC
 * falls back to the attribute mapping.
 */
export function exportHasMapping(ctx: ExportRenderContext): boolean {
  if (ctx.adapter.isMapped) return ctx.adapter.isMapped(ctx.destinationConfig);
  return ctx.attributeMapping.length > 0 || ctx.productDetails.length > 0;
}

/** Column order for a delimited render of this export's rows. */
export function exportDelimitedHeaders(ctx: ExportRenderContext): string[] {
  return ctx.adapter.delimitedHeaders
    ? ctx.adapter.delimitedHeaders(ctx.destinationConfig)
    : renderedFeedHeaders(ctx.attributeMapping, ctx.productDetails);
}

/**
 * Column order for a delimited render of the wire payload: the identity fields
 * first, then the mapped destination attributes in the order the user mapped
 * them. Derived from config, not from the rows, so a feed with no rows still
 * downloads as a header line instead of an empty file.
 */
export function renderedFeedHeaders(
  attributeMapping: AttributeMappingEntry[],
  productDetails: ProductDetailMappingEntry[] = []
): string[] {
  const headers = ['offerId', 'contentLanguage', 'feedLabel'];
  for (const m of attributeMapping ?? []) {
    const dest = m.gmcField || m.internalField;
    if (dest && dest !== 'offerId' && !headers.includes(dest)) headers.push(dest);
  }
  if (productDetails.length > 0 && !headers.includes('productDetails')) {
    headers.push('productDetails');
  }
  return headers;
}

/**
 * Flatten one wire payload to a single delimited-friendly record:
 * `{offerId, contentLanguage, feedLabel}` plus each productAttributes key.
 */
export function flattenRenderedPayload(payload: Record<string, any>): Record<string, any> {
  const { productAttributes, ...identity } = payload;
  return { ...identity, ...(productAttributes ?? {}) };
}
