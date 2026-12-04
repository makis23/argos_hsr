// apps/server/scripts/build_and_publish_synthesis_confluence.mjs
/**
 * Revenue Driver Synthesis Confluence — hub + children.
 *
 * Page roles (strict):
 *   Hub          = purpose, stance, status, Andrew discussions, Ruben asks
 *   Ops          = how to use the 3-step screen
 *   Alerts       = current L3 join only (no Aug dump)
 *   Data joins   = current website_id spine + schema status (no Aug dump)
 *   ARCHIVE *    = Aug 2026 discovery — skip for day-to-day; may contradict current status
 *
 *   node apps/server/scripts/build_and_publish_synthesis_confluence.mjs
 *   DRY_RUN=1 node ...
 */
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.join(__dirname, '..');
const outDir = path.join(serverRoot, 'ab_test_run_results', 'revenue_synthesis_confluence');

const patchScript = path.join(__dirname, 'patch_synthesis_confluence_bodies.mjs');
if (fs.existsSync(patchScript)) {
  const patch = spawnSync(process.execPath, [patchScript], { stdio: 'inherit' });
  if (patch.status !== 0) process.exit(patch.status ?? 1);
} else {
  console.warn('skip patch_synthesis_confluence_bodies.mjs (not present)');
}

const byNumPath = path.join(outDir, '_by_num_bodies.json');
const byNum = fs.existsSync(byNumPath)
  ? JSON.parse(fs.readFileSync(byNumPath, 'utf8'))
  : {};

function joinSections(keys) {
  return keys
    .filter((k) => byNum[k])
    .map((k) => byNum[k])
    .join('\n\n<hr />\n\n');
}

const ANDREW = `<ac:link><ri:user ri:account-id="712020:8c0f8c5a-98b8-4277-b903-0475a02151b1" /></ac:link>`;
const RUBEN = `<ac:link><ri:user ri:account-id="712020:4fabb7a9-017c-4541-b415-8ff9a20642d0" /></ac:link>`;

const ARCHIVE_NOTE = `<blockquote><p><strong>ARCHIVE — do not use for day-to-day ops.</strong></p>
<p>Aug 29&ndash;31 2026 discovery notes (pilot / panel / dose-board / early inventory). Language and schema status here may be <strong>out of date</strong> (e.g. old &ldquo;no campaign_id / no website_id column&rdquo; lines).</p>
<p><strong>Current contract:</strong> parent <em>Revenue Driver Synthesis Tool &mdash; Discovery Log</em> + Ops / Alerts / Data joins children.</p>
<p><strong>Owner:</strong> Efthymios Kasvikis</p></blockquote>
<hr />
`;

