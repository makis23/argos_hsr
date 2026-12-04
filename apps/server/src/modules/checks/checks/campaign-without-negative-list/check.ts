// apps/server/src/modules/checks/checks/campaign-without-negative-list/check.ts
//
// Campaign Without Negative List (Google): an [SB] campaign with no enabled shared negative
// keyword list attached, so none of the account's exclusions apply to its spend. Ported from the
// legacy campaign-without-negative-list-google alert, which keeps running in parallel until this
// one is signed off. One issue per campaign (the legacy alert keyed on the account).
// Spec: https://statbid.atlassian.net/wiki/spaces/sb/pages/965443587
//
// Considered campaigns: ENABLED, name starts [SB], not Demand Gen, not a COS campaign ("cos" as a whole word)
// (services/filters.ts — owner decision 5 Oct 2026, replacing the spec's "contains cos").
//
// Run outcomes (spec, Run Recording, with its success-on-empty recommendation):
//   every query returned                       → success, one finding per uncovered campaign
//   no [SB] campaign survives the filters      → success, no findings (closes)
//   not among the manager's children / not ENABLED → skipped
//   any query failed                           → failed (thrown)
//   every row ended within the last 7 days     → success, no findings (closes)

import { enums } from 'google-ads-api';
import type {
  CampaignWithoutNegativeListPayload,
  CheckModule,
  CheckRunContext,
  GoogleAdsAccountTarget,
  IssueCheckDefinition,
  IssueFinding,
  IssueRunResult,
} from '@argos/types';
import { log } from '../../../../utils/log';
import { customerStatusName, managerStatuses } from '../../services/google-ads';
import { listGoogleAdsAccountTargets } from '../../services/targets';
import { isConsideredCampaign } from './services/filters';
import { campaignsWithNegativeList, cost30d, enabledCampaigns, negativeListNames } from './services/google-ads';

// Copied from the spec's Check definition table.
export const CAMPAIGN_WITHOUT_NEGATIVE_LIST_GOOGLE: IssueCheckDefinition = {
  checkKey: 'paid_search.campaign_without_negative_list_google',
  module: 'paid_search',
  area: 'structure_hygiene',
  issueClass: 'absence',
  grain: 'campaign',
  sourceSystem: 'google_ads',
  primaryMeasureKey: 'cost_30d',
  blocksTrust: false,
  blocksReports: [],
  staleAfterDays: 10,
  nextStep:
    'This campaign has no shared negative keyword list attached. In Google Ads, open the campaign, go to Negative ' +
    'keywords, and attach the list that applies to it.',
};

/** Spec, Severity Rule (provisional band). */
export const HIGH_COST_30D = 1000;

const dollars = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const channelName = (type: number) =>
  (enums.AdvertisingChannelType as unknown as Record<number, string>)[type] ?? `UNRECOGNISED_${type}`;

async function evaluate(target: GoogleAdsAccountTarget, ctx: CheckRunContext): Promise<IssueRunResult> {
  const sourceDataAsof = ctx.startedAt;
  if (target.ended) {
    log.info('campaign_without_negative_list_google', `${target.customerId}: account ended in Client Management`);
    return { findings: [], sourceDataAsof };
  }

  const account = (await managerStatuses(ctx)).get(target.customerId);
  if (!account) return { skipped: 'Account is not among the manager account’s customer_client children' };
  if (account.status !== enums.CustomerStatus.ENABLED) {
    return { skipped: `customer_client.status=${account.status} (${customerStatusName(account.status)})` };
  }

  const considered = (await enabledCampaigns(target.customerId)).filter(isConsideredCampaign);
  if (considered.length === 0) return { findings: [], sourceDataAsof };

  const covered = await campaignsWithNegativeList(target.customerId);
  const flagged = considered.filter((c) => !covered.has(c.campaignId));
  if (flagged.length === 0) return { findings: [], sourceDataAsof };

  const [lists, costs] = await Promise.all([
    negativeListNames(target.customerId),
    cost30d(target.customerId, flagged.map((c) => c.campaignId)),
  ]);

  const findings: IssueFinding[] = flagged.map((campaign) => {
    const cost = Math.round((costs.get(campaign.campaignId) ?? 0) * 100) / 100;
    const payload: CampaignWithoutNegativeListPayload = {
      campaignId: campaign.campaignId,
      campaignName: campaign.name,
      channelType: channelName(campaign.channelType),
      customerId: target.customerId,
      clientName: target.clientName,
      websiteName: target.websiteName,
      cost30d: cost,
      negativeListsAvailable: lists,
    };
    return {
      entityId: campaign.campaignId,
      severity: cost >= HIGH_COST_30D ? 'high' : 'medium',
      // The board has no client or website column, so the title leads with the website.
      title:
        `${target.websiteName}: campaign “${campaign.name}” has no negative keyword list attached, ` +
        `and spent ${dollars(cost)} over the last 30 days`,
      rationale:
        `This campaign spent ${dollars(cost)} over the last 30 days with no shared negative keyword list attached, ` +
        'so none of the account’s exclusions applied to any of that spend. ' +
        (lists.length > 0
          ? `The account owns ${lists.length === 1 ? '1 list' : `${lists.length} lists`} already; this campaign is simply not attached to one.`
          : 'The account owns no enabled negative keyword list, so one has to be created first.'),
      measures: { cost_30d: cost, negative_lists_available: lists.length },
      payload,
    };
  });

  return { findings, sourceDataAsof };
}

export const campaignWithoutNegativeListGoogleCheck: CheckModule<GoogleAdsAccountTarget> = {
  meta: {
    id: 'campaign_without_negative_list_google',
    name: 'Campaign Without Negative List (Google)',
    description: 'Flags [SB] Google Ads campaigns with no shared negative keyword list attached.',
    dataSource: 'google_ads',
    issue: CAMPAIGN_WITHOUT_NEGATIVE_LIST_GOOGLE,
    // Spec: weekly, with the Missing Negative Lists checks.
    defaultSchedule: { frequency: 'weekly', time: '05:10', weekdays: [1] },
    slackTagRole: 'sem_analyst',
  },
  listTargets: () => listGoogleAdsAccountTargets(CAMPAIGN_WITHOUT_NEGATIVE_LIST_GOOGLE.checkKey),
  evaluate,
  formatSlackMessage: ({ finding }, target) => ({
    text: `${finding.title} — ${target.clientName}`,
    mrkdwn: `⚠️ *${finding.title} — ${target.clientName}* (${target.customerId})\n\n${finding.rationale}\n\n${CAMPAIGN_WITHOUT_NEGATIVE_LIST_GOOGLE.nextStep}`,
  }),
};
