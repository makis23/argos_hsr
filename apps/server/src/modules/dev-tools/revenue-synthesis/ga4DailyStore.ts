// apps/server/src/modules/dev-tools/revenue-synthesis/ga4DailyStore.ts
/**
 * Read/write ga4_website_daily (Ruben DDL). Cache spine for period attribution.
 * No DDL here — table must already exist.
 */
import type { RowDataPacket, ResultSetHeader } from 'mysql2';
import { argosPool } from '../../../config/database';
import type { Ga4DailyRow } from '@argos/types';

export const GA4_DAILY_SITEWIDE = 'sitewide';


function asDateStr(v: unknown): string {
  if (v instanceof Date) {
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, '0');
    const d = String(v.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(v ?? '').slice(0, 10);
}

export async function tableExistsGa4WebsiteDaily(): Promise<boolean> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT 1 AS ok FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ga4_website_daily' LIMIT 1`,
    );
    return Boolean(rows?.[0]);
  } finally {
    connection.release();
  }
}

/** Inclusive day count with sitewide rows in [from, to]. */
export async function countSitewideDays(
  websiteId: number,
  from: string,
  to: string,
): Promise<number> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT COUNT(DISTINCT report_date) AS n
       FROM ga4_website_daily
       WHERE website_id = ?
         AND channel = ?
         AND report_date >= ?
         AND report_date <= ?`,
      [websiteId, GA4_DAILY_SITEWIDE, from, to],
    );
    return Number(rows?.[0]?.n) || 0;
  } finally {
    connection.release();
  }
}

/** Expected calendar days inclusive. */
export function daySpan(from: string, to: string): number {
  const a = new Date(`${from}T12:00:00Z`);
  const b = new Date(`${to}T12:00:00Z`);
  return Math.max(0, Math.round((b.getTime() - a.getTime()) / 86400000) + 1);
}

export async function coverageRatio(websiteId: number, from: string, to: string): Promise<number> {
  const need = daySpan(from, to);
  if (need <= 0) return 0;
  const have = await countSitewideDays(websiteId, from, to);
  return have / need;
}

/** All channel + sitewide rows for website in date range. */
export async function readGa4DailyRange(
  websiteId: number,
  from: string,
  to: string,
): Promise<Ga4DailyRow[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT website_id, report_date, channel, revenue, transactions, sessions, ga4_property_id
       FROM ga4_website_daily
       WHERE website_id = ?
         AND report_date >= ?
         AND report_date <= ?
       ORDER BY report_date ASC, channel ASC`,
      [websiteId, from, to],
    );
    return (rows || []).map((r) => ({
      websiteId: Number(r.website_id),
      reportDate: asDateStr(r.report_date),
      channel: String(r.channel),
      revenue: Number(r.revenue) || 0,
      transactions: Number(r.transactions) || 0,
      sessions: Number(r.sessions) || 0,
      ga4PropertyId: r.ga4_property_id != null ? String(r.ga4_property_id) : null,
    }));
  } finally {
    connection.release();
  }
}

/** Upsert batch (PK: website_id, report_date, channel). */
export async function upsertGa4DailyRows(rows: Ga4DailyRow[]): Promise<number> {
  if (!rows.length) return 0;
  const connection = await argosPool.getConnection();
  try {
    const chunk = 200;
    let written = 0;
    for (let i = 0; i < rows.length; i += chunk) {
      const part = rows.slice(i, i + chunk);
      const placeholders = part.map(() => '(?, ?, ?, ?, ?, ?, ?, NOW())').join(', ');
      const values = part.flatMap((r) => [
        r.websiteId,
        r.reportDate,
        r.channel,
        r.revenue,
        r.transactions,
        r.sessions,
        r.ga4PropertyId,
      ]);
      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO ga4_website_daily
           (website_id, report_date, channel, revenue, transactions, sessions, ga4_property_id, pulled_at)
         VALUES ${placeholders}
         ON DUPLICATE KEY UPDATE
           revenue = VALUES(revenue),
           transactions = VALUES(transactions),
           sessions = VALUES(sessions),
           ga4_property_id = VALUES(ga4_property_id),
           pulled_at = NOW()`,
        values,
      );
      written += Number(result.affectedRows) || 0;
    }
    return written;
  } finally {
    connection.release();
  }
}
