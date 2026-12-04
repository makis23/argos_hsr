// apps/server/scripts/revenue_synthesis_alert_inventory.mjs
/**
 * Classify every alert handler for Revenue Driver Synthesis usefulness.
 * Output: synthesis_v01/multi_client/alert_synthesis_inventory.json
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { SYNTHESIS_ROOT } from './revenue_synthesis_layers.mjs';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const alertsRoot = path.join(__dir, '../src/modules/jobs/alerts');

const L3_CORE = new Set([
  'daily_elevated_spend_v1',
  'daily_cvr_drop_v1',
  'daily_cpc_spike_v1',
  'weekly_cpc_data_quality_v1',
  'daily_pmax_v1',
  'pmax_platform_shift_v1',
]);

const L3_SECONDARY = new Set([
  'brand_terms_nonbrand',
  'brand_search_underperforming',
  'budget_constrained_campaign',
  'high_spend_risk_nonbrand',
  'alert_dropped_to_zero',
  'high_budget_ratio',
]);

/** Folder → synthesis role (heuristic from handler names + project memory). */
const FOLDER_META = {
  'elevated-spend': { tier: 'L3_core', synthesisRole: 'MTD COS / $ at risk vs target', revenueLink: 'high' },
  'conversion-rate-drop': { tier: 'L3_core', synthesisRole: 'Efficiency triangle — CVR drop + click gate', revenueLink: 'high' },
  'cpc-spike': { tier: 'L3_core', synthesisRole: 'Efficiency triangle — CPC + COS gate', revenueLink: 'high' },
  'cpc-data-quality': { tier: 'L3_core', synthesisRole: 'COS trust gate before efficiency reads', revenueLink: 'medium' },
  'inefficient-pmax-spend': { tier: 'L3_core', synthesisRole: 'PMax efficiency — hangover / stop-loss', revenueLink: 'high' },
  'pmax-platform-shift': { tier: 'L3_core', synthesisRole: 'PMax mix shift + campaign COS verdict', revenueLink: 'high' },
  'brand-terms-nonbrand': { tier: 'L3_secondary', synthesisRole: 'Brand query waste on non-brand campaigns', revenueLink: 'medium' },
  'brand-search-underperforming': { tier: 'L3_secondary', synthesisRole: 'Brand search underperformance', revenueLink: 'medium' },
  'budget-constrained': { tier: 'L3_secondary', synthesisRole: 'Capacity — IS lost to budget', revenueLink: 'medium' },
  'high-spend-risk-nonbrand': { tier: 'L3_secondary', synthesisRole: 'Non-brand spend risk vs target', revenueLink: 'medium' },
  'impressions-dropped-to-zero': { tier: 'L3_secondary', synthesisRole: 'Volume collapse — label went to 0 imps', revenueLink: 'medium' },
  'high-budget-ratio': { tier: 'L3_secondary', synthesisRole: 'Budget pacing vs monthly cap', revenueLink: 'low' },
  'merchant-center-product-disapprovals': { tier: 'hygiene', synthesisRole: 'Feed disapprovals — Shopping visibility', revenueLink: 'low' },
  'high-percentage-limited-products': { tier: 'hygiene', synthesisRole: 'GMC limited products %', revenueLink: 'low' },
  'shopping-campaign-without-feed': { tier: 'hygiene', synthesisRole: 'Shopping config', revenueLink: 'low' },
  'gmc-account-warning': { tier: 'hygiene', synthesisRole: 'GMC account health', revenueLink: 'low' },
  'duplicate-reporting-label': { tier: 'hygiene', synthesisRole: 'Label hygiene', revenueLink: 'none' },
  'conflicting-negative-keywords-google': { tier: 'hygiene', synthesisRole: 'Neg conflict — delivery blocked', revenueLink: 'low' },
  'missing-negative-lists-google': { tier: 'hygiene', synthesisRole: 'Neg list missing', revenueLink: 'none' },
  'missing-negative-lists-microsoft': { tier: 'hygiene', synthesisRole: 'Neg list missing (Bing)', revenueLink: 'none' },
  'campaign-without-negative-list-google': { tier: 'hygiene', synthesisRole: 'Campaign neg list', revenueLink: 'none' },
  'campaign-without-negative-list-microsoft': { tier: 'hygiene', synthesisRole: 'Campaign neg list Bing', revenueLink: 'none' },
  'account-policy-warning': { tier: 'hygiene', synthesisRole: 'Account suspended / policy', revenueLink: 'low' },
  'active-ads-policy-disapprovals': { tier: 'hygiene', synthesisRole: 'Ad disapprovals', revenueLink: 'low' },
  'advertiser-verification-incomplete': { tier: 'hygiene', synthesisRole: 'Ads verification', revenueLink: 'none' },
  'billing-payment-google': { tier: 'hygiene', synthesisRole: 'Billing hold Google', revenueLink: 'none' },
  'billing-payment-microsoft': { tier: 'hygiene', synthesisRole: 'Billing hold Bing', revenueLink: 'none' },
  'client-http-response': { tier: 'hygiene', synthesisRole: 'Site uptime', revenueLink: 'none' },
  'missing-required-campaign-types': { tier: 'hygiene', synthesisRole: 'Campaign type coverage', revenueLink: 'low' },
  'attribution-model-mismatch-google': { tier: 'hygiene', synthesisRole: 'Attribution config', revenueLink: 'none' },
  template: { tier: 'demo', synthesisRole: 'Demo cron only', revenueLink: 'none' },
};

