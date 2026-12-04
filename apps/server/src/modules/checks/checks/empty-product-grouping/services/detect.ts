// apps/server/src/modules/checks/checks/empty-product-grouping/services/detect.ts
//
// For each included listing group: which of its campaign's products land in it, and are any of
// them eligible? A grouping with no eligible products becomes one finding for the Issue Writer.
// Severity follows the check page: the node's share of the account's 30-day conversions.
import type {
  EpgCause,
  EpgItemGroupPayload,
  EpgLeaf,
  EpgNodeMetrics,
  EpgPayload,
  EpgProduct,
  IssueFinding,
  IssueSeverity,
} from '@argos/types';
import { compile, matchesNormalized, normalizeProduct, productValue } from './match';

export const CRITICAL_SHARE = 0.05;
const MAX_SAMPLES = 20;
const MAX_ITEM_IDS = 50;
const UNAVAILABLE = 'Conversion data was unavailable for this run.';
const groupLabel = (leaf: EpgLeaf) => (leaf.node.source === 'shopping' ? 'Shopping ad group' : 'asset group');

interface ProductEntry {
  original: EpgProduct;
  normalized: EpgProduct;
}

/** One campaign's products, with lazily built indexes of dimension value → products. */
interface CampaignProducts {
  all: ProductEntry[];
  indexes: Map<string, Map<string, ProductEntry[]>>;
}

/**
 * The products that land in a leaf. A leaf with an "eq" condition only checks the products that
 * carry that value (via an index built once per dimension), so a SKU-level tree stays linear in
 * the number of products instead of leaves × products.
 */
function matchLeaf(leaf: EpgLeaf, campaign: CampaignProducts | undefined): EpgProduct[] {
  if (!campaign) return [];
  const conditions = compile(leaf.conditions);
  const eq = conditions.find((c) => c.op === 'eq' && c.values.size === 1);

  let candidates = campaign.all;
  if (eq) {
    const key = `${eq.kind}|${eq.level}`;
    let index = campaign.indexes.get(key);
    if (!index) {
      index = new Map();
      for (const entry of campaign.all) {
        const v = productValue(entry.normalized, eq.kind, eq.level);
        if (v === null || v === '') continue;
        const list = index.get(v) ?? [];
        list.push(entry);
        index.set(v, list);
      }
      campaign.indexes.set(key, index);
    }
    candidates = index.get([...eq.values][0]!) ?? [];
  }
  return candidates.filter((e) => matchesNormalized(e.normalized, conditions)).map((e) => e.original);
}

export function severityFor(conversions: number, accountTotal: number): IssueSeverity {
  if (conversions > 0 && accountTotal > 0 && conversions / accountTotal >= CRITICAL_SHARE) return 'critical';
  return conversions > 0 ? 'high' : 'medium';
}

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;
const fmtNumber = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const fmtMoney = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A leaf whose own condition is "item ID = X": these are grouped by their parent split. */
const isItemIdLeaf = (leaf: EpgLeaf) => {
  const own = leaf.conditions[leaf.conditions.length - 1];
  return !!own && own.kind === 'item_id' && own.op === 'eq' && !leaf.isCatchAll;
};

