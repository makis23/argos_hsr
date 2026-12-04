// apps/server/src/modules/shared/negative-keywords/google-ads.ts
//
// Conflicting negative keywords: an enabled [SB] keyword whose text is matched by a negative in
// scope for it (ad group, campaign, or a shared list attached to the campaign). Shared by the SEM
// "Conflicting Negative Keywords" report, the legacy alert and the
// paid_search.conflicting_negative_keywords_google check.
import { GoogleAdsApi, Customer } from 'google-ads-api';
import env from '../../../config/env';
import { KeywordConflict, ConflictCheckResult, ConflictDetection } from '@argos/types';

const CONFIG = {
  googleAds: {
    developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN,
    client_id: env.GOOGLE_ADS_CLIENT_ID,
    client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
    refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
    login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID?.replace(/-/g, ''),
  },
};

// Match type enum values returned by the Google Ads API
const MATCH_TYPE_BROAD = 4;
const MATCH_TYPE_PHRASE = 3;
const MATCH_TYPE_EXACT = 2;

// Returns true if the negative keyword (given its match type) would block the positive keyword.
// stripNegativePlus also removes "+" from the negative (the check's spec); the SEM report keeps the original rule.
function isBlocked(positiveText: string, negativeText: string, negativeMatchType: number | string, stripNegativePlus = false): boolean {
  const pos = positiveText.toLowerCase().replace(/[+]/g, '').trim();
  const neg = (stripNegativePlus ? negativeText.replace(/[+]/g, '') : negativeText).toLowerCase().trim();
  const mt = Number(negativeMatchType);

  if (mt === MATCH_TYPE_BROAD) {
    // Negative broad: blocks if all words of the negative appear in the positive
    return neg.split(/\s+/).every(word => pos.split(/\s+/).includes(word));
  }
  if (mt === MATCH_TYPE_PHRASE) {
    // Negative phrase: blocks if positive contains the negative as a contiguous sequence of whole words
    const posWords = pos.split(/\s+/);
    const negWords = neg.split(/\s+/);
    for (let i = 0; i <= posWords.length - negWords.length; i++) {
      if (negWords.every((word, j) => posWords[i + j] === word)) return true;
    }
    return false;
  }
  if (mt === MATCH_TYPE_EXACT) {
    // Negative exact: blocks only if positive matches exactly
    return pos === neg;
  }
  return false;
}

interface SharedListNegative {
  campaignId: number;
  listName: string;
  text: string;
  matchType: string;
  sharedSetId: number;
  resourceName: string;
}

// Rows grouped by a key, each group in input order.
function groupBy<T>(rows: T[], key: (row: T) => unknown): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const k = String(key(row));
    const list = groups.get(k);
    if (list) list.push(row);
    else groups.set(k, [row]);
  }
  return groups;
}

class GoogleAdsConflictingNegativesService {
  private client: GoogleAdsApi;

  constructor() {
    this.client = new GoogleAdsApi({
      client_id: CONFIG.googleAds.client_id!,
      client_secret: CONFIG.googleAds.client_secret!,
      developer_token: CONFIG.googleAds.developer_token!,
    });
  }

  private getCustomer(customerId: string): Customer {
    return this.client.Customer({
      customer_id: customerId,
      login_customer_id: CONFIG.googleAds.login_customer_id!,
      refresh_token: CONFIG.googleAds.refresh_token!,
    });
  }

  async getAccountInfo(customerId: string): Promise<{ status: number | undefined; name: string }> {
    const customer = this.getCustomer(customerId);
    const [row] = await customer.query(`SELECT customer.status, customer.descriptive_name FROM customer`);
    const name = (row?.customer?.descriptive_name as string | undefined) ?? customerId;
    return {
      status: row?.customer?.status as number | undefined,
      name,
    };
  }

