// apps/server/src/modules/checks/checks/conflicting-negative-keywords/check.ts
//
// Conflicting Negative Keywords (Google Ads): an enabled keyword in an [SB] campaign whose text
// is matched by a negative in scope for it — on its ad group, its campaign, or a shared list
// attached to the campaign. One issue per keyword × matching negative. The check states the
// overlap and the keyword's traffic; it never claims the keyword is blocked (spec, 2 Oct probe:
// half the "total blocks" still serve). Ported from the legacy conflicting-negative-keywords-google
// alert; the detection is shared with the SEM Conflicting Negative Keywords report.
// Spec: https://statbid.atlassian.net/wiki/spaces/sb/pages/966262785
//
// Run outcomes (spec, Run Recording + Implementation "success-on-empty"):
//   every query answered, conflicts            → success, one finding per conflict
//   every query answered, none (or no [SB] kw) → success, no findings (closes)
//   not ENABLED / not under the manager        → skipped
//   any query fails                            → failed (thrown)
//   every row ended within the last 7 days     → success, no findings (closes)

import { enums } from 'google-ads-api';
import type {
  CheckModule,
  CheckRunContext,
  ConflictingNegativeKeywordPayload,
  GoogleAdsAccountTarget,
  IssueCheckDefinition,
  IssueFinding,
  IssueRunResult,
  KeywordConflict,
} from '@argos/types';
import { log } from '../../../../utils/log';
import { googleAdsConflictingNegativesService } from '../../../shared/negative-keywords/google-ads';
import { asError, customerStatusName, managerStatuses } from '../../services/google-ads';
import { listGoogleAdsAccountTargets } from '../../services/targets';
import { criterionKey, keywordImpressions30d } from './services/impressions';

// Copied from the spec's Check definition table.
export const CONFLICTING_NEGATIVE_KEYWORDS: IssueCheckDefinition = {
  checkKey: 'paid_search.conflicting_negative_keywords_google',
  module: 'paid_search',
  area: 'structure_hygiene',
  issueClass: 'anomaly',
  grain: 'keyword',
  sourceSystem: 'google_ads',
  primaryMeasureKey: 'impressions_30d',
  blocksTrust: false,
  blocksReports: [],
  staleAfterDays: 10,
  nextStep:
    "A negative keyword in this campaign matches one of the account's own keywords. Open the campaign in Google Ads, " +
    'find the negative named in the issue, and either remove it, narrow its match type, or confirm the overlap is intended.',
};

const LOG_MODULE = 'conflicting_negative_keywords_google';

const matchTypeName = (value: string | number) =>
  (enums.KeywordMatchType as Record<number, string>)[Number(value)] ?? String(value);

const impressionsPhrase = (n: number) =>
  n === 0 ? 'no impressions' : `${n.toLocaleString('en-US')} impression${n === 1 ? '' : 's'}`;

const WHERE_TITLE = {
  ad_group: 'an ad group negative',
  campaign: 'a campaign negative',
  shared_set: 'a negative in a shared list',
} as const;

function whereRationale(c: KeywordConflict): string {
  if (c.negativeLevel === 'ad_group') return `on the ad group “${c.adGroupName}”`;
  if (c.negativeLevel === 'campaign') return `on the campaign “${c.campaignName}”`;
  return `in the shared list “${c.sharedSetName}” (attached to the campaign “${c.campaignName}”)`;
}

