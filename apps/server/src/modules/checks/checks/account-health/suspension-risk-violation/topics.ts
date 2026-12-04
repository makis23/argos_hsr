// apps/server/src/modules/checks/checks/account-health/suspension-risk-violation/topics.ts
//
// The 13 listed policy topics and their tiers, decided 5 October 2026 (spec, "The topic list").
// policy_topic_entries.topic is a free string that Google may change at any time, so these are
// matched as exact strings and any other topic is recorded, never flagged.

import type { SuspensionRiskTier } from '@argos/types';

export const LISTED_TOPICS: Record<string, { tier: SuspensionRiskTier; publishedPolicy: string }> = {
  // Published, three-strikes tier.
  UNAPPROVED_SUBSTANCES: { tier: 'three_strikes', publishedPolicy: 'Unapproved substances' },
  MISLEADING_AD_DESIGN: { tier: 'three_strikes', publishedPolicy: 'Misleading ad design' },
  CLICKBAIT: { tier: 'three_strikes', publishedPolicy: 'Clickbait' },
  OTHER_WEAPONS: { tier: 'three_strikes', publishedPolicy: 'Other Weapons' },
  GUNS: { tier: 'three_strikes', publishedPolicy: 'Guns, gun parts and related products' },
  // Published, egregious tier (both mapped to Malicious software by us).
  SITE_VIOLATES_POLICY: { tier: 'egregious', publishedPolicy: 'Malicious software' },
  COMPROMISED_SITE: { tier: 'egregious', publishedPolicy: 'Malicious software' },
  // Nearest published policy, by our mapping.
  CONSUMER_FINANCE: { tier: 'three_strikes', publishedPolicy: 'Personal loans' },
  UNIDENTIFIED_BUSINESS: { tier: 'three_strikes', publishedPolicy: 'Enabling dishonest behaviour' },
  ADULT_CONTENT: { tier: 'egregious', publishedPolicy: 'Sexually explicit content' },
  NON_FAMILY_SAFE: { tier: 'egregious', publishedPolicy: 'Sexually explicit content' },
  PRESCRIPTION_DRUG_SALE: { tier: 'egregious', publishedPolicy: 'Promotion of unauthorized pharmacies' },
  THIRD_PARTY_CONSUMER_TECHNICAL_SUPPORT: { tier: 'egregious', publishedPolicy: 'Unacceptable business practices' },
};

/** 'MISLEADING_AD_DESIGN' → 'Misleading Ad Design', as in the spec's example titles. */
export const topicLabel = (topic: string) =>
  topic
    .toLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