  // All enabled positive keywords in active [SB] campaigns and active ad groups
  async getEnabledPositiveKeywords(customerId: string): Promise<any[]> {
    const customer = this.getCustomer(customerId);
    try {
      return await customer.query(`
        SELECT
          campaign.id,
          campaign.name,
          ad_group.id,
          ad_group.name,
          ad_group_criterion.keyword.text,
          ad_group_criterion.keyword.match_type,
          ad_group_criterion.status,
          ad_group_criterion.resource_name,
          ad_group_criterion.criterion_id
        FROM ad_group_criterion
        WHERE campaign.status = 'ENABLED'
          AND ad_group.status = 'ENABLED'
          AND ad_group_criterion.status = 'ENABLED'
          AND ad_group_criterion.type = 'KEYWORD'
          AND ad_group_criterion.negative = false
      `);
    } catch (e: any) {
      if (e?.message?.includes('NO_DATA_TO_DISPLAY')) return [];
      throw e;
    }
  }

  // Ad-group-level negative keywords
  async getAdGroupNegativeKeywords(customerId: string, enabledOnly = false): Promise<any[]> {
    const customer = this.getCustomer(customerId);
    try {
      return await customer.query(`
        SELECT
          campaign.id,
          ad_group.id,
          ad_group_criterion.keyword.text,
          ad_group_criterion.keyword.match_type,
          ad_group_criterion.resource_name
        FROM ad_group_criterion
        WHERE campaign.status = 'ENABLED'
          AND ad_group.status = 'ENABLED'
          AND ad_group_criterion.type = 'KEYWORD'
          AND ad_group_criterion.negative = true
          ${enabledOnly ? "AND ad_group_criterion.status = 'ENABLED'" : ''}
      `);
    } catch (e: any) {
      if (e?.message?.includes('NO_DATA_TO_DISPLAY')) return [];
      throw e;
    }
  }

  // Campaign-level negative keywords
  async getCampaignNegativeKeywords(customerId: string, enabledOnly = false): Promise<any[]> {
    const customer = this.getCustomer(customerId);
    try {
      return await customer.query(`
        SELECT
          campaign.id,
          campaign_criterion.keyword.text,
          campaign_criterion.keyword.match_type,
          campaign_criterion.resource_name
        FROM campaign_criterion
        WHERE campaign.status = 'ENABLED'
          AND campaign_criterion.type = 'KEYWORD'
          AND campaign_criterion.negative = true
          ${enabledOnly ? "AND campaign_criterion.status = 'ENABLED'" : ''}
      `);
    } catch (e: any) {
      if (e?.message?.includes('NO_DATA_TO_DISPLAY')) return [];
      throw e;
    }
  }

  // Step 1: Get campaign → shared set associations (only enabled campaigns)
  async getCampaignSharedSetAssociations(customerId: string): Promise<any[]> {
    const customer = this.getCustomer(customerId);
    try {
      return await customer.query(`
        SELECT
          campaign.id,
          shared_set.id,
          shared_set.name
        FROM campaign_shared_set
        WHERE campaign.status = 'ENABLED'
          AND shared_set.type = 'NEGATIVE_KEYWORDS'
          AND shared_set.status = 'ENABLED'
          AND campaign_shared_set.status = 'ENABLED'
      `);
    } catch (e: any) {
      if (e?.message?.includes('NO_DATA_TO_DISPLAY')) return [];
      throw e;
    }
  }

  // Step 2: Get all keywords from enabled shared negative lists
  async getSharedSetKeywords(customerId: string, sharedSetIds: number[]): Promise<any[]> {
    if (sharedSetIds.length === 0) return [];
    const customer = this.getCustomer(customerId);
    try {
      return await customer.query(`
        SELECT
          shared_set.id,
          shared_set.name,
          shared_criterion.keyword.text,
          shared_criterion.keyword.match_type,
          shared_criterion.resource_name
        FROM shared_criterion
        WHERE shared_set.type = 'NEGATIVE_KEYWORDS'
          AND shared_criterion.type = 'KEYWORD'
          AND shared_set.id IN (${sharedSetIds.map((id) => Math.trunc(Number(id))).join(', ')})
      `);
    } catch (e: any) {
      if (e?.message?.includes('NO_DATA_TO_DISPLAY')) return [];
      throw e;
    }
  }

