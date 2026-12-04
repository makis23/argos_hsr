// apps/server/src/modules/checks/checks/duplicate-reporting-label/check.ts
//
// Duplicate Reporting Label (Google): an ENABLED campaign carrying two or more `reporting_`
// labels belongs to two COS tiers at once, so every cost-of-sale alert reading it gets an
// ambiguous tier. The Google half of the legacy duplicate-reporting-label alert, which keeps
// running in parallel until this one is signed off. The Microsoft half is its own check.
// Spec: https://statbid.atlassian.net/wiki/spaces/sb/pages/969015338
//
// Run outcomes (spec, Flagging logic and Run Recording):
//   no campaign with ≥2 reporting_ labels             → success, no findings (closes)
//   ≥1 ENABLED campaign with ≥2                        → success, medium finding
//   … 30-day cost query failed                         → partial, finding without affected_spend_30d
//   only paused / removed campaigns with ≥2            → success, no findings (logged)
//   account not ENABLED or not among manager children  → skipped
//   label, campaign or manager query failed            → failed (thrown)
//   every row ended within the last 7 days             → success, no findings (closes)

import { enums } from 'google-ads-api';
import type {
  CheckModule,
  CheckRunContext,
  DuplicateReportingLabelCampaign,
  DuplicateReportingLabelPayload,
  GoogleAdsAccountTarget,
  GoogleCampaignReportingLabels,
  IssueCheckDefinition,
  IssueRunResult,
} from '@argos/types';
import { log } from '../../../../utils/log';
import { asError, customerStatusName, describeGoogleAdsError, managerStatuses } from '../../services/google-ads';
import { accountEntityId, listGoogleAdsAccountTargets } from '../../services/targets';
import { readCampaignReportingLabels, readCost30d } from './services/google-ads';

// Copied from the spec's Check definition table.
export const DUPLICATE_REPORTING_LABEL: IssueCheckDefinition = {
  checkKey: 'paid_search.duplicate_reporting_label',
  module: 'paid_search',
  area: 'structure_hygiene',
  issueClass: 'data_gap',
  grain: 'account',
  sourceSystem: 'google_ads',
  primaryMeasureKey: 'duplicate_campaign_count',
  blocksTrust: true,
  blocksReports: [],
  staleAfterDays: 10,
  nextStep:
    'Campaigns in this account carry more than one `reporting_` label, so every cost-of-sale alert reading them ' +
    'matches an ambiguous tier. Open each campaign named in the issue, decide which tier it belongs to, and remove ' +
    'the other `reporting_` label.',
};

// Google Ads code that groups campaigns by reporting_ label (code search, 5 Oct 2026). The spec's
// open question "which alerts read these labels" is answered from this list, not from the spec.
const LABEL_READERS = [
  'elevated-spend',
  'high-budget-ratio',
  'high-spend-risk-nonbrand',
  'budget-constrained',
  'brand-search-underperforming',
  'conversion-rate-drop',
  'cpc-spike',
  'inefficient-pmax-spend',
  'impressions-dropped-to-zero',
  'SEM Same Day Spend',
  'SEM Metrics Vitals',
];

const campaignStatusName = (status: number) =>
  (enums.CampaignStatus as Record<number, string>)[status] ?? `UNRECOGNISED_${status}`;
const dollars = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

function titleFor(websiteName: string, campaigns: DuplicateReportingLabelCampaign[], spend: number | null): string {
  const n = campaigns.length;
  // The spec's form says "two"; a campaign with three would make that untrue.
  const allTwo = campaigns.every((c) => c.reportingLabels.length === 2);
  const what = allTwo ? 'two reporting_ labels' : 'more than one reporting_ label';
  const head = `${websiteName}: ${n.toLocaleString('en-US')} ${n === 1 ? 'campaign carries' : 'campaigns carry'} ${what}${n === 1 || !allTwo ? '' : ' each'}`;
  if (spend === null) return head;
  return `${head}, so ${dollars(spend)} of 30-day spend is counted under ${allTwo ? 'two tiers' : 'more than one tier'}`;
}

function rationaleFor(
  campaigns: DuplicateReportingLabelCampaign[],
  inactive: DuplicateReportingLabelCampaign[],
  spend: number | null,
): string {
  const n = campaigns.length;
  const labelSet = (c: DuplicateReportingLabelCampaign) => [...c.reportingLabels].sort().join(' | ');
  const shared = campaigns.every((c) => labelSet(c) === labelSet(campaigns[0]!));
  const labels = campaigns[0]!.reportingLabels;
  const subject = n === 1 ? 'One enabled campaign in this account carries' : `${n.toLocaleString('en-US')} enabled campaigns in this account`;
  let text = shared
    ? `${subject}${n === 1 ? '' : ' each carry'} ${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}.`
    : `${subject}${n === 1 ? '' : ' carry'} more than one reporting_ label: ` +
      campaigns.slice(0, 5).map((c) => `${c.campaignName} (${c.reportingLabels.join(', ')})`).join('; ') +
      (n > 5 ? `; and ${n - 5} more.` : '.');
  text +=
    spend !== null
      ? ` ${n === 1 ? 'Its' : 'Their'} ${dollars(spend)} of 30-day spend is attributed to more than one tier by every cost-of-sale alert.`
      : ' Their 30-day spend could not be read this run.';
  if (inactive.length > 0) {
    text += ` ${inactive.length} paused or removed ${inactive.length === 1 ? 'campaign also carries' : 'campaigns also carry'} duplicates; resuming one adds it to this issue.`;
  }
  return text;
}

