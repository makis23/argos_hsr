// apps/server/src/modules/checks/checks/empty-product-grouping/services/check-account.ts
//
// One account's evaluation for Product Groupings With No Eligible Products. Moved from the legacy
// alert handler (jobs/alerts/empty-product-grouping) so the check no longer depends on it.
import type { EpgCampaign, EpgLeaf, EpgNodeMetrics, EpgPayload, EpgProduct, EpgRunSite, IssueFinding, IssueRunResult } from '@argos/types';
import { log } from '../../../../../utils/log';
import { describeGoogleAdsError, EpgGoogleAds } from './google-ads';
import { buildLeaves } from './tree';
import { detectEmptyGroupings } from './detect';

/**
 * Campaign, tree and product queries throw on failure (a failed run, which never closes issues);
 * the metrics query degrades to partial, and the sample-issues lookup to topIssue null.
 */
export async function checkAccount(
  ads: EpgGoogleAds,
  customerId: string,
  asof: Date,
  site: EpgRunSite = { siteId: 0, sharedAccount: false },
): Promise<IssueRunResult> {
  let campaigns = await ads.campaigns(customerId);
  if (site.sharedAccount) {
    // Shared account: only the campaigns labelled for this run's website (SEM convention).
    const mine = campaigns.filter((c) => c.siteLabel === String(site.siteId));
    const unattributed = campaigns.filter((c) => !c.siteLabel).length;
    if (unattributed > 0) {
      log.info('empty_product_grouping', `${customerId}: ${unattributed} campaigns with no site_ label are not checked (shared account)`);
    }
    campaigns = mine;
  }
  if (campaigns.length === 0) return { findings: [], sourceDataAsof: asof };

  const shopping = await ads.shoppingNodes(customerId);
  const pmax = await ads.pmaxNodes(customerId, campaigns);

  const { leaves: allLeaves, skipped } = buildLeaves([...shopping, ...pmax]);
  if (skipped > 0) log.info('empty_product_grouping', `${customerId}: skipped ${skipped} listing groups with unsupported dimensions`);

  // Only leaves in campaigns query A returned (a campaign enabled between queries has no
  // products fetched, and every leaf would read as empty), and only products for campaigns
  // that have a leaf: a campaign with no included listing group can never produce a finding.
  const leavesByCampaign = new Map<string, EpgLeaf[]>();
  for (const leaf of allLeaves) {
    if (!campaigns.some((c) => c.id === leaf.node.campaignId)) continue;
    const list = leavesByCampaign.get(leaf.node.campaignId) ?? [];
    list.push(leaf);
    leavesByCampaign.set(leaf.node.campaignId, list);
  }

  let metrics: Map<string, EpgNodeMetrics> | null = null;
  let partial: string | undefined;
  try {
    metrics = await ads.metrics(customerId);
  } catch (err) {
    partial = `Metrics query failed: ${describeGoogleAdsError(err)}`;
  }

  // One campaign at a time. Each fetches which products it includes and their status there;
  // product attributes are shared through attributeCache, so campaigns on the same feed fetch
  // them once. The account total comes from the full metrics map, so severity shares hold.
  const findings: IssueFinding[] = [];
  const attributeCache = new Map<string, EpgProduct>();
  for (const campaign of campaigns) {
    const leaves = leavesByCampaign.get(campaign.id);
    if (!leaves) continue;
    const products = await ads.products(customerId, campaign, attributeCache);
    const campaignFindings = detectEmptyGroupings({ leaves, products, metrics });
    await fillSampleIssues(ads, customerId, campaign, products, campaignFindings);
    findings.push(...campaignFindings);
    await new Promise((resolve) => setImmediate(resolve)); // let the event loop breathe between campaigns
  }
  return partial === undefined ? { findings, sourceDataAsof: asof } : { findings, sourceDataAsof: asof, partial };
}

/** Adds each NOT_ELIGIBLE sample's top product issue, fetched for the sampled products only. */
async function fillSampleIssues(
  ads: EpgGoogleAds,
  customerId: string,
  campaign: EpgCampaign,
  products: EpgProduct[],
  findings: IssueFinding[],
): Promise<void> {
  const samples = findings
    .map((f) => f.payload as EpgPayload)
    .filter((p) => p.kind === 'listing_group')
    .flatMap((p) => p.samples.filter((s) => s.status === 'NOT_ELIGIBLE'));
  if (samples.length === 0) return;
  const resourceByItem = new Map(products.map((p) => [p.itemId, p.resourceName]));
  const keys = [...new Set(samples.map((s) => resourceByItem.get(s.itemId)).filter((k): k is string => !!k))];
  // The spec's failed list doesn't include this lookup: it only fills in samples, so a failure
  // leaves topIssue null instead of failing the run.
  let issues: Map<string, string | null>;
  try {
    issues = await ads.topIssues(customerId, campaign, keys);
  } catch (error) {
    log.warn('empty_product_grouping', `${customerId}: sample product issues unavailable`, { campaignId: campaign.id }, error);
    issues = new Map();
  }
  for (const s of samples) s.topIssue = issues.get(resourceByItem.get(s.itemId) ?? '') ?? null;
}
