// apps/server/src/modules/dev-tools/feed-data-tool/imports.service.ts

import { argosPool } from '../../../config/database';
import { RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import type { FieldMapping, FieldMappingConfig, ImportRunHealth, RowSplitConfig, ColumnInfo, SourceConfig, SourceFileRef, SftpSourceConfig } from '@argos/types';
import { feedDataViewService } from './dataview.service';
import { schemaDiscoveryService } from './schema-discovery.service';
import { feedActivityService } from './activity.service';

import axios from 'axios';
import { Readable } from 'stream';
import { computeNextRunAt, isAllowedFrequency } from './pipelines/schedule-math';
import { streamCsvRecords } from './sources/csv';
import { parseRowSplit, supportsRowSplit } from './sources/row-split';
import {
  parseGoogleSheetUrl,
  buildCsvExportUrl,
  googleSheetsSourceAdapter,
} from './sources/google-sheets';
import {
  urlSourceAdapter,
  classifyStatusCode,
  readSampleFromBuffer,
} from './sources/url';
import { fetchUrlSample } from './sources/url-proxy';
import { sftpSourceAdapter } from './sources/sftp';
import { fetchSftpSample } from './sources/sftp-proxy';
import { isHostedSftpConfig, validateHostedFileName } from './sources/hosted-sftp-source';
import { assertHostedUsernameAvailable } from './destinations/hosted-sftp.service';
import { storageService } from '../../../services/storageService';
import env from '../../../config/env';
import path from 'path';
import fs from 'fs';
import { log } from '../../../utils/log';


export interface FeedImportRow extends RowDataPacket {
  id: number;
  data_collection_id: number;
  name: string;
  source: string;
  type: string;
  row_handling: string;
  concat_delimiter: string;
  schedule: string;
  source_config: string | null;
  schema_discovery_status: 'pending' | 'ok' | 'failed' | null;
  schema_discovery_error: string | null;
  schema_discovered_at: Date | null;
  field_mapping: string | null;
  item_count: number;
  last_run_at: Date | null;
  created_by: number | null;
  updated_by: number | null;
  created_at: Date;
  updated_at: Date;
}

export interface FeedItemRow extends RowDataPacket {
  id: number;
  import_id: number;
  external_id: string;
  data: string;
  created_at: Date;
  updated_at: Date;
}

/** One staged row as the preview reads it (feed_import_staging_<importId>). */
interface StagingPreviewRow extends RowDataPacket {
  raw_payload: string | Record<string, unknown>;
}

/** Sources whose import stores the uploaded file; everything else re-fetches. */
const FILE_BACKED_SOURCES = new Set(['csv', 'tsv']);


export class FeedImportsService {
  async getImports(dataCollectionId: number): Promise<FeedImportRow[]> {
    const [rows] = await argosPool.query<FeedImportRow[]>(
      `SELECT * FROM feed_import WHERE data_collection_id = ? ORDER BY created_at DESC`,
      [dataCollectionId]
    );
    return rows;
  }

  /**
   * getImports() plus each import's run health (ImportRunHealth), for the
   * imports list. A streak of failed runs is otherwise only visible one run at
   * a time in the Runs tab — Mojo's main feed failed 13 scheduled runs in a
   * row before anyone looked.
   */
  async getImportsWithRunHealth(dataCollectionId: number): Promise<(FeedImportRow & ImportRunHealth)[]> {
    const [rows] = await argosPool.query<(FeedImportRow & ImportRunHealth)[]>(
      `SELECT i.*,
              h.last_success_at,
              (SELECT COUNT(*) FROM feed_import_run f
                WHERE f.import_id = i.id AND f.status = 'failed'
                  AND f.created_at > COALESCE(h.last_success_created_at, '1970-01-01')
              ) AS consecutive_failed_runs
         FROM feed_import i
         LEFT JOIN (
           SELECT import_id, MAX(finished_at) AS last_success_at, MAX(created_at) AS last_success_created_at
             FROM feed_import_run
            WHERE data_collection_id = ? AND status = 'success'
            GROUP BY import_id
         ) h ON h.import_id = i.id
        WHERE i.data_collection_id = ?
        ORDER BY i.created_at DESC`,
      [dataCollectionId, dataCollectionId]
    );
    return rows.map(row => ({ ...row, consecutive_failed_runs: Number(row.consecutive_failed_runs ?? 0) }));
  }

  async getImport(importId: number): Promise<FeedImportRow | null> {
    const [rows] = await argosPool.query<FeedImportRow[]>(
      `SELECT * FROM feed_import WHERE id = ?`,
      [importId]
    );
    return rows[0] || null;
  }






  
  async createImport(
    dataCollectionId: number,
    name: string,
    source: string,
    type: string,
    schedule: string,
    sourceConfig?: SourceConfig,
    userId?: number,
    rowHandling: string = 'none',
    concatDelimiter: string = ','
  ): Promise<FeedImportRow> {
    if (source === 'google_sheets') {
      const validation = googleSheetsSourceAdapter.validateConfig(sourceConfig ?? {});
      if (!validation.valid) {
        throw new Error(validation.errors.join('; '));
      }
      const parsed = parseGoogleSheetUrl(sourceConfig!.sheetUrl!);
      sourceConfig = { ...sourceConfig, sheetId: parsed.sheetId, gid: parsed.gid };
    }

    if (source === 'url') {
      const validation = urlSourceAdapter.validateConfig(sourceConfig ?? {});
      if (!validation.valid) {
        throw new Error(validation.errors.join('; '));
      }
    }

    if (source === 'sftp') {
      const validation = sftpSourceAdapter.validateConfig(sourceConfig ?? {});
      if (!validation.valid) {
        throw new Error(validation.errors.join('; '));
      }
      if (isHostedSftpConfig(sourceConfig!)) {
        // The file lives on StatBid's SFTP server, never one the client names.
        sourceConfig = { ...sourceConfig, sftpHost: env.HOSTED_SFTP_HOST, sftpPort: 22 };
        await assertHostedUsernameAvailable(sourceConfig.sftpUser!);
      }
    }

    // Row split — only the flat-file sources can be split, so a config posted
    // for any other source is dropped rather than saved and silently ignored.
    if (sourceConfig?.rowSplit !== undefined) {
      const { config: rowSplit, errors } = parseRowSplit(sourceConfig.rowSplit);
      if (errors.length > 0) throw new Error(errors.join('; '));
      sourceConfig = { ...sourceConfig };
      if (rowSplit && supportsRowSplit(source)) sourceConfig.rowSplit = rowSplit;
      else delete sourceConfig.rowSplit;
    }

    // If we have a sourceConfig we expect to discover schema → mark as pending
    const initialStatus: 'pending' | null = sourceConfig ? 'pending' : null;
 
    const [result] = await argosPool.query<ResultSetHeader>(
      `INSERT INTO feed_import
         (data_collection_id, name, source, type, row_handling, concat_delimiter,
          schedule, source_config, schema_discovery_status, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        dataCollectionId,
        name,
        source,
        type,
        rowHandling,
        concatDelimiter,
        schedule,
        sourceConfig ? JSON.stringify(sourceConfig) : null,
        initialStatus,
        userId ?? null,
        userId ?? null,
      ]
    );
    const [rows] = await argosPool.query<FeedImportRow[]>(
      `SELECT * FROM feed_import WHERE id = ?`,
      [result.insertId]
    );
    const created = rows[0]!;
 
    await this.createStagingTable(created.id);
 
    if (sourceConfig) {
      // Fire-and-forget — but discovery now updates schema_discovery_status
      // on the row so the UI can poll/refresh and see the result.
      this.discoverAndCacheColumns(created.id, source, sourceConfig)
        .catch(err => {
          // The error is already persisted on the row by discoverAndCacheColumns;
          // this catch just prevents an unhandled rejection on the event loop.
          log.error('Imports', `Schema discovery failed for import ${created.id}:`, err);
        });
    }
 
    return created;
  }














  async updateImport(
    importId: number,
    updates: Partial<{
      name: string;
      schedule: string;
      sourceConfig: SourceConfig;
      type: string;
      rowHandling: string;
      concatDelimiter: string;
    }>
  ): Promise<FeedImportRow> {
    const setClauses: string[] = [];
    const params: any[] = [];
 
    if (updates.name) {
      setClauses.push('name = ?');
      params.push(updates.name);
    }
    if (updates.schedule) {
      setClauses.push('schedule = ?');
      params.push(updates.schedule);
    }
    if (updates.type) {
      setClauses.push('type = ?');
      params.push(updates.type);
    }
    if (updates.rowHandling) {
      setClauses.push('row_handling = ?');
      params.push(updates.rowHandling);
    }
    if (updates.concatDelimiter !== undefined) {
      setClauses.push('concat_delimiter = ?');
      params.push(updates.concatDelimiter);
    }
    // Carried forward so the write below cannot strip it; also reused for the
    // schema-change warning after discovery.
    let previousColumns: string[] = [];

    if (updates.sourceConfig) {
      previousColumns = await this.getCachedSourceColumns(importId);

      // The edit wizard rebuilds sourceConfig from named connection fields, so
      // the payload never carries `_columns` (the cached schema snapshot).
      // Writing it verbatim deletes that snapshot and leaves the import with no
      // schema until discovery replaces it — and if discovery then fails, it is
      // never replaced: `discoverAndCacheColumns` only records the error, it
      // does not restore what was dropped. An import in that state fails every
      // data-view materialize with `Primary key field "…" no longer exists`,
      // because validateFieldReferences resolves its field list to empty.
      // Keep the old snapshot; a successful discovery overwrites it moments
      // later, and a failed one now leaves the import exactly as it was.
      const nextConfig: SourceConfig & { _columns?: string[] } = { ...updates.sourceConfig };

      // The pipeline only splits sources that support it, so an unsupported
      // one needs no gate here — just a config that is well formed if present.
      const { config: rowSplit, errors } = parseRowSplit(nextConfig.rowSplit);
      if (errors.length > 0) throw new Error(errors.join('; '));
      if (rowSplit) nextConfig.rowSplit = rowSplit;
      else delete nextConfig.rowSplit;

      if (isHostedSftpConfig(nextConfig)) {
        const fileError = validateHostedFileName(nextConfig.sftpPath);
        if (fileError) throw new Error(fileError);
        nextConfig.sftpHost = env.HOSTED_SFTP_HOST;
        nextConfig.sftpPort = 22;
        await assertHostedUsernameAvailable(nextConfig.sftpUser ?? '', importId);
      } else {
        // A public key only ever authenticates a hosted login.
        delete (nextConfig as SftpSourceConfig).sshPublicKey;
      }

      if (nextConfig._columns === undefined && previousColumns.length > 0) {
        nextConfig._columns = previousColumns;
      }
      updates.sourceConfig = nextConfig;

      setClauses.push('source_config = ?');
      params.push(JSON.stringify(nextConfig));
      // sourceConfig changed → re-discover; mark pending immediately
      setClauses.push('schema_discovery_status = ?');
      params.push('pending');
      setClauses.push('schema_discovery_error = NULL');
    }
 
    if (setClauses.length > 0) {
      params.push(importId);
      await argosPool.query(
        `UPDATE feed_import SET ${setClauses.join(', ')}, updated_at = NOW() WHERE id = ?`,
        params
      );
    }
 
    const [rows] = await argosPool.query<FeedImportRow[]>(
      `SELECT * FROM feed_import WHERE id = ?`,
      [importId]
    );
    const updated = rows[0]!;
 
    if (updates.sourceConfig) {
      const row = updated as any;
      const source = row.source as string;
      // Read before the write above, not after — re-reading here returned the
      // just-written config, so `removed` was always empty and the
      // schema-change warning could never fire.
      this.discoverAndCacheColumns(importId, source, updates.sourceConfig)
        .then(newColumns => {
          if (newColumns.length === 0) return; // discovery failed; error already persisted on the row
          const removed = previousColumns.filter(c => !newColumns.includes(c));
          if (removed.length > 0) {
            this.warnIfColumnsRemovedFromDataView(importId, removed).catch(err => {
              log.error('Imports', `Schema-change warning check failed for import ${importId}:`, err);
            });
          }
        })
        .catch(err => {
          log.error('Imports', `Schema discovery failed for import ${importId}:`, err);
        });
    }

    return updated;
  }

  /**
   * After a source-config change removes columns (e.g. toggling Shopify
   * "split metafields into columns"), warn immediately — via the activity
   * log — if any removed column was referenced by the collection's Data
   * View primary key / join columns, rather than letting the owner find out
   * only when the next scheduled materialize run fails.
   *
   * Compares raw source field names directly rather than translating
   * through field mapping, to avoid a circular import with
   * field-mapping.service.ts (which itself imports this service). This
   * covers the common case (no custom field rename); a genuine mismatch is
   * still caught precisely — naming the affected import and field — by
   * materialize.service.ts's validateFieldReferences on the next run
   * regardless of whether this proactive check fires.
   */
  private async warnIfColumnsRemovedFromDataView(importId: number, removedColumns: string[]): Promise<void> {
    const [rows] = await argosPool.query<FeedImportRow[]>(
      `SELECT data_collection_id FROM feed_import WHERE id = ?`,
      [importId]
    );
    const dataCollectionId = rows[0]?.data_collection_id;
    if (!dataCollectionId) return;

    const config = await feedDataViewService.getDataViewConfig(dataCollectionId);
    if (!config) return;

    const removedSet = new Set(removedColumns);
    const affected = new Set<string>();
    if (config.primaryKeyField && removedSet.has(config.primaryKeyField)) {
      affected.add(config.primaryKeyField);
    }
    for (const j of config.joins ?? []) {
      if (removedSet.has(j.sourceColumn)) affected.add(j.sourceColumn);
      if (removedSet.has(j.targetColumn)) affected.add(j.targetColumn);
    }
    if (affected.size === 0) return;

    await feedActivityService.logActivity(
      dataCollectionId,
      'import_schema_changed',
      `Import schema changed — field(s) ${Array.from(affected).map(f => `"${f}"`).join(', ')} used by the Data View (primary key or join) no longer exist. Update the Data View builder before the next scheduled run.`,
      { status: 'failed' }
    );
  }
 
















  async discoverAndCacheColumns(
    importId: number,
    source: string,
    sourceConfig: SourceConfig
  ): Promise<string[]> {
    try {
      const columns = await schemaDiscoveryService.discoverColumns(source, sourceConfig);
      const merged: SourceConfig & { _columns?: string[] } = { ...sourceConfig, _columns: columns };

      await argosPool.query(
        `UPDATE feed_import
            SET source_config = ?,
                schema_discovery_status = 'ok',
                schema_discovery_error = NULL,
                schema_discovered_at = NOW(),
                updated_at = NOW()
          WHERE id = ?`,
        [JSON.stringify(merged), importId]
      );
      return columns;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      log.error('Imports', `discoverAndCacheColumns failed for import ${importId}:`, err);

      // Persist failure to the row so the UI can show it
      try {
        await argosPool.query(
          `UPDATE feed_import
             SET schema_discovery_status = 'failed',
                 schema_discovery_error = ?,
                 schema_discovered_at = NOW(),
                 updated_at = NOW()
           WHERE id = ?`,
          [msg.slice(0, 1000), importId]
        );
      } catch (dbErr) {
        log.error('Imports', `Could not persist discovery error for ${importId}:`, dbErr);
      }

      return [];
    }
  }

  async retryDiscovery(importId: number): Promise<{ status: 'ok' | 'failed'; columns: string[]; error?: string }> {
    const [rows] = await argosPool.query<FeedImportRow[]>(
      `SELECT source, source_config FROM feed_import WHERE id = ?`,
      [importId]
    );
    if (!rows[0]) throw new Error('Import not found');

    const row = rows[0] as any;
    if (!row.source_config) throw new Error('Import has no source configuration');

    // eslint-disable-next-line no-useless-assignment
    let cfg: SourceConfig = {};
    try {
      cfg = typeof row.source_config === 'string'
        ? JSON.parse(row.source_config)
        : row.source_config;
    } catch {
      throw new Error('Invalid source_config JSON');
    }

    // Mark pending then await discovery
    await argosPool.query(
      `UPDATE feed_import
         SET schema_discovery_status = 'pending',
             schema_discovery_error = NULL,
             updated_at = NOW()
       WHERE id = ?`,
      [importId]
    );

    const columns = await this.discoverAndCacheColumns(importId, row.source, cfg);

    // Re-read final status (set by discoverAndCacheColumns above)
    const [finalRows] = await argosPool.query<FeedImportRow[]>(
      `SELECT schema_discovery_status, schema_discovery_error FROM feed_import WHERE id = ?`,
      [importId]
    );
    const final = finalRows[0]!;
    return {
      status: (final.schema_discovery_status as 'ok' | 'failed') || 'failed',
      columns,
      ...(final.schema_discovery_error ? { error: final.schema_discovery_error } : {}),
    };
  }

  // ADD: helper that reads cached schema columns from source_config._columns
  async getCachedSourceColumns(importId: number): Promise<string[]> {
    const [rows] = await argosPool.query<FeedImportRow[]>(
      `SELECT source_config FROM feed_import WHERE id = ?`,
      [importId]
    );
    if (!rows[0] || !rows[0].source_config) return [];
    try {
      const cfg = typeof rows[0].source_config === 'string'
        ? JSON.parse(rows[0].source_config)
        : rows[0].source_config;
      return Array.isArray(cfg?._columns) ? cfg._columns : [];
    } catch {
      return [];
    }
  }

  async deleteImport(importId: number, userId?: number): Promise<{ dataCollectionId: number; name: string }> {
    const [importRows] = await argosPool.query<FeedImportRow[]>(
      `SELECT data_collection_id, name FROM feed_import WHERE id = ?`,
      [importId]
    );
    
    if (importRows.length === 0) {
      throw new Error('Import not found');
    }
    
    const { data_collection_id, name } = importRows[0]!;
    
    await argosPool.query(`DELETE FROM feed_item WHERE feed_import_id = ?`, [importId]);
    await argosPool.query(`DELETE FROM feed_import WHERE id = ?`, [importId]);
    
    await this.dropStagingTable(importId);
    
    await feedDataViewService.cleanupDeletedImport(data_collection_id, importId);
    
    return { dataCollectionId: data_collection_id, name };
  }

  async updateImportStats(importId: number, itemCount: number): Promise<void> {
    await argosPool.query(
      `UPDATE feed_import SET item_count = ?, last_run_at = NOW(), updated_at = NOW() WHERE id = ?`,
      [itemCount, importId]
    );
  }

  async getFeedItems(importId: number, limit?: number): Promise<FeedItemRow[]> {
    const query = limit
      ? `SELECT * FROM feed_item WHERE feed_import_id = ? ORDER BY id ASC LIMIT ?`
      : `SELECT * FROM feed_item WHERE feed_import_id = ? ORDER BY id ASC`;
    const params = limit ? [importId, limit] : [importId];
    const [rows] = await argosPool.query<FeedItemRow[]>(query, params);
    return rows;
  }

  /**
   * Sample rows for the Imports tab preview modal.
   *
   * Reads the import's staging table, which is what the current pipeline
   * actually writes (§3.5, pipelines/import-pipeline.service.ts). This used to
   * read `feed_item`, a store only the legacy stream.service path still
   * populates — so every import run by the current pipeline previewed as empty
   * while its row badge showed the staged count from `feed_import.item_count`.
   *
   * An import that has never run has no staging table yet; that is absent
   * state, not a fault, so it previews as no rows rather than an error.
   */
  async getFeedItemsPreview(importId: number, limit: number = 50): Promise<any[]> {
    const stagingTable = this.stagingTableName(importId);
    const safeLimit = Number.isInteger(limit) && limit > 0 ? limit : 50;

    let rows: StagingPreviewRow[];
    try {
      [rows] = await argosPool.query<StagingPreviewRow[]>(
        `SELECT raw_payload FROM \`${stagingTable}\` ORDER BY staging_id ASC LIMIT ?`,
        [safeLimit]
      );
    } catch (error: any) {
      if (error?.code === 'ER_NO_SUCH_TABLE') return [];
      throw error;
    }

    return rows.map(row => {
      // JSON columns come back already parsed on some driver/server
      // combinations and as a string on others.
      if (typeof row.raw_payload !== 'string') return row.raw_payload;
      try {
        return JSON.parse(row.raw_payload);
      } catch {
        return row.raw_payload;
      }
    });
  }

  /**
   * Every staged row for an import, yielded a page at a time.
   *
   * Backs the "download rows" action. Reads the same staging table as
   * `getFeedItemsPreview` — the preview and the download disagreeing about
   * where rows live is what made the download return `[]` while the row badge
   * showed the staged count.
   *
   * Pages rather than selecting the whole table because a product feed can be
   * hundreds of thousands of rows; the caller streams each page out and never
   * holds the full import in memory. An import that has never run has no
   * staging table yet, which is absent state, not a fault — it yields nothing.
   */
  async *streamStagedRows(importId: number, pageSize: number = 1000): AsyncGenerator<unknown[]> {
    const stagingTable = this.stagingTableName(importId);
    const safePageSize = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : 1000;
    let offset = 0;

    for (;;) {
      let rows: StagingPreviewRow[];
      try {
        [rows] = await argosPool.query<StagingPreviewRow[]>(
          `SELECT raw_payload FROM \`${stagingTable}\` ORDER BY staging_id ASC LIMIT ? OFFSET ?`,
          [safePageSize, offset]
        );
      } catch (error: any) {
        if (error?.code === 'ER_NO_SUCH_TABLE') return;
        throw error;
      }

      if (rows.length === 0) return;

      yield rows.map(row => {
        // JSON columns come back already parsed on some driver/server
        // combinations and as a string on others.
        if (typeof row.raw_payload !== 'string') return row.raw_payload;
        try {
          return JSON.parse(row.raw_payload);
        } catch {
          return row.raw_payload;
        }
      });

      if (rows.length < safePageSize) return;
      offset += safePageSize;
    }
  }

  /**
   * Where to get the file this import was created from.
   *
   * Only file-backed sources have one. URL, SFTP, Shopify, GMC and Sheets
   * imports re-fetch from the origin on every run and store nothing, so there
   * is no file to hand back — that is a permanent 'unsupported', not a
   * transient miss, and the UI hides the action for them entirely.
   *
   * Looks for the file where it actually is rather than where this environment
   * would put a new one. NODE_ENV decides where an upload is *written*, not
   * where an existing one lives: local dev talks to the shared database, whose
   * imports were uploaded through the deployed app and so sit in GCS with
   * nothing on local disk. Checking the uploads dir and then the bucket covers
   * both without caring which environment is asking.
   *
   * Delivery is a second, separate question. Signing needs a service-account
   * identity, which App Engine has and a developer's ADC login does not, so a
   * signing failure is a capability answer rather than an error: the object
   * gets streamed through the server instead of being handed over as a URL.
   */
  async getSourceFileRef(importId: number): Promise<SourceFileRef> {
    const importRow = await this.getImport(importId);
    if (!importRow) {
      return { kind: 'missing', reason: `Import ${importId} not found` };
    }

    if (!FILE_BACKED_SOURCES.has(importRow.source)) {
      return {
        kind: 'unsupported',
        reason: `'${importRow.source}' imports are fetched from the source on each run and have no stored file`,
      };
    }

    let sourceConfig: SourceConfig | null = null;
    try {
      sourceConfig =
        typeof importRow.source_config === 'string'
          ? (JSON.parse(importRow.source_config) as SourceConfig)
          : (importRow.source_config as SourceConfig | null);
    } catch {
      sourceConfig = null;
    }

    const generatedFileName = sourceConfig?.generatedFileName;
    if (!generatedFileName) {
      return { kind: 'missing', reason: 'This import has no uploaded file on record' };
    }

    const downloadName = sourceConfig?.originalName || path.basename(generatedFileName);

    // Local disk first: it is a free check, and a file here belongs to an
    // upload made against this machine, which the bucket would not have.
    const localPath = path.join(env.UPLOADS_DIR, 'feed-data-tool', generatedFileName);
    if (fs.existsSync(localPath)) {
      return { kind: 'local', filePath: localPath, downloadName };
    }

    if (!(await storageService.fileExists(generatedFileName))) {
      return {
        kind: 'missing',
        reason: 'The uploaded file is no longer in storage or on disk',
      };
    }

    try {
      const signedUrl = await storageService.getSignedUrlForDownload(generatedFileName, 5, {
        downloadFilename: downloadName,
      });
      return { kind: 'gcs-url', signedUrl, downloadName };
    } catch (error) {
      // No signing identity — read the object and send it on instead.
      log.warn('feed-data-tool', `Serving source file for import ${importId} through the server; ` +
          `signing unavailable: ${error instanceof Error ? error.message : error}`);
      return { kind: 'gcs-stream', objectName: generatedFileName, downloadName };
    }
  }

  async upsertFeedItems(importId: number, items: { external_id: string; data: object }[]): Promise<void> {
    if (items.length === 0) return;

    await argosPool.query(`DELETE FROM feed_item WHERE feed_import_id = ?`, [importId]);

    const batchSize = 500;
    for (let i = 0; i < items.length; i += batchSize) {
      const batch = items.slice(i, i + batchSize);
      const values = batch.map(() => `(?, ?, ?)`).join(', ');
      const params: any[] = [];
      batch.forEach(item => {
        params.push(importId, item.external_id, JSON.stringify(item.data));
      });

      await argosPool.query(
        `INSERT INTO feed_item (feed_import_id, external_id, data) VALUES ${values}`,
        params
      );
    }
  }

  /**
   * Get field mapping for an import
   */
  private async getFieldMapping(importId: number): Promise<FieldMapping[]> {
    const [rows] = await argosPool.query<FeedImportRow[]>(
      `SELECT field_mapping FROM feed_import WHERE id = ?`,
      [importId]
    );

    if (!rows[0] || !rows[0].field_mapping) {
      return [];
    }

    try {
      const config: FieldMappingConfig = typeof rows[0].field_mapping === 'string'
        ? JSON.parse(rows[0].field_mapping)
        : rows[0].field_mapping;
      return config.mappings || [];
    } catch {
      return [];
    }
  }

  /**
   * Resolve the current raw source field names for an import.
   * Prefers the cached `_columns` schema snapshot (kept fresh by
   * discoverAndCacheColumns / refreshCachedColumnsFromRawKeys) over the
   * legacy feed_item preview — feed_item can retain rows from months-old
   * runs on the legacy pipeline, which would otherwise mask real schema
   * changes (e.g. after toggling Shopify metafields split-columns) forever.
   * Falls back to feed_item, then to a fresh live discovery, only if the
   * cache is empty.
   *
   * Public because fieldMappingService.getSourceFields must resolve the same
   * set — it previously read feed_item first and therefore disagreed with this
   * method about which columns still exist.
   */
  async resolveSourceFieldNames(importId: number): Promise<Set<string>> {
    const sourceFields = new Set<string>();

    const cached = await this.getCachedSourceColumns(importId);
    if (cached.length > 0) {
      cached.forEach(k => sourceFields.add(k));
      return sourceFields;
    }

    const items = await this.getFeedItemsPreview(importId, 10);
    if (items.length > 0) {
      for (const item of items) {
        if (typeof item === 'object' && item !== null) {
          Object.keys(item).forEach(key => sourceFields.add(key));
        }
      }
      return sourceFields;
    }

    const [rows] = await argosPool.query<FeedImportRow[]>(
      `SELECT source, source_config FROM feed_import WHERE id = ?`,
      [importId]
    );
    const row = rows[0] as any;
    if (row && row.source_config) {
      let cfg: SourceConfig = {};
      try {
        cfg = typeof row.source_config === 'string' ? JSON.parse(row.source_config) : row.source_config;
      } catch { /* ignore */ }
      const discovered = await this.discoverAndCacheColumns(importId, row.source, cfg);
      discovered.forEach(k => sourceFields.add(k));
    }

    return sourceFields;
  }

  /**
   * Compares rawFieldNames against the cached `_columns` snapshot and
   * updates it if they differ — no network call to the source (unlike
   * discoverAndCacheColumns). Called after a successful materialize run so
   * the cache tracks the fields actually present in the last run, not just
   * whatever the wizard last saved.
   */
  async refreshCachedColumnsFromRawKeys(importId: number, rawFieldNames: string[]): Promise<void> {
    const sorted = Array.from(new Set(rawFieldNames)).sort();
    const cached = (await this.getCachedSourceColumns(importId)).sort();
    if (sorted.length === 0) return;
    if (sorted.length === cached.length && sorted.every((v, i) => v === cached[i])) return;

    const [rows] = await argosPool.query<FeedImportRow[]>(
      `SELECT source_config FROM feed_import WHERE id = ?`,
      [importId]
    );
    const row = rows[0] as any;
    let cfg: SourceConfig = {};
    if (row && row.source_config) {
      try {
        cfg = typeof row.source_config === 'string' ? JSON.parse(row.source_config) : row.source_config;
      } catch { /* ignore */ }
    }
    const merged: SourceConfig & { _columns?: string[] } = { ...cfg, _columns: sorted };
    await argosPool.query(
      `UPDATE feed_import SET source_config = ?, updated_at = NOW() WHERE id = ?`,
      [JSON.stringify(merged), importId]
    );
  }

  /**
   * Get columns for an import with internal (mapped) field names
   * Returns internal field names that should be used in config and UI
   * Includes custom fields defined in field mapping
   *
   * Fields marked `excluded` in the field mapping are left out entirely, so
   * they are never offered as a data view column. The `|| sourceField`
   * fallback below would otherwise resurrect them under their raw source name.
   */
  async getImportColumns(importId: number): Promise<string[]> {
    const mappings = await this.getFieldMapping(importId);
    const sourceToInternalMap = new Map<string, string>();
    const excludedSourceFields = new Set<string>();
    const customFields: string[] = [];

    for (const mapping of mappings) {
      if (mapping.sourceField.startsWith('__custom__:')) {
        if (!mapping.excluded) customFields.push(mapping.internalField);
      } else if (mapping.excluded) {
        excludedSourceFields.add(mapping.sourceField);
      } else {
        sourceToInternalMap.set(mapping.sourceField, mapping.internalField);
      }
    }

    const sourceFields = await this.resolveSourceFieldNames(importId);

    const internalFields: string[] = [];
    for (const sourceField of sourceFields) {
      if (excludedSourceFields.has(sourceField)) continue;
      const internalField = sourceToInternalMap.get(sourceField) || sourceField;
      internalFields.push(internalField);
    }

    for (const customField of customFields) {
      if (!internalFields.includes(customField)) {
        internalFields.push(customField);
      }
    }

    return internalFields.sort();
  }

  /**
   * Get detailed column info including both source and internal names
   * Used for scenarios where both names are needed
   * Includes custom fields with a special marker
   * Fields marked `excluded` in the field mapping are omitted.
   */
  async getImportColumnsDetailed(importId: number): Promise<ColumnInfo[]> {
    const mappings = await this.getFieldMapping(importId);
    const sourceToInternalMap = new Map<string, string>();
    const excludedSourceFields = new Set<string>();
    const customFieldInfos: ColumnInfo[] = [];

    for (const mapping of mappings) {
      if (mapping.sourceField.startsWith('__custom__:')) {
        if (mapping.excluded) continue;
        customFieldInfos.push({
          sourceField: mapping.sourceField,
          internalField: mapping.internalField,
          isCustom: true,
        });
      } else if (mapping.excluded) {
        excludedSourceFields.add(mapping.sourceField);
      } else {
        sourceToInternalMap.set(mapping.sourceField, mapping.internalField);
      }
    }

    const sourceFields = await this.resolveSourceFieldNames(importId);

    const columnInfos: ColumnInfo[] = [];
    for (const sourceField of sourceFields) {
      if (excludedSourceFields.has(sourceField)) continue;
      const internalField = sourceToInternalMap.get(sourceField) || sourceField;
      columnInfos.push({ sourceField, internalField, isCustom: false });
    }
    columnInfos.push(...customFieldInfos);

    return columnInfos.sort((a, b) => a.internalField.localeCompare(b.internalField));
  }
   
  async getLastRunAt(importId: number): Promise<Date | null> {
    const [rows] = await argosPool.query<FeedImportRow[]>(
      `SELECT last_run_at FROM feed_import WHERE id = ?`,
      [importId]
    );
    const v = rows[0]?.last_run_at;
    if (!v) return null;
    return v instanceof Date ? v : new Date(v as any);
  }

  async getDbNow(): Promise<Date> {
    const [rows]: any = await argosPool.query(`SELECT NOW() AS now`);
    const v = rows[0]?.now;
    return v instanceof Date ? v : new Date(v);
  }

  async getExistingExternalIds(importId: number, likePattern?: string): Promise<Set<string>> {
    const params: any[] = [importId];
    let where = `WHERE feed_import_id = ?`;
    if (likePattern) {
      where += ` AND external_id LIKE ?`;
      params.push(likePattern);
    }
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT external_id FROM feed_item ${where}`,
      params
    );
    const out = new Set<string>();
    for (const r of rows as any[]) {
      if (r.external_id) out.add(r.external_id);
    }
    return out;
  }

  async deleteFeedItemsByExternalIds(importId: number, externalIds: string[]): Promise<void> {
    if (externalIds.length === 0) return;
    const CHUNK = 1000;
    for (let i = 0; i < externalIds.length; i += CHUNK) {
      const chunk = externalIds.slice(i, i + CHUNK);
      const placeholders = chunk.map(() => '?').join(',');
      await argosPool.query(
        `DELETE FROM feed_item WHERE feed_import_id = ? AND external_id IN (${placeholders})`,
        [importId, ...chunk]
      );
    }
  }

  async upsertFeedItemsByExternalId(
    importId: number,
    items: { external_id: string; data: object }[]
  ): Promise<void> {
    if (items.length === 0) return;

    const BATCH_SIZE = 2000;
    for (let i = 0; i < items.length; i += BATCH_SIZE) {
      const batch = items.slice(i, i + BATCH_SIZE);
      const values = batch.map(() => '(?, ?, ?)').join(', ');
      const params: any[] = [];
      for (const it of batch) {
        params.push(importId, it.external_id, JSON.stringify(it.data));
      }
      await argosPool.query(
        `INSERT INTO feed_item (feed_import_id, external_id, data) VALUES ${values}
         ON DUPLICATE KEY UPDATE data = VALUES(data), updated_at = NOW()`,
        params
      );
    }
  }

  async cleanupStaleItems(importId: number, runStartedAt: Date): Promise<number> {
    const [result]: any = await argosPool.query(
      `DELETE FROM feed_item WHERE feed_import_id = ? AND updated_at < ?`,
      [importId, runStartedAt]
    );
    return result?.affectedRows ?? 0;
  }

  // ─── Staging table lifecycle (§3.5) ────────────────────────────────────────

  private stagingTableName(importId: number): string {
    if (!Number.isInteger(importId)) throw new Error(`Invalid import id: ${importId}`);
    return `feed_import_staging_${importId}`;
  }

  async createStagingTable(importId: number): Promise<void> {
    await argosPool.query(
      `CREATE TABLE IF NOT EXISTS \`${this.stagingTableName(importId)}\` (
         staging_id         BIGINT       NOT NULL AUTO_INCREMENT,
         external_row_key   VARCHAR(255) NOT NULL,
         raw_payload        JSON         NOT NULL,
         raw_hash           CHAR(64)     NULL,
         imported_at        DATETIME     NOT NULL,
         imported_by_run_id VARCHAR(36)  NOT NULL,
         PRIMARY KEY (staging_id),
         KEY idx_staging_external_key (external_row_key, raw_hash)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
    );
  }

  async dropStagingTable(importId: number): Promise<void> {
    await argosPool.query(`DROP TABLE IF EXISTS \`${this.stagingTableName(importId)}\``);
    // The shadow table Phase A fills before promoting it (import-pipeline.service.ts).
    await argosPool.query(`DROP TABLE IF EXISTS \`${this.stagingTableName(importId)}_next\``);
  }

  // ─── Per-row schedule CRUD (§3.2 / §9.1) ───────────────────────────────────

  async upsertImportSchedule(
    importId: number,
    schedule: {
      isScheduleEnabled: boolean;
      frequencyHours?: number | null;
      anchorTime?: string | null;   // 'HH:MM' or 'HH:MM:SS'
      timezone?: string;
    },
    userId?: number
  ): Promise<void> {
    if (schedule.isScheduleEnabled) {
      if (!schedule.frequencyHours || !isAllowedFrequency(schedule.frequencyHours)) {
        throw new Error('frequencyHours must be one of 1, 2, 4, 6, 12, 24');
      }
      if (!schedule.anchorTime || !/^\d{1,2}:\d{2}(:\d{2})?$/.test(schedule.anchorTime)) {
        throw new Error('anchorTime must be HH:MM');
      }
      const timezone = schedule.timezone || 'UTC';
      // Compute the first slot immediately so the next dispatcher tick can
      // pick it up — the worker recomputes at every finalize thereafter.
      const nextRunAt = computeNextRunAt(schedule.frequencyHours, schedule.anchorTime, timezone);

      await argosPool.query(
        `UPDATE feed_import
            SET is_schedule_enabled = 1, frequency_hours = ?, anchor_time = ?,
                timezone = ?, next_run_at = ?, updated_by = ?, updated_at = NOW()
          WHERE id = ?`,
        [schedule.frequencyHours, schedule.anchorTime, timezone, nextRunAt, userId ?? null, importId]
      );
    } else {
      await argosPool.query(
        `UPDATE feed_import
            SET is_schedule_enabled = 0, next_run_at = NULL,
                updated_by = ?, updated_at = NOW()
          WHERE id = ?`,
        [userId ?? null, importId]
      );
    }
  }

  async setImportEnabled(importId: number, isEnabled: boolean, userId?: number): Promise<void> {
    // Disabling also stops scheduling (dispatcher filters on both flags);
    // next_run_at is preserved so re-enabling resumes on the next slot.
    await argosPool.query(
      `UPDATE feed_import SET is_enabled = ?, updated_by = ?, updated_at = NOW() WHERE id = ?`,
      [isEnabled ? 1 : 0, userId ?? null, importId]
    );
  }

  // ─── Google Sheets inspect (wizard blur-validation + mapping headers, §9.1) ─

  async inspectGoogleSheet(sheetUrl: string): Promise<{
    valid: boolean;
    error?: string;
    sheetId?: string;
    gid?: string | null;
    headers?: string[];
    sampleRows?: Record<string, any>[];
  }> {
    let parsed;
    try {
      parsed = parseGoogleSheetUrl(sheetUrl);
    } catch (error: any) {
      return { valid: false, error: error?.message || 'Invalid Google Sheets URL' };
    }

    try {
      const response = await axios.get<Readable>(buildCsvExportUrl(parsed.sheetId, parsed.gid), {
        responseType: 'stream',
        maxRedirects: 5,
        validateStatus: () => true,
        timeout: 30_000,
      });

      const contentType = String(response.headers?.['content-type'] ?? '');
      if (response.status === 404) {
        return { valid: false, error: 'Sheet not found (404). Verify the URL.' };
      }
      if (response.status !== 200 || contentType.includes('text/html')) {
        return {
          valid: false,
          error: "Sheet is not publicly accessible. Verify sharing before saving.",
        };
      }

      const sampleRows: Record<string, any>[] = [];
      let headers: string[] = [];
      for await (const row of streamCsvRecords(response.data, { delimiter: ',', keyPrefix: 'gsheet_' })) {
        if (headers.length === 0) headers = Object.keys(row.payload);
        sampleRows.push(row.payload);
        if (sampleRows.length >= 5) {
          response.data.destroy();
          break;
        }
      }

      return { valid: true, sheetId: parsed.sheetId, gid: parsed.gid, headers, sampleRows };
    } catch (error: any) {
      return { valid: false, error: `Could not reach the sheet: ${error?.message || 'network error'}` };
    }
  }

  // ─── URL inspect (wizard blur-validation + mapping headers) ────────────────

  async inspectUrl(url: string, username?: string, password?: string): Promise<{
    valid: boolean;
    error?: string;
    headers?: string[];
    sampleRows?: Record<string, any>[];
  }> {
    const validation = urlSourceAdapter.validateConfig({ url });
    if (!validation.valid) {
      return { valid: false, error: validation.errors.join('; ') };
    }

    try {
      // Via the worker in production — App Engine's IP is not the one feed
      // hosts allowlist, so checking from here would give a false result.
      const sample = await fetchUrlSample({ url, username, password });
      classifyStatusCode(sample.status, {
        requestedUrl: url,
        finalUrl: sample.finalUrl,
        redirectCount: sample.redirectCount,
      });

      const { headers, rows } = await readSampleFromBuffer(
        sample.buffer,
        url,
        undefined,
        5,
        sample.truncated
      );

      return { valid: true, headers, sampleRows: rows };
    } catch (error: any) {
      return { valid: false, error: error?.message || 'Could not reach the URL' };
    }
  }

  // ─── SFTP inspect (wizard blur-validation + mapping headers) ──────────────

  async inspectSftp(
    host: string,
    port: number | undefined,
    username: string,
    path: string,
    password: string
  ): Promise<{
    valid: boolean;
    error?: string;
    headers?: string[];
    sampleRows?: Record<string, any>[];
  }> {
    const validation = sftpSourceAdapter.validateConfig({
      sftpHost: host,
      sftpPort: port,
      sftpUser: username,
      sftpPath: path,
      sftpPassword: password,
    });
    if (!validation.valid) {
      return { valid: false, error: validation.errors.join('; ') };
    }

    try {
      // Via the worker in production — App Engine's IP is not the one SFTP
      // hosts allowlist, so checking from here would give a false result.
      const sample = await fetchSftpSample({ host, port, username, password, remotePath: path });

      const { headers, rows } = await readSampleFromBuffer(
        sample.buffer,
        path,
        undefined,
        5,
        sample.truncated
      );

      return { valid: true, headers, sampleRows: rows };
    } catch (error: any) {
      return { valid: false, error: error?.message || 'Could not reach the SFTP server' };
    }
  }
}

export const feedImportsService = new FeedImportsService();