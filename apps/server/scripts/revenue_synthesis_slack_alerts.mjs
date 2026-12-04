// apps/server/scripts/revenue_synthesis_slack_alerts.mjs
/**
 * L3 alert layer for all panel sites — alert_mutes + job_execution_logs + optional Slack API.
 *
 *   node apps/server/scripts/revenue_synthesis_slack_alerts.mjs
 *   SKIP_SLACK=1   — DB only (mutes + summary_json from logs)
 *   ONLY=4515,4507 — subset
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import { SYNTHESIS_ROOT, PANEL_SCORES_FILE } from './revenue_synthesis_layers.mjs';

const __dir = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dir, '../.env') });

const OUT_DIR = path.join(SYNTHESIS_ROOT, 'slack_alerts');
const SKIP_SLACK = process.env.SKIP_SLACK === '1';
const ONLY = new Set(
  (process.env.ONLY || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(Number),
);

/** Performance triangle — production alert_rule_id from handler.ts files. */
const TRIANGLE_RULES = new Set([
  'daily_elevated_spend_v1', // ALT-022 Elevated Spend
  'daily_cvr_drop_v1', // ALT-026 CVR Drop
  'daily_cpc_spike_v1', // ALT-025 CPC Spike
  'weekly_cpc_data_quality_v1', // ALT-028 CPC Data Quality
  'pmax_platform_shift_v1', // ALT-029 PMax platform shift
  'daily_pmax_v1', // ALT-024 Inefficient PMax
]);