async function evaluate(target: GoogleAdsAccountTarget, ctx: CheckRunContext): Promise<IssueRunResult> {
  const sourceDataAsof = ctx.startedAt;
  if (target.ended) {
    log.info('duplicate_reporting_label', `${target.customerId}: account ended in Client Management`);
    return { findings: [], sourceDataAsof };
  }

  const account = (await managerStatuses(ctx)).get(target.customerId);
  if (!account) return { skipped: 'Account is not among the manager account’s customer_client children' };
  if (account.status !== enums.CustomerStatus.ENABLED) {
    return { skipped: `customer_client.status=${account.status} (${customerStatusName(account.status)})` };
  }

  let campaigns: GoogleCampaignReportingLabels[];
  try {
    campaigns = await readCampaignReportingLabels(target.customerId);
  } catch (error) {
    throw asError(error, 'Label or campaign query failed');
  }

  const duplicates = campaigns.filter((c) => c.reportingLabels.length > 1);
  if (duplicates.length === 0) return { findings: [], sourceDataAsof };

  let cost: Map<string, number> | null = null;
  let costError: string | null = null;
  try {
    cost = await readCost30d(target.customerId, duplicates.map((c) => c.campaignId));
  } catch (error) {
    costError = describeGoogleAdsError(error);
  }

  const toPayload = (c: GoogleCampaignReportingLabels): DuplicateReportingLabelCampaign => ({
    campaignId: c.campaignId,
    campaignName: c.campaignName,
    status: campaignStatusName(c.status),
    reportingLabels: c.reportingLabels,
    spend30d: cost ? cost.get(c.campaignId) ?? 0 : null,
  });
  const enabled = duplicates.filter((c) => c.status === enums.CampaignStatus.ENABLED).map(toPayload);
  const inactive = duplicates.filter((c) => c.status !== enums.CampaignStatus.ENABLED).map(toPayload);

  if (enabled.length === 0) {
    // Not the issue (spec): a paused campaign spends nothing and a removed one cannot resume.
    log.info('duplicate_reporting_label', `${target.customerId}: duplicates only on paused or removed campaigns`, {
      campaigns: inactive.map((c) => ({ id: c.campaignId, name: c.campaignName, status: c.status, labels: c.reportingLabels })),
    });
    return { findings: [], sourceDataAsof };
  }

  const spend = cost ? enabled.reduce((sum, c) => sum + (c.spend30d ?? 0), 0) : null;
  const measures: Record<string, number> = { duplicate_campaign_count: enabled.length };
  if (spend !== null) measures.affected_spend_30d = Math.round(spend * 100) / 100;

  const payload: DuplicateReportingLabelPayload = {
    customerId: target.customerId,
    descriptiveName: account.descriptiveName,
    campaigns: enabled,
    inactiveCampaigns: inactive,
    spendUnavailableReason: costError,
    labelReaders: LABEL_READERS,
    websites: target.websites,
  };

  return {
    sourceDataAsof,
    findings: [
      {
        entityId: accountEntityId(target.customerId),
        severity: 'medium',
        title: titleFor(target.websiteName, enabled, spend),
        rationale: rationaleFor(enabled, inactive, spend),
        measures,
        payload,
      },
    ],
    ...(costError ? { partial: `30-day cost unavailable: ${costError}` } : {}),
  };
}

export const duplicateReportingLabelCheck: CheckModule<GoogleAdsAccountTarget> = {
  meta: {
    id: 'duplicate_reporting_label',
    name: 'Duplicate Reporting Label (Google Ads)',
    description: 'Flags Google Ads accounts where an enabled campaign carries more than one reporting_ label, so COS alerts match an ambiguous tier.',
    dataSource: 'google_ads',
    issue: DUPLICATE_REPORTING_LABEL,
    // Weekly (spec, How often). Monday 07:00 UTC.
    defaultSchedule: { frequency: 'weekly', time: '07:00', weekdays: [1] },
    slackTagRole: 'sem_analyst',
  },
  listTargets: () => listGoogleAdsAccountTargets(DUPLICATE_REPORTING_LABEL.checkKey),
  evaluate,
  formatSlackMessage: ({ finding }, target) => {
    const payload = finding.payload as DuplicateReportingLabelPayload;
    const lines = payload.campaigns.map((c) => `• ${c.campaignName} (${c.campaignId}): ${c.reportingLabels.join(', ')}`);
    return {
      text: `${finding.title} — ${target.clientName}`,
      mrkdwn:
        `⚠️ *${finding.title} — ${target.clientName}* (${target.customerId})\n\n${finding.rationale}\n\n` +
        `${lines.join('\n')}\n\n${DUPLICATE_REPORTING_LABEL.nextStep}`,
    };
  },
};