/** The split's path: the leaf's path without its own (last) segment. */
const parentPath = (leaf: EpgLeaf) => {
  const i = leaf.path.lastIndexOf(' > ');
  return i === -1 ? 'All products' : leaf.path.slice(0, i);
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

interface DeadLeaf {
  leaf: EpgLeaf;
  matched: EpgProduct[];
  cause: EpgCause;
  m: EpgNodeMetrics | null;
}

export function detectEmptyGroupings(input: {
  leaves: EpgLeaf[];
  products: EpgProduct[];
  /** null = the metrics query failed (partial run). */
  metrics: Map<string, EpgNodeMetrics> | null;
}): IssueFinding[] {
  const { leaves, products, metrics } = input;

  const campaigns = new Map<string, CampaignProducts>();
  for (const p of products) {
    let c = campaigns.get(p.campaignId);
    if (!c) campaigns.set(p.campaignId, (c = { all: [], indexes: new Map() }));
    c.all.push({ original: p, normalized: normalizeProduct(p) });
  }

  let accountConversions = 0;
  if (metrics) for (const m of metrics.values()) accountConversions += m.conversions;
  const shareOf = (conversions: number) => (accountConversions > 0 ? round(conversions / accountConversions, 4) : 0);
  const metricSentence = (lead: string, conversions: number, costMicros: number) =>
    `${lead} ${fmtNumber(conversions)} conversions (${fmtNumber(round(shareOf(conversions) * 100, 1))}% of the account's ` +
    `Shopping and Performance Max conversions) and ${fmtMoney(costMicros / 1e6)} in cost in the last 30 days.`;

  const findings: IssueFinding[] = [];
  const itemGroups = new Map<string, DeadLeaf[]>();

  for (const leaf of leaves) {
    const matched = matchLeaf(leaf, campaigns.get(leaf.node.campaignId));
    // Eligible = anything not NOT_ELIGIBLE: limited products serve, and an unknown status never flags.
    if (matched.some((p) => p.status !== 'NOT_ELIGIBLE')) continue;

    const cause: EpgCause = matched.length === 0 ? 'no_products_matched' : 'all_products_not_eligible';
    const m = metrics ? metrics.get(leaf.node.resourceName) ?? { conversions: 0, costMicros: 0 } : null;

    if (isItemIdLeaf(leaf) && leaf.node.parentResourceName) {
      const list = itemGroups.get(leaf.node.parentResourceName) ?? [];
      list.push({ leaf, matched, cause, m });
      itemGroups.set(leaf.node.parentResourceName, list);
      continue;
    }

    const measures: Record<string, number> = { products_matched: matched.length, products_not_eligible: matched.length };
    if (m) {
      measures.conversions_30d = round(m.conversions, 2);
      measures.cost_30d = round(m.costMicros / 1e6, 2);
    }

    const samples = [...matched]
      .sort((a, b) => a.itemId.localeCompare(b.itemId))
      .slice(0, MAX_SAMPLES)
      .map((p) => ({ itemId: p.itemId, status: p.status, topIssue: p.topIssue }));

    const payload: EpgPayload = {
      kind: 'listing_group',
      cause,
      source: leaf.node.source,
      campaign: { id: leaf.node.campaignId, name: leaf.node.campaignName },
      group: { id: leaf.node.groupId, name: leaf.node.groupName },
      path: leaf.path,
      isCatchAll: leaf.isCatchAll,
      conversionShare: m ? shareOf(m.conversions) : null,
      samples,
    };

    const countSentence =
      cause === 'no_products_matched'
        ? 'No products in this campaign match this grouping.'
        : `${matched.length} products match this grouping and all ${matched.length} are not eligible.`;

    findings.push({
      entityId: leaf.node.resourceName,
      severity: m ? severityFor(m.conversions, accountConversions) : 'medium',
      title: `Listing group "${leaf.path}" in ${groupLabel(leaf)} "${leaf.node.groupName}" has no eligible products`,
      rationale: `${countSentence} ${m ? metricSentence('The grouping took', m.conversions, m.costMicros) : UNAVAILABLE}`,
      measures,
      payload,
    });
  }

  // One issue per item ID split, on the split node itself (still a listing group, so the check's
  // grain and fingerprint rules hold). Always grouped, even for one item ID, so an issue never
  // flips between the two shapes as the count changes.
  for (const [splitResource, dead] of itemGroups) {
    const first = dead[0]!.leaf;
    const conversions = dead.reduce((n, d) => n + (d.m?.conversions ?? 0), 0);
    const costMicros = dead.reduce((n, d) => n + (d.m?.costMicros ?? 0), 0);
    const matchedCount = dead.reduce((n, d) => n + d.matched.length, 0);
    const causes: Record<EpgCause, number> = { no_products_matched: 0, all_products_not_eligible: 0 };
    for (const d of dead) causes[d.cause]++;

    const itemIds = dead
      .map((d) => ({
        itemId: d.leaf.node.caseValue?.value ?? d.leaf.conditions[d.leaf.conditions.length - 1]!.values[0]!,
        cause: d.cause,
      }))
      .sort((a, b) => a.itemId.localeCompare(b.itemId));

    const measures: Record<string, number> = {
      item_ids_affected: dead.length,
      products_matched: matchedCount,
      products_not_eligible: matchedCount,
    };
    if (metrics) {
      measures.conversions_30d = round(conversions, 2);
      measures.cost_30d = round(costMicros / 1e6, 2);
    }

    const payload: EpgItemGroupPayload = {
      kind: 'item_id_group',
      source: first.node.source,
      campaign: { id: first.node.campaignId, name: first.node.campaignName },
      group: { id: first.node.groupId, name: first.node.groupName },
      path: parentPath(first),
      itemIdsAffected: dead.length,
      causes,
      conversionShare: metrics ? shareOf(conversions) : null,
      itemIds: itemIds.slice(0, MAX_ITEM_IDS),
      moreItemIds: Math.max(0, itemIds.length - MAX_ITEM_IDS),
    };

    const parts = [
      causes.no_products_matched
        ? `${causes.no_products_matched} ${causes.no_products_matched === 1 ? 'matches' : 'match'} no product`
        : null,
      causes.all_products_not_eligible
        ? `${causes.all_products_not_eligible} ${causes.all_products_not_eligible === 1 ? 'matches' : 'match'} only products that are not eligible`
        : null,
    ].filter(Boolean);
    const countSentence =
      `${plural(dead.length, 'item ID', 'item IDs')} in this grouping ${dead.length === 1 ? 'has' : 'have'} ` +
      `no eligible products: ${parts.join(', ')}.`;

    findings.push({
      entityId: splitResource,
      severity: metrics ? severityFor(conversions, accountConversions) : 'medium',
      title:
        `Listing group "${payload.path}" in ${groupLabel(first)} "${first.node.groupName}" has ` +
        `${plural(dead.length, 'item ID', 'item IDs')} with no eligible products`,
      rationale: `${countSentence} ${metrics ? metricSentence('Together they took', conversions, costMicros) : UNAVAILABLE}`,
      measures,
      payload,
    });
  }

  return findings;
}
