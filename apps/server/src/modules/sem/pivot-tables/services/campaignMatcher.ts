// apps/server/src/modules/sem/pivot-tables/services/campaignMatcher.ts
import { CampaignRowInput, ClassifiedCampaign, CombinedMetrics } from '@argos/types';
import { emptyMetrics, subtractMetricsFloored } from './combinedMetrics';

/** Lowercase, collapse runs of separators and whitespace to one space, trim. */
export function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[-_|/\s]+/g, ' ').trim();
}

/**
 * Every attribute value whose normalized form appears inside the normalized campaign name.
 *
 * A blank value normalizes to the empty string, which is a substring of every name. Such a
 * value would match the entire account, so it is excluded here. Blank values are real: a
 * custom_label that is no longer set arrives as an empty string.
 */
export function matchValues(campaignName: string, attributeValues: string[]): string[] {
  const haystack = normalizeName(campaignName);
  return attributeValues.filter((value) => {
    const needle = normalizeName(value);
    if (needle === '') return false;
    return haystack.includes(needle);
  });
}

/**
 * The most complete value among several matches, or null when there is no single one.
 *
 * Attribute values are often hierarchical: a feed carrying both `vigor` and `vigor lt` makes a
 * campaign named "PMax | Vigor LT" match both, but only one of those is what the campaign is
 * actually for. The more complete value — the one containing all the others — wins.
 *
 * Nesting is required, not merely length. `clearance` and `core` on one campaign are two real
 * segments that campaign spans, and handing its whole residual to the longer name would be a
 * silent lie; that case returns null and the caller reports it as ambiguous.
 */
export function resolveMatch(matchedValues: string[]): string | null {
  if (matchedValues.length === 0) return null;
  if (matchedValues.length === 1) return matchedValues[0]!;

  const candidates = matchedValues.filter((candidate) => {
    const haystack = normalizeName(candidate);
    return matchedValues.every((other) => haystack.includes(normalizeName(other)));
  });

  // Exactly one value contains every other: that is the most complete match. Zero means the
  // matches are disjoint. More than one would mean two values normalize alike, which the row
  // folding should already have merged — either way, refusing to guess is the safe answer.
  return candidates.length === 1 ? candidates[0]! : null;
}

/**
 * Classify each campaign's NON-PRODUCT RESIDUAL by how many attribute values its name matches.
 *
 * The campaign's product spend is not classified here and never is: every Q1 row carries its
 * own attribute value, so product spend is attributed exactly regardless of campaign naming.
 * Matching is fuzzy and is needed only for the part product segments cannot explain.
 */
export function classifyCampaigns(
  campaigns: CampaignRowInput[],
  attributeValues: string[],
  productByCampaign: Map<string, CombinedMetrics>,
): ClassifiedCampaign[] {
  return campaigns.map((campaign) => {
    const matchedValues = matchValues(campaign.campaignName, attributeValues);
    const productPortion = productByCampaign.get(campaign.campaignId) ?? emptyMetrics();

    // Several matches are not automatically ambiguous. Hierarchical values (`vigor`, `vigor lt`)
    // resolve to the most complete one; only genuinely disjoint matches stay ambiguous.
    const resolvedValue = resolveMatch(matchedValues);

    let matchClass: ClassifiedCampaign['matchClass'];
    if (matchedValues.length === 0) {
      matchClass = 'unmatched';
    } else if (resolvedValue === null) {
      matchClass = 'ambiguous';
    } else {
      matchClass = 'matched';
    }

    return {
      campaignId: campaign.campaignId,
      campaignName: campaign.campaignName,
      advertisingChannelType: campaign.advertisingChannelType,
      matchedValues,
      resolvedValue,
      matchClass,
      full: campaign.metrics,
      productPortion,
      residual: subtractMetricsFloored(campaign.metrics, productPortion),
    };
  });
}