function scanHandler(folder) {
  const handlerPath = path.join(alertsRoot, folder, 'handler.ts');
  if (!fs.existsSync(handlerPath)) return null;
  const src = fs.readFileSync(handlerPath, 'utf8');
  const ruleMatch = src.match(/ALERT_RULE_ID\s*=\s*['"]([^'"]+)['"]/);
  const ruleId = ruleMatch?.[1] ?? folder;
  const hasResultsArray = /results\.push\(|results:\s*\[|const results/.test(src) && /summary.*results|results.*summary/.test(src.replace(/\s/g, '').slice(0, 8000) + src.replace(/\s/g, '').slice(-4000));
  const hasSiteIdInSummary = /site_id.*results|results.*site_id|SynthesisAlertResultRow/.test(src);
  const meta = FOLDER_META[folder] ?? { tier: 'hygiene', synthesisRole: 'Unclassified', revenueLink: 'unknown' };
  let tier = meta.tier;
  if (L3_CORE.has(ruleId)) tier = 'L3_core';
  else if (L3_SECONDARY.has(ruleId)) tier = 'L3_secondary';

  let nextAction = 'mute_only_timeline';
  if (tier === 'L3_core') nextAction = hasSiteIdInSummary ? 'use_results[]_now' : 'enrich_results[]';
  else if (tier === 'L3_secondary') {
    nextAction = hasSiteIdInSummary ? 'wire_slack_layer_v2' : hasResultsArray ? 'add_site_id_to_results' : 'mute_join_only';
  }

  return {
    folder,
    alert_rule_id: ruleId,
    tier,
    synthesis_role: meta.synthesisRole,
    revenue_link: meta.revenueLink,
    summary_has_results_array: hasResultsArray,
    summary_has_site_id: hasSiteIdInSummary,
    in_slack_alerts_triangle: L3_CORE.has(ruleId),
    recommended_next_action: nextAction,
  };
}

const folders = fs.readdirSync(alertsRoot).filter((f) => {
  return fs.statSync(path.join(alertsRoot, f)).isDirectory();
});

const rows = folders.map(scanHandler).filter(Boolean);
rows.sort((a, b) => {
  const order = { L3_core: 0, L3_secondary: 1, hygiene: 2, demo: 3 };
  return (order[a.tier] ?? 9) - (order[b.tier] ?? 9) || a.folder.localeCompare(b.folder);
});

fs.mkdirSync(SYNTHESIS_ROOT, { recursive: true });
const outPath = path.join(SYNTHESIS_ROOT, 'alert_synthesis_inventory.json');
const report = {
  generated_at: new Date().toISOString(),
  purpose: 'Which alerts matter for Revenue Driver Synthesis L3 — and what to wire next',
  counts: {
    L3_core: rows.filter((r) => r.tier === 'L3_core').length,
    L3_secondary: rows.filter((r) => r.tier === 'L3_secondary').length,
    hygiene: rows.filter((r) => r.tier === 'hygiene').length,
  },
  l3_secondary_candidates: rows.filter((r) => r.tier === 'L3_secondary'),
  hygiene_mute_only: rows.filter((r) => r.tier === 'hygiene'),
  all: rows,
};
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log('Wrote', outPath);
console.log('L3 core:', report.counts.L3_core, '| secondary:', report.counts.L3_secondary, '| hygiene:', report.counts.hygiene);