// ── Hub ───────────────────────────────────────────────────────────────
const hubHtml = `<h1>Revenue Driver Synthesis Tool &mdash; Discovery Log</h1>
<blockquote>
<p><strong>What this is:</strong> A living guide to a <strong>local experiment tool</strong> that helps ops see whether a website&rsquo;s store revenue moved vs last year, and whether Google Ads belongs in that story.<br />
<strong>Updated:</strong> 2026-09-07 &mdash; Slim 4-step screen; GA4 channel drill; plain split guidance; #934 on main.<br />
<strong>Owner (product / application):</strong> Efthymios Kasvikis<br />
<strong>Strategy (open discussions):</strong> ${ANDREW} Andrew Flicker<br />
<strong>Data pipeline / DDL:</strong> ${RUBEN} Ruben Guzman<br />
<strong>Where to open it:</strong> Argos &rarr; Dev Tools &rarr; Revenue Synthesis (<code>/dev-tools/revenue-synthesis</code>)<br />
<strong>PRs:</strong> <code>#925</code>/<code>#926</code>/<code>#934</code> on main. Shipping: <code>feat/synthesis-expand-ga4-other</code> (expanded channels, source/medium drill, next steps, slim UI, plain test blurbs).</p>
</blockquote>

<ac:structured-macro ac:name="tip" ac:schema-version="1"><ac:rich-text-body>
<p><strong>Start here if you are new.</strong> You do not need databases or stats jargon. The screen answers: (1) Did the <em>online store</em> make more or less vs the same weeks last year? (2) Which channels moved, and what is inside the softest one (source / medium)? (3) Does Ads reporting tend to move with the store? (4) Optional &mdash; one busy edit week Compare, plus whether a <em>split</em> is the right next tool. Alerts and Ads waterfalls stay under More detail.</p>
</ac:rich-text-body></ac:structured-macro>

<p><strong>How to read this Confluence tree</strong></p>
<table>
<tbody>
<tr><th>Page</th><th>Read it when you want&hellip;</th></tr>
<tr><td><strong>This hub</strong></td><td>The big picture, what is live, open strategy topics, what we asked Ruben for</td></tr>
<tr><td><strong>Ops</strong> (Local Dev Tools tool)</td><td>Walkthrough of the screen, step by step</td></tr>
<tr><td><strong>Alerts</strong></td><td>How Slack alerts, analyst replies, and Ads edits show up under &ldquo;More detail&rdquo;</td></tr>
<tr><td><strong>Data joins</strong></td><td>How we glue store / Ads / change history / alerts together</td></tr>
<tr><td><em>ARCHIVE &hellip;</em></td><td>Old Aug 2026 research only &mdash; skip unless you need history (may contradict today)</td></tr>
</tbody>
</table>

<h2>1. Purpose</h2>
<p>For <strong>one website at a time</strong> (not a whole client rolled into one number) and about <strong>52 Sunday weeks</strong>, the tool answers:</p>
<ol>
<li><strong>Is the store up or down vs last year?</strong> &mdash; Total Google Analytics (GA4) store revenue, plus which channels (Organic, Direct, Paid Search, &hellip;) grew or shrank in dollars.</li>
<li><strong>Does Google Ads belong in that story?</strong> &mdash; A simple &ldquo;match %&rdquo;: week to week, when store revenue moved, did Ads conversion value tend to move the same direction? This is <em>association</em>, not proof that Ads caused the year gap.</li>
<li><strong>Optional on a busy edit day:</strong> seasonal check in <strong>A/B Testing &rarr; Configuration</strong>, and/or <strong>Compare edited vs left alone</strong> (campaigns with material budget/status/tROAS/CPC edits that week vs campaigns that spent but were not edited).</li>
</ol>
<p><strong>What this tool will never do:</strong></p>
<ul>
<li>Automatically declare &ldquo;this alert caused the revenue drop.&rdquo;</li>
<li>Replace Portfolio Performance or SEM Diagnostics.</li>
<li>Default to a client-wide rollup (that hides which site moved).</li>
<li>Auto-create A/B tests from this screen.</li>
</ul>

<h2>2. Product stance (2026-09-07)</h2>
<p><strong>The product is a calm 4-step screen:</strong> store + channels (with drill) &rarr; Ads match &rarr; one busy-week Compare &rarr; Do / Watch / split guidance. More detail is collapsed. No dose-board landing page.</p>
<p><strong>Why we landed here</strong> (walks including Sunmed, Outdoor Research, HockeyMonkey, 123Inkjets, Royal Swimming Pools, Grovemade):</p>
<ul>
<li>Most declining sites&rsquo; #1 hole is <strong>not</strong> Paid Search / Shopping / PMax (Shopify recurring, organic SEO, Direct, Emarsys email). A geo split is for when a <em>paid</em> channel is the main drop.</li>
<li>Store vs Ads year gaps can disagree even when weekly match is high &mdash; match is co-movement, not &ldquo;same year gap.&rdquo;</li>
<li>Busy edit weeks are timing densest weeks &mdash; run <strong>one</strong> Compare to unlock next steps; other weeks are optional.</li>
<li>Compare / Seasonal / Split each answer a different question (edited vs left alone; vs season; Ads on/off by state or product). Short blurbs on screen; no stats jargon.</li>
<li>Alerts stay under <strong>More detail</strong>.</li>
</ul>

<h2>3. Where things stand (checklist)</h2>
<table>
<tbody>
<tr><th>Piece</th><th>Status</th></tr>
<tr><td>4-step slim UI (store, channels+drill, match, one Compare, next steps)</td><td><strong>On <code>feat/synthesis-expand-ga4-other</code></strong> &mdash; expands every GA4 channel (no opaque Other); source/medium drill; Do/Watch; plain split when Paid Search/Shopping/PMax is #1</td></tr>
<tr><td>3-step UI (store, match %, A/B deep link)</td><td><strong>Live</strong> on main via #920/#921/#925</td></tr>
<tr><td>Website list + Ads weeks spine</td><td><strong>Live from argosPool</strong></td></tr>
<tr><td>Weekly match %</td><td><strong>Live</strong> when enough shared weeks</td></tr>
<tr><td>Busy week &rarr; seasonal check (A/B Config)</td><td><strong>Live</strong></td></tr>
<tr><td>Edited vs left alone</td><td><strong>Live</strong> (cherry-picked onto expand branch) &mdash; one primary week on screen; extras optional</td></tr>
<tr><td>Alert &harr; Slack reply &harr; Ads edit join</td><td><strong>Live</strong> under More detail</td></tr>
<tr><td>Campaign id / name / channel on change history</td><td><strong>On main (#934)</strong></td></tr>
<tr><td>Daily GA4 <code>ga4_website_daily</code></td><td><strong>On main (#926)</strong></td></tr>
<tr><td>Auto TS candidates</td><td>Related branch work; scan remains separate from period screen</td></tr>
<tr><td>Production App Engine</td><td><strong>#925 / #926 / #934 on main</strong>. Next: merge expand-GA4 + slim UI PR</td></tr>
</tbody>
</table>

<h3>3.1 Which test is for what (plain language)</h3>
<table>
<tbody>
<tr><th>Tool</th><th>What it answers</th><th>When Synthesis suggests it</th></tr>
<tr><td><strong>Compare edited vs left alone</strong></td><td>Did campaigns we edited that week do worse than ones we left alone? (Ads $ only.)</td><td>Top busy edit week &mdash; run one to unlock next steps</td></tr>
<tr><td><strong>Seasonal check</strong></td><td>After that date, did results beat or miss the usual seasonal pattern?</td><td>Optional link on the busy week</td></tr>
<tr><td><strong>Split (geo / product)</strong></td><td>Turn Ads off/on in some states or products to see if Ads really moves store sales</td><td><strong>Ready</strong> only when store is down and #1 soft channel is Paid Search, Paid Shopping, or Cross-network / PMax</td></tr>
</tbody>
</table>

<hr />

<h2>4. Open strategy discussions (Andrew)</h2>
<ac:structured-macro ac:name="info" ac:schema-version="1"><ac:rich-text-body>
<p>${ANDREW} &mdash; <strong>open discussions</strong>, not a sign-off checklist. Each topic is still unsettled. Suggestions below come from product walks and UI experiments. Push back or reshape freely.</p>
</ac:rich-text-body></ac:structured-macro>

<h3>4.1 Who is this for, and at what grain?</h3>
<p><strong>Open question:</strong> Ops manager on one website, or portfolio lead on a client total?</p>
<p><strong>What we learned:</strong> Adding websites into one client number hides which site moved. Walks only made sense one website at a time.</p>
<p><strong>Suggestion:</strong> Ops; <strong>one website</strong> as the primary view. Client totals stay in Portfolio.</p>

<h3>4.2 Match gate &mdash; when does Ads &ldquo;belong&rdquo;?</h3>
<p><strong>Open question:</strong> At what weekly match % should we stop hunting Ads? Hard lock step 3, or soft guidance?</p>
<p><strong>What we learned:</strong> HockeyMonkey ~17% match with a Direct / Search / Organic story. High match still often fails a clean dated seasonal check.</p>
<p><strong>Suggestion:</strong> Under 25% = soft stop; 25&ndash;40% = partial; 40%+ = Ads belongs. Soft note only (do not hard-lock step 3).</p>

<h3>4.3 Seasonal check vs edited/left-alone?</h3>
<p><strong>Open question:</strong> When forecast TS fails, is edited-vs-left-alone enough, or always push a future geo/product split?</p>
<p><strong>What we learned (Sep 5):</strong> Inline seasonal mini-reports were noisy. Hand-off to Configuration remains for Tier B when forecast quality passes. Edited vs left alone gives a plain ops read (Tier C) without stats jargon; refuse when data is unusable.</p>
<p><strong>Suggestion:</strong> Keep both on Step 3. Prefer compare when forecast is weak. For true causality on the <em>next</em> change, design a geo/product split first.</p>

<h3>4.4 Where may results appear?</h3>
<p><strong>Open question:</strong> Dev Tools only, or also Portfolio / client reporting / Slack?</p>
<p><strong>What we learned:</strong> Soft seasonal reads and high match % look like hard answers when placed next to big KPIs.</p>
<p><strong>Suggestion:</strong> Dev Tools first. Do not auto-feed soft claims into client-facing reporting yet.</p>

<h3>4.5 How loud should alerts be?</h3>
<p><strong>Open question:</strong> Hero story, or stay under More detail?</p>
<p><strong>What we learned (Sep 3):</strong> We can now unite Slack-linked fires with replies and material Ads edits (budget / status / target ROAS) in the next 7 days, labeled StatBid vs client. Replies are common on client channels and rare on internal UAT. That is corroboration (&ldquo;we noticed / someone edited&rdquo;), still not proof of store cause. Log website column still empty; secondary dollar rows still thin.</p>
<p><strong>Decided (Sep 4):</strong> Exclude Google <strong>Bulk Actions</strong> and <strong>Recommendations Auto-Apply</strong> from busy weeks, film, and alert&harr;edit corroboration (same rule for future auto-TS candidates). Keyword CREATE spam was already out of material edits.</p>
<p><strong>Suggestion:</strong> Keep alerts under <strong>More detail</strong> for now. Revisit a louder placement only after log website writers (and secondary website-on-result rows) are honest.</p>

<h3>4.6 When leave Dev Tools?</h3>
<p><strong>Open question:</strong> Checklist / timing for production nav?</p>
<p><strong>Suggestion:</strong> After language + match bands feel settled, alert join (or an accepted fallback) is honest for the sites ops will open, and coverage caveats are clear. Timing TBD with Andrew. Grouped PRs for team experiment are next &mdash; not blocked on Ruben columns.</p>

<p><em>Scan (all still open):</em></p>
<table>
<tbody>
<tr><th>Topic</th><th>Current suggestion</th></tr>
<tr><td>Audience / grain</td><td>Ops; one website</td></tr>
<tr><td>Match gate</td><td>&lt;25 / 25&ndash;40 / &ge;40; soft stop</td></tr>
<tr><td>Seasonal / contrast</td><td>A/B Config when forecast OK; else edited vs left alone (plain language)</td></tr>
<tr><td>Surfaces</td><td>Dev Tools; no soft client claims yet</td></tr>
<tr><td>Alerts</td><td>More detail; reply+edit join live; no hero claim</td></tr>
<tr><td>Prod</td><td>After language + join + coverage &mdash; timing TBD</td></tr>
</tbody>
</table>

<hr />

<h2>5. Data pipeline &mdash; Ruben</h2>
<ac:structured-macro ac:name="note" ac:schema-version="1"><ac:rich-text-body>
<p>${RUBEN} &mdash; database table / column changes (DDL) and sync. Filling values into columns that already exist is application work (Efthymios), not a new schema ask.</p>
</ac:rich-text-body></ac:structured-macro>

<table>
<tbody>
<tr><th>#</th><th>Item</th><th>Status</th><th>Ruben ask?</th></tr>
<tr><td>5.1</td><td>Campaign id on Ads change history</td><td><strong>Shipped + backfilled</strong></td><td>No (optional later: better parent fill on plain ad-group rows)</td></tr>
<tr><td>5.2</td><td>Campaign name / channel type on change history</td><td><strong>On main (#934)</strong> &mdash; smartSync + backfill</td><td>No further DDL</td></tr>
<tr><td>5.3</td><td>Website id on alert run logs</td><td>Column exists; <strong>never filled</strong></td><td>No &mdash; application writers</td></tr>
<tr><td>5.4</td><td>Daily GA4 store table <code>ga4_website_daily</code></td><td><strong>On main (#926)</strong> &mdash; pull + cache-first</td><td>No further DDL &mdash; keep filling via job</td></tr>
<tr><td>5.5</td><td>PMax asset-group daily <code>google_ads_asset_group_daily</code></td><td><strong>DDL done</strong> (empty). Snapshot + diff because change_event has no ASSET_GROUP</td><td>No further DDL &mdash; app daily pull + LAG() + retention</td></tr>
</tbody>
</table>
<p><strong>Not Ruben:</strong> putting website id onto secondary alert result rows; writing the alert-log website column; UI / deep-link work; nightly <code>ga4-website-daily-sync</code> / asset-group sync jobs; name/channel <em>fill</em> (sync + backfill).</p>

<hr />

<h2>6. Related</h2>
<p><ac:link><ri:page ri:content-title="A/B Testing Tool — Auto-Generated Tests from Analyst Changes" /><ac:link-body>A/B Testing Tool — Auto-Generated Tests from Analyst Changes</ac:link-body></ac:link>
&mdash; same seasonal engine; synthesis only deep-links into Configuration. Auto-create policy discussions live there.</p>

<h2>7. Change log</h2>
<table>
<tbody>
<tr><th>Date</th><th>What</th></tr>
<tr><td>2026-08-29&rarr;31</td><td>Discovery &mdash; see ARCHIVE children</td></tr>
<tr><td>2026-09-01</td><td>Local UI; period tool replaces dose board; campaign id; A/B timeseries table</td></tr>
<tr><td>2026-09-02</td><td>Alert log website column DDL</td></tr>
<tr><td>2026-09-02/03</td><td>argos-db verify; campaign id backfill</td></tr>
<tr><td>2026-09-03</td><td>3-step UX; A/B deep link; Andrew/Ruben sections; Ruben asks for name/channel + daily GA4; docs reorg (current vs ARCHIVE)</td></tr>
<tr><td>2026-09-03 (later)</td><td>Alert &harr; Slack reply &harr; material Ads edit join (UAT + client channels; never #test-channel); StatBid vs client editor labels; secondary alerts included when Slack-linked; log match opened to 6 secondaries; Confluence docs refreshed</td></tr>
<tr><td>2026-09-04</td><td>Local Argos = argos-db proxy + Secret Manager (leftover <code>.env</code> kept Fulcrum). Verified: <code>ga4_website_daily</code> exists; <code>campaign_name</code>/<code>channel_type</code> still missing <em>at morning check</em>. PR #925 live period spine (DB roster + recap YoY, no laptop JSON). PR #926 ga4 daily pull + cache-first period reads (Cloud Run job <code>ga4-website-daily-sync</code>, script, Dev Tools POST). Time Series Module Confluence &sect;12 forecast quality shipped earlier same week.</td></tr>
<tr><td>2026-09-04 (later)</td><td>argos-db: <code>campaign_name</code> / <code>channel_type</code> DDL confirmed present (rows still empty). App: smartSync insert + optional backfill + synthesis film display on branch <code>feat/change-history-campaign-name-channel</code> (PR #934). No further Ruben ask for these columns.</td></tr>
<tr><td>2026-09-04 (evening)</td><td>Live-spine Ads YoY: Sunday-aligned LY (<code>-364</code> days) + paired-week totals. Exclude Bulk Actions / Recommendations Auto-Apply from busy weeks, film, alert&harr;edit join, and change-count flags (shared filter for future auto-TS).</td></tr>
<tr><td>2026-09-04 (night)</td><td>Ads YoY fix verified; asset-group daily DDL; Auto TS candidates scaffold started.</td></tr>
<tr><td>2026-09-05</td><td><code>#934</code> on main. Auto TS candidates + <strong>edited vs left alone</strong> campaign contrast (live Ads GAQL, usable gates, plain-language UI). Soft-account lesson: seasonal TS often fails; busy &ne; cause; next causal step = pre-planned geo/product holdout. Action cards (FIX/IMPROVE/TEST/WATCH) still planned &mdash; not built.</td></tr>
<tr><td>2026-09-07</td><td><code>feat/synthesis-expand-ga4-other</code>: every GA4 channel listed (no opaque Other); source/medium drill; Do/Watch + plain split guidance (Ready only when #1 hole is Paid Search / Shopping / PMax); slim UI (one Compare, top-N tables, alerts under More detail). Walks: Sunmed (Shopify recurring), OR (google/organic), HockeyMonkey (Direct+Paid Search), 123Inkjets (Emarsys), Royal (channel reclass), Grovemade (growth).</td></tr>
</tbody>
</table>
<p><em>Publish:</em> <code>node apps/server/scripts/build_and_publish_synthesis_confluence.mjs</code></p>
`;

