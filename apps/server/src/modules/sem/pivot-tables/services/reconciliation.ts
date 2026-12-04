// apps/server/src/modules/sem/pivot-tables/services/reconciliation.ts
import {
  COMBINED_NO_VALUE,
  CampaignRowInput,
  ClassifiedCampaign,
  CombinedAttributeId,
  CombinedCampaignDetail,
  CombinedMetrics,
  CombinedReportResponse,
  CombinedReportRow,
  CombinedResidualSection,
  ProductRowInput,
} from '@argos/types';
import { addMetrics, derive, emptyMetrics, sumMetrics } from './combinedMetrics';
import { classifyCampaigns, normalizeName } from './campaignMatcher';
import { log } from '../../../../utils/log';

/**
 * The row key for an attribute value.
 *
 * Keyed on the NORMALIZED value, the same form campaign matching uses. Merchant Center custom
 * labels are case sensitive, so a feed can carry both `Clearance` and `clearance`. Keying on the
 * raw value would split those into two rows, and every campaign named for the value would match
 * both normalized forms and be classified ambiguous — telling the reader those campaigns could
 * not be assigned when in fact they map to one value spelled two ways.
 *
 * A blank value is bucketed, never used as a row key and never matched. A value that is not blank
 * but normalizes to nothing (e.g. `---`) keeps a key of its own rather than joining the no-value
 * bucket: it is a real, set value, it just matches no campaign.
 */
const bucketKey = (attributeValue: string): string => {
  if (attributeValue.trim() === '') return COMBINED_NO_VALUE;
  return normalizeName(attributeValue) || attributeValue.trim().toLowerCase();
};

export function foldProductByValue(rows: ProductRowInput[]): Map<string, CombinedMetrics> {
  const folded = new Map<string, CombinedMetrics>();
  for (const row of rows) {
    const key = bucketKey(row.attributeValue);
    folded.set(key, addMetrics(folded.get(key) ?? emptyMetrics(), row.metrics));
  }
  return folded;
}

/**
 * The spelling each row key is displayed under: the first raw spelling seen for that key.
 * The UI and the CSV show this, not the normalized key.
 */
export function foldDisplayLabels(rows: ProductRowInput[]): Map<string, string> {
  const labels = new Map<string, string>();
  for (const row of rows) {
    const key = bucketKey(row.attributeValue);
    if (labels.has(key)) continue;
    labels.set(key, key === COMBINED_NO_VALUE ? COMBINED_NO_VALUE : row.attributeValue.trim());
  }
  return labels;
}

export function foldProductByCampaign(rows: ProductRowInput[]): Map<string, CombinedMetrics> {
  const folded = new Map<string, CombinedMetrics>();
  for (const row of rows) {
    folded.set(
      row.campaignId,
      addMetrics(folded.get(row.campaignId) ?? emptyMetrics(), row.metrics),
    );
  }
  return folded;
}

const toDetail = (c: ClassifiedCampaign): CombinedCampaignDetail => ({
  campaignId: c.campaignId,
  campaignName: c.campaignName,
  advertisingChannelType: c.advertisingChannelType,
  full: derive(c.full),
  residual: derive(c.residual),
});

const toSection = (campaigns: ClassifiedCampaign[]): CombinedResidualSection => ({
  campaigns: campaigns.map(toDetail),
  subtotal: derive(sumMetrics(campaigns.map((c) => c.residual))),
});

/**
 * Fold campaign rows sharing a campaignId into one. Task 6 concatenates rows across accounts,
 * which can hand this function the same campaignId twice; classifyCampaigns maps 1:1 over its
 * input and would otherwise subtract that campaign's product spend once per duplicate,
 * understating netRows. Metrics sum; name and advertisingChannelType are taken from the first
 * occurrence.
 */
function foldCampaignRows(campaignRows: CampaignRowInput[]): CampaignRowInput[] {
  const byId = new Map<string, CampaignRowInput>();
  for (const row of campaignRows) {
    const existing = byId.get(row.campaignId);
    if (existing) {
      existing.metrics = addMetrics(existing.metrics, row.metrics);
    } else {
      byId.set(row.campaignId, { ...row, metrics: { ...row.metrics } });
    }
  }
  return Array.from(byId.values());
}

/** The components that can floor away. Impressions and clicks are integers from both views. */
const FLOORED_COMPONENTS = ['cost', 'conversions', 'conversionValue'] as const;

/** At most this many campaign ids are named in the warning; the rest are counted. */
const MAX_LOGGED_CAMPAIGN_IDS = 20;

/**
 * Warn about campaigns losing a material amount to the residual floor.
 *
 * Material means, for any one component, more than 1% of that campaign's own full cost or one
 * cent, whichever is larger. An absolute threshold summed across the whole report fires on every
 * run of a large account and says nothing.
 */
function reportFlooredExcess(classified: ClassifiedCampaign[]): void {
  const offenders: string[] = [];
  const totals: Record<(typeof FLOORED_COMPONENTS)[number], number> = {
    cost: 0,
    conversions: 0,
    conversionValue: 0,
  };

  for (const c of classified) {
    const threshold = Math.max(0.01, c.full.cost * 0.01);
    let material = false;
    for (const component of FLOORED_COMPONENTS) {
      const excess = c.productPortion[component] - c.full[component];
      if (excess > 0) {
        totals[component] += excess;
        if (excess > threshold) material = true;
      }
    }
    if (material) offenders.push(c.campaignId);
  }

  if (offenders.length === 0) return;

  const named = offenders.slice(0, MAX_LOGGED_CAMPAIGN_IDS).join(', ');
  const rest = offenders.length - Math.min(offenders.length, MAX_LOGGED_CAMPAIGN_IDS);
  log.warn('CombinedReport', `${offenders.length} campaign(s) floored away a material residual. ` +
      `Totals floored across all campaigns: cost ${totals.cost.toFixed(2)}, ` +
      `conversions ${totals.conversions.toFixed(2)}, ` +
      `conversion value ${totals.conversionValue.toFixed(2)}. ` +
      `Campaign ids: ${named}${rest > 0 ? ` and ${rest} more` : ''}`);
}

