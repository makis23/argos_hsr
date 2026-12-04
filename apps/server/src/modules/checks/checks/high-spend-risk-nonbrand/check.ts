// apps/server/src/modules/checks/checks/high-spend-risk-nonbrand/check.ts
//
// High Spend Risk Non-Brand: an ENABLED non-brand, non-PMax campaign whose daily budget is more
// than three times its biggest day in 28, while it runs over its cost-of-sale target. The budget
// headroom is what it could start spending without anyone changing a setting, and the overshoot
// means that spend would not pay for itself.
// Spec: https://statbid.atlassian.net/wiki/spaces/sb/pages/965214211
//
// Dry run, 9 October 2026: 91 non-brand campaigns with spend, 41 under the $50 peak floor, 3 under
// 10% of the account average, 46 at or under 3x peak, 1 raised — Weaver's
// [SB] Tier B: (LS) Non-Brand AIMax High Value, a $700 budget against a $91.08 peak, 7.7x, with
// $427 of headroom. That reproduces the 2 October figures exactly.
//
// Two things a reviewer should know, both measured rather than assumed:
//
//   - The account average is taken over the NON-BRAND campaigns only. Including the account's
//     brand campaigns raises Weaver's average from $854.59 to $2,997.28, lifts the 10% floor from
//     $85.46 to $299.73, and the check then raises nothing at all. See detect.ts.
//   - The single finding clears that floor by $5.62. The whole output of this check sits 6% above
//     a gate, so the volume is not stable.
//
// Not resolved, and flagged in the PR: the spec's own open question asks whether this should be a
// check at all or a measure on High Budget To Spend Ratio, "needs Andrew, before either is built".
// Measured 9 October 2026: this check raises 1 campaign and that campaign is also 1 of the 30
// raised by High Budget To Spend Ratio, so today it raises nothing the other does not.
//
// Run outcomes (spec, Run Recording):
//   every google_accounts row ended within the last 7 days → success, no findings (closes)
//   the campaign query returned, including zero rows       → success
//   reporting_targets or the lag table unreadable          → partial (opens and updates, never closes)
//   the campaign or label query failed                     → failed (thrown)

import type {
  CheckModule,
  CheckRunContext,
  GoogleAdsAccountTarget,
  HighSpendRiskPayload,
  IssueCheckDefinition,
  IssueFinding,
  IssueRunResult,
} from '@argos/types';
import { log } from '../../../../utils/log';
import { listGoogleAdsAccountTargets } from '../../services/targets';
import { detect, PEAK_RATIO } from './detect';
import { lagFactors, tierTargets } from './services/argos';
import { accountLabels, campaignDays } from './services/google-ads';

const MODULE = 'high_spend_risk_nonbrand';

/** Spec, Lookback Period: 28 days ending yesterday. Four whole weeks. */
const WINDOW_DAYS = 28;

/** Spec, Severity Rule. Two routes to high; both bands are provisional. */
export const HIGH_HEADROOM = 500;
export const HIGH_COS_RATIO = 1.25;

export const HIGH_SPEND_RISK_NONBRAND: IssueCheckDefinition = {
  checkKey: 'paid_search.high_spend_risk_nonbrand',
  module: 'paid_search',
  area: 'budget_spend',
  issueClass: 'anomaly',
  grain: 'campaign',
  sourceSystem: 'google_ads',
  primaryMeasureKey: 'budget_headroom',
  blocksTrust: false,
  blocksReports: [],
  staleAfterDays: 10,
  nextStep:
    'This non-brand campaign is over its cost-of-sale target and its budget is several times the most it ' +
    'has ever spent in a day, so there is room for it to get much worse. Bring the budget down to roughly ' +
    'three times its peak day while you fix the efficiency.',
};

const iso = (date: Date) => date.toISOString().slice(0, 10);
const dollars = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const percent = (n: number) => `${(n * 100).toFixed(n < 0.1 ? 1 : 0)}%`;
const round = (n: number, places = 2) => Math.round(n * 10 ** places) / 10 ** places;

