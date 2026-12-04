// apps/server/src/modules/jobs/alerts/brand-search-underperforming/services/detection.ts
import { CampaignSearchData, CampaignDailyRow } from './google-ads';

const SPEND_THRESHOLD_ABS = 500;           // $500 minimum absolute spend
const SPEND_THRESHOLD_PCT = 0.05;          // 5% of total Search spend
const OPPORTUNITY_DEVIATION = 0.20;        // COS more than 20% below target
const OPPORTUNITY_IS_THRESHOLD = 0.80;     // suppress OPPORTUNITY if IS ≥ 80% (campaign already near capacity)
const UNDERPERFORMING_MIN_DEVIATION = 0.50; // COS must be ≥ 50% above target to flag UNDERPERFORMING
const MIN_SPEND_FOR_OPPORTUNITY = 500;     // $500 minimum spend before firing opportunity flag

// Dynamic click threshold: 1.645² × (CR × (1-CR)) / (CR/2)²
// Simplified: 10.8241 × (1-CR) / CR
// Gives the minimum clicks needed for a statistically reliable CR estimate (90% confidence,
// margin of error ≤ half the expected CR). Source: Shilo Jones click threshold doc.
export function computeClickThreshold(cr: number): number {
  if (cr <= 0) return Infinity;
  if (cr >= 1) return 1;
  return Math.ceil(10.8241 * (1 - cr) / cr);
}

// Q2 (Andrew): fuzzy match — any tier_name containing "brand" (case-insensitive),
// blacklist patterns like "nonbrand", "non-brand", "non brand".
const NON_BRAND_PATTERN = /non.?brand/i;
const BRAND_PATTERN = /brand/i;

export function isBrandCampaign(campaignName: string, labels: string[]): boolean {
  const combined = [campaignName, ...labels].join(' ');
  if (NON_BRAND_PATTERN.test(combined)) return false;
  return BRAND_PATTERN.test(combined);
}

// Finds the COS target for a campaign by exact lookup of its reporting_ labels in cosTargets.
// Brand-matching labels are checked first. Falls back to a site-wide fuzzy brand scan only when
// no campaign label matches — and only when there is exactly one brand tier in the site targets
// (unambiguous). Returns null when the target cannot be determined without averaging.
export function findCampaignTargetCos(
  campaignLabels: string[], // tier names actually on this campaign (reporting_ prefix already stripped)
  cosTargets: Map<string, number>,
): { targetCos: number | null; tierLabel: string | null } {
  if (cosTargets.size === 0) return { targetCos: null, tierLabel: null };

  // Primary: exact lookup of the campaign's own labels. Brand-matching labels are tried first
  // so a campaign carrying both a brand and a non-brand label gets the brand-specific target.
  const ordered = [
    ...campaignLabels.filter(l => !NON_BRAND_PATTERN.test(l) && BRAND_PATTERN.test(l)),
    ...campaignLabels.filter(l => NON_BRAND_PATTERN.test(l) || !BRAND_PATTERN.test(l)),
  ];

  for (const label of ordered) {
    const target = cosTargets.get(label);
    if (target !== undefined) return { targetCos: target, tierLabel: label };
  }

  // Fallback: site-wide fuzzy brand scan, used when the campaign's reporting_ labels are not
  // present in reporting_targets. Only fires when there is exactly one brand tier — if the site
  // has multiple brand tiers and the campaign didn't match any, we cannot determine which applies
  // without guessing or averaging (both produce incorrect associations).
  const brandEntries: { name: string; target: number }[] = [];
  for (const [tierName, target] of cosTargets.entries()) {
    if (NON_BRAND_PATTERN.test(tierName)) continue;
    if (BRAND_PATTERN.test(tierName)) brandEntries.push({ name: tierName, target });
  }

  if (brandEntries.length === 1) {
    return { targetCos: brandEntries[0]!.target, tierLabel: brandEntries[0]!.name };
  }

  return { targetCos: null, tierLabel: null };
}

export type FlagType = 'UNDERPERFORMING' | 'OPPORTUNITY';

