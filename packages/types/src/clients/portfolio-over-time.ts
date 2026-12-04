// packages/types/src/clients/portfolio-over-time.ts

export type PortfolioOverTimeViewLevel = 'client' | 'website';

export type PortfolioOverTimeMetric =
  | 'impressions'
  | 'clicks'
  | 'conversions'
  | 'convValue';

/** Which clients the report covers. Website level filters on the owning client. */
export type PortfolioOverTimeClientStatus = 'active' | 'inactive' | 'all';

export type PortfolioOverTimeRangePreset =
  | 'ytd'
  | 'last52Weeks'
  | 'last13Weeks'
  | 'custom';

export interface PortfolioOverTimeFilters {
  viewLevel: PortfolioOverTimeViewLevel;
  metric: PortfolioOverTimeMetric;
  clientStatus: PortfolioOverTimeClientStatus;
  /** Inclusive, YYYY-MM-DD. Snapped back to its Monday server-side. */
  startDate: string;
  /** Inclusive, YYYY-MM-DD. */
  endDate: string;
}

/**
 * One entity (client or website) in one week, paired with the same week
 * one year earlier. The prior week is always `weekStart` minus 364 days,
 * which keeps weekdays aligned Monday-to-Monday.
 */
export interface PortfolioOverTimeRow {
  entityId: string;
  entityName: string;
  /** Monday of the current-year week, YYYY-MM-DD. */
  weekStart: string;
  /** Monday of the prior-year week, YYYY-MM-DD. */
  priorWeekStart: string;
  currentValue: number;
  priorValue: number;
  /** Null when priorValue is zero — the change is undefined, not 100%. */
  yoyPercent: number | null;
  accountIds: string[];
}

/** Portfolio-wide aggregates for a single week, used by the chart. */
export interface PortfolioOverTimeWeekSummary {
  weekStart: string;
  priorWeekStart: string;
  currentTotal: number;
  priorTotal: number;
  /** Volume-weighted: computed from the portfolio totals. */
  sumYoyPercent: number | null;
  /** Median of the per-entity yoyPercent values, ignoring nulls. */
  medianYoyPercent: number | null;
  /** Entities with a defined yoyPercent that week (the median's sample size). */
  entityCount: number;
  /**
   * True when the week is cut short by the requested end date. The prior-year
   * week is truncated identically, so yoyPercent stays comparable — but the
   * raw totals are not a full week and should be read as such.
   */
  isPartial: boolean;
}

/** A Google Ads account that errored during the run, and who it belongs to. */
export interface PortfolioOverTimeFailedAccount {
  /** Digits only, as queried. Format for display at the edge. */
  accountId: string;
  /** The client or website the account sits under, per the run's view level. */
  entityName: string;
}

export interface PortfolioOverTimeMeta {
  accountsQueried: number;
  accountsFailed: number;
  /** The accounts behind `accountsFailed`, so a failure is actionable. */
  failedAccounts: PortfolioOverTimeFailedAccount[];
  /** Actual span queried after snapping to week boundaries. */
  currentStartDate: string;
  currentEndDate: string;
  priorStartDate: string;
  priorEndDate: string;
}

export interface PortfolioOverTimeResponse {
  rows: PortfolioOverTimeRow[];
  weeks: PortfolioOverTimeWeekSummary[];
  meta: PortfolioOverTimeMeta;
}
