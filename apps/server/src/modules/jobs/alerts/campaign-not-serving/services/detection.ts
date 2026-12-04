// apps/server/src/modules/jobs/alerts/campaign-not-serving/services/detection.ts
//
// Decides whether an enabled campaign has any path left that can actually serve.
// Pure function of the live snapshot — no API calls, no database, so the rules are testable and
// the failure modes are visible in one place.
// Spec: https://statbid.atlassian.net/wiki/spaces/sb/pages/887750657
import { EVALUATED_CHANNEL_TYPES, ServingSnapshot, CampaignRow } from './google-ads';

/** Which level of the serving path is empty. Drives the wording of the Slack line. */
export type FaultLevel = 'no_asset_groups' | 'no_ad_groups' | 'no_ads' | 'no_listing_groups';

export interface NotServingIssue {
  campaignId: string;
  campaignName: string;
  channelType: string;
  dailyBudget: number;
  faultLevel: FaultLevel;
  /** Human-readable count, e.g. "0 of 4 asset groups enabled". */
  faultDetail: string;
  /** 'YYYY-MM-DD', or null when the campaign had no spend in the trailing window. */
  lastSpendDate: string | null;
}

export interface DetectionResult {
  issues: NotServingIssue[];
  /** Enabled campaigns actually evaluated (excludes skipped types and the build window). */
  campaignsEvaluated: number;
  /** Enabled campaigns skipped, with the reason, for the run log. */
  skipped: Array<{ campaignId: string; campaignName: string; reason: string }>;
}

/** Google's sentinel for "no end date". Treat it as open-ended, never as expired. */
const NO_END_DATE = '2037-12-30';

/**
 * Build window. The Google Ads API exposes no creation timestamp on the campaign resource
 * (verified against the fields this API version accepts — campaign.create_time does not exist),
 * so "recently created" cannot be tested directly; the campaign start date is the closest field a
 * live status query has. A campaign at or one day past its start date is often still being built
 * out, so it is excluded. A campaign whose start date is older than that with nothing enabled
 * beneath it is a genuine fault.
 */
const BUILD_WINDOW_DAYS = 1;

function isoDate(d: Date): string {
  return d.toISOString().split('T')[0]!;
}

export function detectNotServing(
  snapshot: ServingSnapshot,
  today: Date = new Date(),
): DetectionResult {
  const issues: NotServingIssue[] = [];
  const skipped: DetectionResult['skipped'] = [];
  let campaignsEvaluated = 0;

  const todayStr = isoDate(today);
  const buildCutoff = new Date(today);
  buildCutoff.setDate(buildCutoff.getDate() - BUILD_WINDOW_DAYS);
  const buildCutoffStr = isoDate(buildCutoff);

  for (const campaign of snapshot.campaigns) {
    const skip = (reason: string) => {
      skipped.push({
        campaignId: campaign.campaignId,
        campaignName: campaign.campaignName,
        reason,
      });
    };

    if (!EVALUATED_CHANNEL_TYPES.has(campaign.channelType)) {
      skip(`channel type ${campaign.channelType} not evaluated in v1`);
      continue;
    }

    // Past its end date: enabled in name only, and pausing it is housekeeping, not a fault.
    if (campaign.endDate && campaign.endDate !== NO_END_DATE && campaign.endDate < todayStr) {
      skip(`end date ${campaign.endDate} has passed`);
      continue;
    }

    // Build window — see BUILD_WINDOW_DAYS.
    if (campaign.startDate && campaign.startDate >= buildCutoffStr) {
      skip(`start date ${campaign.startDate} is inside the build window`);
      continue;
    }

    const issue = evaluateCampaign(campaign, snapshot);
    if (issue === 'unreadable') {
      skip('serving-path query failed for this account');
      continue;
    }

    campaignsEvaluated++;
    if (issue) issues.push(issue);
  }

  // Largest budget first: that is the campaign losing the most delivery per day.
  issues.sort((a, b) => b.dailyBudget - a.dailyBudget);

  return { issues, campaignsEvaluated, skipped };
}

/**
 * Returns the issue, `null` when the campaign has a working serving path, or 'unreadable' when the
 * query this campaign's verdict depends on failed. A failed query must never read as a fault.
 */
function evaluateCampaign(
  campaign: CampaignRow,
  snapshot: ServingSnapshot,
): NotServingIssue | null | 'unreadable' {
  const base = {
    campaignId: campaign.campaignId,
    campaignName: campaign.campaignName,
    channelType: campaign.channelType,
    dailyBudget: campaign.dailyBudget,
    lastSpendDate: null as string | null,
  };

  if (campaign.channelType === 'PERFORMANCE_MAX') {
    if (snapshot.assetGroupQueryFailed) return 'unreadable';

    const assetGroups = snapshot.assetGroups.get(campaign.campaignId) ?? { total: 0, enabled: 0 };
    if (assetGroups.enabled === 0) {
      return {
        ...base,
        faultLevel: 'no_asset_groups',
        faultDetail: `0 of ${assetGroups.total} asset groups enabled`,
      };
    }

    // Deliberately no listing-group check for PMax. An earlier draft flagged a PMax campaign whose
    // listing-group filters were all UNIT_EXCLUDED, on the reasoning that Shopping had no products
    // left to serve. The first live run showed why that is wrong: three campaigns matched, all
    // named "(No Shopping)" or "(Asset Only)", and all three had spent the previous day. Excluding
    // every product is how an assets-only PMax campaign is built — it still serves text, display
    // and video from its asset groups. An enabled asset group is a serving path, full stop.
    return null;
  }

  if (snapshot.adGroupQueryFailed) return 'unreadable';

  const adGroups = snapshot.adGroups.get(campaign.campaignId) ?? { total: 0, enabled: 0 };
  if (adGroups.enabled === 0) {
    return {
      ...base,
      faultLevel: 'no_ad_groups',
      faultDetail: `0 of ${adGroups.total} ad groups enabled`,
    };
  }

  if (snapshot.adQueryFailed) return 'unreadable';

  const enabledAds = snapshot.adsInEnabledAdGroups.get(campaign.campaignId) ?? 0;
  if (enabledAds === 0) {
    return {
      ...base,
      faultLevel: 'no_ads',
      faultDetail: `${adGroups.enabled} of ${adGroups.total} ad groups enabled, 0 enabled ads inside them`,
    };
  }

  if (campaign.channelType === 'SHOPPING') {
    if (snapshot.shoppingListingQueryFailed) return 'unreadable';

    const listing = snapshot.shoppingListingUnits.get(campaign.campaignId) ?? {
      total: 0,
      enabled: 0,
    };
    if (listing.enabled === 0) {
      return {
        ...base,
        faultLevel: 'no_listing_groups',
        faultDetail:
          listing.total === 0
            ? `${adGroups.enabled} ad group${adGroups.enabled === 1 ? '' : 's'} enabled, no product groups`
            : `${adGroups.enabled} ad group${adGroups.enabled === 1 ? '' : 's'} enabled, 0 of ${listing.total} product groups serving`,
      };
    }
  }

  return null;
}