async function evaluate(target: GoogleAdsAccountTarget, ctx: CheckRunContext): Promise<IssueRunResult> {
  const sourceDataAsof = ctx.startedAt;
  if (target.ended) {
    log.info(LOG_MODULE, `${target.customerId}: account ended in Client Management`);
    return { findings: [], sourceDataAsof };
  }

  const account = (await managerStatuses(ctx)).get(target.customerId);
  if (!account) return { skipped: 'Account is not among the manager account’s customer_client children' };
  if (account.status !== enums.CustomerStatus.ENABLED) {
    return { skipped: `customer_client.status=${account.status} (${customerStatusName(account.status)})` };
  }

  let conflicts: KeywordConflict[];
  try {
    ({ conflicts } = await googleAdsConflictingNegativesService.findConflicts(target.customerId, {
      enabledNegativesOnly: true, // spec, Edge Cases: a paused negative is a phantom conflict
      stripNegativePlus: true, // spec: strip "+" on both sides
    }));
  } catch (error) {
    throw asError(error, 'Keyword and negative keyword queries failed');
  }
  // No [SB] keywords, or none matched: the account answered, so the run succeeds and closes.
  if (conflicts.length === 0) return { findings: [], sourceDataAsof };

  let impressions: Awaited<ReturnType<typeof keywordImpressions30d>>;
  try {
    impressions = await keywordImpressions30d(target.customerId, conflicts.map((c) => c.positiveCriterionId ?? ''), new Date());
  } catch (error) {
    throw asError(error, 'keyword_view impressions query failed');
  }

  const findings: IssueFinding[] = conflicts.map((c) => {
    const traffic = impressions.byCriterion.get(criterionKey(c.adGroupId ?? '', c.positiveCriterionId ?? ''));
    const impressions30d = traffic?.impressions ?? 0;
    const servedLastDay = traffic?.servedLastDay ?? false;
    const level = c.negativeLevel ?? 'shared_set';
    const positiveMatch = matchTypeName(c.blockedMatchType);
    const negativeMatch = matchTypeName(c.negativeMatchType);

    const payload: ConflictingNegativeKeywordPayload = {
      customerId: target.customerId,
      positive: {
        resourceName: c.positiveResourceName ?? '',
        criterionId: c.positiveCriterionId ?? '',
        text: c.blockedKeyword,
        matchType: positiveMatch,
        adGroupId: c.adGroupId ?? '',
        adGroupName: c.adGroupName,
        campaignId: c.campaignId ?? '',
        campaignName: c.campaignName,
      },
      negative: {
        resourceName: c.negativeResourceName ?? '',
        text: c.negativeKeyword,
        matchType: negativeMatch,
        level,
        sharedSetId: c.sharedSetId ?? null,
        sharedSetName: c.sharedSetName ?? null,
      },
      impressions30d,
      servedLastDay,
      windowLastDay: impressions.lastDay,
      conflictsOnAccount: conflicts.length,
      websites: target.websites,
    };

    const title =
      `${target.clientName} keyword “${c.blockedKeyword}”, ${impressionsPhrase(impressions30d)} in 30 days, ` +
      `is matched by ${WHERE_TITLE[level]}`;
    const rationale =
      `The ${negativeMatch.toLowerCase()} negative “${c.negativeKeyword}” ${whereRationale(c)} matches the text of the ` +
      `${positiveMatch.toLowerCase()} keyword “${c.blockedKeyword}” in ad group “${c.adGroupName}”. ` +
      (impressions30d === 0
        ? 'The keyword took no impressions in the last 30 days.'
        : `The keyword took ${impressionsPhrase(impressions30d)} in the last 30 days` +
          (servedLastDay ? ', including the last day of the window, so the overlap is not stopping it.' : '.')) +
      ` This account has ${conflicts.length.toLocaleString('en-US')} such overlap${conflicts.length === 1 ? '' : 's'} in total.`;

    return {
      entityId: c.positiveResourceName ?? '',
      discriminator: c.negativeResourceName ?? '',
      // Spec severity rule: traffic in the last 30 days → medium; none → low. Capped at medium.
      severity: impressions30d > 0 ? 'medium' : 'low',
      title,
      rationale,
      measures: { impressions_30d: impressions30d, conflicts_on_account: conflicts.length },
      payload,
    };
  });

  return { findings, sourceDataAsof };
}

export const conflictingNegativeKeywordsCheck: CheckModule<GoogleAdsAccountTarget> = {
  meta: {
    id: 'conflicting_negative_keywords_google',
    name: 'Conflicting Negative Keywords (Google Ads)',
    description: 'Flags enabled [SB] keywords whose text is matched by a negative keyword on their ad group, campaign or an attached shared list.',
    dataSource: 'google_ads',
    issue: CONFLICTING_NEGATIVE_KEYWORDS,
    // The legacy slot in cron.yaml: every Monday 06:20 UTC.
    defaultSchedule: { frequency: 'weekly', time: '06:20', weekdays: [1] },
    slackTagRole: 'sem_analyst',
  },
  listTargets: () => listGoogleAdsAccountTargets(CONFLICTING_NEGATIVE_KEYWORDS.checkKey),
  evaluate,
  formatSlackMessage: ({ finding }, target) => ({
    text: `${finding.title} — ${target.websiteName}`,
    mrkdwn: `⚠️ *${finding.title}* (${target.customerId})\n\n${finding.rationale}\n\n${CONFLICTING_NEGATIVE_KEYWORDS.nextStep}`,
  }),
};
