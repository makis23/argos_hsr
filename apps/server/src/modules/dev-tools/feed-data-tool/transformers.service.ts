// apps/server/src/modules/dev-tools/feed-data-tool/transformers.service.ts

import { argosPool } from '../../../config/database';
import { RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import type {
  FeedTransformer,
  TransformerActionConfig,
  FieldExecutionOrder,
  CreateTransformerInput,
  UpdateTransformerInput,
  BulkTransformerInput,
  BulkTransformerResult,
} from '@argos/types';
import { conditionProblem } from '@argos/types';
import { feedActivityService } from './activity.service';


interface TransformerRow extends RowDataPacket {
  id: number;
  data_collection_id: number;
  name: string | null;
  is_enabled: boolean;
  condition_config: string;
  action_config: string;
  /** Every action of a multi-action rule, primary first. NULL for single-action rules. */
  action_configs: string | null;
  export_scope: string | null;
  sort_order: number;
  created_at: Date;
  updated_at: Date;
}

interface FieldOrderRow extends RowDataPacket {
  id: number;
  data_collection_id: number;
  field_name: string;
  execution_order: number;
}

// feed_activity_log.description is a short column, so a bulk entry that names
// every rule has to stay bounded — one 300-rule delete must not be able to
// overflow it. Both caps are characters, which is what MySQL counts.
const ACTIVITY_DESCRIPTION_MAX = 255;
const TRANSFORMER_LOG_LABEL_MAX = 60;

/**
 * `a, b, c` for an activity-log line, trimmed to `budget` characters. Whatever
 * does not fit is counted rather than dropped silently, so the entry always
 * says how many rules it could not name.
 */
function joinForActivityLog(labels: string[], budget: number): string {
  if (labels.length === 0 || budget <= 0) return '';

  const kept: string[] = [];
  let used = 0;
  for (let i = 0; i < labels.length; i++) {
    const label = labels[i]!;
    const separator = kept.length > 0 ? 2 : 0;
    const remainingAfter = labels.length - (i + 1);
    // The suffix this entry would need if the list stopped right after it.
    const suffix = remainingAfter > 0 ? ` +${remainingAfter} more`.length : 0;
    if (used + separator + label.length + suffix > budget) break;
    kept.push(label);
    used += separator + label.length;
  }

  const dropped = labels.length - kept.length;
  if (dropped === 0) return kept.join(', ');
  // A single label longer than the whole budget leaves nothing to list.
  return kept.length > 0 ? `${kept.join(', ')} +${dropped} more` : `${dropped} rules`;
}

// MULTI_VALUE_OPERATORS / NO_VALUE_OPERATORS come from @argos/types so the
// spreadsheet codec and this validator cannot drift apart on which operators
// take a values[] array and which take nothing at all.

/**
 * Every internal field name a transformer can produce — the primary/extra
 * action targets plus any expand_row variant targets. Used to make
 * transformer-created fields (not backed by any raw or custom column)
 * manageable in the Field Execution Order menu.
 */
export function getTransformerTargetFields(transformer: FeedTransformer): string[] {
  const fields = new Set<string>();
  const configs = [transformer.actionConfig, ...(transformer.actionConfigs || [])];
  for (const cfg of configs) {
    if (!cfg) continue;
    if (cfg.targetField) fields.add(cfg.targetField);
    for (const vf of cfg.variantFields || []) {
      if (vf.targetField) fields.add(vf.targetField);
    }
  }
  return Array.from(fields);
}

/**
 * Non-breaking space family. The transformer modal's value inputs are
 * contentEditable, and a browser writes a trailing or pasted space there as
 * U+00A0 — a character that looks like a space and matches nothing. The input
 * now folds these on save, but rules stored before that fix still carry them,
 * so every value is normalized again on the way out of the database. Read-only
 * repair: the stored row is untouched until the rule is next saved.
 */
const NBSP_FAMILY = /[\u00a0\u202f\u2007]/g;

/** Applies the NBSP fold to every string leaf of a parsed config object. */
function normalizeConfigWhitespace<T>(value: T): T {
  if (typeof value === 'string') {
    return value.replace(NBSP_FAMILY, ' ') as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((v) => normalizeConfigWhitespace(v)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      out[key] = normalizeConfigWhitespace(v);
    }
    return out as unknown as T;
  }
  return value;
}

export class FeedTransformersService {
  private parseJsonColumn(value: unknown): any {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return normalizeConfigWhitespace(parsed);
  }

  private parseTransformerRow(row: TransformerRow): FeedTransformer {
    const actionConfigs = row.action_configs
      ? this.parseJsonColumn(row.action_configs) as TransformerActionConfig[]
      : undefined;

    return {
      id: row.id,
      dataCollectionId: row.data_collection_id,
      name: row.name || undefined,
      isEnabled: Boolean(row.is_enabled),
      condition: this.parseJsonColumn(row.condition_config),
      actionConfig: this.parseJsonColumn(row.action_config),
      ...(actionConfigs && actionConfigs.length > 0 ? { actionConfigs } : {}),
      exportScope: this.parseExportScope(row.export_scope),
      sortOrder: row.sort_order,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }

  /**
   * action_configs holds the full ordered action list of a multi-action rule,
   * primary first — it mirrors action_config at index 0. A single-action rule
   * stores NULL so nothing has to stay in sync for the overwhelmingly common
   * case, and every pre-existing row keeps reading exactly as before.
   */
  private serializeActionConfigs(
    configs: TransformerActionConfig[] | undefined
  ): string | null {
    if (!configs || configs.length < 2) return null;
    return JSON.stringify(configs);
  }

  /** export_scope semantics (§3.8): '"all"' or a JSON array of export IDs. */
  private parseExportScope(raw: unknown): 'all' | number[] {
    if (raw === undefined || raw === null) return 'all';
    let value: unknown = raw;
    if (typeof raw === 'string') {
      try { value = JSON.parse(raw); } catch { return 'all'; }
    }
    if (Array.isArray(value)) return value.map(Number).filter(Number.isInteger);
    return 'all';
  }

  async getTransformers(dataCollectionId: number): Promise<FeedTransformer[]> {
    const [rows] = await argosPool.query<TransformerRow[]>(
      `SELECT * FROM feed_transformer 
       WHERE data_collection_id = ? 
       ORDER BY sort_order ASC, id ASC`,
      [dataCollectionId]
    );
    return rows.map((row) => this.parseTransformerRow(row));
  }

  async getTransformer(transformerId: number): Promise<FeedTransformer | null> {
    const [rows] = await argosPool.query<TransformerRow[]>(
      `SELECT * FROM feed_transformer WHERE id = ?`,
      [transformerId]
    );
    if (rows.length === 0) return null;
    return this.parseTransformerRow(rows[0]!);
  }

  async createTransformer(
    dataCollectionId: number,
    input: CreateTransformerInput,
    userId?: number
  ): Promise<FeedTransformer> {
    // Validate condition (handles both simple and compound)
    const problem = conditionProblem(input.condition);
    if (problem) throw new Error(`Invalid condition configuration: ${problem}`);

    // Validate action config
    if (!input.actionConfig?.action) {
      throw new Error('Invalid action configuration: action is required');
    }

    // Get max sort order
    const [maxRows] = await argosPool.query<RowDataPacket[]>(
      `SELECT COALESCE(MAX(sort_order), -1) + 1 as next_order 
       FROM feed_transformer WHERE data_collection_id = ?`,
      [dataCollectionId]
    );
    const nextOrder = (maxRows[0] as any)?.next_order || 0;
    // An explicit sortOrder is what lets a spreadsheet import land the rules in
    // the file's row order instead of appending them all at the end.
    const sortOrder = Number.isInteger(input.sortOrder) ? input.sortOrder! : nextOrder;

    const [result] = await argosPool.query<ResultSetHeader>(
      `INSERT INTO feed_transformer
       (data_collection_id, name, is_enabled, condition_config, action_config, action_configs, export_scope, sort_order, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        dataCollectionId,
        input.name || null,
        input.isEnabled !== false,
        JSON.stringify(input.condition),
        JSON.stringify(input.actionConfig),
        this.serializeActionConfigs(input.actionConfigs),
        JSON.stringify(input.exportScope ?? 'all'),
        sortOrder,
        userId ?? null,
        userId ?? null,
      ]
    );

    const transformer = await this.getTransformer(result.insertId);

    // Log activity
    const transformerName = input.name || input.actionConfig.action || 'Transformer';
    await feedActivityService.logActivity(
      dataCollectionId,
      'transformer_created',
      `Transformer "${transformerName}" created`,
      { userId }
    );

    return transformer!;
  }

  async updateTransformer(
    transformerId: number,
    input: UpdateTransformerInput,
    userId?: number
  ): Promise<FeedTransformer> {
    // Get current transformer for collection ID and name
    const current = await this.getTransformer(transformerId);
    if (!current) {
      throw new Error('Transformer not found');
    }

    // Validate condition if provided
    if (input.condition) {
      const problem = conditionProblem(input.condition);
      if (problem) throw new Error(`Invalid condition configuration: ${problem}`);
    }

    const updates: string[] = [];
    const params: any[] = [];

    if (input.name !== undefined) {
      updates.push('name = ?');
      params.push(input.name);
    }
    if (input.condition !== undefined) {
      updates.push('condition_config = ?');
      params.push(JSON.stringify(input.condition));
    }
    if (input.actionConfig !== undefined) {
      updates.push('action_config = ?');
      params.push(JSON.stringify(input.actionConfig));
      // The action list always travels with the primary action, so a rule that
      // drops back to a single action clears the column instead of stranding
      // the old extra actions.
      updates.push('action_configs = ?');
      params.push(this.serializeActionConfigs(input.actionConfigs));
    }
    if (input.exportScope !== undefined) {
      updates.push('export_scope = ?');
      params.push(JSON.stringify(input.exportScope));
    }
    if (input.isEnabled !== undefined) {
      updates.push('is_enabled = ?');
      params.push(input.isEnabled);
    }
    if (input.sortOrder !== undefined) {
      updates.push('sort_order = ?');
      params.push(input.sortOrder);
    }

    // Always update updated_by when userId is provided
    if (userId) {
      updates.push('updated_by = ?');
      params.push(userId);
    }

    if (updates.length > 0) {
      params.push(transformerId);
      await argosPool.query(
        `UPDATE feed_transformer SET ${updates.join(', ')} WHERE id = ?`,
        params
      );
    }

    const transformer = await this.getTransformer(transformerId);

    // Log activity
    const transformerName = input.name || current.name || current.actionConfig.action || 'Transformer';
    await feedActivityService.logActivity(
      current.dataCollectionId,
      'transformer_modified',
      `Transformer "${transformerName}" modified`,
      { userId }
    );

    return transformer!;
  }

  async updateExportScope(
    transformerId: number,
    scope: 'all' | number[],
    userId?: number
  ): Promise<void> {
    if (scope !== 'all') {
      if (!Array.isArray(scope) || scope.some(id => !Number.isInteger(id))) {
        throw new Error("export_scope must be 'all' or an array of export IDs");
      }
      if (scope.length === 0) {
        // Empty selection means "applies nowhere" is never useful — treat as all,
        // matching the UI default when every chip is removed.
        scope = 'all';
      }
    }
    await argosPool.query(
      `UPDATE feed_transformer
          SET export_scope = ?, updated_by = ?, updated_at = NOW()
        WHERE id = ?`,
      [JSON.stringify(scope), userId ?? null, transformerId]
    );
  }

  // ─── Bulk operations (spreadsheet import, multi-select toggle) ──────────────

  /**
   * Create-or-update a batch of rules in one transaction. A row carrying an
   * `id` updates that rule in place, a row without one is created — so a
   * collection can be exported to a spreadsheet, edited and re-imported without
   * duplicating anything. Rules absent from the payload are left untouched.
   *
   * Every row is validated before any row is written: a thousand-row import
   * that fails halfway is worse than one that fails cleanly, and the caller
   * needs the full error list to show against the file.
   */
  async bulkUpsertTransformers(
    dataCollectionId: number,
    inputs: BulkTransformerInput[],
    userId?: number
  ): Promise<BulkTransformerResult> {
    const errors: BulkTransformerResult['errors'] = [];

    inputs.forEach((input, index) => {
      const rowNumber = input.rowNumber ?? index + 1;
      const problem = !input.condition
        ? 'A condition is required'
        : conditionProblem(input.condition);
      if (problem) errors.push({ rowNumber, message: `Invalid condition configuration: ${problem}` });
      if (!input.actionConfig?.action) {
        errors.push({ rowNumber, message: 'Invalid action configuration: action is required' });
      }
      if (input.id !== undefined && !Number.isInteger(input.id)) {
        errors.push({ rowNumber, message: `Invalid transformer id "${input.id}"` });
      }
    });

    // Every id has to already belong to this collection, or the import would
    // reach across collections and silently rewrite someone else's rules.
    const ids = inputs.map((i) => i.id).filter((id): id is number => Number.isInteger(id));
    if (ids.length > 0) {
      const [rows] = await argosPool.query<RowDataPacket[]>(
        `SELECT id FROM feed_transformer
          WHERE data_collection_id = ? AND id IN (${ids.map(() => '?').join(',')})`,
        [dataCollectionId, ...ids]
      );
      const known = new Set(rows.map((r) => Number((r as any).id)));
      inputs.forEach((input, index) => {
        if (input.id !== undefined && !known.has(input.id)) {
          errors.push({
            rowNumber: input.rowNumber ?? index + 1,
            message: `Transformer ${input.id} does not exist in this collection`,
          });
        }
      });
    }

    if (errors.length > 0) {
      return { created: 0, updated: 0, errors };
    }

    const connection = await argosPool.getConnection();
    let created = 0;
    let updated = 0;
    try {
      await connection.beginTransaction();

      // Rows that don't name a position append after the current tail.
      const [maxRows] = await connection.query<RowDataPacket[]>(
        `SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order
           FROM feed_transformer WHERE data_collection_id = ?`,
        [dataCollectionId]
      );
      let nextOrder = Number((maxRows[0] as any)?.next_order ?? 0);

      for (const input of inputs) {
        const actionConfigs = this.serializeActionConfigs(input.actionConfigs);
        const scope = JSON.stringify(input.exportScope ?? 'all');
        const explicitOrder = Number.isInteger(input.sortOrder) ? input.sortOrder! : null;

        if (input.id !== undefined) {
          await connection.query(
            `UPDATE feed_transformer
                SET name = ?, is_enabled = COALESCE(?, is_enabled),
                    condition_config = ?, action_config = ?,
                    action_configs = ?, export_scope = ?,
                    sort_order = COALESCE(?, sort_order),
                    updated_by = ?, updated_at = NOW()
              WHERE id = ? AND data_collection_id = ?`,
            [
              input.name ?? null,
              // Blank enabled cell on an existing rule means "leave it as it
              // is" — a re-import must not silently pause a live rule.
              typeof input.isEnabled === 'boolean' ? input.isEnabled : null,
              JSON.stringify(input.condition),
              JSON.stringify(input.actionConfig),
              actionConfigs,
              scope,
              explicitOrder,
              userId ?? null,
              input.id,
              dataCollectionId,
            ]
          );
          updated++;
        } else {
          await connection.query(
            `INSERT INTO feed_transformer
             (data_collection_id, name, is_enabled, condition_config, action_config, action_configs, export_scope, sort_order, created_by, updated_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              dataCollectionId,
              input.name ?? null,
              input.isEnabled !== false,
              JSON.stringify(input.condition),
              JSON.stringify(input.actionConfig),
              actionConfigs,
              scope,
              explicitOrder ?? nextOrder++,
              userId ?? null,
              userId ?? null,
            ]
          );
          created++;
        }
      }

      await connection.commit();
    } catch (e) {
      await connection.rollback();
      throw e;
    } finally {
      connection.release();
    }

    // One entry for the batch — the per-rule log would write a thousand rows
    // for a single import and bury every other activity on the collection.
    await feedActivityService.logActivity(
      dataCollectionId,
      created > 0 ? 'transformer_created' : 'transformer_modified',
      `Bulk import: ${created} transformer${created !== 1 ? 's' : ''} created, ${updated} updated`,
      { userId }
    );

    return { created, updated, errors: [] };
  }

  /**
   * Enable or disable a set of rules in a single statement. The multi-select in
   * the Transformers tab routes through this so staging a large imported batch
   * is one request instead of one per rule.
   */
  async bulkToggleTransformers(
    dataCollectionId: number,
    transformerIds: number[],
    isEnabled: boolean,
    userId?: number
  ): Promise<number> {
    const ids = transformerIds.filter((id) => Number.isInteger(id));
    if (ids.length === 0) return 0;

    const [result] = await argosPool.query<ResultSetHeader>(
      `UPDATE feed_transformer
          SET is_enabled = ?, updated_by = ?, updated_at = NOW()
        WHERE data_collection_id = ? AND id IN (${ids.map(() => '?').join(',')})`,
      [isEnabled, userId ?? null, dataCollectionId, ...ids]
    );

    await feedActivityService.logActivity(
      dataCollectionId,
      'transformer_modified',
      `${result.affectedRows} transformer${result.affectedRows !== 1 ? 's' : ''} ${isEnabled ? 'enabled' : 'disabled'}`,
      { userId }
    );

    return result.affectedRows;
  }

  /**
   * The label the activity log uses for one rule — its own name, falling back
   * to the primary action, exactly as the single-row delete records it. A rule
   * with unreadable action JSON still has to produce a label: this runs while
   * building a log line, so it must never be the reason a delete fails.
   */
  private transformerLogLabel(row: Pick<TransformerRow, 'name' | 'action_config'>): string {
    let label = row.name || '';
    if (!label) {
      try {
        label = this.parseJsonColumn(row.action_config)?.action || '';
      } catch {
        label = '';
      }
    }
    label = label.trim() || 'Transformer';
    return label.length > TRANSFORMER_LOG_LABEL_MAX
      ? `${label.slice(0, TRANSFORMER_LOG_LABEL_MAX - 1)}…`
      : label;
  }

  /**
   * Delete a set of rules in a single statement. Scoped to the collection so an
   * id belonging to another collection can never be hit, and logged once for
   * the batch rather than once per rule.
   *
   * The names are read *before* the DELETE: the rows are gone for good
   * afterwards, so a count-only entry would leave the audit trail with no
   * record of which rules were removed.
   */
  async bulkDeleteTransformers(
    dataCollectionId: number,
    transformerIds: number[],
    userId?: number
  ): Promise<number> {
    const ids = transformerIds.filter((id) => Number.isInteger(id));
    if (ids.length === 0) return 0;

    const placeholders = ids.map(() => '?').join(',');

    const [doomed] = await argosPool.query<TransformerRow[]>(
      `SELECT id, name, action_config FROM feed_transformer
        WHERE data_collection_id = ? AND id IN (${placeholders})
        ORDER BY sort_order ASC, id ASC`,
      [dataCollectionId, ...ids]
    );
    const labels = doomed.map((row) => this.transformerLogLabel(row));

    const [result] = await argosPool.query<ResultSetHeader>(
      `DELETE FROM feed_transformer
        WHERE data_collection_id = ? AND id IN (${placeholders})`,
      [dataCollectionId, ...ids]
    );

    const tail = `deleted — takes effect on the next export run`;
    const head = `${result.affectedRows} transformer${result.affectedRows !== 1 ? 's' : ''} `;
    // ` (…) ` around the list, on top of the two fixed halves.
    const nameList = joinForActivityLog(
      labels,
      ACTIVITY_DESCRIPTION_MAX - head.length - tail.length - 3
    );

    await feedActivityService.logActivity(
      dataCollectionId,
      'transformer_deleted',
      nameList ? `${head}(${nameList}) ${tail}` : `${head}${tail}`,
      { userId }
    );

    return result.affectedRows;
  }

 /**
 * Transformers run at export time against the materialized payload, so a
 * delete never touches row data — the next export run simply executes the
 * surviving chain.
 */