/**
 * Build the whole report from one account's worth (or all accounts' worth) of raw rows.
 *
 * The reconciliation identity this guarantees, in net terms:
 *   sum(rows: product + matched residual) + ambiguous residual + unmatched residual
 *     === the account total + unattributed product
 * Every dollar lands in exactly one place. "Unattributed product" is spend on a campaignId
 * absent from campaignRows (e.g. Q2 filtered to cost > 0 while Q1 was not) — it is still
 * attributed to its true attribute value's row, just outside any campaign's residual.
 * Full mode deliberately breaks this identity by re-including matched campaigns' product
 * spend in the campaign figures, which is why full mode never sums.
 */
export function buildReport(
  productRows: ProductRowInput[],
  campaignRowsRaw: CampaignRowInput[],
  attribute: CombinedAttributeId,
  startDate: string,
  endDate: string,
): Omit<CombinedReportResponse, 'accountsQueried' | 'failedAccounts'> {
  const campaignRows = foldCampaignRows(campaignRowsRaw);

  const productByValue = foldProductByValue(productRows);
  const displayLabels = foldDisplayLabels(productRows);
  const productByCampaign = foldProductByCampaign(productRows);

  // Only real values participate in matching. The no-value bucket is excluded by construction.
  // These keys are already normalized, which is the form matchValues compares on, so no key
  // drift can reappear between the row map and the match results.
  const matchableValues = Array.from(productByValue.keys()).filter(
    (value) => value !== COMBINED_NO_VALUE,
  );

  const classified = classifyCampaigns(campaignRows, matchableValues, productByCampaign);

  // Product spend whose campaignId never appears in campaignRows. Still attributed to its
  // true row via productByValue; just outside any campaign's residual accounting.
  const knownCampaignIds = new Set(campaignRows.map((c) => c.campaignId));
  const unattributedProduct = sumMetrics(
    productRows.filter((r) => !knownCampaignIds.has(r.campaignId)).map((r) => r.metrics),
  );

  // Rounding between Q1 (shopping_performance_view) and Q2 (campaign resource) is independent,
  // so a product portion can exceed its campaign's total; subtractMetricsFloored clamps each
  // component at zero. Flooring is per component, so detection has to be too: the two views use
  // different conversion attribution, not merely different rounding, and conversionValue can
  // floor away across many campaigns while cost looks clean — silently understating the net-mode
  // revenue column. The test is per campaign against that campaign's own scale, so sub-cent
  // noise summed across a large account cannot fire it every run.
  reportFlooredExcess(classified);

  const matchedByValue = new Map<string, ClassifiedCampaign[]>();
  for (const c of classified) {
    if (c.matchClass !== 'matched') continue;
    // resolvedValue, not matchedValues[0]: a campaign matching both `vigor` and `vigor lt`
    // belongs to the more complete value, which is not necessarily the first one tested.
    const value = c.resolvedValue!;
    const list = matchedByValue.get(value) ?? [];
    list.push(c);
    matchedByValue.set(value, list);
  }

  const rows: CombinedReportRow[] = Array.from(productByValue.entries())
    .map(([valueKey, product]) => {
      const isNoValueBucket = valueKey === COMBINED_NO_VALUE;
      const matched = isNoValueBucket ? [] : matchedByValue.get(valueKey) ?? [];
      const campaignFull = sumMetrics(matched.map((c) => c.full));
      const campaignResidual = sumMetrics(matched.map((c) => c.residual));

      return {
        // The display spelling, not the normalized key: this is what the UI and CSV show.
        attributeValue: displayLabels.get(valueKey) ?? valueKey,
        isNoValueBucket,
        product: derive(product),
        campaignFull: derive(campaignFull),
        campaignResidual: derive(campaignResidual),
        coverage: campaignFull.cost === 0 ? null : product.cost / campaignFull.cost,
        campaigns: matched.map(toDetail),
      };
    })
    .sort((a, b) => b.product.cost - a.product.cost);

  const ambiguous = toSection(classified.filter((c) => c.matchClass === 'ambiguous'));
  const unmatched = toSection(classified.filter((c) => c.matchClass === 'unmatched'));

  const netRows = sumMetrics([
    ...Array.from(productByValue.values()),
    ...classified.filter((c) => c.matchClass === 'matched').map((c) => c.residual),
  ]);

  return {
    attribute,
    startDate,
    endDate,
    rows,
    ambiguous,
    unmatched,
    totals: {
      netRows: derive(netRows),
      ambiguousResidual: ambiguous.subtotal,
      unmatchedResidual: unmatched.subtotal,
      accountTotal: derive(sumMetrics(campaignRows.map((c) => c.metrics))),
      campaignFull: derive(
        sumMetrics(classified.filter((c) => c.matchClass === 'matched').map((c) => c.full)),
      ),
      unattributedProduct: derive(unattributedProduct),
    },
  };
}