// ── Ops ───────────────────────────────────────────────────────────────
const localToolHtml = `<blockquote>
<p><strong>What this page is:</strong> Walkthrough of the live experiment screen.<br />
<strong>Who it is for:</strong> Ops managers and anyone who can pick a client website &mdash; you do <strong>not</strong> need to be an engineer, statistician, or alert specialist.<br />
<strong>Owner:</strong> Efthymios Kasvikis<br />
<strong>Path:</strong> Argos &rarr; Dev Tools &rarr; Revenue Synthesis<br />
<strong>Updated:</strong> 2026-09-07</p>
</blockquote>

<ac:structured-macro ac:name="tip" ac:schema-version="1"><ac:rich-text-body>
<p><strong>30-second picture.</strong> Pick one website. See store vs last year and which channels moved (click for source / medium). See whether Ads belongs. Run <strong>one</strong> Compare on the busiest edit week. Read Do / Watch / whether a split helps. Everything else is under More detail.</p>
</ac:rich-text-body></ac:structured-macro>

<h2>1. Before you start</h2>
<ol>
<li>Open <strong>Dev Tools &rarr; Revenue Synthesis</strong>.</li>
<li>Prefer sites with many Ads weeks in the list.</li>
<li>Click the site, then <strong>Refresh</strong> if numbers look stale.</li>
<li>Read top to bottom. Do not open alerts first.</li>
</ol>

<h2>2. Step 1 &mdash; Store vs last year + channels</h2>
<p><strong>Headline:</strong> GA4 store % and $ vs same Sunday weeks last year, next to Ads reporting CV and COS.</p>
<p><strong>Channels:</strong> Went down / went up (top rows first; Show more if needed). Click a channel for <strong>source / medium</strong> (top 5; Show more). That unlocks the real hole (e.g. <code>shopify / recurring_order</code>, <code>google / organic</code>, <code>emarsys_P / email</code>).</p>
<p><strong>Shares over 100%:</strong> often channel reclassification (e.g. Direct vs Organic), not a literal multi-million single-channel death. Trust the net store $.</p>

<h2>3. Step 2 &mdash; Does Google Ads belong?</h2>
<p>One verdict line from the weekly match. Low match &rarr; prefer channels. Do not cut Ads to fix a store gap Ads does not track.</p>

<h2>4. Step 3 &mdash; One busy edit week</h2>
<p>We show the week with the most material budget / status / tROAS / CPC edits (bulk/auto-apply excluded).</p>
<ul>
<li><strong>Compare</strong> &mdash; Did edited campaigns do worse than left-alone? (Ads $ only.) Required to unlock next steps when busy weeks exist.</li>
<li><strong>Seasonal check</strong> &mdash; Optional link into A/B Testing Configuration.</li>
<li>Other busy weeks stay under <em>optional</em>.</li>
</ul>

<h2>5. Step 4 &mdash; What to do next</h2>
<p><strong>Do / Watch</strong> &mdash; short ops lines from the channel drill (and offsets).</p>
<p><strong>Split:</strong></p>
<ul>
<li><strong>Ready</strong> &mdash; store down and #1 soft channel is Paid Search, Paid Shopping, or Cross-network / PMax. Suggested setup collapsed under Suggested setup.</li>
<li><strong>Ops first</strong> &mdash; biggest hole is organic / Direct / Email / Shopify / etc. Fix that first; come back to a split if a paid channel becomes #1.</li>
</ul>
<p><strong>Remember:</strong> Compare &ne; split &ne; seasonal check. Each answers a different question.</p>

<h2>6. More detail (collapsed)</h2>
<table>
<tbody>
<tr><th>Section</th><th>Use it for</th></tr>
<tr><td>Ads efficiency</td><td>Reporting CV levers &mdash; trust the $ column</td></tr>
<tr><td>Edit weeks &amp; film</td><td>Full busy-week table and individual edit lines</td></tr>
<tr><td>Performance alerts</td><td>Slack-linked fires / replies / edits after &mdash; corroboration only</td></tr>
<tr><td>Data notes</td><td>Coverage caveats</td></tr>
</tbody>
</table>

<h2>7. Site walks that shaped the UI (Sep 2026)</h2>
<ul>
<li><strong>Sunmed</strong> &mdash; store down, Ads up; Organic Shopping &rarr; <code>shopify / recurring_order</code>; no Ads split.</li>
<li><strong>Outdoor Research</strong> &mdash; Organic Search &rarr; <code>google / organic</code> (SEO); paid channels offset.</li>
<li><strong>HockeyMonkey</strong> &mdash; Direct #1, Paid Search nearly tied; Cross-network offset.</li>
<li><strong>123Inkjets</strong> &mdash; Emarsys email #1; Cross-network + Search also soft (both store and Ads soft).</li>
<li><strong>Royal Swimming Pools</strong> &mdash; Direct share &gt;&gt; 100% with Organic/PMax up = reclassification; drill carefully.</li>
<li><strong>Grovemade</strong> &mdash; store <em>up</em>; protect winners; growth-path copy (not &ldquo;holes&rdquo;).</li>
<li><strong>My Binding / Dungarees</strong> &mdash; earlier walks; geo power often too long for a practical Ready split.</li>
</ul>

<h2>8. How to refresh (builders)</h2>
<pre>pnpm dev
# Dev Tools &rarr; Revenue Synthesis &rarr; pick website &rarr; Refresh
</pre>
<p>Period GA4 uses <code>ga4_website_daily</code> when coverage is strong; otherwise live GA4. Edited-vs-left-alone calls live Google Ads.</p>

<h2>9. Deprecated as product</h2>
<p>Dose-board FIX/IMPROVE landing; showing three full Compare panels at once; opaque &ldquo;Other channels&rdquo;; &ldquo;No A/B / must not test&rdquo; bans; repeating &ldquo;not proof of cause&rdquo; on every line; basketball metaphors; stats jargon in the main UI.</p>
`;

