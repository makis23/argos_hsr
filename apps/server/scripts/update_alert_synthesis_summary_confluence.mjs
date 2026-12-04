// apps/server/scripts/update_alert_synthesis_summary_confluence.mjs
// Appends Revenue Driver Synthesis summary_json docs to L3 core alert Confluence pages.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.join(__dirname, '..');
const envRaw = fs.readFileSync(path.join(serverRoot, '.env'), 'utf8');
const env = {};
for (const line of envRaw.split('\n')) {
  const t = line.trim();
  if (!t || t.startsWith('#')) continue;
  const i = t.indexOf('=');
  if (i < 0) continue;
  let v = t.slice(i + 1).trim();
  if ((v.startsWith("'") && v.endsWith("'")) || (v.startsWith('"') && v.endsWith('"'))) v = v.slice(1, -1);
  env[t.slice(0, i).trim()] = v;
}

const AUTH = Buffer.from(`${env.CONFLUENCE_USER_EMAIL}:${env.CONFLUENCE_API_TOKEN}`).toString('base64');
const BASE = 'https://statbid.atlassian.net/wiki/rest/api/content';

const MARKER = 'Revenue Driver Synthesis — summary_json';

const PAGES = [
  {
    pageId: '324435987',
    alt: 'ALT-022',
    ruleId: 'daily_elevated_spend_v1',
    fields: 'site_id, label, severity, at_risk_usd, spend_usd, COS fields in extra',
  },
  {
    pageId: '361463845',
    alt: 'ALT-026',
    ruleId: 'daily_cvr_drop_v1',
    fields: 'site_id, campaign_id, cvr_change_pct, spend_usd, clicks, COS in extra',
  },
  {
    pageId: '361496579',
    alt: 'ALT-025',
    ruleId: 'daily_cpc_spike_v1',
    fields: 'site_id, campaign_id, cpc_change_pct, spend_usd (7d), cos_ratio in extra',
  },
  {
    pageId: '625213441',
    alt: 'ALT-028',
    ruleId: 'weekly_cpc_data_quality_v1',
    fields: 'site_id, flag_count, flag text in extra (COS trust gate)',
  },
  {
    pageId: '326434818',
    alt: 'ALT-024',
    ruleId: 'daily_pmax_v1',
    fields: 'site_id, campaign_id, issue_type (severity), spend_usd (3d), COS in extra',
  },
  {
    pageId: '814612481',
    alt: 'ALT-029',
    ruleId: 'pmax_platform_shift_v1',
    fields: 'site_id, campaign_id, top network shift, spend_usd, COS verdict in extra; posts[].site_id retained',
  },
];

function block(p) {
  return `<hr /><h2>${MARKER}</h2>
<p><strong>Status:</strong> Shipped Aug 2026 — enables Revenue Driver Synthesis L3 join on <code>website_id</code> without a new column on <code>job_execution_logs</code>.</p>
<p><strong>Alert rule id:</strong> <code>${p.ruleId}</code></p>
<p>Each portfolio run writes <code>summary_json.results[]</code> (type <code>SynthesisAlertResultRow</code> in <code>packages/types</code>). One row per detected issue; includes muted issues (<code>muted: true</code>) even when Slack was skipped.</p>
<p><strong>Fields per row:</strong> ${p.fields}.</p>
<p><strong>Join recipe:</strong> filter <code>results[].site_id = websites.id</code>; corroborate with <code>alert_mutes.entity_id</code> (<code>site_{id}_…</code>). Slack still holds full narrative; <code>results[]</code> is the structured spine for synthesis scripts.</p>
<p><strong>Local test:</strong> set <code>ALERT_FORCE_TEST_CHANNEL=1</code> on the <em>dev server process</em> before hitting the job route — posts go to <code>#test-channel</code> (<code>C081R7ZJ00Z</code>).</p>`;
}

for (const p of PAGES) {
  console.log(`\n=== ${p.alt} page ${p.pageId} ===`);
  const getRes = await fetch(`${BASE}/${p.pageId}?expand=body.storage,version,title`, {
    headers: { Authorization: `Basic ${AUTH}`, Accept: 'application/json' },
  });
  const page = await getRes.json();
  if (!getRes.ok) {
    console.error(page);
    process.exit(1);
  }
  let body = page.body.storage.value;
  if (body.includes(MARKER)) {
    console.log('  already has section — skip');
    continue;
  }
  body += block(p);
  const putRes = await fetch(`${BASE}/${p.pageId}`, {
    method: 'PUT',
    headers: {
      Authorization: `Basic ${AUTH}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      version: { number: page.version.number + 1, message: 'Add Revenue Driver Synthesis summary_json section' },
      title: page.title,
      type: 'page',
      body: { storage: { value: body, representation: 'storage' } },
    }),
  });
  const out = await putRes.json();
  if (!putRes.ok) {
    console.error('PUT failed', out);
    process.exit(1);
  }
  console.log(`  updated v${out.version?.number}`);
}

console.log('\nDone.');
