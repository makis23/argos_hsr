// apps/server/src/modules/dev-tools/search-term-grader/services/BQJobLog.ts
import { bigquery, STG_FACT_FQN } from '../../../../config/bigquery';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { log } from '../../../../utils/log';

/**
 * Freshness in the new world is data-derived, not run-derived: we ask BQ
 * what the latest date partition is for a given google_account_id. The MySQL
 * job log is kept for traceability only.
 */

interface JobLogEntry {
  logId: number;
  googleAccountId: string;
}

export async function logIngestionStart(
  googleAccountId: string,
  windowStart: string,
  windowEnd: string,
  jobType: 'backfill' | 'daily'
): Promise<number> {
  try {
    const [result] = await argosPool.query<any>(
      `INSERT INTO search_term_grader_job_log
        (website_id, website_name, date_range_label, ngram_size, job_type, status)
       VALUES (?, ?, ?, ?, ?, 'processing')`,
      [
        googleAccountId,
        `google_account:${googleAccountId}`,
        `${windowStart}..${windowEnd}`,
        0,
        jobType,
      ]
    );
    return result.insertId;
  } catch (e) {
    log.error('BQJobLog', 'logIngestionStart error:', e);
    return 0;
  }
}

export async function logIngestionComplete(
  logId: number,
  rowsIngested: number,
  gcsPrefix: string
): Promise<void> {
  if (logId === 0) return;
  try {
    await argosPool.query(
      `UPDATE search_term_grader_job_log
       SET status = 'completed', record_count = ?, file_path = ?, completed_at = NOW()
       WHERE id = ?`,
      [rowsIngested, gcsPrefix, logId]
    );
  } catch (e) {
    log.error('BQJobLog', 'logIngestionComplete error:', e);
  }
}

export async function logIngestionFailed(logId: number, errorMessage: string): Promise<void> {
  if (logId === 0) return;
  try {
    await argosPool.query(
      `UPDATE search_term_grader_job_log
       SET status = 'failed', error_message = ?, completed_at = NOW()
       WHERE id = ?`,
      [errorMessage.substring(0, 65000), logId]
    );
  } catch (e) {
    log.error('BQJobLog', 'logIngestionFailed error:', e);
  }
}

/**
 * Return the max date partition present in BQ for each google_account_id.
 * Runner uses this to decide whether the daily rolling window even needs to
 * run (skip if already fresh through yesterday, e.g. when re-running the
 * same day).
 */
export async function getMaxDateByAccount(
  googleAccountIds: string[]
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (googleAccountIds.length === 0) return map;

  const inList = googleAccountIds.map(id => `'${id}'`).join(', ');
  const sql = `
    SELECT google_account_id, MAX(date) AS max_date
    FROM \`${STG_FACT_FQN}\`
    WHERE date IS NOT NULL
      AND google_account_id IN (${inList})
    GROUP BY google_account_id
  `;
  const [rows] = await bigquery.query({ query: sql });
  for (const row of rows) {
    if (row.google_account_id && row.max_date) {
      const dateStr = row.max_date.value ?? row.max_date;
      map.set(String(row.google_account_id), String(dateStr));
    }
  }
  return map;
}