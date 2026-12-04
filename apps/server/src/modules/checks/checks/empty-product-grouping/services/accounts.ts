// apps/server/src/modules/checks/checks/empty-product-grouping/services/accounts.ts
//
// The Google Ads accounts this check runs over: active accounts on active clients. Issues group by
// website. An account linked to several websites (Weaver Leather Supply / Weaver Livestock share
// one) gets one run per website, and each run checks only the campaigns carrying that website's
// `site_<websiteId>` label: the SEM site attribution convention (shared/siteAttribution).
//
// client_id is clients.record_id, the int primary key. clients.id is a varchar holding either a
// legacy number or a UUID, and websites.client_id joins to it only through MySQL's implicit cast.
import type { RowDataPacket } from 'mysql2';
import type { EpgAccountDbRow, EpgAccountRow, EpgShard } from '@argos/types';
import { argosPool } from '../../../../../config/database';

/** One run per (digits-only customer id, website). Rows arrive ordered by account then site. */
export function pickAccounts(rows: EpgAccountDbRow[]): EpgAccountRow[] {
  const byAccount = new Map<string, { clientId: number; siteIds: number[] }>();
  for (const r of rows) {
    const customerId = String(r.google_account_id).replace(/\D/g, '');
    const clientId = Number(r.client_id);
    const siteId = Number(r.site_id);
    if (!customerId || !Number.isInteger(clientId)) continue;
    const entry = byAccount.get(customerId) ?? { clientId, siteIds: [] };
    if (!entry.siteIds.includes(siteId)) entry.siteIds.push(siteId);
    byAccount.set(customerId, entry);
  }
  const out: EpgAccountRow[] = [];
  for (const [customerId, { clientId, siteIds }] of byAccount) {
    const sharedAccount = siteIds.length > 1;
    for (const siteId of siteIds) out.push({ customerId, clientId, siteId, sharedAccount });
  }
  return out;
}

/**
 * One cron request's share of the runs. Accounts (not runs) are dealt round-robin in customer id
 * order, so a shared account's websites stay in one request and the shards stay even in count.
 * A full run over every account doesn't fit App Engine's 10-minute request limit (708s measured).
 */
export function shardAccounts(runs: EpgAccountRow[], shard: number, of: number): EpgAccountRow[] {
  const ids = [...new Set(runs.map((r) => r.customerId))].sort();
  const mine = new Set(ids.filter((_, i) => i % of === shard));
  return runs
    .filter((r) => mine.has(r.customerId))
    .sort((a, b) => a.customerId.localeCompare(b.customerId) || a.siteId - b.siteId);
}

/** `?shard=N&of=M` from the cron URL; no params means the whole run; anything else is null. */
export function parseShard(query: Record<string, unknown>): EpgShard | null {
  if (query.shard === undefined && query.of === undefined) return { shard: 0, of: 1 };
  const shard = Number(query.shard);
  const of = Number(query.of);
  if (!Number.isInteger(shard) || !Number.isInteger(of) || of < 1 || shard < 0 || shard >= of) return null;
  return { shard, of };
}

export async function getActiveAccounts(): Promise<EpgAccountRow[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT ga.id AS google_account_id, c.record_id AS client_id, w.id AS site_id
         FROM google_accounts ga
         JOIN websites w ON ga.site_id = w.id
         JOIN clients c ON w.client_id = c.id
        WHERE ga.start_date IS NOT NULL
          AND ga.end_date IS NULL
          AND c.status = 'Active'
        ORDER BY REPLACE(ga.id, '-', ''), w.id`,
      [],
    );
    return pickAccounts(rows as EpgAccountDbRow[]);
  } finally {
    connection.release();
  }
}