async deleteTransformer(transformerId: number, userId?: number): Promise<void> {
  const transformer = await this.getTransformer(transformerId);
  if (!transformer) {
    throw new Error('Transformer not found');
  }
 
  const dataCollectionId = transformer.dataCollectionId;
  const transformerName =
    transformer.name || transformer.actionConfig.action || 'Transformer';
 
  await argosPool.query(
    `DELETE FROM feed_transformer WHERE id = ?`,
    [transformerId]
  );
 
  await feedActivityService.logActivity(
    dataCollectionId,
    'transformer_deleted',
    `Transformer "${transformerName}" deleted — takes effect on the next export run`,
    { userId }
  );
}
 

  async reorderTransformers(dataCollectionId: number, transformerIds: number[]): Promise<void> {
    const connection = await argosPool.getConnection();
    try {
      await connection.beginTransaction();

      for (let i = 0; i < transformerIds.length; i++) {
        await connection.query(
          `UPDATE feed_transformer SET sort_order = ? WHERE id = ? AND data_collection_id = ?`,
          [i, transformerIds[i], dataCollectionId]
        );
      }

      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

 
/**
 * Flips is_enabled only. No execution, no revert — the export pipeline reads
 * the flag on its next run.
 */
async toggleTransformer(
  transformerId: number,
  isEnabled: boolean,
  userId?: number
): Promise<{ transformer: FeedTransformer }> {
  const current = await this.getTransformer(transformerId);
  if (!current) {
    throw new Error('Transformer not found');
  }
  const transformerName =
    current.name || current.actionConfig.action || 'Transformer';
 
  await argosPool.query(
    `UPDATE feed_transformer SET is_enabled = ?, updated_by = ?, updated_at = NOW() WHERE id = ?`,
    [isEnabled, userId ?? null, transformerId]
  );
 
  const transformer = await this.getTransformer(transformerId);
  if (!transformer) {
    throw new Error('Transformer not found after toggle');
  }
 
  await feedActivityService.logActivity(
    current.dataCollectionId,
    'transformer_modified',
    `Transformer "${transformerName}" ${isEnabled ? 'enabled' : 'paused'} — takes effect on the next export run`,
    { userId }
  );
 
  return { transformer };
}

  // Field Execution Order
  async getFieldExecutionOrder(dataCollectionId: number): Promise<FieldExecutionOrder[]> {
    const [rows] = await argosPool.query<FieldOrderRow[]>(
      `SELECT * FROM feed_field_execution_order 
       WHERE data_collection_id = ? 
       ORDER BY execution_order ASC`,
      [dataCollectionId]
    );
    return rows.map((row) => ({
      id: row.id,
      dataCollectionId: row.data_collection_id,
      fieldName: row.field_name,
      executionOrder: row.execution_order,
    }));
  }

  /**
   * Collapses an incoming field list to one entry per field name, using the
   * same notion of sameness as the table's unique key.
   *
   * `feed_field_execution_order.field_name` is `utf8mb3_general_ci`, so
   * `uk_collection_field` treats `SKU` and `sku` as the same row — but a
   * collection's field list is assembled in a case-sensitive JS `Set`, so both
   * variants reach here whenever one import spells a field differently from
   * another (a manual-feed spreadsheet header `SKU` alongside Shopify's `sku`).
   * De-duplicating on the lowercased name is what keeps the INSERT from
   * colliding with itself; without it the whole save fails and no field's rank
   * can be changed at all.
   *
   * Ranks are re-indexed densely from 0 because callers send whatever integers
   * their UI happened to hold, and dropping a duplicate would otherwise leave
   * a gap.
   */
  private normalizeFieldExecutionOrder(
    fields: { fieldName: string; executionOrder: number }[]
  ): { fieldName: string; executionOrder: number }[] {
    const seen = new Set<string>();
    const kept: string[] = [];

    for (const field of fields) {
      if (typeof field?.fieldName !== 'string') continue;
      const fieldName = field.fieldName.trim();
      if (fieldName === '') continue;

      const key = fieldName.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      kept.push(fieldName);
    }

    return kept.map((fieldName, index) => ({ fieldName, executionOrder: index }));
  }

  async saveFieldExecutionOrder(
    dataCollectionId: number,
    fields: { fieldName: string; executionOrder: number }[]
  ): Promise<void> {
    const normalized = this.normalizeFieldExecutionOrder(fields);

    const connection = await argosPool.getConnection();
    try {
      await connection.beginTransaction();

      // Delete existing
      await connection.query(
        `DELETE FROM feed_field_execution_order WHERE data_collection_id = ?`,
        [dataCollectionId]
      );

      // Insert new order. Chunked because a metadata-heavy collection runs to
      // several hundred fields, and written as an upsert so a row surviving the
      // DELETE (or a name that still collides under the ci collation) updates
      // instead of aborting the transaction.
      const CHUNK_SIZE = 200;
      for (let start = 0; start < normalized.length; start += CHUNK_SIZE) {
        const chunk = normalized.slice(start, start + CHUNK_SIZE);
        const values = chunk.map(() => '(?, ?, ?)').join(', ');
        const params: any[] = [];
        chunk.forEach((f) => {
          params.push(dataCollectionId, f.fieldName, f.executionOrder);
        });

        await connection.query(
          `INSERT INTO feed_field_execution_order (data_collection_id, field_name, execution_order)
           VALUES ${values}
           ON DUPLICATE KEY UPDATE execution_order = VALUES(execution_order)`,
          params
        );
      }

      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  /**
   * Deletes feed_field_execution_order rows for fields that are no longer
   * part of the collection's current field set (e.g. a Shopify metafield
   * column removed by toggling "split metafields into columns" off). Only
   * a rename is cascaded elsewhere (renameInFieldExecutionOrder); plain
   * removals were never cleaned up, so stale ranks accumulated forever.
   * Guarded against wiping the table on a degenerate/empty field set.
   */
  async pruneFieldExecutionOrder(dataCollectionId: number, keepFieldNames: string[]): Promise<void> {
    if (keepFieldNames.length === 0) return;
    await argosPool.query(
      `DELETE FROM feed_field_execution_order WHERE data_collection_id = ? AND field_name NOT IN (?)`,
      [dataCollectionId, keepFieldNames]
    );
  }
}

export const feedTransformersService = new FeedTransformersService();