// ── Alerts (current only) ─────────────────────────────────────────────
const alertsHtml = `<blockquote>
<p><strong>What this page is:</strong> How performance alerts show up inside Revenue Synthesis <em>today</em> &mdash; under More detail, not as the main revenue story.<br />
<strong>Who it is for:</strong> Ops and PMs who see alert names in Slack but do not need to read alert code.<br />
<strong>Owner (application):</strong> Efthymios Kasvikis<br />
<strong>DDL notes:</strong> ${RUBEN} (some columns exist; filling them is application work)<br />
<strong>History:</strong> Aug inventory &rarr; child <em>RDS ARCHIVE &mdash; Alert inventory</em><br />
<strong>Updated:</strong> 2026-09-04</p>
</blockquote>

<ac:structured-macro ac:name="warning" ac:schema-version="1"><ac:rich-text-body>
<p><strong>Please remember:</strong> An alert firing next to a store drop does <strong>not</strong> prove the alert (or the Ads edit after it) caused store revenue to move. We use alerts as <em>corroboration</em> &mdash; &ldquo;did we notice, did someone reply, did someone change budget/status/target ROAS soon after?&rdquo;</p>
</ac:rich-text-body></ac:structured-macro>

<h2>1. What you see on the screen</h2>
<p>Under <strong>More detail &rarr; Performance alerts</strong>, for the selected website and period, the tool lists Slack-linked fires and, for each one:</p>
<ul>
<li>Date and alert name (Elevated Spend, CVR Drop, CPC Spike, PMax, &hellip;)</li>
<li>Which Slack place it came from: <strong>#_alerts_uat</strong> (internal) or a <strong>client channel</strong></li>
<li>Whether an analyst replied (and a short snippet), classified roughly as acted / monitoring / false positive / mute / unclear / no reply</li>
<li>Whether <strong>material</strong> Ads edits happened in the next 7 days (budget, status, target ROAS / bidding &mdash; not keyword CREATE spam; not Bulk Actions / Recommendations Auto-Apply)</li>
<li>Who made a sample edit: <strong>StatBid</strong> (our email) or <strong>client</strong> (their Google Ads user email)</li>
</ul>
<p>Data notes at the bottom summarize counts (how many UAT vs client, how many with replies, how many with material edits).</p>

<h2>2. Which Slack places we use</h2>
<table>
<tbody>
<tr><th>Channel</th><th>In synthesis?</th><th>Why</th></tr>
<tr><td><strong>Client channels</strong></td><td><strong>Yes</strong></td><td>Best place for real replies and ops context</td></tr>
<tr><td><strong>#_alerts_uat</strong></td><td><strong>Yes</strong></td><td>Many core alerts land here; replies are rare, but timing + later Ads edits still help</td></tr>
<tr><td><strong>#test-channel</strong></td><td><strong>Never</strong></td><td>Experiments only &mdash; skipped on purpose</td></tr>
</tbody>
</table>
<p><strong>Tip:</strong> The label on screen follows whatever Slack channel was saved on the mute when the alert posted. Example: a CVR &ldquo;monitor digest&rdquo; can appear as UAT even though many CVR alerts go to the client channel. That is the mute record, not a synthesis invention.</p>

<h2>3. Core vs secondary vs hygiene</h2>
<table>
<tbody>
<tr><th>Bucket</th><th>Examples</th><th>Role for revenue story</th><th>In the tool today</th></tr>
<tr><td><strong>Core (efficiency triangle + trust + PMax)</strong></td><td>Elevated Spend, CVR Drop, CPC Spike, CPC Data Quality, Inefficient PMax, PMax Platform Shift</td><td>First place to look when efficiency may explain a drop</td><td>Slack join live; many logs already carry website on each result row</td></tr>
<tr><td><strong>Secondary</strong></td><td>Zero impressions, Budget constrained, Brand terms on non-brand, Brand search underperforming, High spend risk non-brand, High budget ratio</td><td>Often provoke real Ads fixes (budgets, negatives, &hellip;) that can affect revenue &mdash; not a second efficiency triangle</td><td>Included when Slack-linked; log dollar match still thin until each result row includes the website id (no new database table &mdash; handlers already know the website)</td></tr>
<tr><td><strong>Hygiene</strong></td><td>Policy, disapprovals, labeling issues, &hellip;</td><td>Ops hygiene, rarely the year revenue driver</td><td>Mute / Slack only if linked &mdash; not a driver claim</td></tr>
</tbody>
</table>

<h2>4. How the join works</h2>
<ol>
<li>Find alert records for this website that point at a real Slack message (not #test-channel).</li>
<li>Read the Slack thread for human replies (bots skipped).</li>
<li>Look at Google Ads change history for the next 7 days for <em>material</em> edits only.</li>
<li>Prefer edits that overlap the same campaign when we can tell; still show other material edits as timing corroboration.</li>
<li>Separately, try to match alert <em>run logs</em> for core + secondary rules when the log JSON names this website. If the website is missing on those rows, that log match will look empty even though Slack join works.</li>
</ol>

<h2>5. What we are waiting on (and what we are not)</h2>
<table>
<tbody>
<tr><th>Need</th><th>Wait on Ruben?</th><th>What actually has to happen</th></tr>
<tr><td>Website id inside secondary alert result rows</td><td><strong>No</strong></td><td>Application: copy the website already known on the account into the logged results (same pattern as core alerts)</td></tr>
<tr><td>Website id column on alert run logs filled</td><td><strong>No</strong> (column already exists)</td><td>Application logger / writers. One portfolio run covers many sites, so result-row website is still the main join</td></tr>
<tr><td>Campaign name / channel type on change history</td><td><strong>Yes</strong> (ALTER re-sent; still missing on argos-db)</td><td>Nicer labels later; join already works with campaign id + description</td></tr>
<tr><td>Daily GA4 table fill</td><td><strong>No</strong> (table exists)</td><td>Application: pull job/script + cache-first period reads (#926)</td></tr>
</tbody>
</table>

<h2>6. Still open / ops notes</h2>
<ul>
<li>Do not trust the logged &ldquo;channel mode&rdquo; field alone for live vs UAT &mdash; follow the mute&rsquo;s Slack channel id.</li>
<li>Huge Ads efficiency percent shares in More detail are a math quirk when net Ads change is tiny &mdash; trust dollars.</li>
<li>Sample edits on Grovemade / Simply Seattle walks were mostly StatBid analysts; &ldquo;0 client&rdquo; in the footnote means none in the <em>shown samples</em>, not a filter that hides clients.</li>
</ul>
`;