  // Returns a flat list of { campaignId, listName, text, matchType, sharedSetId, resourceName }
  async getNegativeListKeywords(customerId: string): Promise<SharedListNegative[]> {
    const associations = await this.getCampaignSharedSetAssociations(customerId);
    if (associations.length === 0) return [];

    const sharedSetIds = [...new Set(associations.map((r: any) => Number(r.shared_set?.id)))];
    const keywords = await this.getSharedSetKeywords(customerId, sharedSetIds);

    // Build a lookup: sharedSetId → keywords
    const keywordsBySet = new Map<number, Array<{ text: string; matchType: string; name: string; resourceName: string }>>();
    for (const kw of keywords) {
      const id = Number(kw.shared_set?.id);
      if (!keywordsBySet.has(id)) keywordsBySet.set(id, []);
      keywordsBySet.get(id)!.push({
        text: kw.shared_criterion?.keyword?.text ?? '',
        matchType: kw.shared_criterion?.keyword?.match_type ?? '',
        name: kw.shared_set?.name ?? 'Unknown List',
        resourceName: kw.shared_criterion?.resource_name ?? '',
      });
    }

    // Expand: one entry per campaign × keyword
    const result: SharedListNegative[] = [];
    for (const assoc of associations) {
      const campaignId = Number(assoc.campaign?.id);
      const setId = Number(assoc.shared_set?.id);
      const listName = assoc.shared_set?.name ?? 'Unknown List';
      for (const kw of keywordsBySet.get(setId) ?? []) {
        result.push({ campaignId, listName, text: kw.text, matchType: kw.matchType, sharedSetId: setId, resourceName: kw.resourceName });
      }
    }
    return result;
  }

  // NOTE: The SEM "Conflicting Negative Keywords" report imports this method via
  // apps/server/src/modules/sem/conflicting-negative-keywords/service.ts.
  // If you change this method's signature or detection logic, update that service too.
  // The paid_search.conflicting_negative_keywords_google check calls findConflicts() directly.
  async checkConflictingNegativeKeywords(customerId: string): Promise<ConflictCheckResult> {
    const { status: accountStatus, name: accountName } = await this.getAccountInfo(customerId);
    if (accountStatus !== 2 && String(accountStatus) !== 'ENABLED') {
      return { conflicts: [], accountName: customerId, skipped: true, skipReason: `account status: ${accountStatus} (not ENABLED)` };
    }

    const { conflicts, positivesConsidered } = await this.findConflicts(customerId);
    if (positivesConsidered === 0) {
      return { conflicts: [], accountName, skipped: true, skipReason: 'no [SB] campaigns with enabled keywords' };
    }

    // The report's rows keep their original fields; the identifiers are for the check only.
    return {
      conflicts: conflicts.map((c) => ({
        campaignName: c.campaignName,
        adGroupName: c.adGroupName,
        blockedKeyword: c.blockedKeyword,
        blockedMatchType: c.blockedMatchType,
        negativeKeyword: c.negativeKeyword,
        negativeMatchType: c.negativeMatchType,
        negativeSource: c.negativeSource,
      })),
      accountName,
      skipped: false,
    };
  }

