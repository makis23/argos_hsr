// apps/server/scripts/update_timeseries_module_confluence_plain_report.mjs
// Appends / refreshes a plain-language Time Series Report UX section on
// Confluence page 656506889 (Time Series Module).
//
// Usage: node apps/server/scripts/update_timeseries_module_confluence_plain_report.mjs

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.join(__dirname, '..');

const envPathCandidates = [
  path.join(serverRoot, '.env'),
  path.join(serverRoot, '.env.disabled'),
  path.join(serverRoot, '.env.bak'),
];
const envPath = envPathCandidates.find((p) => fs.existsSync(p));
if (!envPath) {
  console.error('No apps/server/.env (or .env.disabled / .env.bak) found');
  process.exit(1);
}
const envRaw = fs.readFileSync(envPath, 'utf8');
console.log(`Using env file: ${path.basename(envPath)}`);
const env = {};
for (const line of envRaw.split('\n')) {
  const t = line.trim();
  if (!t || t.startsWith('#')) continue;
  const i = t.indexOf('=');
  if (i < 0) continue;
  let v = t.slice(i + 1).trim();
  if ((v.startsWith("'") && v.endsWith("'")) || (v.startsWith('"') && v.endsWith('"'))) {
    v = v.slice(1, -1);
  }
  env[t.slice(0, i).trim()] = v;
}

const AUTH = Buffer.from(`${env.CONFLUENCE_USER_EMAIL}:${env.CONFLUENCE_API_TOKEN}`).toString(
  'base64',
);
const BASE = 'https://statbid.atlassian.net/wiki/rest/api/content';
const PAGE_ID = '656506889';
const MARKER = 'Plain-language Time Series Report (Sep 2026)';

const SECTION = `<hr /><h2>${MARKER}</h2>
<p><strong>Status:</strong> Shipped on branch <code>feat/timeseries-report-plain</code> — report UI rewritten for ops readers (not statisticians). Core math unchanged.</p>
<p><strong>Primary read (unchanged):</strong> bias-adjusted <em>vs season</em> when the seasonal guess is trustworthy. Plain before → after <strong>Change %</strong> is secondary and still includes seasonality.</p>
<h3>What the report shows now</h3>
<ol>
<li><strong>Trust banner</strong> — e.g. &quot;Seasonal guess is rough&quot; plus <strong>Revenue trust X/100 · Moderate</strong>. The top score is from the <em>primary</em> metric (Revenue). Each metric can have its own score under Project forward.</li>
<li><strong>Results table</strong> — two clear groups:
<ul>
<li><strong>Includes seasonality:</strong> Change %</li>
<li><strong>Seasonality removed:</strong> vs season + Read (Clear / Soft hint / Unclear)</li>
</ul>
When vs season is blank, Read says &quot;Use Change %&quot; — we cannot cleanly adjust for seasonality on that metric.</li>
<li><strong>What this means</strong> — short plain notes per metric (before → after, then season-adjusted read or why to use Change %).</li>
<li><strong>Project forward</strong> — optional planning totals; Trust score kept; miss/band diagnostic numbers hidden from the main UI.</li>
</ol>
<h3>What we hid from the main UI</h3>
<ul>
<li>MAPE / bias / band hit-rate / band× / month-to-month miss swing lines on the banner</li>
<li>p-values and &quot;How sure?&quot; column clutter</li>
<li>Long &quot;seasonal ruler&quot; / methodology walls — replaced with short How to read this copy</li>
</ul>
<h3>How to read a rough report (example)</h3>
<ul>
<li><strong>Revenue</strong> down ~40% as-is and vs season blank → use Change % (still includes seasonality).</li>
<li><strong>Transactions</strong> may show a small vs-season % with Read = Unclear → soft / inconclusive.</li>
<li><strong>Sessions</strong> nearly flat as-is but Soft hint ↑ vs season → traffic stronger than usual for these dates (hint only when forecast is rough).</li>
</ul>
<p><strong>Code:</strong> <code>apps/client/src/modules/dev-tools/ab-testing/screens/TimeSeriesReport.tsx</code></p>
<p><em>Related:</em> earlier §12 forecast quality (MAPE/bias/coverage gates) still drives the trust tier under the hood — this section is the ops-facing presentation of those gates.</p>`;

const getRes = await fetch(`${BASE}/${PAGE_ID}?expand=body.storage,version,title`, {
  headers: { Authorization: `Basic ${AUTH}`, Accept: 'application/json' },
});
const page = await getRes.json();
if (!getRes.ok) {
  console.error(page);
  process.exit(1);
}

let body = page.body.storage.value;
if (body.includes(MARKER)) {
  // Replace existing section (from marker heading through end, or through next <hr /> after it).
  const start = body.indexOf(`<h2>${MARKER}</h2>`);
  if (start < 0) {
    // Marker string exists but heading markup differs — append once more after stripping old marker text block.
    body = body.replace(
      new RegExp(`<hr\\s*/?>\\s*<h2>${MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}<\\/h2>[\\s\\S]*?(?=<hr\\s*/?>|$)`),
      '',
    );
    body += SECTION;
  } else {
    // Find preceding <hr /> if present
    let cutFrom = start;
    const hrBefore = body.lastIndexOf('<hr', start);
    if (hrBefore >= 0 && start - hrBefore < 20) cutFrom = hrBefore;
    const after = body.slice(start + 1);
    const nextHr = after.search(/<hr\s*\/?>/i);
    const cutTo = nextHr >= 0 ? start + 1 + nextHr : body.length;
    body = body.slice(0, cutFrom) + SECTION + body.slice(cutTo);
  }
  console.log('Replacing existing plain-report section');
} else {
  body += SECTION;
  console.log('Appending plain-report section');
}

const putRes = await fetch(`${BASE}/${PAGE_ID}`, {
  method: 'PUT',
  headers: {
    Authorization: `Basic ${AUTH}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  },
  body: JSON.stringify({
    version: {
      number: page.version.number + 1,
      message: 'Document plain-language Time Series Report UX (Sep 2026)',
    },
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
console.log(`Updated "${out.title}" → v${out.version?.number}`);
console.log(`https://statbid.atlassian.net/wiki/spaces/sb/pages/${PAGE_ID}`);
