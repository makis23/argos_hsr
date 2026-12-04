// apps/server/src/modules/checks/checks/campaign-without-negative-list-microsoft/check.ts
//
// Campaign Without Negative List (Microsoft): an Active [SB] Microsoft Ads campaign with no
// negative keyword list associated. The Microsoft twin of campaign-without-negative-list. Ported
// from the legacy campaign-without-negative-list-microsoft alert, which has never produced an
// issue: it calls GetSharedEntityAssociationsByCampaignIds, not a v13 operation, so every account
// faults and the run reports an all-clear. One issue per campaign (the legacy alert keyed on the
// account). Spec: https://statbid.atlassian.net/wiki/spaces/sb/pages/965967875
//
// Scope: bing_accounts' own start/end dates (listMicrosoftAdsAccountTargets), never the Google row.
//
// Run outcomes (spec, Run Recording):
//   every bing_accounts row ended within the last 7 days → success, no findings (closes)
//   no Active [SB] campaign survives the filters         → success, no findings (closes; spec recommendation, as the Google twin)
//   any SOAP call or the spend report fails              → failed (thrown)
//   both calls returned                                  → success, one finding per uncovered campaign

import type {
  CampaignWithoutNegativeListMicrosoftPayload,
  CheckModule,
  CheckRunContext,
  IssueCheckDefinition,
  IssueFinding,
  IssueRunResult,
  MicrosoftAdsAccountTarget,
} from '@argos/types';
import { log } from '../../../../utils/log';
import { microsoftAdsAccessToken } from '../../services/microsoft-ads';
import { listMicrosoftAdsAccountTargets } from '../../services/targets';
import { campaignsWithNegativeList, listCampaigns, negativeListNames } from './services/campaign-management';
import { campaignTypeName, isConsideredCampaign } from './services/filters';
import { campaignSpend30d } from './services/spend';

const MODULE = 'campaign_without_negative_list_microsoft';

// Copied from the spec's Check definition table.
export const CAMPAIGN_WITHOUT_NEGATIVE_LIST_MICROSOFT: IssueCheckDefinition = {
  checkKey: 'paid_search.campaign_without_negative_list_microsoft',
  module: 'paid_search',
  area: 'structure_hygiene',
  issueClass: 'absence',
  grain: 'campaign',
  sourceSystem: 'microsoft_ads',
  primaryMeasureKey: 'cost_30d',
  blocksTrust: false,
  blocksReports: [],
  staleAfterDays: 10,
  nextStep:
    'This campaign has no negative keyword list associated. In Microsoft Advertising, open the campaign and associate ' +
    'the negative keyword list that applies to it.',
};

/** Spec, Severity Rule (provisional band, the same as the Google twin's). */
export const HIGH_COST_30D = 1000;

const dollars = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

async function evaluate(target: MicrosoftAdsAccountTarget, ctx: CheckRunContext): Promise<IssueRunResult> {
  const sourceDataAsof = ctx.startedAt;
  if (target.ended) {
    log.info(MODULE, `${target.accountId}: account ended in Client Management`);
    return { findings: [], sourceDataAsof };
  }

  const accessToken = await microsoftAdsAccessToken(ctx);
  const considered = (await listCampaigns(target.accountId, accessToken)).filter(isConsideredCampaign);
  if (considered.length === 0) return { findings: [], sourceDataAsof };

  const covered = await campaignsWithNegativeList(target.accountId, accessToken, considered.map((c) => c.campaignId));
  const flagged = considered.filter((c) => !covered.has(c.campaignId));
  if (flagged.length === 0) return { findings: [], sourceDataAsof };

  const [lists, spend] = await Promise.all([
    negativeListNames(target.accountId, accessToken),
    campaignSpend30d(target.accountId, accessToken),
  ]);

  const findings: IssueFinding[] = flagged.map((campaign) => {
    const cost = Math.round((spend.get(campaign.campaignId) ?? 0) * 100) / 100;
    const payload: CampaignWithoutNegativeListMicrosoftPayload = {
      campaignId: campaign.campaignId,
      campaignName: campaign.name,
      campaignType: campaignTypeName(campaign.campaignType),
      accountId: target.accountId,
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
        `${target.websiteName}: campaign “${campaign.name}” has no negative keyword list associated, ` +
        `and spent ${dollars(cost)} over the last 30 days`,
      rationale:
        `This campaign spent ${dollars(cost)} over the last 30 days with no negative keyword list associated, ` +
        'so none of the account’s exclusions applied to that spend. Microsoft reports nothing about the gap. ' +
        (lists.length > 0
          ? `The account owns ${lists.length === 1 ? '1 negative keyword list' : `${lists.length} negative keyword lists`}; this campaign is not associated with any of them.`
          : 'The account owns no negative keyword list, so one has to be created first.'),
      measures: { cost_30d: cost, negative_lists_available: lists.length },
      payload,
    };
  });

  return { findings, sourceDataAsof };
}

export const campaignWithoutNegativeListMicrosoftCheck: CheckModule<MicrosoftAdsAccountTarget> = {
  meta: {
    id: 'campaign_without_negative_list_microsoft',
    name: 'Campaign Without Negative List (Microsoft Ads)',
    description: 'Flags Active [SB] Microsoft Ads campaigns with no negative keyword list associated.',
    dataSource: 'microsoft_ads',
    issue: CAMPAIGN_WITHOUT_NEGATIVE_LIST_MICROSOFT,
    // Spec: weekly, matching the Google twin (Monday 05:10) so a client's two accounts report together.
    defaultSchedule: { frequency: 'weekly', time: '05:20', weekdays: [1] },
    slackTagRole: 'sem_analyst',
  },
  listTargets: () => listMicrosoftAdsAccountTargets(CAMPAIGN_WITHOUT_NEGATIVE_LIST_MICROSOFT.checkKey),
  evaluate,
  formatSlackMessage: ({ finding }, target) => ({
    text: `${finding.title} — ${target.clientName}`,
    mrkdwn: `⚠️ *${finding.title} — ${target.clientName}* (Microsoft Ads ${target.accountId})\n\n${finding.rationale}\n\n${CAMPAIGN_WITHOUT_NEGATIVE_LIST_MICROSOFT.nextStep}`,
  }),
};
