// apps/server/src/modules/checks/checks/duplicate-reporting-label-microsoft/check.ts
//
// Duplicate Reporting Label (Microsoft): Active Microsoft Ads campaigns carrying two or more
// `reporting_` labels, so the cost-of-sale alerts count their spend under two tiers. The
// Microsoft half of the legacy duplicate-reporting-label alert, which never worked (its report
// request had no measure column, 2017 NoMeasureSelected, read as clean on every account).
// Spec: https://statbid.atlassian.net/wiki/spaces/sb/pages/968949784
//
// Run outcomes (spec, Flagging logic and Run Recording):
//   every bing_accounts row ended within the last 7 days → success, no findings (closes)
//   AccountLifeCycleStatus not Active                   → skipped
//   any Campaign Management fault, incl. one batch      → failed (thrown)
//   no Active campaign with ≥2 reporting_ labels        → success, no findings (closes);
//                                                         paused-only duplicates are logged
//   ≥1 Active campaign with ≥2                          → success, medium finding
//   … but the 30-day spend report failed                → partial, affected_spend_30d unset

import type {
  CheckModule,
  CheckRunContext,
  DuplicateReportingLabelMicrosoftPayload,
  IssueCheckDefinition,
  IssueRunResult,
  MicrosoftLabelledCampaign,
  MicrosoftAdsAccountTarget,
  MicrosoftDuplicateLabelCampaign,
} from '@argos/types';
import { log } from '../../../../utils/log';
import { getAccountLifeCycleStatus, microsoftAdsAccessToken } from '../../services/microsoft-ads';
import { listMicrosoftAdsAccountTargets } from '../../services/targets';
import { readAccountLabels } from './services/campaign-labels';
import { campaignSpend30d } from './services/spend';

const MODULE = 'duplicate_reporting_label_microsoft';

// Copied from the spec's Check definition table.
export const DUPLICATE_REPORTING_LABEL_MICROSOFT: IssueCheckDefinition = {
  checkKey: 'paid_search.duplicate_reporting_label_microsoft',
  module: 'paid_search',
  area: 'structure_hygiene',
  issueClass: 'data_gap',
  grain: 'account',
  sourceSystem: 'microsoft_ads',
  primaryMeasureKey: 'duplicate_campaign_count',
  blocksTrust: true,
  blocksReports: [],
  staleAfterDays: 10,
  nextStep:
    'Campaigns in this Microsoft account carry more than one `reporting_` label, so every cost-of-sale alert reading ' +
    'them matches an ambiguous tier. Open each campaign named in the issue in Microsoft Advertising, decide which tier ' +
    'it belongs to, and remove the other `reporting_` label.',
};

/** Spec, Issue identity: `bing/{account_id}`, digits only. */
export const microsoftAccountEntityId = (accountId: string) => `bing/${accountId}`;

const RATIONALE_CAMPAIGN_LIMIT = 5;

const dollars = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

// One title form, identical to the Google twin's (spec, Example output).
function titleFor(websiteName: string, campaigns: MicrosoftLabelledCampaign[], spend: number | null): string {
  const n = campaigns.length;
  // The spec's form says "two"; a campaign with three would make that untrue.
  const allTwo = campaigns.every((c) => c.reportingLabels.length === 2);
  const what = allTwo ? 'two reporting_ labels' : 'more than one reporting_ label';
  const head = `${websiteName}: ${n.toLocaleString('en-US')} ${n === 1 ? 'campaign carries' : 'campaigns carry'} ${what}${n === 1 || !allTwo ? '' : ' each'}`;
  if (spend === null) return head;
  return `${head}, so ${dollars(spend)} of 30-day spend is counted under ${allTwo ? 'two tiers' : 'more than one tier'}`;
}

function rationaleFor(active: MicrosoftLabelledCampaign[], paused: MicrosoftLabelledCampaign[], spend: number | null): string {
  const n = active.length;
  const who = `${n === 1 ? 'One active campaign' : `${n.toLocaleString('en-US')} active campaigns`} in this Microsoft account`;
  const sameSet = active.every((c) => c.reportingLabels.join('\n') === active[0]!.reportingLabels.join('\n'));
  let text: string;
  if (sameSet) {
    const labels = active[0]!.reportingLabels;
    text = `${who} ${n === 1 ? 'carries' : 'each carry'} ${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}.`;
  } else {
    const listed = active
      .slice(0, RATIONALE_CAMPAIGN_LIMIT)
      .map((c) => `${c.campaignName} (${c.reportingLabels.join(' + ')})`)
      .join('; ');
    const more = n > RATIONALE_CAMPAIGN_LIMIT ? `; and ${n - RATIONALE_CAMPAIGN_LIMIT} more` : '';
    text = `${who} carry more than one reporting_ label: ${listed}${more}.`;
  }
  text +=
    spend === null
      ? ` ${n === 1 ? 'Its' : 'Their'} 30-day spend could not be read this run.`
      : ` ${n === 1 ? 'Its' : 'Their'} ${dollars(spend)} of 30-day spend is attributed to every tier ${n === 1 ? 'it carries' : 'they carry'}.`;
  if (paused.length > 0) {
    const budgetPaused = paused.filter((c) => c.status.startsWith('Budget')).length;
    text +=
      ` ${paused.length.toLocaleString('en-US')} non-active ${paused.length === 1 ? 'campaign also carries' : 'campaigns also carry'} duplicates and ` +
      `${paused.length === 1 ? 'is' : 'are'} listed in the issue` +
      (budgetPaused > 0 ? `; ${budgetPaused} of them ${budgetPaused === 1 ? 'is' : 'are'} budget-paused and can still spend.` : '.');
  }
  return text;
}