function sundayOf(ymd) {
  const d = new Date(ymd + 'T12:00:00');
  const day = d.getDay();
  d.setDate(d.getDate() - day);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

async function fetchSlackSnippet(channelId, ts) {
  const token = process.env.SLACK_BOT_TOKEN;
  if (!token || !channelId || !ts) return null;
  try {
    const url = new URL('https://slack.com/api/conversations.history');
    url.searchParams.set('channel', channelId);
    url.searchParams.set('oldest', ts);
    url.searchParams.set('latest', ts);
    url.searchParams.set('inclusive', 'true');
    url.searchParams.set('limit', '1');
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    const data = await res.json();
    if (!data.ok || !data.messages?.[0]) return null;
    const msg = data.messages[0];
    const text = msg.text || '';
    const blocksText = (msg.blocks || [])
      .flatMap((b) => (b.text?.text ? [b.text.text] : []))
      .join(' ');
    const blob = `${text} ${blocksText}`.replace(/\s+/g, ' ').trim();
    const money = [...blob.matchAll(/\$[\d,]+(?:\.\d+)?/g)].map((m) => m[0]).slice(0, 4);
    const pcts = [...blob.matchAll(/-?\d+(?:\.\d+)?%/g)].map((m) => m[0]).slice(0, 4);
    return { preview: blob.slice(0, 280), money, pcts, reply_count: msg.reply_count || 0 };
  } catch {
    return null;
  }
}

function dbPool() {
  return mysql.createPool({
    host: process.env.ARGOS_DB_HOST || process.env.DB_HOST,
    user: process.env.ARGOS_DB_USER || process.env.DB_USER,
    password: process.env.ARGOS_DB_PASSWORD || process.env.DB_PASSWORD,
    database: process.env.ARGOS_DB_NAME || process.env.DB_NAME,
    port: Number(process.env.ARGOS_DB_PORT || process.env.DB_PORT || 3306),
  });
}

function parseSummaryJson(raw) {
  if (!raw) return null;
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
}

/** Pull structured L3 rows for one site from recent job logs (prefers summary_json.results[]). */
function extractLogResultsForSite(allLogs, websiteId, websiteName) {
  const idStr = String(websiteId);
  const byRule = new Map();

  for (const row of allLogs || []) {
    if (!TRIANGLE_RULES.has(row.alert_rule_id)) continue;
    const summary = parseSummaryJson(row.summary_json);
    if (!summary) continue;

    const results = Array.isArray(summary.results) ? summary.results : [];
    const siteRows = results.filter(
      (r) => String(r.site_id) === idStr || r.website_name === websiteName,
    );
    if (siteRows.length === 0) continue;

    const prev = byRule.get(row.alert_rule_id);
    const started = row.started_at ? new Date(row.started_at).getTime() : 0;
    if (!prev || started > prev.startedMs) {
      byRule.set(row.alert_rule_id, {
        alert_rule_id: row.alert_rule_id,
        started_at: row.started_at,
        startedMs: started,
        success: row.success,
        source: 'summary_json.results[]',
        rows: siteRows.map((r) => ({
          site_id: r.site_id,
          entity_id: r.entity_id,
          campaign_id: r.campaign_id ?? null,
          campaign_name: r.campaign_name ?? null,
          label: r.label ?? null,
          severity: r.severity ?? null,
          muted: r.muted ?? null,
          at_risk_usd: r.at_risk_usd ?? null,
          spend_usd: r.spend_usd ?? null,
        })),
      });
    }
  }

  return [...byRule.values()];
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const scoresPath = path.join(SYNTHESIS_ROOT, PANEL_SCORES_FILE);
  const scores = JSON.parse(fs.readFileSync(scoresPath, 'utf8'));
  const sites = scores.sites.filter((s) => !ONLY.size || ONLY.has(s.website_id));

  const pool = dbPool();
  const conn = await pool.getConnection();
  const windowStart = scores.weeks?.[0] || '2026-05-10';

  const siteRows = [];
  let slackCalls = 0;
  const SLACK_CAP = Number(process.env.SLACK_CAP || 40);

  try {
    const [allLogs] = await conn.query(
      `SELECT alert_rule_id, started_at, completed_at, channel_mode, summary_json, success
       FROM job_execution_logs
       WHERE started_at >= ?
       ORDER BY started_at DESC
       LIMIT 500`,
      [windowStart],
    );

    for (const site of sites) {
      const websiteId = site.website_id;
      const [mutes] = await conn.query(
        `SELECT alert_rule_id, entity_id, entity_name, slack_channel_id, slack_message_ts,
                mute_flag, mute_set_at, created_at, updated_at
         FROM alert_mutes
         WHERE entity_id LIKE ?
         ORDER BY COALESCE(mute_set_at, updated_at, created_at) DESC
         LIMIT 200`,
        [`site_${websiteId}_%`],
      );

      const relevantLogs = (allLogs || []).filter((row) => {
        try {
          const j = typeof row.summary_json === 'string' ? JSON.parse(row.summary_json) : row.summary_json;
          if (!j) return false;
          const blob = JSON.stringify(j);
          return blob.includes(String(websiteId)) || blob.includes(site.website_name);
        } catch {
          return false;
        }
      });

      const logResults = extractLogResultsForSite(allLogs, websiteId, site.website_name);

      const alerts = [];
      for (const r of mutes) {
        const triangle = TRIANGLE_RULES.has(r.alert_rule_id);
        let slack = null;
        if (!SKIP_SLACK && triangle && r.slack_channel_id && r.slack_message_ts && slackCalls < SLACK_CAP) {
          slack = await fetchSlackSnippet(r.slack_channel_id, r.slack_message_ts);
          slackCalls++;
        }
        alerts.push({
          alert_rule_id: r.alert_rule_id,
          entity_id: r.entity_id,
          entity_name: r.entity_name,
          muted: r.mute_flag > 0,
          triangle,
          slack_channel_id: r.slack_channel_id,
          slack_message_ts: r.slack_message_ts,
          slack,
        });
      }

      siteRows.push({
        website_id: websiteId,
        website_name: site.website_name,
        play: site.play,
        window_from: windowStart,
        mute_count: mutes.length,
        triangle_count: alerts.filter((a) => a.triangle).length,
        log_hits: relevantLogs.length,
        log_results: logResults,
        alerts: alerts.slice(0, 30),
        recent_logs: relevantLogs.slice(0, 5).map((l) => ({
          alert_rule_id: l.alert_rule_id,
          started_at: l.started_at,
          completed_at: l.completed_at,
          channel_mode: l.channel_mode,
          success: l.success,
        })),
      });
      console.log(`${site.website_name}: mutes=${mutes.length} triangle=${alerts.filter((a) => a.triangle).length} slack=${slackCalls}`);
    }
  } finally {
    conn.release();
    await pool.end();
  }

  const report = {
    generated_at: new Date().toISOString(),
    purpose: 'L3 alert layer — refreshable from argos_db + optional Slack API',
    sources: SKIP_SLACK ? ['argos_db'] : ['argos_db', 'slack_api'],
    skip_slack: SKIP_SLACK,
    slack_calls: slackCalls,
    n_sites: siteRows.length,
    sites: siteRows,
  };
  fs.writeFileSync(path.join(OUT_DIR, 'panel_slack_alerts.json'), JSON.stringify(report, null, 2));
  console.log('Wrote', path.join(OUT_DIR, 'panel_slack_alerts.json'));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
