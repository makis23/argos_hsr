// apps/server/src/modules/dev-tools/issue-analysis/enrichment/feed.ts
//
// The Feed Data Tool pipeline that pushes products into the website's Merchant Center accounts.
// Collections aren't linked to clients (feed_data_collection.client_id is always 1), so the link
// is the export's destination: feed_export.destination_config.merchantId. Read-only.

import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { IssueContextFeedPipeline } from '@argos/types';

const MAX_EVENTS = 100;
const MAX_TRANSFORMERS = 30;
const MAX_RULE_CHARS = 1500;

/** Routine completions: counted, not listed. */
const ROUTINE = [
  'import_completed', 'export_completed',
  'import_pipeline_completed', 'export_pipeline_completed',
  'materialize_pipeline_completed', 'transform_pipeline_completed',
];

function rule(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const json = typeof value === 'string' ? value : JSON.stringify(value);
  return json.length > MAX_RULE_CHARS ? `${json.slice(0, MAX_RULE_CHARS)}… (truncated)` : json;
}

/**
 * Transformers created / modified / deleted per day. One log row can stand for many
 * transformers — "Bulk import: 772 transformers created, 0 updated", "1533 transformers
 * deleted" — so counts come from the description when it has them, else one per row.
 */
function transformerChangesByDay(rows: RowDataPacket[]): IssueContextFeedPipeline['transformerChangesByDay'] {
  const days = new Map<string, { created: number; modified: number; deleted: number }>();
  for (const r of rows) {
    const day = days.get(r.d) ?? { created: 0, modified: 0, deleted: 0 };
    const text = String(r.description ?? '');
    const bulk = text.match(/(\d+)\s+transformers?\s+created(?:,\s*(\d+)\s+updated)?/i);
    const bulkDeleted = text.match(/(\d+)\s+transformers?\s+deleted/i);
    if (r.activity_type === 'transformer_created') {
      day.created += bulk ? Number(bulk[1]) : 1;
      if (bulk?.[2]) day.modified += Number(bulk[2]);
    } else if (r.activity_type === 'transformer_modified') {
      day.modified += 1;
    } else if (r.activity_type === 'transformer_deleted') {
      day.deleted += bulkDeleted ? Number(bulkDeleted[1]) : 1;
    }
    days.set(r.d, day);
  }
  return [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, counts]) => ({ date, ...counts }));
}

export async function loadFeedPipeline(
  conn: PoolConnection,
  merchantIds: string[],
  from: string,
  to: string,
): Promise<IssueContextFeedPipeline | null> {
  if (merchantIds.length === 0) return null;

  const [exports] = await conn.query<RowDataPacket[]>(
    `SELECT e.id, e.name, e.is_enabled, e.last_run_status, CAST(e.last_run_at AS CHAR) AS last_run_at,
            e.data_collection_id, f.name AS collection_name,
            JSON_UNQUOTE(JSON_EXTRACT(e.destination_config, '$.merchantId')) AS merchant_id
       FROM feed_export e
       JOIN feed_data_collection f ON f.id = e.data_collection_id
      WHERE JSON_UNQUOTE(JSON_EXTRACT(e.destination_config, '$.merchantId')) IN (?)`,
    [merchantIds],
  );
  if (exports.length === 0) return null;

  const exportIds = exports.map((e) => e.id);
  const collectionIds = [...new Set(exports.map((e) => e.data_collection_id))];
  const collectionName = new Map(exports.map((e) => [e.data_collection_id, String(e.collection_name)]));

  const [runs] = await conn.query<RowDataPacket[]>(
    `SELECT CAST(DATE(started_at) AS CHAR) AS d, COUNT(*) AS runs, SUM(status = 'failed') AS failed,
            COALESCE(SUM(rows_upserted), 0) AS upserted, COALESCE(SUM(rows_deleted), 0) AS deleted
       FROM feed_export_run
      WHERE export_id IN (?) AND started_at BETWEEN ? AND ?
      GROUP BY d
      ORDER BY d`,
    [exportIds, from, to],
  );

  const [events] = await conn.query<RowDataPacket[]>(
    `SELECT CAST(created_at AS CHAR) AS at, data_collection_id, activity_type, description, status
       FROM feed_activity_log
      WHERE data_collection_id IN (?) AND created_at BETWEEN ? AND ? AND activity_type NOT IN (?)
      ORDER BY created_at DESC
      LIMIT ${MAX_EVENTS}`,
    [collectionIds, from, to, ROUTINE],
  );

  const [[routine]] = await conn.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS n FROM feed_activity_log
      WHERE data_collection_id IN (?) AND created_at BETWEEN ? AND ? AND activity_type IN (?)`,
    [collectionIds, from, to, ROUTINE],
  );

  const [transformerRows] = await conn.query<RowDataPacket[]>(
    `SELECT CAST(DATE(created_at) AS CHAR) AS d, activity_type, description
       FROM feed_activity_log
      WHERE data_collection_id IN (?) AND created_at BETWEEN ? AND ? AND activity_type LIKE 'transformer%'
      ORDER BY created_at`,
    [collectionIds, from, to],
  );

  const [transformers] = await conn.query<RowDataPacket[]>(
    `SELECT data_collection_id, name, is_enabled, CAST(updated_at AS CHAR) AS updated_at,
            condition_config, action_config, action_configs
       FROM feed_transformer
      WHERE data_collection_id IN (?) AND updated_at BETWEEN ? AND ?
      ORDER BY updated_at DESC
      LIMIT ${MAX_TRANSFORMERS}`,
    [collectionIds, from, to],
  );

  return {
    exports: exports.map((e) => ({
      exportId: Number(e.id),
      collectionName: String(e.collection_name),
      exportName: String(e.name),
      merchantId: String(e.merchant_id),
      isEnabled: Number(e.is_enabled) === 1,
      lastRunStatus: e.last_run_status ?? null,
      lastRunAt: e.last_run_at ?? null,
    })),
    exportRunsByDay: runs.map((r) => ({
      date: r.d,
      runs: Number(r.runs),
      failed: Number(r.failed),
      rowsUpserted: Number(r.upserted),
      rowsDeleted: Number(r.deleted),
    })),
    events: events.map((e) => ({
      at: e.at,
      collectionName: collectionName.get(e.data_collection_id) ?? String(e.data_collection_id),
      type: e.activity_type,
      description: e.description,
      status: e.status,
    })),
    routineRunsInWindow: Number(routine?.n ?? 0),
    transformerChangesByDay: transformerChangesByDay(transformerRows),
    transformersChanged: transformers.map((t) => ({
      collectionName: collectionName.get(t.data_collection_id) ?? String(t.data_collection_id),
      name: String(t.name),
      isEnabled: Number(t.is_enabled) === 1,
      updatedAt: t.updated_at,
      condition: rule(t.condition_config),
      actions: rule(t.action_configs ?? t.action_config),
    })),
  };
}
