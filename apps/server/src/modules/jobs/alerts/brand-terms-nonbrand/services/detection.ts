// apps/server/src/modules/jobs/alerts/brand-terms-nonbrand/services/detection.ts
import type { BrandTermHit, BrandTermsDetectionResult } from '@argos/types';

export interface SearchTermRow {
  campaignId: string;
  campaignName: string;
  adGroupName: string;
  searchTerm: string;
  status: string;
  cost: number;
  clicks: number;
  impressions: number;
  conversions: number;
  convValue: number;
}

export function isBrandCampaign(name: string, labelNames: string[]): boolean {
  const combined = [name, ...labelNames].join(' ');
  return /brand/i.test(combined) && !/non.?brand/i.test(combined);
}

// Campaigns explicitly marked "Brand-Included" (in the name OR a label) are intentionally left
// open to branded terms — typically mostly-nonbrand Shopping/PMax campaigns. They are excluded
// from this alert entirely: neither scanned for hits nor used as a brand-term source. This marker
// takes precedence over both "brand" and "non-brand" in the name (checked first by the caller),
// so it works even on a campaign already named "Non-Brand …".
export function isBrandIncludedCampaign(name: string, labelNames: string[]): boolean {
  const combined = [name, ...labelNames].join(' ');
  return /brand[\s_-]*included/i.test(combined);
}

// Derive a single distinctive brand token from the account's descriptive name.
// Heuristic: longest alphanumeric token (>= 4 chars) after splitting camelCase / punctuation
// and stripping a trailing TLD. Used to keep only Brand-campaign keywords that actually
// reference the client's own brand — dropping competitor names and generic descriptors that
// brand campaigns often also bid on. Returns '' when nothing distinctive is found (gate off).
//
// When the collapsed name has BOTH digits and letters (e.g. "123Inkjets.com" → "123inkjets"),
// prefer that full token over a generic word like "inkjets". Otherwise "for ink jets" passes
// the gate via forinkjets.includes("inkjets") and false-positives as a brand term (#false-pos).
export function deriveBrandToken(accountName: string): string {
  const cleaned = (accountName || '')
    .replace(/\.(com|net|org|co|io|us|shop|store)\b/gi, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2') // split camelCase: BaseballMonkey -> Baseball Monkey
    .replace(/([a-zA-Z])([0-9])/g, '$1 $2')
    .replace(/([0-9])([a-zA-Z])/g, '$1 $2')
    .toLowerCase();
  const collapsed = cleaned.replace(/[^a-z0-9]/g, '');
  if (collapsed.length >= 4 && /[a-z]/.test(collapsed) && /[0-9]/.test(collapsed)) {
    return collapsed;
  }
  const tokens = cleaned.split(/[^a-z0-9]+/).filter(Boolean);
  const pool = tokens.filter((t) => t.length >= 4);
  const usable = pool.length ? pool : tokens;
  if (!usable.length) return '';
  return usable.reduce((a, b) => (b.length > a.length ? b : a));
}

// Trivial query modifiers that, alone, still make a search "essentially the brand".
const TRIVIAL_MODIFIERS = new Set([
  'coupon',
  'coupons',
  'code',
  'codes',
  'promo',
  'promos',
  'discount',
  'discounts',
  'deal',
  'deals',
  'review',
  'reviews',
  'rating',
  'ratings',
  'sale',
  'sales',
  'com',
  'www',
  'official',
  'store',
  'stores',
  'online',
  'shop',
  'login',
  'app',
  'price',
  'prices',
  'cost',
  'free',
  'shipping',
  'phone',
  'number',
  'hours',
  'near',
  'me',
  'the',
  'a',
  'an',
  'and',
  'or',
  'for',
  'of',
  'to',
  'in',
  'on',
]);

// A hit is "brand-dominant" when, after removing the matched brand term, the remaining words
// are only trivial modifiers (coupon, reviews, .com …). This excludes brand + product / brand +
// competitor long-tail combos (e.g. "baseball monkey glove oil") that aren't pure brand leakage.
export function isBrandDominant(searchTerm: string, brandTerm: string): boolean {
  const escaped = brandTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const remainder = searchTerm
    .toLowerCase()
    .replace(new RegExp(`\\b${escaped}\\b`, 'gi'), ' ')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return remainder.every((w) => TRIVIAL_MODIFIERS.has(w));
}

export function wordBoundaryMatch(searchTerm: string, brandTerm: string): boolean {
  if (!brandTerm || brandTerm.length < 2) return false;
  const escaped = brandTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try {
    return new RegExp(`\\b${escaped}\\b`, 'i').test(searchTerm);
  } catch {
    return false;
  }
}

export function detectBrandTermHits(
  searchTermRows: SearchTermRow[],
  brandTerms: Set<string>,
  nonBrandCampaignIds: Set<string>,
): BrandTermHit[] {
  const hits: BrandTermHit[] = [];

  for (const row of searchTermRows) {
    if (!nonBrandCampaignIds.has(row.campaignId)) continue;
    if (row.status === 'EXCLUDED') continue; // already negated

    const st = row.searchTerm.toLowerCase().trim();
    const matchedTerm = [...brandTerms].find((bt) => wordBoundaryMatch(st, bt));
    if (!matchedTerm) continue;
    // Only flag brand-dominant searches — skip brand+product / brand+competitor combos.
    if (!isBrandDominant(st, matchedTerm)) continue;

    hits.push({
      searchTerm: row.searchTerm,
      matchedBrandTerm: matchedTerm,
      campaign: row.campaignName,
      campaignId: row.campaignId,
      adGroup: row.adGroupName,
      cost: row.cost,
      clicks: row.clicks,
      impressions: row.impressions,
      conversions: row.conversions,
      convValue: row.convValue,
    });
  }

  return hits.sort((a, b) => b.cost - a.cost);
}

export function buildDetectionResult(
  accountId: string,
  accountName: string,
  hits: BrandTermHit[],
  brandTermCount: number,
): BrandTermsDetectionResult {
  return {
    accountId,
    accountName,
    hits,
    totalSpend: hits.reduce((s, h) => s + h.cost, 0),
    totalConversions: hits.reduce((s, h) => s + h.conversions, 0),
    totalConvValue: hits.reduce((s, h) => s + h.convValue, 0),
    brandTermCount,
  };
}