// ── Data joins (current only) ─────────────────────────────────────────
const dataJoinsHtml = `<blockquote>
<p><strong>What this page is:</strong> How the tool glues store, Ads, changes, and alerts together, plus what exists in the database today.<br />
<strong>Owner (product):</strong> Efthymios Kasvikis<br />
<strong>DDL / sync:</strong> ${RUBEN}<br />
<strong>Golden rule:</strong> Always think in <strong>one website</strong> (the site id). Never trust a display name alone.<br />
<strong>Updated:</strong> 2026-09-04 (night)</p>
</blockquote>

<ac:structured-macro ac:name="tip" ac:schema-version="1"><ac:rich-text-body>
<p><strong>Picture a filing cabinet.</strong> Every client website has a number. Store revenue, Google Ads account links, weekly Ads recap, change history, team Slack channel, and alert mutes all hang off that same number. If a piece of data does not carry that number (or a clear way to get to it), the tool cannot honestly attach it to the site you picked.</p>
</ac:rich-text-body></ac:structured-macro>

<h2>1. What the live tool uses today</h2>
<table>
<tbody>
<tr><th>Question on screen</th><th>Where the answer comes from</th><th>Note</th></tr>
<tr><td>Website picker</td><td>Live <code>argosPool</code> (websites with GA4 + coverage flags)</td><td>No laptop eligibility JSON</td></tr>
<tr><td>Store up/down + channels</td><td><code>ga4_website_daily</code> cache when day coverage is strong; else live GA4</td><td>Table exists; fill via pull job/script (#926). Live GA4 still covers gaps</td></tr>
<tr><td>Ads reporting / match %</td><td><code>sem_weekly_recap_snapshots</code> (+ YoY via <code>&minus;364</code> Sunday LY)</td><td>Coverage differs by site; need enough weeks with both TY and LY</td></tr>
<tr><td>Busy edit weeks / film</td><td>Google Ads change history for that website</td><td>Campaign id shipped; name/channel fill in PR #934. Bulk Actions / Recommendations Auto-Apply excluded</td></tr>
<tr><td>PMax asset-group pauses (future)</td><td><code>google_ads_asset_group_daily</code> snapshot + day diff</td><td>DDL done; no change_event ASSET_GROUP &mdash; app pull not shipped yet</td></tr>
<tr><td>Seasonal check</td><td>Hand-off into A/B Testing</td><td>Results live in the A/B tool; synthesis only opens Configuration</td></tr>
<tr><td>Alerts + replies + edits</td><td>Alert mutes &rarr; Slack threads &rarr; change history window</td><td>Skips #test-channel. See Alerts child</td></tr>
</tbody>
</table>

<h2>2. The website spine (simplified)</h2>
<pre>One website number
  → client company
  → Google Ads / Bing / &hellip; accounts linked to that site
  → who owns Slack (team table)
  → COS targets and budgets
  → weekly Ads recap rows
  → Ads change history rows
  → alert mutes named like site_&lt;id&gt;_&hellip;
  → alert run logs (website column exists but is empty; result rows may name the site)
</pre>

<h2>3. Fragile spots (read before trusting a weird number)</h2>
<ul>
<li><strong>Shared Ads accounts</strong> (example: Weaver Livestock) &mdash; one Ads account can touch more than one site. Do not assume &ldquo;Ads account = this website&rdquo; alone.</li>
<li><strong>Change history noise</strong> &mdash; bulk keyword / asset creates flood the log; synthesis prefers budget / status / target ROAS style updates for alert corroboration.</li>
<li><strong>Portfolio screens</strong> that return names without ids are not our spine.</li>
<li><strong>Empty time entry / Windsor-only daily cache</strong> &mdash; not used as the revenue spine.</li>
</ul>

<h2>4. Schema status (argos-db, 2026-09-04 night)</h2>
<table>
<tbody>
<tr><th>Item</th><th>Status</th></tr>
<tr><td>Campaign id on change history</td><td><strong>Done</strong> (backfilled). Some plain ad-group rows still hard to parent</td></tr>
<tr><td>Campaign name / channel type</td><td><strong>DDL present</strong>. App fill on <code>#934</code> (not on main yet)</td></tr>
<tr><td>Ads CV YoY (live spine)</td><td><strong>Fixed</strong> &mdash; <code>&minus;364</code> Sunday LY + paired weeks (verified OR / Grovemade)</td></tr>
<tr><td>Website column on alert run logs</td><td><strong>Column exists / never filled</strong> &mdash; application writers, not Ruben</td></tr>
<tr><td>Website on secondary alert result rows</td><td><strong>Not consistently written</strong> &mdash; application</td></tr>
<tr><td>Daily GA4 store table <code>ga4_website_daily</code></td><td><strong>On main (#926)</strong> &mdash; fill via job</td></tr>
<tr><td>PMax asset-group daily</td><td><strong>DDL done</strong>; app pull + LAG() diff pending</td></tr>
<tr><td>A/B timeseries results table</td><td><strong>Shipped</strong> for the A/B tool; synthesis only deep-links</td></tr>
</tbody>
</table>

<h2>5. What team experiment does <em>not</em> need to wait for</h2>
<ul>
<li>Full historical name/channel backfill (new sync rows fill going forward; optional script for older rows)</li>
<li>Full GA4 backfill for every site (live GA4 still covers thin cache)</li>
<li>Secondary result-row website writers (Slack join already works without them)</li>
<li>Asset-group daily pull (PMax pause visibility) &mdash; important for PMax-heavy sites, not required for the 3-step store screen</li>
</ul>
<p>Those improve clarity and dollar join quality later. The 3-step screen + alert corroboration is already usable in Dev Tools. Next merges: <code>#934</code> (name/channel + bulk exclude), then auto-TS candidates, then asset-group sync.</p>
`;