  /**
   * The detection without the account pre-check: every [SB] positive against every negative in
   * scope for its ad group and campaign, with the identifiers of both sides. Throws when any
   * query fails (NO_DATA_TO_DISPLAY reads as no rows). The options are the check's spec rules
   * (ignore paused or removed negatives, strip "+" from negatives); the SEM report passes none.
   */
  async findConflicts(
    customerId: string,
    options: { enabledNegativesOnly?: boolean; stripNegativePlus?: boolean } = {},
  ): Promise<ConflictDetection> {
    const strip = options.stripNegativePlus ?? false;
    const [positiveRows, adGroupNegRows, campaignNegRows, listNegRows] = await Promise.all([
      this.getEnabledPositiveKeywords(customerId),
      this.getAdGroupNegativeKeywords(customerId, options.enabledNegativesOnly),
      this.getCampaignNegativeKeywords(customerId, options.enabledNegativesOnly),
      this.getNegativeListKeywords(customerId),
    ]);

    // Only check [SB] campaigns
    const sbPositives = positiveRows.filter((r: any) =>
      String(r.campaign?.name ?? '').toLowerCase().startsWith('[sb]')
    );

    // Negatives indexed by the ad group / campaign they apply to, in query order.
    const adGroupNegs = groupBy(adGroupNegRows, (neg) => neg.ad_group?.id);
    const campaignNegs = groupBy(campaignNegRows, (neg) => neg.campaign?.id);
    const listNegs = groupBy(listNegRows, (neg) => neg.campaignId);

    const conflicts: KeywordConflict[] = [];

    for (const pos of sbPositives) {
      const posText: string = pos.ad_group_criterion?.keyword?.text ?? '';
      const posMatchType: string = pos.ad_group_criterion?.keyword?.match_type ?? '';
      const campaignId: number = pos.campaign?.id;
      const adGroupId: number = pos.ad_group?.id;
      const campaignName: string = pos.campaign?.name ?? '';
      const adGroupName: string = pos.ad_group?.name ?? '';
      const ids = {
        campaignId: String(campaignId),
        adGroupId: String(adGroupId),
        positiveResourceName: String(pos.ad_group_criterion?.resource_name ?? ''),
        positiveCriterionId: String(pos.ad_group_criterion?.criterion_id ?? ''),
      };

      // Check ad-group-level negatives for this ad group
      for (const neg of adGroupNegs.get(String(adGroupId)) ?? []) {
        const negText: string = neg.ad_group_criterion?.keyword?.text ?? '';
        const negMatchType: string = neg.ad_group_criterion?.keyword?.match_type ?? '';
        if (isBlocked(posText, negText, negMatchType, strip)) {
          conflicts.push({ campaignName, adGroupName, blockedKeyword: posText, blockedMatchType: posMatchType, negativeKeyword: negText, negativeMatchType: negMatchType, negativeSource: `Ad Group: ${adGroupName}`,
            ...ids, negativeResourceName: String(neg.ad_group_criterion?.resource_name ?? ''), negativeLevel: 'ad_group' });
        }
      }

      // Check campaign-level negatives for this campaign
      for (const neg of campaignNegs.get(String(campaignId)) ?? []) {
        const negText: string = neg.campaign_criterion?.keyword?.text ?? '';
        const negMatchType: string = neg.campaign_criterion?.keyword?.match_type ?? '';
        if (isBlocked(posText, negText, negMatchType, strip)) {
          conflicts.push({ campaignName, adGroupName, blockedKeyword: posText, blockedMatchType: posMatchType, negativeKeyword: negText, negativeMatchType: negMatchType, negativeSource: `Campaign: ${campaignName}`,
            ...ids, negativeResourceName: String(neg.campaign_criterion?.resource_name ?? ''), negativeLevel: 'campaign' });
        }
      }

      // Check shared negative list keywords attached to this campaign
      for (const neg of listNegs.get(String(Number(campaignId))) ?? []) {
        if (isBlocked(posText, neg.text, neg.matchType, strip)) {
          conflicts.push({ campaignName, adGroupName, blockedKeyword: posText, blockedMatchType: posMatchType, negativeKeyword: neg.text, negativeMatchType: neg.matchType, negativeSource: neg.listName,
            ...ids, negativeResourceName: neg.resourceName, negativeLevel: 'shared_set', sharedSetId: String(neg.sharedSetId), sharedSetName: neg.listName });
        }
      }
    }

    return { conflicts, positivesConsidered: sbPositives.length };
  }
}

export const googleAdsConflictingNegativesService = new GoogleAdsConflictingNegativesService();
