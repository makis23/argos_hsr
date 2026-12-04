// apps/server/src/modules/checks/checks/ad-disapproved/check.ts
//
// Ad Disapproved And Not Serving: a live Google Ads ad or Performance Max asset that is
// DISAPPROVED (not in review, not under appeal) and either served 100+ impressions in the 30 days
// before it was first seen, or is an ad whose ad group has no approved ad left. Ported from the
// legacy active-ads-policy-disapprovals alert; nothing is imported from it.
// Spec: https://statbid.atlassian.net/wiki/spaces/sb/pages/955121709
//
// Run outcomes (spec, Run Recording):
//   status and both surfaces read (NO_DATA_TO_DISPLAY = empty) → success
//   surfaces read, a metrics query failed                     → partial: only the ad group rule raises
//   one surface failed                                        → partial: findings from the other
//   every surface failed / manager query failed               → failed (thrown)
//   account not ENABLED                                       → success, no findings (closes)
//   every row ended within the last 7 days                    → success, no findings (closes)
//   not among the manager's children                          → skipped
//
// Not built: per-item website_id from the campaign's site_ label. The runner files every finding
// of a run under the target's website, so on a shared account issues go to the account's pinned
// website (services/targets.ts); the label's website is kept in the payload and the title.

import { enums } from 'google-ads-api';
import type {
  AdDisapprovedItem,
  AdDisapprovedMetrics,
  AdDisapprovedPayload,
  CheckModule,
  CheckRunContext,
  GoogleAdsAccountTarget,
  IssueCheckDefinition,
  IssueFinding,
  IssueRunResult,
} from '@argos/types';
import { log } from '../../../../utils/log';
import { customerStatusName, managerStatuses } from '../../services/google-ads';
import { issueAge } from '../../services/issue-age';
import { listGoogleAdsAccountTargets } from '../../services/targets';
import { adGroupCounts, decide, IMPRESSION_THRESHOLD, isCandidate, itemLabel, metricsWindow, rationale, title } from './detect';
import { itemMetrics, liveAds, liveAssets, siteLabels } from './services/google-ads';

// Copied from the spec's Check definition table. entity_type is one per definition (the writer
// stores definition.grain), so `asset` can't sit beside `ad`: the spec's fallback, `ad` for both,
// with the resource name telling them apart.
export const AD_DISAPPROVED: IssueCheckDefinition = {
  checkKey: 'paid_search.ad_disapproved',
  module: 'paid_search',
  area: 'account_health',
  issueClass: 'policy',
  grain: 'ad',
  sourceSystem: 'google_ads',
  primaryMeasureKey: 'impressions_30d_before',
  blocksTrust: false,
  blocksReports: [],
  staleAfterDays: 3,
  nextStep:
    'Open this ad or asset in Policy Manager and check the copy, the creative and the landing page. If it complies, ' +
    'appeal. If it does not, fix it and resubmit, or remove it. Do not appeal an item you have not changed.',
};

const MODULE = 'ad_disapproved';
const round2 = (n: number) => Math.round(n * 100) / 100;
const formatAccountId = (id: string) => id.replace(/^(\d{3})(\d{3})(\d{4})$/, '$1-$2-$3');
const reasonOf = (error: unknown) => String((error as Error)?.message ?? error);

interface Candidate {
  item: AdDisapprovedItem;
  window: { start: string; end: string };
  metrics: AdDisapprovedMetrics | null;
  metricsUnavailableReason: string | null;
}

