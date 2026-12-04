// apps/server/src/modules/sem/weekly-recap/services/SnapshotRepository.ts
import { RowDataPacket } from 'mysql2/promise';
import { argosPool } from '../../../../config/database';
import { SnapshotRow } from '@argos/types';
import { log } from '../../../../utils/log';

const TABLE = 'sem_weekly_recap_snapshots';

/**
 * Raised when the snapshot table has not been created yet. RecapService catches this
 * and degrades to controlChart: null so the rest of the report still renders.
 */
export class SnapshotTableMissingError extends Error {
  constructor() {
    super(`Table ${TABLE} does not exist yet`);
    this.name = 'SnapshotTableMissingError';
  }
}

function isMissingTable(error: unknown): boolean {
  return (error as { code?: string })?.code === 'ER_NO_SUCH_TABLE';
}

/**
 * mysql2 returns a DATE column as a JS Date at LOCAL midnight, because
 * config/database.ts sets neither `timezone` nor `dateStrings`. Formatting via
 * toISOString() would render the UTC instant and shift the calendar date back a
 * day in positive-UTC-offset timezones — the same bug documented in
 * jobs/handlers/budget_checker_configuration.ts. Build from local components.
 */
function toIsoDate(value: unknown): string {
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(value);
}

function toRow(r: RowDataPacket): SnapshotRow {
  const num = (v: unknown) => Number(v ?? 0);
  const nullableNum = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    websiteId: num(r.website_id),
    weekStart: toIsoDate(r.week_start),
    impressions: num(r.impressions),
    clicks: num(r.clicks),
    cost: num(r.cost),
    conversions: num(r.conversions),
    conversionValue: num(r.conversion_value),
    searchImprShare: nullableNum(r.search_impr_share),
    searchLostIsRank: nullableNum(r.search_lost_is_rank),
    searchLostIsBudget: nullableNum(r.search_lost_is_budget),
  };
}

/** Stored weeks in [fromWeek, toWeek] inclusive, oldest first. */
export async function readRange(
  websiteId: number,
  fromWeek: string,
  toWeek: string
): Promise<SnapshotRow[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT website_id, week_start, impressions, clicks, cost, conversions,
              conversion_value, search_impr_share, search_lost_is_rank, search_lost_is_budget
         FROM ${TABLE}
        WHERE website_id = ? AND week_start BETWEEN ? AND ?
        ORDER BY week_start ASC`,
      [websiteId, fromWeek, toWeek]
    );
    return rows.map(toRow);
  } catch (error) {
    if (isMissingTable(error)) throw new SnapshotTableMissingError();
    log.error('WeeklyRecap', 'Failed to read snapshots:', error);
    throw error;
  } finally {
    connection.release();
  }
}

/**
 * Insert or refresh the given weeks. unique_website_week is the conflict target,
 * so re-running this for a week already present overwrites its metrics and bumps
 * updated_at, which is exactly the maturity-convergence behavior we want.
 */
export async function upsertMany(rows: SnapshotRow[]): Promise<number> {
  if (rows.length === 0) return 0;

  const connection = await argosPool.getConnection();
  try {
    const placeholders = rows.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
    const values = rows.flatMap((r) => [
      r.websiteId, r.weekStart, r.impressions, r.clicks, r.cost, r.conversions,
      r.conversionValue, r.searchImprShare, r.searchLostIsRank, r.searchLostIsBudget,
    ]);

    await connection.execute(
      `INSERT INTO ${TABLE}
         (website_id, week_start, impressions, clicks, cost, conversions,
          conversion_value, search_impr_share, search_lost_is_rank, search_lost_is_budget)
       VALUES ${placeholders}
       ON DUPLICATE KEY UPDATE
         impressions           = VALUES(impressions),
         clicks                = VALUES(clicks),
         cost                  = VALUES(cost),
         conversions           = VALUES(conversions),
         conversion_value      = VALUES(conversion_value),
         search_impr_share     = VALUES(search_impr_share),
         search_lost_is_rank   = VALUES(search_lost_is_rank),
         search_lost_is_budget = VALUES(search_lost_is_budget)`,
      values
    );
    return rows.length;
  } catch (error) {
    if (isMissingTable(error)) throw new SnapshotTableMissingError();
    log.error('WeeklyRecap', 'Failed to upsert snapshots:', error);
    throw error;
  } finally {
    connection.release();
  }
}