async function evaluate(target: MicrosoftAdsAccountTarget, ctx: CheckRunContext): Promise<IssueRunResult> {
  const sourceDataAsof = ctx.startedAt;
  if (target.ended) {
    log.info(MODULE, `${target.accountId}: account ended in Client Management`);
    return { findings: [], sourceDataAsof };
  }

  const accessToken = await microsoftAdsAccessToken(ctx);
  const lifeCycle = await getAccountLifeCycleStatus(target.accountId, accessToken);
  if (lifeCycle !== 'Active') return { skipped: `AccountLifeCycleStatus=${lifeCycle}` };

  // Throws on any Campaign Management fault: the run fails and closes nothing.
  const { campaignsChecked, duplicates } = await readAccountLabels(target.accountId, accessToken);
  const active = duplicates.filter((c) => c.status === 'Active');
  const paused = duplicates.filter((c) => c.status !== 'Active');

  if (active.length === 0) {
    if (paused.length > 0) {
      // Spec: "Only paused campaigns carry two or more → no issue, recorded in the run payload."
      // A clean run has no payload, so it is recorded in the log.
      log.info(
        MODULE,
        `${target.accountId}: ${paused.length} non-active campaign(s) carry duplicate reporting_ labels, no issue raised`,
        { campaigns: paused.map((c) => ({ id: c.campaignId, name: c.campaignName, status: c.status, labels: c.reportingLabels })) },
      );
    }
    return { findings: [], sourceDataAsof };
  }

  let spendById: Map<string, number> | null = null;
  let spendError: string | null = null;
  try {
    spendById = await campaignSpend30d(target.accountId, accessToken);
  } catch (error) {
    spendError = errorMessage(error);
    log.warn(MODULE, `${target.accountId}: 30-day spend report failed`, undefined, error);
  }

  const withSpend = (c: MicrosoftLabelledCampaign): MicrosoftDuplicateLabelCampaign => ({
    ...c,
    spend30d: spendById ? (spendById.get(c.campaignId) ?? 0) : null,
  });
  const campaigns = active.map(withSpend);
  const inactiveCampaigns = paused.map(withSpend);
  const affectedSpend = spendById ? Math.round(campaigns.reduce((sum, c) => sum + c.spend30d!, 0) * 100) / 100 : null;

  const payload: DuplicateReportingLabelMicrosoftPayload = {
    accountId: target.accountId,
    campaigns,
    inactiveCampaigns,
    campaignsChecked,
    spendUnavailableReason: spendError,
    websites: target.websites,
  };
  const measures: Record<string, number> = { duplicate_campaign_count: active.length };
  if (affectedSpend !== null) measures.affected_spend_30d = affectedSpend;

  return {
    sourceDataAsof,
    findings: [
      {
        entityId: microsoftAccountEntityId(target.accountId),
        severity: 'medium',
        title: titleFor(target.websiteName, active, affectedSpend),
        rationale: rationaleFor(active, paused, affectedSpend),
        measures,
        payload,
      },
    ],
    ...(spendError ? { partial: `30-day spend report failed: ${spendError}` } : {}),
  };
}

export const duplicateReportingLabelMicrosoftCheck: CheckModule<MicrosoftAdsAccountTarget> = {
  meta: {
    id: 'duplicate_reporting_label_microsoft',
    name: 'Duplicate Reporting Label (Microsoft Ads)',
    description: 'Flags Microsoft Ads accounts where an active campaign carries two or more reporting_ labels, so its spend is counted under two tiers.',
    dataSource: 'microsoft_ads',
    issue: DUPLICATE_REPORTING_LABEL_MICROSOFT,
    defaultSchedule: { frequency: 'weekly', time: '07:00', weekdays: [1] },
    slackTagRole: 'sem_analyst',
  },
  listTargets: () => listMicrosoftAdsAccountTargets(DUPLICATE_REPORTING_LABEL_MICROSOFT.checkKey),
  evaluate,
  formatSlackMessage: ({ finding }, target) => {
    const payload = finding.payload as DuplicateReportingLabelMicrosoftPayload;
    const lines = payload.campaigns
      .slice(0, 10)
      .map((c) => `• ${c.campaignName} (${c.campaignId}): ${c.reportingLabels.join(' + ')}`);
    if (payload.campaigns.length > 10) lines.push(`• …and ${payload.campaigns.length - 10} more`);
    return {
      text: `${finding.title} — ${target.clientName}`,
      mrkdwn:
        `⚠️ *${finding.title} — ${target.clientName}* (Microsoft Ads ${target.accountId})\n\n${finding.rationale}\n\n` +
        `${lines.join('\n')}\n\n${DUPLICATE_REPORTING_LABEL_MICROSOFT.nextStep}`,
    };
  },
};
