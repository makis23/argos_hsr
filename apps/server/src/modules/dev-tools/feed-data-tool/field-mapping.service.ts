// apps/server/src/modules/dev-tools/feed-data-tool/field-mapping.service.ts

import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { feedImportsService } from './imports.service';
import type { FieldMapping, FieldMappingConfig } from '@argos/types';
import { log } from '../../../utils/log';
import { bumpCollectionContentVersion } from '../../../services/feed-data-tool-worker/lib/lock';

interface FeedImportRow extends RowDataPacket {
  id: number;
  field_mapping: string | null;
}

export class FieldMappingService {
  /**
   * Resolve the source fields currently present in an import.
   *
   * Delegates to feedImportsService.resolveSourceFieldNames so this screen and
   * the rest of the pipeline agree on which columns still exist. This used to
   * read the legacy feed_item preview first, which retains rows from months-old
   * runs — a column dropped from the source still looked present, so removed
   * fields could never be detected here.
   */
  async getSourceFields(importId: number): Promise<string[]> {
    const sourceFields = await feedImportsService.resolveSourceFieldNames(importId);
    return Array.from(sourceFields).sort();
  }

  /**
   * Check if a source field is a custom field
   */
  isCustomField(sourceField: string): boolean {
    return sourceField.startsWith('__custom__:');
  }

  /**
   * Get the custom field name from a custom source field identifier
   */
  getCustomFieldName(sourceField: string): string | null {
    if (this.isCustomField(sourceField)) {
      return sourceField.replace('__custom__:', '');
    }
    return null;
  }

  /**
   * Get all custom fields from the field mapping
   */
  async getCustomFields(importId: number): Promise<FieldMapping[]> {
    const mappings = await this.getFieldMapping(importId);
    return mappings.filter(m => this.isCustomField(m.sourceField));
  }

