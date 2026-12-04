// apps/server/scripts/backfill_change_history_campaign_meta.mjs
/**
 * Backfill google_ads_change_history.campaign_id / campaign_name (and propagate channel_type).
 *
 * 1) campaign_id — same heuristics as backfill_change_history_campaign_id.mjs
 * 2) campaign_name — from resource_name "(Campaign: …)" when not a bare id
 * 3) Propagate known name/channel within (account_id, campaign_id) once any row has them
 *
 * channel_type for historical rows mostly fills after smartSync (live Ads campaign cache).
 * This script only propagates channel_type when some sibling row already has it.
 *
 *   node apps/server/scripts/backfill_change_history_campaign_meta.mjs
 *   BATCH=2000 LIMIT=50000 DRY_RUN=1
 */
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import mysql from 'mysql2/promise';
import { SecretManagerServiceClient } from '@google-cloud/secret-manager';
import { campaignIdFromChangeRow } from './revenue_synthesis_campaign_id.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

function campaignNameFromResourceName(resourceName) {
  if (!resourceName) return null;
  const m = String(resourceName).match(/\((?:Campaign|campaign):\s*([^)]+)\)/);
  const name = m?.[1]?.trim();
  if (!name || /^\d{6,}$/.test(name)) return null;
  return name.slice(0, 255);
}

async function ensureDbEnv() {
  if (process.env.ARGOS_DB_HOST && process.env.ARGOS_DB_USER && process.env.ARGOS_DB_PASSWORD) {
    return;
  }
  const projectId = process.env.GCP_PROJECT_ID || 'argos-31415';
  const secretName = 'ArgosCredentialsDevelopment';
  console.log(`Loading DB creds from Secret Manager: ${secretName}`);
  const client = new SecretManagerServiceClient();
  const [version] = await client.accessSecretVersion({
    name: `projects/${projectId}/secrets/${secretName}/versions/latest`,
  });
  const secrets = JSON.parse(version.payload?.data?.toString() || '{}');
  for (const [key, value] of Object.entries(secrets)) {
    if (process.env[key] === undefined) process.env[key] = String(value);
  }
}

await ensureDbEnv();

const BATCH = Number(process.env.BATCH || 2000);
const LIMIT = Number(process.env.LIMIT || 0);
const DRY_RUN = process.env.DRY_RUN === '1';

const host = process.env.ARGOS_DB_HOST || '127.0.0.1';
const port = Number(process.env.ARGOS_DB_PORT || 3307);
if (!process.env.ARGOS_DB_USER || !process.env.ARGOS_DB_PASSWORD) {
  console.error('Missing ARGOS_DB_USER / ARGOS_DB_PASSWORD after Secret Manager load.');
  process.exit(1);
}

console.log(`Connecting ${host}:${port} / ${process.env.ARGOS_DB_NAME || 'argos'}${DRY_RUN ? ' (DRY_RUN)' : ''}`);
const conn = await mysql.createConnection({
  host,
  user: process.env.ARGOS_DB_USER,
  password: process.env.ARGOS_DB_PASSWORD,
  database: process.env.ARGOS_DB_NAME || 'argos',
  port,
});

const [[{ db, host: dbHost }]] = await conn.query('SELECT DATABASE() AS db, @@hostname AS host');
console.log(`Connected: ${dbHost} / ${db}`);

const [cols] = await conn.query(
  `SELECT COLUMN_NAME FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME = 'google_ads_change_history'
     AND COLUMN_NAME IN ('campaign_id', 'campaign_name', 'channel_type')`,
);
const colSet = new Set(cols.map((r) => r.COLUMN_NAME));
if (!colSet.has('campaign_id')) {
  console.error('campaign_id column missing — run on argos-db after Ruben DDL.');
  process.exit(1);
}
const hasName = colSet.has('campaign_name');
const hasChannel = colSet.has('channel_type');
console.log(`Columns: campaign_id=yes campaign_name=${hasName} channel_type=${hasChannel}`);

let scanned = 0;
let idUpdated = 0;
let nameUpdated = 0;
let skipped = 0;
let lastId = 0;