const children = [
  { slug: 'local-tool', title: 'RDS — Local Dev Tools tool (ops)', html: localToolHtml },
  { slug: 'alerts', title: 'RDS — Alerts wired for synthesis', html: alertsHtml },
  { slug: 'data-joins', title: 'RDS — Data joins & weapons (website_id)', html: dataJoinsHtml },
  {
    slug: 'archive-alerts',
    title: 'RDS ARCHIVE — Alert inventory (Aug 2026)',
    html: ARCHIVE_NOTE + joinSections(['24', '25']),
  },
  {
    slug: 'archive-weapons',
    title: 'RDS ARCHIVE — Weapons & layer deep-dives (Aug 2026)',
    html: ARCHIVE_NOTE + joinSections(['4', '5', '5c', '7', '9']),
  },
  {
    slug: 'archive-dungarees',
    title: 'RDS ARCHIVE — Dungarees pilot',
    html: ARCHIVE_NOTE + joinSections(['6', '11']),
  },
  {
    slug: 'archive-panel',
    title: 'RDS ARCHIVE — Multi-client panel & Steps 1–5',
    html: ARCHIVE_NOTE + joinSections(['12', '13', '14', '16', '17', '18', '19', '20', '21']),
  },
  {
    slug: 'archive-sem-playground',
    title: 'RDS ARCHIVE — SEM inventory, Playground, GAQL',
    html: ARCHIVE_NOTE + joinSections(['5b', '15', '22', '23']),
  },
].filter((c) => {
  // Never publish ARCHIVE stubs when section bodies are missing.
  if (!c.slug.startsWith('archive-')) return true;
  if (c.html.length < 800) {
    console.warn('skip publish of thin archive page:', c.slug, c.html.length);
    return false;
  }
  return true;
});

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'hub.html'), hubHtml);
fs.writeFileSync(path.join(serverRoot, 'ab_test_run_results', 'revenue_driver_synthesis_confluence.html'), hubHtml);
for (const c of children) {
  fs.writeFileSync(path.join(outDir, `${c.slug}.html`), c.html);
  console.log('wrote', c.slug, c.html.length);
}
console.log('wrote hub', hubHtml.length);

