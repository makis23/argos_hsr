// apps/server/src/modules/dev-tools/feed-data-tool/comparison/comparison-trigger.service.ts
//
// Starts a comparison. In production that means handing it to Cloud Tasks; in
// dev there is no queue, so it runs in-process — the same split
// manual-trigger.service.ts already makes for imports and exports.

import { v4 as uuidv4 } from 'uuid';
import env from '../../../../config/env';
import { feedExportsService, parseDestinationConfig } from '../exports.service';
import { enqueueComparisonRun } from '../pipelines/cloud-tasks-client';
import { readLatestPointer, readManifest, isManifestStalled } from './comparison-artifact';
import type { ExportComparisonUnavailableReason, GMCDestinationConfig, TriggerComparisonResult } from '@argos/types';
import { log } from '../../../../utils/log';


export async function triggerExportComparison(
  exportId: number,
  userId?: number
): Promise<TriggerComparisonResult> {
  const exportRow = await feedExportsService.getExport(exportId);
  if (!exportRow) {
    return { ok: false, reason: 'export_not_found', message: 'Export not found.' };
  }

  if (exportRow.destination !== 'gmc') {
    return {
      ok: false,
      reason: 'not_gmc',
      message: 'Comparison is only available for Google Merchant Center exports.',
    };
  }

  const config = parseDestinationConfig(exportRow.destination_config) as GMCDestinationConfig | null;
  // A column with content that will not decode is a different problem from one
  // that was never filled in, and the two keep their own messages.
  if (exportRow.destination_config && !config) {
    return {
      ok: false,
      reason: 'incomplete_destination_config',
      message: 'This export has an unreadable destination configuration.',
    };
  }
  if (!config?.merchantId) {
    return {
      ok: false,
      reason: 'incomplete_destination_config',
      message: 'This export has no Merchant Center account configured.',
    };
  }

  const mappingConfig = await feedExportsService.getAttributeMappingConfig(exportId);
  if (mappingConfig.mappings.length === 0) {
    return {
      ok: false,
      reason: 'no_attribute_mapping',
      message: 'This export has no attribute mapping, so there is nothing to compare.',
    };
  }

  // Don't start a second run over the top of a live one. A stale heartbeat
  // means the previous worker died, so that does not block a fresh attempt.
  const latestId = await readLatestPointer(exportId);
  if (latestId) {
    const latest = await readManifest(exportId, latestId);
    if (latest?.status === 'running' && !isManifestStalled(latest)) {
      return { ok: true, comparisonId: latestId, alreadyRunning: true };
    }
  }

  const comparisonId = uuidv4();

  if (env.NODE_ENV === 'production') {
    await enqueueComparisonRun({
      exportId,
      collectionId: exportRow.data_collection_id,
      comparisonId,
      userId,
    });
  } else {
    // Dev has no Cloud Tasks — run the same code the worker would, detached.
    const { runExportGmcComparison } = require('./comparison-compute.service');
    runExportGmcComparison({
      exportId,
      collectionId: exportRow.data_collection_id,
      comparisonId,
      userId,
    }).catch((error: unknown) =>
      log.error('Comparison', `Local run ${comparisonId} failed:`, error)
    );
  }

  return { ok: true, comparisonId };
}