  /**
   * Get field mapping for an import
   */
  async getFieldMapping(importId: number): Promise<FieldMapping[]> {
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
   * Save field mapping for an import
   */
 
  async saveFieldMapping(importId: number, mappings: FieldMapping[]): Promise<void> {
    // Snapshot the previous mapping BEFORE overwriting, to detect renames.
    const previous = await this.getFieldMapping(importId);
    const previousBySource = new Map(previous.map(m => [m.sourceField, m]));

    const renames: { from: string; to: string }[] = [];
    // Fields that were included before and are now excluded. Their data has to
    // be cleared from the collection immediately, otherwise the column keeps
    // showing (empty) in the data view until the next materialize run.
    const newlyExcluded: string[] = [];

    for (const m of mappings) {
      const prev = previousBySource.get(m.sourceField);
      if (!prev) continue;

      if (prev.internalField && prev.internalField !== m.internalField) {
        renames.push({ from: prev.internalField, to: m.internalField });
      }
      if (!prev.excluded && m.excluded) {
        // Use the name the field was stored under before this save; a rename
        // and an exclude in the same save would otherwise miss the old key.
        newlyExcluded.push(prev.internalField || prev.sourceField);
      }
    }

    const config: FieldMappingConfig = { mappings };
    await argosPool.query(
      `UPDATE feed_import SET field_mapping = ?, updated_at = NOW() WHERE id = ?`,
      [JSON.stringify(config), importId]
    );

    if (renames.length > 0) {
      await this.applyInternalFieldRenames(importId, renames);
    }

    if (newlyExcluded.length > 0) {
      await this.applyFieldRemovals(importId, newlyExcluded);
    }
  }

  /**
   * Drop mappings whose source field no longer exists in the import, and clear
   * the removed names from everywhere downstream. Called when the Field Mapping
   * screen loads and before a materialize run, so a column deleted from a feed
   * stops cluttering the map and the data view without any manual cleanup.
   *
   * Returns the internal names that were pruned (empty when nothing changed).
   */
  async pruneRemovedSourceFields(importId: number): Promise<string[]> {
    const existing = await this.getFieldMapping(importId);
    if (existing.length === 0) return [];

    const sourceFields = await this.getSourceFields(importId);
    // An empty list means discovery failed or the import has never run — NOT
    // that every column disappeared. Pruning here would wipe the whole map.
    if (sourceFields.length === 0) return [];

    const known = new Set(sourceFields);
    const protectedFields = await this.getProtectedInternalFields(importId);

    const kept: FieldMapping[] = [];
    const pruned: string[] = [];

    for (const mapping of existing) {
      const stillExists = this.isCustomField(mapping.sourceField) || known.has(mapping.sourceField);
      const name = mapping.internalField || mapping.sourceField;

      // Never prune a field the data view depends on for its identity or joins.
      // Keeping it lets validateFieldReferences report a clear error instead of
      // the merge breaking with no explanation.
      if (stillExists || protectedFields.has(name)) {
        kept.push(mapping);
      } else {
        pruned.push(name);
      }
    }

    if (pruned.length === 0) return [];

    const config: FieldMappingConfig = { mappings: kept };
    await argosPool.query(
      `UPDATE feed_import SET field_mapping = ?, updated_at = NOW() WHERE id = ?`,
      [JSON.stringify(config), importId]
    );

    await this.applyFieldRemovals(importId, pruned);

    log.info('field-mapping', `Import ${importId}: pruned ${pruned.length} field(s) no longer in the source: ${pruned.join(', ')}`);

    return pruned;
  }

  /**
   * Internal field names this import contributes that the data view config
   * depends on structurally — the primary key field and any join column.
   */
  private async getProtectedInternalFields(importId: number): Promise<Set<string>> {
    const protectedFields = new Set<string>();

    const [importRows] = await argosPool.query<RowDataPacket[]>(
      `SELECT data_collection_id FROM feed_import WHERE id = ?`,
      [importId]
    );
    const dataCollectionId = importRows[0]?.data_collection_id as number | undefined;
    if (!dataCollectionId) return protectedFields;

    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT config FROM feed_data_view_config WHERE data_collection_id = ?`,
      [dataCollectionId]
    );
    if (rows.length === 0 || !rows[0]!.config) return protectedFields;

    let config: any;
    try {
      config = typeof rows[0]!.config === 'string' ? JSON.parse(rows[0]!.config) : rows[0]!.config;
    } catch {
      return protectedFields;
    }

    if (config.primaryImportId === importId && config.primaryKeyField) {
      protectedFields.add(config.primaryKeyField);
    }

    for (const join of Array.isArray(config.joins) ? config.joins : []) {
      if (join.sourceImportId === importId && join.sourceColumn) protectedFields.add(join.sourceColumn);
      if (join.targetImportId === importId && join.targetColumn) protectedFields.add(join.targetColumn);
    }

    return protectedFields;
  }

  /**
   * Cascade a field removal (pruned or newly excluded) across everywhere the
   * internal name is persisted, mirroring applyInternalFieldRenames. The field
   * is dropped from the data view's selected columns, deleted out of the
   * materialized payloads, and unranked in the field execution order.
   *
   * Transformer configs are deliberately left alone: a rule referencing a field
   * that is gone should stay visible and broken rather than be silently edited.
   */
  private async applyFieldRemovals(importId: number, removedInternalFields: string[]): Promise<void> {
    const removed = Array.from(new Set(removedInternalFields.filter(Boolean)));
    if (removed.length === 0) return;

    const [importRows] = await argosPool.query<RowDataPacket[]>(
      `SELECT data_collection_id FROM feed_import WHERE id = ?`,
      [importId]
    );
    const dataCollectionId = importRows[0]?.data_collection_id as number | undefined;
    if (!dataCollectionId) return;

    // selectedColumns is scoped per import, so it is always safe to trim.
    await this.removeFromDataViewConfig(dataCollectionId, importId, removed);

    // mapped_payload and the execution order live in the collection-wide
    // unified namespace. If a sibling import still contributes the same
    // internal name, the field is not gone from the collection — only this
    // import stopped feeding it — so those must be left in place.
    const stillProvided = await this.fieldsProvidedByOtherImports(
      dataCollectionId,
      importId,
      removed
    );
    const goneFromCollection = removed.filter(f => !stillProvided.has(f));
    if (goneFromCollection.length === 0) return;

    await this.removeFromMaterializedRows(dataCollectionId, goneFromCollection);
    await this.removeFromFieldExecutionOrder(dataCollectionId, goneFromCollection);
  }

  /**
   * Of the given internal field names, which are still contributed by another
   * enabled import in the same collection.
   */
  private async fieldsProvidedByOtherImports(
    dataCollectionId: number,
    excludingImportId: number,
    fields: string[]
  ): Promise<Set<string>> {
    const provided = new Set<string>();

    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT id FROM feed_import
        WHERE data_collection_id = ? AND id <> ? AND is_enabled = 1`,
      [dataCollectionId, excludingImportId]
    );
    if (rows.length === 0) return provided;

    const wanted = new Set(fields);
    for (const row of rows) {
      const columns = await feedImportsService.getImportColumns(row.id as number);
      for (const column of columns) {
        if (wanted.has(column)) provided.add(column);
      }
    }

    return provided;
  }