/** One metrics query per surface and window; a failure leaves those candidates without metrics. */
async function attachMetrics(customerId: string, candidates: Candidate[], problems: string[]): Promise<void> {
  const groups = new Map<string, Candidate[]>();
  for (const c of candidates) {
    const key = `${c.item.kind}|${c.window.start}|${c.window.end}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  for (const group of groups.values()) {
    const { kind } = group[0]!.item;
    const { start, end } = group[0]!.window;
    try {
      const metrics = await itemMetrics(customerId, kind, group.map((c) => c.item.resourceName), start, end);
      for (const c of group) {
        c.metrics = metrics.get(c.item.resourceName) ?? { impressions: 0, conversions: 0, conversionValue: 0 };
      }
    } catch (error) {
      const reason = reasonOf(error);
      problems.push(reason);
      for (const c of group) c.metricsUnavailableReason = reason;
    }
  }
}

async function evaluate(target: GoogleAdsAccountTarget, ctx: CheckRunContext): Promise<IssueRunResult> {
  // Approval status is current state; the metrics window is frozen separately.
  const sourceDataAsof = ctx.startedAt;
  if (target.ended) {
    log.info(MODULE, `${target.customerId}: account ended in Client Management`);
    return { findings: [], sourceDataAsof };
  }

  const account = (await managerStatuses(ctx)).get(target.customerId);
  if (!account) return { skipped: 'Account is not among the manager account’s customer_client children' };
  if (account.status !== enums.CustomerStatus.ENABLED) {
    // Spec: success with no issues, so a stopped account closes its item issues. Not queried directly.
    log.info(MODULE, `${target.customerId}: customer_client.status=${customerStatusName(account.status)}, nothing serves`);
    return { findings: [], sourceDataAsof };
  }

  // site_ labels only matter on a shared account; without them every item takes the target's website.
  let labels = new Map<string, number>();
  if (target.websites.length > 1) {
    try {
      labels = await siteLabels(target.customerId);
    } catch (error) {
      log.warn(MODULE, `${target.customerId}: site_ labels unreadable, titles use the account's website`, reasonOf(error));
    }
  }

  const [adsRead, assetsRead] = await Promise.allSettled([liveAds(target.customerId, labels), liveAssets(target.customerId, labels)]);
  if (adsRead.status === 'rejected' && assetsRead.status === 'rejected') {
    throw new Error(`Both surfaces failed. ${reasonOf(adsRead.reason)} | ${reasonOf(assetsRead.reason)}`);
  }
  const problems: string[] = [];
  if (adsRead.status === 'rejected') problems.push(reasonOf(adsRead.reason));
  if (assetsRead.status === 'rejected') problems.push(reasonOf(assetsRead.reason));
  const ads = adsRead.status === 'fulfilled' ? adsRead.value : [];
  const assets = assetsRead.status === 'fulfilled' ? assetsRead.value : [];
  const groups = adGroupCounts(ads);

  const candidates: Candidate[] = [];
  for (const item of [...ads, ...assets].filter(isCandidate)) {
    // The window ends on the open issue's first-seen date, or today when none is open.
    const age = await issueAge(AD_DISAPPROVED, target, item.resourceName, ctx.startedAt);
    candidates.push({ item, window: metricsWindow(age.firstSeenDate), metrics: null, metricsUnavailableReason: null });
  }
  await attachMetrics(target.customerId, candidates, problems);

  const findings: IssueFinding[] = [];
  let quiet = 0;
  for (const { item, window, metrics, metricsUnavailableReason } of candidates) {
    const group = item.kind === 'ad' ? groups.get(item.groupId) ?? null : null;
    const decision = decide(item, metrics, group);
    if (!decision.raise) {
      quiet++;
      continue;
    }
    const website =
      target.websites.find((w) => w.websiteId === item.siteLabelWebsiteId)?.websiteName ?? target.websiteName;
    const payload: AdDisapprovedPayload = {
      kind: item.kind,
      surface: item.kind === 'ad' ? 'ad_group_ad' : 'asset_group_asset',
      resourceName: item.resourceName,
      itemId: item.itemId,
      itemType: item.itemType,
      itemLabel: itemLabel(item),
      accountId: formatAccountId(target.customerId),
      campaignId: item.campaignId,
      campaignName: item.campaignName,
      adGroupId: item.kind === 'ad' ? item.groupId : null,
      adGroupName: item.kind === 'ad' ? item.groupName : null,
      assetGroupId: item.kind === 'asset' ? item.groupId : null,
      assetGroupName: item.kind === 'asset' ? item.groupName : null,
      siteLabelWebsiteId: item.siteLabelWebsiteId,
      topics: item.topics,
      approvalStatus: (enums.PolicyApprovalStatus as Record<number, string>)[item.approvalStatus] ?? String(item.approvalStatus),
      reviewStatus: (enums.PolicyReviewStatus as Record<number, string>)[item.reviewStatus] ?? String(item.reviewStatus),
      raisedBy: [
        ...(decision.overThreshold ? (['impressions'] as const) : []),
        ...(decision.noApprovedAd ? (['no_approved_ad'] as const) : []),
      ],
      windowStart: window.start,
      windowEnd: window.end,
      metrics,
      metricsUnavailableReason,
      adGroupEnabledAds: group?.enabled ?? null,
      adGroupApprovedAds: group?.approved ?? null,
    };
    const measures: Record<string, number> = {};
    if (metrics) {
      measures.impressions_30d_before = metrics.impressions;
      measures.conversions_30d_before = round2(metrics.conversions);
      measures.conversion_value_30d_before = round2(metrics.conversionValue);
    }
    findings.push({
      entityId: item.resourceName,
      severity: decision.severity,
      title: title(website, item, decision, metrics, group),
      rationale: rationale(item, decision, metrics, group),
      measures,
      payload,
    });
  }

  log.info(
    MODULE,
    `${target.customerId}: ${ads.length} live ads, ${assets.length} live assets, ${candidates.length} disapproved; ` +
      `${findings.length} raised, ${quiet} below ${IMPRESSION_THRESHOLD} impressions with an approved ad beside them`,
  );
  return problems.length > 0 ? { findings, sourceDataAsof, partial: problems.join('; ') } : { findings, sourceDataAsof };
}

export const adDisapprovedCheck: CheckModule<GoogleAdsAccountTarget> = {
  meta: {
    id: 'ad_disapproved',
    name: 'Ad Disapproved And Not Serving',
    description:
      'Flags live disapproved Google Ads ads and Performance Max assets that were serving real traffic, or that leave their ad group with no approved ad.',
    dataSource: 'google_ads',
    issue: AD_DISAPPROVED,
    // The legacy active_ads_policy_disapprovals slot in cron.yaml.
    defaultSchedule: { frequency: 'daily', time: '04:45', weekdays: null },
    slackTagRole: 'sem_analyst',
  },
  listTargets: () => listGoogleAdsAccountTargets(AD_DISAPPROVED.checkKey),
  evaluate,
  formatSlackMessage: ({ finding }, target) => ({
    text: `${finding.title} — ${target.clientName}`,
    mrkdwn: `⛔ *${finding.title} — ${target.clientName}* (${target.customerId})\n\n${finding.rationale}\n\n${AD_DISAPPROVED.nextStep}`,
  }),
};