if (process.env.DRY_RUN === '1') {
  console.log('DRY_RUN=1 — skip Confluence API');
  process.exit(0);
}

function loadConfluenceEnv() {
  for (const name of ['.env', '.env.bak', '.env.disabled']) {
    const p = path.join(serverRoot, name);
    if (!fs.existsSync(p)) continue;
    const env = {};
    for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('#') || !t.includes('=')) continue;
      const i = t.indexOf('=');
      let v = t.slice(i + 1).trim();
      if ((v.startsWith("'") && v.endsWith("'")) || (v.startsWith('"') && v.endsWith('"'))) v = v.slice(1, -1);
      env[t.slice(0, i).trim()] = v;
    }
    if (env.CONFLUENCE_USER_EMAIL && env.CONFLUENCE_API_TOKEN) {
      console.log(`Confluence creds from ${name}`);
      return env;
    }
  }
  throw new Error('Missing CONFLUENCE_USER_EMAIL / CONFLUENCE_API_TOKEN');
}
const env = loadConfluenceEnv();

const AUTH = Buffer.from(`${env.CONFLUENCE_USER_EMAIL}:${env.CONFLUENCE_API_TOKEN}`).toString('base64');
const headers = {
  Authorization: `Basic ${AUTH}`,
  Accept: 'application/json',
  'Content-Type': 'application/json',
};
const BASE = 'https://statbid.atlassian.net/wiki/rest/api/content';
const SPACE = 'sb';
const HUB_TITLE = 'Revenue Driver Synthesis Tool — Discovery Log';