  /**
   * Drop the removed columns from this import's selectedColumns entry, so the
   * data view stops rendering them as all-null columns. Joins and the primary
   * key field are never touched here — pruning protects those upstream, and an
   * exclude that would break them should surface as a validation error.
   */
  private async removeFromDataViewConfig(
    dataCollectionId: number,
    importId: number,
    removed: string[]
  ): Promise<void> {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT config FROM feed_data_view_config WHERE data_collection_id = ?`,
      [dataCollectionId]
    );
    if (rows.length === 0 || !rows[0]!.config) return;

    let config: any;
    try {
      config = typeof rows[0]!.config === 'string' ? JSON.parse(rows[0]!.config) : rows[0]!.config;
    } catch {
      return;
    }

    if (!Array.isArray(config.selectedColumns)) return;

    const removedSet = new Set(removed);
    let changed = false;

    for (const sel of config.selectedColumns) {
      if (sel.importId !== importId || !Array.isArray(sel.columns)) continue;
      const next = sel.columns.filter((c: string) => !removedSet.has(c));
      if (next.length !== sel.columns.length) {
        sel.columns = next;
        changed = true;
      }
    }

    if (changed) {
      await argosPool.query(
        `UPDATE feed_data_view_config SET config = ?, updated_at = NOW() WHERE data_collection_id = ?`,
        [JSON.stringify(config), dataCollectionId]
      );
    }
  }

  /**
   * Delete the removed keys from mapped_payload in place so the columns
   * disappear from the data view and downloads immediately, without waiting for
   * a re-materialization. Batched like renameInMaterializedRows.
   */
  private async removeFromMaterializedRows(
    dataCollectionId: number,
    removed: string[]
  ): Promise<void> {
    const BATCH = 500;
    let lastId = 0;
    // Bumped before the first write and after the last — see materialize.service.
    let wrote = false;

    while (true) {
      const [rows] = await argosPool.query<RowDataPacket[]>(
        `SELECT materialized_id, mapped_payload
           FROM feed_materialized_row
          WHERE data_collection_id = ? AND materialized_id > ?
          ORDER BY materialized_id ASC
          LIMIT ?`,
        [dataCollectionId, lastId, BATCH]
      );
      if (rows.length === 0) break;

      const updates: { id: number; payload: string }[] = [];

      for (const row of rows) {
        lastId = row.materialized_id;

        let payload: Record<string, any>;
        try {
          payload = typeof row.mapped_payload === 'string'
            ? JSON.parse(row.mapped_payload)
            : row.mapped_payload;
        } catch {
          continue;
        }

        let changed = false;
        for (const field of removed) {
          if (Object.prototype.hasOwnProperty.call(payload, field)) {
            delete payload[field];
            changed = true;
          }
        }

        if (changed) {
          updates.push({ id: row.materialized_id, payload: JSON.stringify(payload) });
        }
      }

      if (updates.length > 0) {
        if (!wrote) {
          wrote = true;
          await bumpCollectionContentVersion(dataCollectionId);
        }
        const ids = updates.map(u => u.id);
        const placeholders = ids.map(() => '?').join(',');
        let caseExpr = 'CASE materialized_id';
        const params: any[] = [];
        for (const u of updates) {
          caseExpr += ' WHEN ? THEN ?';
          params.push(u.id, u.payload);
        }
        caseExpr += ' END';

        await argosPool.query(
          `UPDATE feed_materialized_row SET mapped_payload = ${caseExpr} WHERE materialized_id IN (${placeholders})`,
          [...params, ...ids]
        );
      }

      if (rows.length < BATCH) break;
    }
    if (wrote) await bumpCollectionContentVersion(dataCollectionId);
  }

  private async removeFromFieldExecutionOrder(
    dataCollectionId: number,
    removed: string[]
  ): Promise<void> {
    const placeholders = removed.map(() => '?').join(',');
    await argosPool.query(
      `DELETE FROM feed_field_execution_order
        WHERE data_collection_id = ? AND field_name IN (${placeholders})`,
      [dataCollectionId, ...removed]
    );
  }




 
/**
 * Cascade internal-field renames across every place the old name is
 * persisted. All post-materialize consumers (transformers, field execution
 * order, materialized payloads) use the clean unified namespace — a rename
 * therefore applies to the field name collection-wide. If another import
 * still emits the old name, the two columns fork into separate unified
 * fields, which is the intended merge semantics.
 */
private async applyInternalFieldRenames(
  importId: number,
  renames: { from: string; to: string }[]
): Promise<void> {
  const effective = renames.filter(r => r.from !== r.to);
  if (effective.length === 0) return;
 
  const [importRows] = await argosPool.query<RowDataPacket[]>(
    `SELECT data_collection_id FROM feed_import WHERE id = ?`,
    [importId]
  );
  const dataCollectionId = importRows[0]?.data_collection_id as number | undefined;
  if (!dataCollectionId) return;
 
  const renameMap = new Map(effective.map(r => [r.from, r.to]));
 
  await this.renameInDataViewConfig(dataCollectionId, importId, renameMap);
  await this.renameInMaterializedRows(dataCollectionId, effective);
  await this.renameInTransformers(dataCollectionId, effective);
  await this.renameInFieldExecutionOrder(dataCollectionId, effective);
}
 



private async renameInFieldExecutionOrder(
  dataCollectionId: number,
  renames: { from: string; to: string }[]
): Promise<void> {
  for (const { from, to } of renames) {
    // If the target name already has a rank, drop the old row instead of
    // creating a duplicate (the surviving rank wins).
    await argosPool.query(
      `DELETE t1 FROM feed_field_execution_order t1
        JOIN feed_field_execution_order t2
          ON t1.data_collection_id = t2.data_collection_id AND t2.field_name = ?
       WHERE t1.data_collection_id = ? AND t1.field_name = ?`,
      [to, dataCollectionId, from]
    );
    await argosPool.query(
      `UPDATE feed_field_execution_order SET field_name = ?
        WHERE data_collection_id = ? AND field_name = ?`,
      [to, dataCollectionId, from]
    );
  }
}










  /**
   * Data view column headers come from feed_data_view_config. Rename the bare
   * internal column names for this import in selectedColumns, joins, and the
   * primary key field.
   */
  private async renameInDataViewConfig(
    dataCollectionId: number,
    importId: number,
    renameMap: Map<string, string>
  ): Promise<void> {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT config FROM feed_data_view_config WHERE data_collection_id = ?`,
      [dataCollectionId]
    );
    if (rows.length === 0 || !rows[0]!.config) return;
 
