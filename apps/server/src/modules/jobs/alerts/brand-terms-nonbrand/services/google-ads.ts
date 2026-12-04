// apps/server/src/modules/jobs/alerts/brand-terms-nonbrand/services/google-ads.ts
import { GoogleAdsApi, Customer } from 'google-ads-api';
import env from '../../../../../config/env';
import {
  isBrandCampaign,
  isBrandIncludedCampaign,
  deriveBrandToken,
  SearchTermRow,
} from './detection';

const client = new GoogleAdsApi({
  client_id: env.GOOGLE_ADS_CLIENT_ID!,
  client_secret: env.GOOGLE_ADS_CLIENT_SECRET!,
  developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN!,
});

const LOGIN_CUSTOMER_ID = env.GOOGLE_ADS_LOGIN_CUSTOMER_ID?.replace(/-/g, '');

function getCustomer(customerId: string): Customer {
  return client.Customer({
    customer_id: customerId,
    login_customer_id: LOGIN_CUSTOMER_ID!,
    refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN!,
  });
}

function getDateRange(): { startDate: string; endDate: string } {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const start = new Date(yesterday);
  start.setDate(start.getDate() - 29);
  const fmt = (d: Date) => d.toISOString().split('T')[0]!;
  return { startDate: fmt(start), endDate: fmt(yesterday) };
}

export interface BrandTermsData {
  brandTerms: Set<string>;
  nonBrandCampaignIds: Set<string>;
  searchTermRows: SearchTermRow[];
}

async function fetchLabelMap(customer: Customer): Promise<Map<string, string>> {
  const rows = await customer.query(`SELECT label.id, label.name FROM label`).catch(() => []);
  const map = new Map<string, string>();
  for (const r of rows) {
    if (r.label?.id != null) map.set(String(r.label.id), String(r.label.name || ''));
  }
  return map;
}

async function fetchCampaignClassification(
  customer: Customer,
  labelMap: Map<string, string>,
): Promise<{ brandIds: Set<string>; nonBrandIds: Set<string> }> {
  const campRows = await customer
    .query(
      `SELECT campaign.id, campaign.name, campaign.labels
       FROM campaign
       WHERE campaign.status = 'ENABLED'`,
    )
    .catch((e: any) => {
      console.error(
        `[BrandTermsNonBrand] campaign query failed: ${JSON.stringify(e?.errors || e?.message || e)}`,
      );
      return [];
    });

  const brandIds = new Set<string>();
  const nonBrandIds = new Set<string>();
  let brandIncluded = 0;

  for (const r of campRows) {
    const id = String(r.campaign?.id || '');
    if (!id) continue;

    const labelNames = (Array.isArray(r.campaign?.labels) ? r.campaign.labels : [])
      .map((res: string) => labelMap.get(res.split('/').pop() ?? '') ?? '')
      .filter(Boolean);

    const name = String(r.campaign?.name || '');

    // "Brand-Included" wins over everything: intentionally open to brand → skip entirely
    // (not scanned for hits, not a brand-term source).
    if (isBrandIncludedCampaign(name, labelNames)) {
      brandIncluded++;
      continue;
    }
    if (isBrandCampaign(name, labelNames)) {
      brandIds.add(id);
    } else {
      nonBrandIds.add(id);
    }
  }

  if (brandIncluded > 0) {
    console.log(
      `[BrandTermsNonBrand] excluded ${brandIncluded} "Brand-Included" campaign(s) from the alert`,
    );
  }

  return { brandIds, nonBrandIds };
}

async function fetchBrandTerms(
  customer: Customer,
  brandIds: Set<string>,
  brandToken: string,
): Promise<Set<string>> {
  if (brandIds.size === 0) return new Set();

  const criterionRows = await customer
    .query(
      `SELECT campaign.id, ad_group_criterion.keyword.text,
              ad_group_criterion.type, ad_group_criterion.negative,
              ad_group_criterion.status
       FROM ad_group_criterion
       WHERE ad_group_criterion.type = 'KEYWORD'
         AND ad_group_criterion.negative = false
         AND ad_group_criterion.status != 'REMOVED'`,
    )
    .catch(() => []);

  // Option 2: brand terms come from the keywords the Brand campaigns bid on — but those
  // campaigns also carry competitor names (e.g. ReSound/Widex for a hearing client) and generic
  // descriptors (e.g. "made in ireland"). Gate to keywords that actually contain the client's
  // own brand token so we don't treat competitor/generic keywords as "brand terms". When no
  // distinctive token can be derived, the gate is skipped (keep all) to avoid dropping everything.
  const brandTerms = new Set<string>();
  let total = 0;
  for (const r of criterionRows) {
    if (!brandIds.has(String(r.campaign?.id || ''))) continue;
    const kw = String(r.ad_group_criterion?.keyword?.text || '')
      .toLowerCase()
      .trim();
    if (kw.length < 2) continue;
    total++;
    if (brandToken && !kw.replace(/[^a-z0-9]/g, '').includes(brandToken)) continue;
    brandTerms.add(kw);
  }
  console.log(
    `[BrandTermsNonBrand] brand-term gate (token="${brandToken}"): kept ${brandTerms.size}/${total} brand-campaign keywords`,
  );

  return brandTerms;
}