async function findByTitle(title) {
  const cql = `space=${SPACE} AND type=page AND title="${title.replace(/"/g, '\\"')}"`;
  const url = `https://statbid.atlassian.net/wiki/rest/api/content/search?cql=${encodeURIComponent(cql)}&limit=5`;
  const res = await fetch(url, { headers: { Authorization: headers.Authorization, Accept: 'application/json' } });
  const data = await res.json();
  return data.results?.[0] || null;
}

async function upsertPage({ title, html, parentId, message }) {
  const existing = await findByTitle(title);
  if (existing) {
    const getRes = await fetch(`${BASE}/${existing.id}?expand=version`, { headers });
    const page = await getRes.json();
    const putRes = await fetch(`${BASE}/${existing.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        id: existing.id,
        type: 'page',
        title,
        version: { number: page.version.number + 1, message: message || 'Update' },
        ancestors: parentId ? [{ id: parentId }] : undefined,
        body: { storage: { value: html, representation: 'storage' } },
      }),
    });
    const out = await putRes.json();
    if (!putRes.ok) {
      console.error(title, JSON.stringify(out, null, 2));
      throw new Error(`Failed update ${title}`);
    }
    console.log(`Updated ${title} v${out.version.number} → https://statbid.atlassian.net/wiki/spaces/sb/pages/${out.id}`);
    return out;
  }
  const postRes = await fetch(BASE, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      type: 'page',
      title,
      space: { key: SPACE },
      ancestors: [{ id: parentId }],
      body: { storage: { value: html, representation: 'storage' } },
    }),
  });
  const out = await postRes.json();
  if (!postRes.ok) {
    console.error(title, JSON.stringify(out, null, 2));
    throw new Error(`Failed create ${title}`);
  }
  console.log(`Created ${title} → https://statbid.atlassian.net/wiki/spaces/sb/pages/${out.id}`);
  return out;
}

const hub = await findByTitle(HUB_TITLE);
if (!hub) {
  console.error('Hub page not found:', HUB_TITLE);
  process.exit(1);
}
const hubId = hub.id;
await upsertPage({
  title: HUB_TITLE,
  html: hubHtml,
  parentId: undefined,
  message: '2026-09-03: Confluence wording cleanup; alert↔reply↔edit findings',
});

for (const c of children) {
  await upsertPage({
    title: c.title,
    html: c.html,
    parentId: hubId,
    message: '2026-09-03: Confluence wording cleanup; latest findings',
  });
}

console.log('Done. Hub:', `https://statbid.atlassian.net/wiki/spaces/sb/pages/${hubId}`);