    let config: any;
    try {
      config = typeof rows[0]!.config === 'string' ? JSON.parse(rows[0]!.config) : rows[0]!.config;
    } catch {
      return;
    }
 
    let changed = false;
 
    if (Array.isArray(config.selectedColumns)) {
      for (const sel of config.selectedColumns) {
        if (sel.importId === importId && Array.isArray(sel.columns)) {
          sel.columns = sel.columns.map((c: string) => {
            if (renameMap.has(c)) { changed = true; return renameMap.get(c)!; }
            return c;
          });
        }
      }
    }
 
    if (Array.isArray(config.joins)) {
      for (const j of config.joins) {
        if (j.sourceImportId === importId && renameMap.has(j.sourceColumn)) {
          j.sourceColumn = renameMap.get(j.sourceColumn)!; changed = true;
        }
        if (j.targetImportId === importId && renameMap.has(j.targetColumn)) {
          j.targetColumn = renameMap.get(j.targetColumn)!; changed = true;
        }
      }
    }
 
    if (
      config.primaryImportId === importId &&
      config.primaryKeyField &&
      renameMap.has(config.primaryKeyField)
    ) {
      config.primaryKeyField = renameMap.get(config.primaryKeyField)!;
      changed = true;
    }
 
    if (changed) {
      await argosPool.query(
        `UPDATE feed_data_view_config SET config = ?, updated_at = NOW() WHERE data_collection_id = ?`,
        [JSON.stringify(config), dataCollectionId]
      );
    }
  }
 
  /**
   * Materialized rows store the value under the bare internal name. Re-key the
   * mapped_payload JSON in place so the data view keeps showing values under the
   * renamed column without a re-materialization.
   */
  private async renameInMaterializedRows(
    dataCollectionId: number,
    renames: { from: string; to: string }[]
  ): Promise<void> {
    const BATCH = 500;
    let lastId = 0;
    // Bumped before the first write and after the last — see materialize.service.
    let wrote = false;
 
    while (true) {
      const [rows] = await argosPool.query<RowDataPacket[]>(
        `SELECT materialized_id, mapped_payload
           FROM feed_materialized_row
          WHERE data_collection_id = ? AND materialized_id > ?
          ORDER BY materialized_id ASC
          LIMIT ?`,
        [dataCollectionId, lastId, BATCH]
      );
      if (rows.length === 0) break;
 
      const updates: { id: number; payload: string }[] = [];
 
      for (const row of rows) {
        lastId = row.materialized_id;
 
        let payload: Record<string, any>;
        try {
          payload = typeof row.mapped_payload === 'string'
            ? JSON.parse(row.mapped_payload)
            : row.mapped_payload;
        } catch {
          continue;
        }
 
        let changed = false;
        for (const { from, to } of renames) {
          if (Object.prototype.hasOwnProperty.call(payload, from)) {
            payload[to] = payload[from];
            delete payload[from];
            changed = true;
          }
        }

        if (changed) {
          updates.push({ id: row.materialized_id, payload: JSON.stringify(payload) });
        }
      }

      if (updates.length > 0) {
        if (!wrote) {
          wrote = true;
          await bumpCollectionContentVersion(dataCollectionId);
        }
        const ids = updates.map(u => u.id);
        const placeholders = ids.map(() => '?').join(',');
        let caseExpr = 'CASE materialized_id';
        const params: any[] = [];
        for (const u of updates) {
          caseExpr += ' WHEN ? THEN ?';
          params.push(u.id, u.payload);
        }
        caseExpr += ' END';
 
        await argosPool.query(
          `UPDATE feed_materialized_row SET mapped_payload = ${caseExpr} WHERE materialized_id IN (${placeholders})`,
          [...params, ...ids]
        );
      }
 
      if (rows.length < BATCH) break;
    }
    if (wrote) await bumpCollectionContentVersion(dataCollectionId);
  }




