// apps/server/src/modules/dev-tools/revenue-synthesis/alertRules.ts

/** L3 performance triangle + COS trust + PMax — matches revenue_synthesis_alert_rules.mjs */
export const TRIANGLE_RULE_IDS = new Set([
  'daily_elevated_spend_v1',
  'daily_cvr_drop_v1',
  'daily_cpc_spike_v1',
  'weekly_cpc_data_quality_v1',
  'daily_pmax_v1',
  'pmax_platform_shift_v1',
]);

/** Secondary L3 — mute+Slack join OK; log magnitudes still thin (no site_id yet). */
export const SECONDARY_RULE_IDS = new Set([
  'alert_dropped_to_zero',
  'budget_constrained_campaign',
  'brand_terms_nonbrand',
  'brand_search_underperforming',
  'high_spend_risk_nonbrand',
  'high_budget_ratio',
]);

const LABELS: Record<string, string> = {
  daily_elevated_spend_v1: 'Elevated Spend',
  daily_cvr_drop_v1: 'CVR Drop',
  daily_cpc_spike_v1: 'CPC Spike',
  weekly_cpc_data_quality_v1: 'CPC Data Quality',
  daily_pmax_v1: 'Inefficient PMax',
  pmax_platform_shift_v1: 'PMax Platform Shift',
  alert_dropped_to_zero: 'Zero Impressions',
  budget_constrained_campaign: 'Budget Constrained',
  brand_terms_nonbrand: 'Brand Terms on NonBrand',
  brand_search_underperforming: 'Brand Search Underperforming',
  high_spend_risk_nonbrand: 'High Spend Risk NonBrand',
  high_budget_ratio: 'High Budget Ratio',
};

export function alertRuleLabel(ruleId: string): string {
  return LABELS[ruleId] || ruleId;
}