export interface FlaggedCampaign {
  campaignId: string;
  campaignName: string;
  tierLabel: string | null; // matched tier name from reporting_targets (e.g. "Brand Adjacent")
  targetCos: number | null;
  actualCos: number | null;
  cosDeviation: number | null; // fraction: (actual - target) / target
  clicks: number;
  conversions: number;
  spend: number;
  conversionValue: number;
  flagTypes: FlagType[];
  impressionShare: number | null; // 30-day aggregate search IS, used for OPPORTUNITY gate
  sufficientData: boolean; // false if clicks < dynamic threshold
}

export interface DetectionResult {
  accountId: string;
  accountName: string;
  flaggedCampaigns: FlaggedCampaign[];
}

export function detectBrandSearch(
  accountId: string,
  accountName: string,
  campaigns: Map<string, CampaignSearchData>,
  cosTargets: Map<string, number>,
  totalAccountSpend: number,
): DetectionResult {
  const flaggedCampaigns: FlaggedCampaign[] = [];

  for (const data of campaigns.values()) {
    if (!isBrandCampaign(data.campaignName, data.labels)) continue;

    const spend = data.dailyRows.reduce((s, r) => s + r.cost, 0);
    const clicks = data.dailyRows.reduce((s, r) => s + r.clicks, 0);
    const conversions = data.dailyRows.reduce((s, r) => s + r.conversions, 0);
    const conversionValue = data.dailyRows.reduce((s, r) => s + r.conversionValue, 0);

    // Spend threshold: ≥ $500 OR ≥ 5% of total Search spend
    const meetsSpendThreshold =
      spend >= SPEND_THRESHOLD_ABS ||
      (totalAccountSpend > 0 && spend >= totalAccountSpend * SPEND_THRESHOLD_PCT);
    if (!meetsSpendThreshold) continue;

    const { targetCos, tierLabel } = findCampaignTargetCos(data.labels, cosTargets);
    const actualCos = conversionValue > 0 ? spend / conversionValue : null;
    const cosDeviation = actualCos !== null && targetCos !== null
      ? (actualCos - targetCos) / targetCos
      : null;

    // Dynamic click threshold
    const cr = clicks > 0 ? conversions / clicks : 0;
    const threshold = computeClickThreshold(cr);
    const sufficientData = clicks >= threshold;

    const flagTypes: FlagType[] = [];

    // COS deviation flags — only when data is sufficient
    if (sufficientData && cosDeviation !== null) {
      // UNDERPERFORMING: COS ≥ 50% above target (severe cases only — brand targets are small)
      if (cosDeviation > UNDERPERFORMING_MIN_DEVIATION) {
        flagTypes.push('UNDERPERFORMING');
      // OPPORTUNITY: COS ≥ 20% below target AND IS < 80% (room to grow exists)
      } else if (
        cosDeviation < -OPPORTUNITY_DEVIATION &&
        spend >= MIN_SPEND_FOR_OPPORTUNITY &&
        (data.impressionShare === null || data.impressionShare < OPPORTUNITY_IS_THRESHOLD)
      ) {
        flagTypes.push('OPPORTUNITY');
      }
    }

    if (flagTypes.length === 0) continue;

    flaggedCampaigns.push({
      campaignId: data.campaignId,
      campaignName: data.campaignName,
      tierLabel,
      targetCos,
      actualCos,
      cosDeviation,
      clicks,
      conversions,
      spend,
      conversionValue,
      flagTypes,
      impressionShare: data.impressionShare,
      sufficientData,
    });
  }

  // Sort: UNDERPERFORMING first, then by COS deviation descending
  flaggedCampaigns.sort((a, b) => {
    const aUnder = a.flagTypes.includes('UNDERPERFORMING');
    const bUnder = b.flagTypes.includes('UNDERPERFORMING');
    if (aUnder !== bUnder) return aUnder ? -1 : 1;
    if (b.cosDeviation !== null && a.cosDeviation !== null) return b.cosDeviation - a.cosDeviation;
    return b.spend - a.spend;
  });

  return { accountId, accountName, flaggedCampaigns };
}