console.log('Pass 1: fill campaign_id + campaign_name from row text…');
while (true) {
  if (LIMIT > 0 && scanned >= LIMIT) break;

  const take = LIMIT > 0 ? Math.min(BATCH, LIMIT - scanned) : BATCH;
  const [rows] = await conn.query(
    `SELECT id, resource_type, resource_id, resource_name, campaign_id
            ${hasName ? ', campaign_name' : ''}
     FROM google_ads_change_history
     WHERE id > ?
       AND (
         campaign_id IS NULL
         ${hasName ? 'OR campaign_name IS NULL' : ''}
       )
     ORDER BY id ASC
     LIMIT ?`,
    [lastId, take],
  );
  if (!rows.length) break;

  for (const row of rows) {
    lastId = Number(row.id);
    scanned += 1;

    const updates = [];
    const params = [];

    if (row.campaign_id == null) {
      const cid = campaignIdFromChangeRow(row);
      if (cid) {
        updates.push('campaign_id = ?');
        params.push(cid);
      }
    }

    if (hasName && row.campaign_name == null) {
      const name = campaignNameFromResourceName(row.resource_name);
      if (name) {
        updates.push('campaign_name = ?');
        params.push(name);
      }
    }

    if (!updates.length) {
      skipped += 1;
      continue;
    }

    if (DRY_RUN) {
      if (updates.some((u) => u.startsWith('campaign_id'))) idUpdated += 1;
      if (updates.some((u) => u.startsWith('campaign_name'))) nameUpdated += 1;
      continue;
    }

    params.push(row.id);
    const [result] = await conn.execute(
      `UPDATE google_ads_change_history SET ${updates.join(', ')} WHERE id = ?`,
      params,
    );
    if (result.affectedRows > 0) {
      if (updates.some((u) => u.startsWith('campaign_id'))) idUpdated += 1;
      if (updates.some((u) => u.startsWith('campaign_name'))) nameUpdated += 1;
    }
  }

  console.log(
    `… scanned ${scanned}, id+${idUpdated}, name+${nameUpdated}, skipped ${skipped}, lastId ${lastId}`,
  );
}

let propagated = 0;
if ((hasName || hasChannel) && !DRY_RUN) {
  console.log('Pass 2: propagate name/channel within account_id + campaign_id…');
  if (hasName) {
    const [r] = await conn.query(`
      UPDATE google_ads_change_history t
      INNER JOIN (
        SELECT account_id, campaign_id, MAX(campaign_name) AS n
        FROM google_ads_change_history
        WHERE campaign_id IS NOT NULL AND campaign_name IS NOT NULL AND campaign_name != ''
        GROUP BY account_id, campaign_id
      ) s ON t.account_id = s.account_id AND t.campaign_id = s.campaign_id
      SET t.campaign_name = s.n
      WHERE t.campaign_name IS NULL OR t.campaign_name = ''
    `);
    propagated += r.affectedRows || 0;
    console.log(`  name propagate affectedRows=${r.affectedRows}`);
  }
  if (hasChannel) {
    const [r] = await conn.query(`
      UPDATE google_ads_change_history t
      INNER JOIN (
        SELECT account_id, campaign_id, MAX(channel_type) AS c
        FROM google_ads_change_history
        WHERE campaign_id IS NOT NULL AND channel_type IS NOT NULL AND channel_type != ''
        GROUP BY account_id, campaign_id
      ) s ON t.account_id = s.account_id AND t.campaign_id = s.campaign_id
      SET t.channel_type = s.c
      WHERE t.channel_type IS NULL OR t.channel_type = ''
    `);
    propagated += r.affectedRows || 0;
    console.log(`  channel propagate affectedRows=${r.affectedRows}`);
  }
} else if (DRY_RUN) {
  console.log('Pass 2: skipped (DRY_RUN)');
}

const [[stats]] = await conn.query(`
  SELECT
    COUNT(*) AS total,
    SUM(campaign_id IS NOT NULL) AS with_id,
    ${hasName ? 'SUM(campaign_name IS NOT NULL AND campaign_name != \'\') AS with_name,' : '0 AS with_name,'}
    ${hasChannel ? 'SUM(channel_type IS NOT NULL AND channel_type != \'\') AS with_channel' : '0 AS with_channel'}
  FROM google_ads_change_history
`);

console.log(
  JSON.stringify(
    {
      dryRun: DRY_RUN,
      scanned,
      idUpdated,
      nameUpdated,
      skipped,
      propagated,
      stats,
    },
    null,
    2,
  ),
);

await conn.end();
