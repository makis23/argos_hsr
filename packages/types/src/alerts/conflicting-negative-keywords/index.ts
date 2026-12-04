// packages/types/src/alerts/conflicting-negative-keywords/index.ts

/** Where a negative keyword lives: on the ad group, on the campaign, or in a shared negative list. */
export type NegativeKeywordLevel = 'ad_group' | 'campaign' | 'shared_set';

export interface KeywordConflict {
  campaignName: string;
  adGroupName: string;
  blockedKeyword: string;
  blockedMatchType: string | number;
  negativeKeyword: string;
  negativeMatchType: number | string;
  negativeSource: string;
  // Identifiers, set by findConflicts() only. The SEM report's rows never carry them.
  campaignId?: string;
  adGroupId?: string;
  /** The positive keyword's ad_group_criterion resource name. */
  positiveResourceName?: string;
  positiveCriterionId?: string;
  /** The matching negative's ad_group_criterion / campaign_criterion / shared_criterion resource name. */
  negativeResourceName?: string;
  negativeLevel?: NegativeKeywordLevel;
  sharedSetId?: string;
  sharedSetName?: string;
}

export interface ConflictCheckResult {
  conflicts: KeywordConflict[];
  accountName: string;
  skipped: boolean;
  skipReason?: string;
}

/** findConflicts(): every conflict with its identifiers, and how many [SB] positives were compared. */
export interface ConflictDetection {
  conflicts: KeywordConflict[];
  positivesConsidered: number;
}
