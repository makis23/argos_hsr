/**
 * apps/server/ab_test_runner.mjs
 *
 * Runs monitoring for one product test and one geo test, then fetches
 * all available report endpoints and saves everything to ./ab_test_run_results/.
 *
 * Usage:  node apps/server/ab_test_runner.mjs
 * Requires the dev server to be running on port 5000.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const BASE_URL = 'http://localhost:5000/api/dev-tools/ab-testing';
const OUT_DIR  = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ab_test_run_results');

// ── helpers ───────────────────────────────────────────────────────────────────

function ts() {
  return new Date().toISOString().replace('T', ' ').replace(/\..+/, '');
}

function log(msg) {
  console.log(`[${ts()}] ${msg}`);
}

async function apiFetch(urlPath, opts = {}) {
  const url = `${BASE_URL}${urlPath}`;
  const res  = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { _rawText: text }; }
  return { status: res.status, ok: res.ok, json };
}

function save(subdir, filename, data) {
  const dir = path.join(OUT_DIR, subdir);
  fs.mkdirSync(dir, { recursive: true });
  const fp = path.join(dir, filename);
  fs.writeFileSync(fp, JSON.stringify(data, null, 2), 'utf8');
  log(`  saved → ${path.relative(process.cwd(), fp)}`);
}

// ── main ──────────────────────────────────────────────────────────────────────

async function runTest(test) {
  const label = `${test.testType}_${test.id}_${(test.name || 'unnamed').replace(/\s+/g, '_').toLowerCase()}`;
  log(`\n── ${label} ──`);

  // 1. run-monitoring
  log('  POST run-monitoring …');
  const monRes = await apiFetch(`/tests/${test.id}/run-monitoring`, { method: 'POST' });
  save(label, '1_run_monitoring.json', { request: { testId: test.id }, response: monRes });
  if (!monRes.ok) {
    log(`  ⚠  run-monitoring returned ${monRes.status} — continuing to fetch report anyway`);
  }

  // 2. report
  log('  GET report …');
  const reportRes = await apiFetch(`/tests/${test.id}/report`);
  save(label, '2_report.json', { request: { testId: test.id }, response: reportRes });

  // 3. split
  log('  GET split …');
  const splitRes = await apiFetch(`/tests/${test.id}/split`);
  save(label, '3_split.json', { request: { testId: test.id }, response: splitRes });

  // 4. yoy
  log('  GET yoy …');
  const yoyRes = await apiFetch(`/tests/${test.id}/yoy`);
  save(label, '4_yoy.json', { request: { testId: test.id }, response: yoyRes });

  return { label, monOk: monRes.ok, reportOk: reportRes.ok };
}

async function main() {
  log('=== AB Test Runner ===');
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // 0. list all tests
  log('\nFetching test list …');
  const listRes = await apiFetch('/tests');
  save('_meta', 'tests_list.json', listRes);

  if (!listRes.ok || !Array.isArray(listRes.json?.data)) {
    console.error('Could not fetch test list. Is the server running on port 5000?');
    console.error('Response:', JSON.stringify(listRes, null, 2));
    process.exit(1);
  }

  const tests = listRes.json.data;
  log(`Found ${tests.length} test(s) total`);
  tests.forEach(t => log(`  id=${t.id}  type=${t.testType}  status=${t.status}  name=${t.name}`));

  // pick first product and first geo test
  const productTest = tests.find(t => t.testType === 'product');
  const geoTest     = tests.find(t => t.testType === 'geo');

  if (!productTest && !geoTest) {
    console.error('No product or geo tests found in the database.');
    process.exit(1);
  }

  const results = [];
  if (productTest) {
    log(`\nSelected product test: id=${productTest.id} "${productTest.name}"`);
    results.push(await runTest(productTest));
  } else {
    log('\n⚠  No product test found — skipping');
  }

  if (geoTest) {
    log(`\nSelected geo test: id=${geoTest.id} "${geoTest.name}"`);
    results.push(await runTest(geoTest));
  } else {
    log('\n⚠  No geo test found — skipping');
  }

  // summary
  log('\n=== Summary ===');
  results.forEach(r => {
    const mon    = r.monOk    ? '✓' : '✗';
    const report = r.reportOk ? '✓' : '✗';
    log(`  ${r.label}   monitoring=${mon}  report=${report}`);
  });
  log(`\nAll files saved to: ${OUT_DIR}`);
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
