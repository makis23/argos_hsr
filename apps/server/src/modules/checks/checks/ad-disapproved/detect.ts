// apps/server/src/modules/checks/checks/ad-disapproved/detect.ts
//
// The spec's rule, as pure functions: which items are candidates, the ad group rule, the
// 100-impression threshold, severity, the frozen window and the three title forms.

import { enums } from 'google-ads-api';
import type {
  AdDisapprovedDecision as Decision,
  AdDisapprovedGroupCounts as AdGroupCounts,
  AdDisapprovedItem,
  AdDisapprovedMetrics,
} from '@argos/types';

export const IMPRESSION_THRESHOLD = 100;
export const WINDOW_DAYS = 30;
const DAY_MS = 86_400_000;

// Someone has already acted and is waiting on Google (spec, Exclusions).
const EXCLUDED_REVIEW = new Set<number>([enums.PolicyReviewStatus.REVIEW_IN_PROGRESS, enums.PolicyReviewStatus.UNDER_APPEAL]);
// "Approved here means APPROVED, APPROVED_LIMITED or AREA_OF_INTEREST_ONLY."
const APPROVED = new Set<number>([
  enums.PolicyApprovalStatus.APPROVED,
  enums.PolicyApprovalStatus.APPROVED_LIMITED,
  enums.PolicyApprovalStatus.AREA_OF_INTEREST_ONLY,
]);

/** DISAPPROVED and neither in review nor under appeal. APPROVED_LIMITED is still serving. */
export const isCandidate = (item: AdDisapprovedItem) =>
  item.approvalStatus === enums.PolicyApprovalStatus.DISAPPROVED && !EXCLUDED_REVIEW.has(item.reviewStatus);

/** Per ad group: its enabled ads, how many are approved and how many disapproved. */
export function adGroupCounts(ads: AdDisapprovedItem[]): Map<string, AdGroupCounts> {
  const counts = new Map<string, AdGroupCounts>();
  for (const ad of ads) {
    const c = counts.get(ad.groupId) ?? { enabled: 0, approved: 0, disapproved: 0 };
    c.enabled++;
    if (APPROVED.has(ad.approvalStatus)) c.approved++;
    if (ad.approvalStatus === enums.PolicyApprovalStatus.DISAPPROVED) c.disapproved++;
    counts.set(ad.groupId, c);
  }
  return counts;
}

/** metrics: the window's numbers (zeros when the item had no rows); null when the query failed. */
export function decide(item: AdDisapprovedItem, metrics: AdDisapprovedMetrics | null, group: AdGroupCounts | null): Decision {
  const noApprovedAd = item.kind === 'ad' && group !== null && group.approved === 0;
  const overThreshold = metrics !== null && metrics.impressions >= IMPRESSION_THRESHOLD;
  const severity: Decision['severity'] = noApprovedAd || (metrics !== null && metrics.conversionValue > 0) ? 'high' : 'medium';
  return { raise: noApprovedAd || overThreshold, noApprovedAd, overThreshold, severity };
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The 30 days before `firstSeen` ('YYYY-MM-DD'): firstSeen − 30 to firstSeen − 1, inclusive. */
export function metricsWindow(firstSeen: string): { start: string; end: string } {
  const day = Date.parse(`${firstSeen}T00:00:00Z`);
  return { start: isoDay(day - WINDOW_DAYS * DAY_MS), end: isoDay(day - DAY_MS) };
}

// ── Wording ──────────────────────────────────────────────────────────────────

const words = (name: string) => name.toLowerCase().replace(/_/g, ' ');
const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const FIELD_WORDS: Record<string, string> = {
  YOUTUBE_VIDEO: 'video',
  MARKETING_IMAGE: 'image',
  SQUARE_MARKETING_IMAGE: 'square image',
  PORTRAIT_MARKETING_IMAGE: 'portrait image',
  TALL_PORTRAIT_MARKETING_IMAGE: 'tall portrait image',
};

/** 'Responsive search ad', 'Performance Max video'. */
export function itemLabel(item: AdDisapprovedItem): string {
  if (item.kind === 'asset') return `Performance Max ${FIELD_WORDS[item.itemType] ?? words(item.itemType)}`;
  const type = words(item.itemType);
  return capitalise(type.endsWith(' ad') ? type : `${type} ad`);
}

const TOPIC_NAMES: Record<string, string> = {
  HEALTHCARE: 'Healthcare & Medicines',
  MALWARE: 'Malicious Software',
};

/** DESTINATION_NOT_WORKING → Destination Not Working. */
export const topicName = (topic: string) =>
  TOPIC_NAMES[topic] ?? topic.toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

/** 'Destination Not Working', 'Trademark and Misrepresentation', 'Trademark and 2 other policies'. */
export function topicsText(item: AdDisapprovedItem): string {
  const names = [...new Set(item.topics.map((t) => topicName(t.topic)))];
  if (names.length === 0) return 'an unstated policy';
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]} and ${names.length - 1} other policies`;
}

/**
 * The spec's three title forms. The ad group form wins when both rules hold, and is the only form
 * when the metrics query failed; the title never prints a number the run could not read.
 */
export function title(
  website: string,
  item: AdDisapprovedItem,
  decision: Decision,
  metrics: AdDisapprovedMetrics | null,
  group: AdGroupCounts | null,
): string {
  const topic = topicsText(item);
  if (decision.noApprovedAd) {
    const where = `"${item.groupName}"`;
    if (!group || group.enabled <= 1) {
      return `${website}: the only ad in ${where} is disapproved for ${topic}, so the ad group cannot serve`;
    }
    return `${website}: every ad in ${where} is disapproved, this one for ${topic}, so the ad group cannot serve`;
  }
  const where = item.kind === 'asset' ? `"${item.groupName}"` : `"${item.campaignName}"`;
  return (
    `${website}: ${itemLabel(item)} in ${where} disapproved for ${topic}, ` +
    `was serving ${(metrics?.impressions ?? 0).toLocaleString('en-US')} impressions a month`
  );
}

/** Plain-language reason for the issue. */
export function rationale(
  item: AdDisapprovedItem,
  decision: Decision,
  metrics: AdDisapprovedMetrics | null,
  group: AdGroupCounts | null,
): string {
  const thing = item.kind === 'asset' ? 'This Performance Max asset' : 'This ad';
  const reason = `It is disapproved for ${topicsText(item)}`;
  const served = metrics
    ? ` In the 30 days before it was first seen disapproved it served ${metrics.impressions.toLocaleString('en-US')} impressions` +
      (metrics.conversionValue > 0
        ? ` and earned $${Math.round(metrics.conversionValue).toLocaleString('en-US')} in conversion value.`
        : ' with no conversion value.')
    : ' Its impressions could not be read this run.';
  if (decision.noApprovedAd) {
    const lead =
      !group || group.enabled <= 1
        ? 'This ad was the only one in its ad group.'
        : `None of the ${group.enabled} enabled ads in its ad group is approved.`;
    return `${lead} ${reason}, so nothing in the ad group can serve.${served}`;
  }
  return `${thing} has stopped serving. ${reason}.${served}`;
}
