// packages/types/src/jobs/index.ts
export interface JobExecutionResult {
  success: boolean;
  message: string;
  timestamp: string;
  details?: any;
}

export interface AlertExecutionResult extends JobExecutionResult {
  results: AlertResult[];
}

export interface AlertResult {
  entityId: string;
  entityName: string;
  action: 'posted' | 'skipped' | 'failed';
  reason: string;
  messageTs?: string;
}

export interface MuteCheckResult {
  shouldPost: boolean;
  reason: string;
  record: AlertMuteRecord | null;
}

/** A reporting label found in an ads account that matches no saved COS target. */
export interface UnmatchedLabelPerformance {
  /** Full label name including the `reporting_` prefix. */
  label: string;
  spend: number;
  /** Lag-adjusted revenue. */
  revenue: number;
}

export type ShopifyTokenRefreshAction =
  | 'refreshed'
  | 'would-refresh'
  | 'skipped-fresh'
  | 'skipped-no-refresh-token'
  | 'skipped-refresh-token-expired'
  /** Shop domain no longer exists (deleted store) — nothing to refresh, ever. */
  | 'skipped-store-gone'
  | 'failed-exchange'
  | 'failed-persist';

export interface ShopifyTokenRefreshResult {
  shop: string;
  action: ShopifyTokenRefreshAction;
  accessTokenExpiresAt: string | null;
  refreshTokenExpiresAt: string | null;
  detail?: string;
}

export interface ShopifyTokenRefreshSummary {
  dryRun: boolean;
  force: boolean;
  thresholdMinutes: number;
  shopFilter: string | null;
  checked: number;
  refreshed: number;
  wouldRefresh: number;
  skippedFresh: number;
  skippedNoRefreshToken: number;
  skippedRefreshTokenExpired: number;
  skippedStoreGone: number;
  failed: number;
  results: ShopifyTokenRefreshResult[];
}

export interface AlertMuteRecord {
  id: number;
  alert_rule_id: string;
  entity_id: string;
  entity_name: string | null;
  slack_channel_id: string;
  slack_message_ts: string | null;
  mute_flag: number;
  mute_set_at: Date | null;
  muted_by_user_id: string | null;
  created_at: Date;
  updated_at: Date;
}
export * from './issues';