/**
 * Transformer condition/action configs reference fields by their clean
 * unified name. Rewrite the references in the raw JSON of condition_config,
 * action_config and action_configs (actions 2..N of a multi-action rule):
 *   "from"    → "to"       (field / targetField / sourceField / variantFields)
 *   {{from}}  → {{to}}     (tokens inside value / findValue / replaceValue / templates)
 *   [from]    → [to]       (legacy bracket placeholders, kept for safety)
 * The quote/brace/bracket delimiters make the replace boundary-safe, so
 * `title` never partially matches `title_long`.
 */
private async renameInTransformers(
  dataCollectionId: number,
  renames: { from: string; to: string }[]
): Promise<void> {
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT id, condition_config, action_config, action_configs
       FROM feed_transformer
      WHERE data_collection_id = ?`,
    [dataCollectionId]
  );

  const rewrite = (raw: string): string => {
    let out = raw;
    for (const { from, to } of renames) {
      out = out.split(`"${from}"`).join(`"${to}"`);
      out = out.split(`{{${from}}}`).join(`{{${to}}}`);
      out = out.split(`[${from}]`).join(`[${to}]`);
    }
    return out;
  };

  /** action_configs is NULL for single-action rules — keep that NULL as-is. */
  const asJsonString = (value: unknown): string | null => {
    if (value === null || value === undefined) return null;
    return typeof value === 'string' ? value : JSON.stringify(value);
  };

  for (const row of rows) {
    const condStr = typeof row.condition_config === 'string'
      ? row.condition_config
      : JSON.stringify(row.condition_config ?? null);
    const actStr = typeof row.action_config === 'string'
      ? row.action_config
      : JSON.stringify(row.action_config ?? null);
    // action_configs holds actions 2..N of a multi-action rule. Skipping it
    // renamed only the primary action, leaving the rest pointing at a column
    // that no longer exists — a silent break with no error anywhere.
    const actsStr = asJsonString(row.action_configs);

    const newCond = rewrite(condStr);
    const newAct = rewrite(actStr);
    const newActs = actsStr === null ? null : rewrite(actsStr);

    if (newCond === condStr && newAct === actStr && newActs === actsStr) continue;

    // Guard against corrupting a config if a replacement produced invalid JSON.
    try {
      JSON.parse(newCond);
      JSON.parse(newAct);
      if (newActs !== null) JSON.parse(newActs);
    } catch {
      continue;
    }

    await argosPool.query(
      `UPDATE feed_transformer
          SET condition_config = ?, action_config = ?, action_configs = ?
        WHERE id = ?`,
      [newCond, newAct, newActs, row.id]
    );
  }
}






  /**
   * Get the complete field mapping response for an import
   * Includes source fields, current mappings, and custom fields
   */
async getFieldMappingResponse(importId: number): Promise<{
  importId: number;
  sourceFields: string[];
  mappings: FieldMapping[];
  customFields: string[];
  prunedFields: string[];
}> {
  // Drop any mapping whose source field is gone before reading the map back,
  // so removed columns stop lingering in the UI and in the collection.
  const prunedFields = await this.pruneRemovedSourceFields(importId);

  const sourceFields = await this.getSourceFields(importId);
  const existingMappings = await this.getFieldMapping(importId);

  let mappings = existingMappings;
  
  // If no mappings exist and we have source fields, create identity mappings
  if (mappings.length === 0 && sourceFields.length > 0) {
    mappings = sourceFields.map(field => ({
      sourceField: field,
      internalField: field,
    }));
  } else if (mappings.length > 0) {
    // Ensure all source fields have a mapping (add any missing ones as identity)
    const mappedSourceFields = new Set(
      mappings
        .filter(m => !this.isCustomField(m.sourceField))
        .map(m => m.sourceField)
    );
    
    for (const sourceField of sourceFields) {
      if (!mappedSourceFields.has(sourceField)) {
        mappings.push({
          sourceField: sourceField,
          internalField: sourceField,
        });
      }
    }
  }

  // Extract custom field names
  const customFields = mappings
    .filter(m => this.isCustomField(m.sourceField))
    .map(m => m.internalField);

  return {
    importId,
    sourceFields,
    mappings,
    customFields,
    prunedFields,
  };
}







  /**
   * Build a lookup map from internal field names to source field names
   * Used by the transformer executor to resolve field names
   * Custom fields map to a special marker so materialization knows to initialize them
   */
 
async buildInternalToSourceMap(importId: number): Promise<Map<string, string>> {
  const mappings = await this.getFieldMapping(importId);
  const map = new Map<string, string>();
  
  // If no mappings exist, return empty map
  // The caller (materializeDataView) will use the internal field name as-is
  // which works because when there's no mapping, internal === source
  if (mappings.length === 0) {
    return map;
  }
  
  for (const mapping of mappings) {
    // Excluded fields are kept out of the collection entirely: leaving them out
    // of this map is what stops materialization writing them into mapped_payload.
    if (mapping.excluded) continue;

    if (this.isCustomField(mapping.sourceField)) {
      // Custom fields use a special marker prefix so materialization can identify them
      map.set(mapping.internalField, `__custom__:${mapping.internalField}`);
    } else {
      map.set(mapping.internalField, mapping.sourceField);
    }
  }

  return map;
}

  /**
   * Build a lookup map from source field names to internal field names
   * Used when materializing data views
   * Custom fields are included with their internal names
   */
  async buildSourceToInternalMap(importId: number): Promise<Map<string, string>> {
    const mappings = await this.getFieldMapping(importId);
    const map = new Map<string, string>();
    
    for (const mapping of mappings) {
      if (mapping.excluded) continue;

      if (this.isCustomField(mapping.sourceField)) {
        // Custom fields use their internal name as both key and value
        map.set(mapping.internalField, mapping.internalField);
      } else {
        map.set(mapping.sourceField, mapping.internalField);
      }
    }

    return map;
  }
}

export const fieldMappingService = new FieldMappingService();