async function fetchSearchTermRows(
  customer: Customer,
  startDate: string,
  endDate: string,
): Promise<SearchTermRow[]> {
  const rows = await customer
    .query(
      `SELECT campaign.id, campaign.name, ad_group.name,
              search_term_view.search_term, search_term_view.status,
              metrics.impressions, metrics.clicks, metrics.cost_micros,
              metrics.conversions, metrics.conversions_value
       FROM search_term_view
       WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
         AND metrics.impressions > 0`,
    )
    .catch(() => []);

  return rows.map((r: any) => ({
    campaignId: String(r.campaign?.id || ''),
    campaignName: String(r.campaign?.name || ''),
    adGroupName: String(r.ad_group?.name || ''),
    searchTerm: String(r.search_term_view?.search_term || ''),
    status: String(r.search_term_view?.status || ''),
    cost: Number(r.metrics?.cost_micros || 0) / 1e6,
    clicks: Number(r.metrics?.clicks || 0),
    impressions: Number(r.metrics?.impressions || 0),
    conversions: Number(r.metrics?.conversions || 0),
    convValue: Number(r.metrics?.conversions_value || 0),
  }));
}

// PMax campaigns do NOT appear in search_term_view. Their queries surface via
// campaign_search_term_insight as aggregated *search categories* (category-level, not exact
// terms) and WITHOUT cost data (reported as 0). That resource can only be queried one campaign
// at a time — it requires filtering by a single campaign_search_term_insight.campaign_id — so we
// fetch the enabled PMax campaigns first and query insights per campaign. PMax is in scope per Andrew.
async function fetchPMaxSearchCategories(
  customer: Customer,
  nonBrandCampaignIds: Set<string>,
): Promise<SearchTermRow[]> {
  const pmaxCampaigns = await customer
    .query(
      `SELECT campaign.id, campaign.name
       FROM campaign
       WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
         AND campaign.status = 'ENABLED'`,
    )
    .catch((e: any) => {
      console.error(
        `[BrandTermsNonBrand] PMax campaign list failed: ${JSON.stringify(e?.errors || e?.message || e)}`,
      );
      return [];
    });

  const targets = pmaxCampaigns
    .map((r: any) => ({ id: String(r.campaign?.id || ''), name: String(r.campaign?.name || '') }))
    .filter((c: { id: string }) => c.id && nonBrandCampaignIds.has(c.id));

  const rows: SearchTermRow[] = [];
  for (const c of targets) {
    const insight = await customer
      .query(
        `SELECT campaign_search_term_insight.category_label,
                metrics.impressions, metrics.clicks,
                metrics.conversions, metrics.conversions_value
         FROM campaign_search_term_insight
         WHERE segments.date DURING LAST_30_DAYS
           AND campaign_search_term_insight.campaign_id = ${c.id}`,
      )
      .catch((e: any) => {
        console.error(
          `[BrandTermsNonBrand] PMax insight failed for campaign ${c.id}: ${JSON.stringify(e?.errors || e?.message || e)}`,
        );
        return [];
      });

    for (const r of insight) {
      const label = String(r.campaign_search_term_insight?.category_label || '').trim();
      if (!label) continue; // skip the uncategorized "" bucket
      rows.push({
        campaignId: c.id,
        campaignName: c.name,
        adGroupName: 'PMax (search category)',
        searchTerm: label,
        status: '',
        cost: 0, // not exposed for PMax search categories
        clicks: Number(r.metrics?.clicks || 0),
        impressions: Number(r.metrics?.impressions || 0),
        conversions: Number(r.metrics?.conversions || 0),
        convValue: Number(r.metrics?.conversions_value || 0),
      });
    }
  }
  return rows;
}

export async function getBrandTermsData(
  customerId: string,
  accountName: string,
): Promise<BrandTermsData | null> {
  const customer = getCustomer(customerId);
  const { startDate, endDate } = getDateRange();

  const labelMap = await fetchLabelMap(customer);
  const { brandIds, nonBrandIds } = await fetchCampaignClassification(customer, labelMap);

  if (brandIds.size === 0 || nonBrandIds.size === 0) return null;

  const brandToken = deriveBrandToken(accountName);
  const brandTerms = await fetchBrandTerms(customer, brandIds, brandToken);
  if (brandTerms.size === 0) return null;

  // Search (incl. Shopping) terms from search_term_view + PMax search categories.
  const [searchTermRows, pmaxRows] = await Promise.all([
    fetchSearchTermRows(customer, startDate, endDate),
    fetchPMaxSearchCategories(customer, nonBrandIds),
  ]);

  return {
    brandTerms,
    nonBrandCampaignIds: nonBrandIds,
    searchTermRows: [...searchTermRows, ...pmaxRows],
  };
}