async function evaluate(
  target: GoogleAdsAccountTarget,
  ctx: CheckRunContext,
): Promise<IssueRunResult> {
  const end = new Date(ctx.startedAt.getTime() - 86_400_000);
  const start = new Date(ctx.startedAt.getTime() - WINDOW_DAYS * 86_400_000);
  const sourceDataAsof = end;

  if (target.ended) {
    log.info(MODULE, `${target.customerId}: account ended in Client Management`);
    return { findings: [], sourceDataAsof };
  }

  const labels = await accountLabels(target.customerId);
  const campaigns = await campaignDays(target.customerId, iso(start), iso(end), labels);
  if (campaigns.length === 0) return { findings: [], sourceDataAsof };

  const websiteIds = [target.websiteId, ...target.websites.map((w) => w.websiteId)].filter(
    (id, index, all) => all.indexOf(id) === index,
  );

  let targets;
  let lag;
  try {
    [targets, lag] = await Promise.all([tierTargets(websiteIds), lagFactors(target.customerId)]);
  } catch (error) {
    return {
      findings: [],
      sourceDataAsof,
      partial: `Argos read failed: ${String((error as Error)?.message ?? error)}`,
    };
  }
  if (!targets.anyRows) {
    return {
      findings: [],
      sourceDataAsof,
      partial: `no reporting_targets rows for website ${target.websiteId}, so no campaign can be judged`,
    };
  }

  const detection = detect(campaigns, targets.usable, targets.raw, lag, iso(end));
  const floor = round(detection.accountAverageDailySpend * 0.1);

  const findings: IssueFinding[] = detection.findings.map((found) => {
    const headroom = round(found.budgetHeadroom);
    const payload: HighSpendRiskPayload = {
      accountId: target.customerId,
      clientName: target.clientName,
      websiteName: target.websiteName,
      campaignId: found.campaign.campaignId,
      campaignName: found.campaign.name,
      channelType: found.campaign.channelType,
      campaignUrl: `https://ads.google.com/aw/campaigns/settings?campaignId=${found.campaign.campaignId}&__e=${target.customerId}`,
      currentDailyBudget: round(found.campaign.dailyBudget),
      peakDailySpend: round(found.peakDailySpend),
      peakDate: found.peakDate,
      suggestedDailyBudget: Math.round(PEAK_RATIO * found.peakDailySpend),
      budgetToPeakRatio: round(found.budgetToPeakRatio),
      currentCos: round(found.currentCos, 4),
      targetCos: found.targetCos,
      tierName: found.tierName,
      accountAverageDailySpend: round(detection.accountAverageDailySpend),
      accountShareFloor: floor,
      skipped: detection.skipped,
    };

    const over = found.cosRatio - 1;
    return {
      entityId: found.campaign.resourceName,
      severity: headroom >= HIGH_HEADROOM || found.cosRatio >= HIGH_COS_RATIO ? 'high' : 'medium',
      // The board has no client or website column, so the title leads with the website.
      title:
        `${target.websiteName}: ${found.campaign.name} is ${percent(over)} over its cost-of-sale target with a ` +
        `${dollars(found.campaign.dailyBudget)} budget against a ${dollars(found.peakDailySpend)} peak day`,
      rationale:
        `This campaign is set to spend up to ${dollars(found.campaign.dailyBudget)} a day against a peak day of ` +
        `${dollars(found.peakDailySpend)} on ${found.peakDate}, so it could take ${found.budgetToPeakRatio.toFixed(1)} ` +
        'times its largest day before the cap stops it. It is also running ' +
        `${percent(over)} over its ${percent(found.targetCos)} cost-of-sale target, so the spend it could take is ` +
        'spend that is not paying for itself.',
      measures: {
        budget_headroom: headroom,
        budget_to_peak_ratio: round(found.budgetToPeakRatio),
        cos_ratio: round(found.cosRatio, 4),
      },
      payload,
    };
  });

  return { findings, sourceDataAsof };
}

export const highSpendRiskNonbrandCheck: CheckModule<GoogleAdsAccountTarget> = {
  meta: {
    id: 'high_spend_risk_nonbrand',
    name: 'High Spend Risk Non-Brand',
    description:
      'Flags non-brand campaigns over their cost-of-sale target whose budget is more than three times their peak day.',
    dataSource: 'google_ads',
    issue: HIGH_SPEND_RISK_NONBRAND,
    // Spec: weekly, alongside High Budget To Spend Ratio. Both read the same campaigns from
    // opposite directions and should be read together.
    defaultSchedule: { frequency: 'weekly', time: '06:00', weekdays: [1] },
    slackTagRole: 'sem_analyst',
  },
  listTargets: () => listGoogleAdsAccountTargets(HIGH_SPEND_RISK_NONBRAND.checkKey),
  evaluate,
  formatSlackMessage: ({ finding }, target) => ({
    text: `${finding.title} — ${target.clientName}`,
    mrkdwn: `⚠️ *${finding.title} — ${target.clientName}*\n\n${finding.rationale}\n\n${HIGH_SPEND_RISK_NONBRAND.nextStep}`,
  }),
};
