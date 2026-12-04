// apps/server/scripts/update_timeseries_module_confluence_sep2026.mjs
// Refreshes / appends Sep 2026 ship notes on Confluence page 656506889 (Time Series Module):
// - plain report + YoY matched + sitewide geo/product measure (merged to main)
// - cascading segmentation filters (feat/ab-segmentation-filters)
//
// Usage: node apps/server/scripts/update_timeseries_module_confluence_sep2026.mjs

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

if (!env.CONFLUENCE_USER_EMAIL || !env.CONFLUENCE_API_TOKEN) {
  console.error('Missing CONFLUENCE_USER_EMAIL / CONFLUENCE_API_TOKEN');
  process.exit(1);
}

const AUTH = Buffer.from(`${env.CONFLUENCE_USER_EMAIL}:${env.CONFLUENCE_API_TOKEN}`).toString(
  'base64',
);
const BASE = 'https://statbid.atlassian.net/wiki/rest/api/content';
const PAGE_ID = '656506889';
const MARKER = 'Sep 2026 ship notes (report + YoY + segmentation)';

const SECTION = `<hr /><h2>${MARKER}</h2>
<p><strong>Owner:</strong> Efthymios Kasvikis</p>

<h3>A. Merged to <code>main</code> (8–9 Sep 2026) — Ruben merged</h3>
<p>These commits are on GitHub <code>main</code>. If the AB tool still shows the old report wording, the environment has not deployed that <code>main</code> build yet (pull / redeploy — not a missing merge).</p>
<table>
  <tbody>
    <tr><th>PR</th><th>What changed</th></tr>
    <tr>
      <td><a href="https://github.com/statbid/argos/pull/952">#952</a> plain report</td>
      <td>Time Series report rewritten for ops readers: trust banner, Change % vs vs-season Read, shorter “What this means”. Core forecast math unchanged.</td>
    </tr>
    <tr>
      <td><a href="https://github.com/statbid/argos/pull/957">#957</a> sitewide holdouts</td>
      <td>Geo / Product holdouts are measured <strong>sitewide</strong>, not only on the channel that was switched off.</td>
    </tr>
    <tr>
      <td><a href="https://github.com/statbid/argos/pull/958">#958</a> YoY matched</td>
      <td>After-period compared to the <strong>same calendar window last year</strong> (not an annual average), with agreement notes vs the seasonal forecast.</td>
    </tr>
  </tbody>
</table>
<p><strong>Code:</strong> <code>TimeSeriesReport.tsx</code>, geo/product split measure paths, YoY matched panel.</p>

<h3>B. Cascading segmentation filters — branch <code>feat/ab-segmentation-filters</code></h3>
<p><strong>Status:</strong> Committed on the feature branch (<code>5a2983bc</code>). Not yet on <code>main</code> until the PR is merged. Replaces free-text Campaign / Landing / Product with site-loaded menus, then cascades so cuts with no data under the other filters + before-period date window are disabled.</p>
<ul>
  <li><strong>GA4:</strong> Channel (dropdown) · Device · New vs returning · multi-select Landing / Campaign / Product group. Enum buttons disable when unavailable.</li>
  <li><strong>Google Ads:</strong> Campaign type · Delivery cut · Brand · Campaign multi-select · Search vs Search Partners · Device · Product group. Same cascading for dropdowns <em>and</em> button rows (e.g. Partners-only disabled when that network has no impressions in the cut).</li>
  <li><strong>API:</strong> segment-options endpoint (debounced client refetch ~400ms) returns option lists + <code>available*</code> presence flags.</li>
  <li><strong>Health / run:</strong> Time Series validation and series fetch apply the same <code>segmentAxes</code>. Sparse segments use relaxed gap detection (long zero runs only; “sessions + $0” is not treated as an outage).</li>
  <li><strong>Not wired yet:</strong> Conversion action “Purchases only” remains UI-only.</li>
</ul>
<p><strong>Code:</strong> <code>SegmentFilterControls.tsx</code>, <code>segmentOptions.ts</code>, <code>googleAdsTimeSeries.ts</code>, <code>service.ts</code> (<code>buildGa4Filter</code>), <code>packages/types/.../segmentation.ts</code>.</p>
<p><em>Related discovery page:</em> <a href="https://statbid.atlassian.net/wiki/spaces/sb/pages/592085040">A/B Testing Tool</a> child “AB Tool — Segmentation Filters (GA4 vs Ads)” (recommendation history). This § is the Time Series Module ship note for what landed in the tool.</p>
<p><em>Publish script:</em> <code>node apps/server/scripts/update_timeseries_module_confluence_sep2026.mjs</code></p>`;

function replaceOrAppend(body, marker, section) {
  if (!body.includes(marker)) {
    console.log('Appending new Sep 2026 section');
    return body + section;
  }
  const start = body.indexOf(`<h2>${marker}</h2>`);
  if (start < 0) {
    console.log('Marker found but heading markup differs — appending after strip attempt');
    const stripped = body.replace(
      new RegExp(
        `<hr\\s*/?>\\s*<h2>${marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}<\\/h2>[\\s\\S]*?(?=<hr\\s*/?>|$)`,
      ),
      '',
    );
    return stripped + section;
  }
  let cutFrom = start;
  const hrBefore = body.lastIndexOf('<hr', start);
  if (hrBefore >= 0 && start - hrBefore < 20) cutFrom = hrBefore;
  const after = body.slice(start + 1);
  const nextHr = after.search(/<hr\s*\/?>/i);
  const cutTo = nextHr >= 0 ? start + 1 + nextHr : body.length;
  console.log('Replacing existing Sep 2026 section');
  return body.slice(0, cutFrom) + section + body.slice(cutTo);
}

const getRes = await fetch(`${BASE}/${PAGE_ID}?expand=body.storage,version,title`, {
  headers: { Authorization: `Basic ${AUTH}`, Accept: 'application/json' },
});
const page = await getRes.json();
if (!getRes.ok) {
  console.error(page);
  process.exit(1);
}

const body = replaceOrAppend(page.body.storage.value, MARKER, SECTION);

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
      message: 'Sep 2026: merged report/YoY/sitewide + cascading segmentation filters',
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
