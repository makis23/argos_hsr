// packages/types/src/client-management/index.ts

/** Ad channel as used throughout Client Management. */
export type AdsChannel = 'google' | 'microsoft';

/**
 * A campaign reduced to only what label-state derivation needs, so Google and
 * Microsoft can share one derivation function.
 */
export type NormalizedCampaignStatus = 'enabled' | 'paused' | 'removed';

export interface NormalizedCampaign {
  status: NormalizedCampaignStatus;
  labels: string[];
}

/** A reporting label discovered in an ads account, with the `reporting_` prefix stripped. */
export interface ReportingLabel {
  label: string;
  channel: AdsChannel;
  /** True when at least one non-removed campaign carrying this label is enabled. */
  hasEnabledCampaigns: boolean;
}

/**
 * An ads account whose labels could not be read. Sent alongside the labels from
 * GET /websites/:id/reporting-labels as `unreadableAccounts`: while any account is
 * unreadable, the label list is incomplete and no saved target can be called orphaned.
 */
export interface UnreadableAdsAccount {
  account_id: string;
  channel: AdsChannel;
  /** The ads API's reason, for display. */
  reason: string;
}

/** A COS target row as stored in `reporting_targets`. `target` is NULL for exCOS. */
export interface ReportingTarget {
  tier_name: string;
  target: string | null;
  channel: AdsChannel;
}

/**
 * How a label and a saved target line up.
 * - matched:      live label with a saved target
 * - no-db-record: live label with no saved target
 * - inactive:     live label whose campaigns are all paused
 * - orphaned:     saved target with no live label
 */
export type ReportingLabelState = 'matched' | 'no-db-record' | 'inactive' | 'orphaned';

/** Raw Bing campaign entity. `status` is Bing's own string, not yet normalized. */
export interface BingCampaignWithLabels {
  id: string;
  name: string;
  status: string;
  labels: string[];
}
