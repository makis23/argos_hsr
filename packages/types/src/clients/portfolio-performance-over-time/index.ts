// packages/types/src/clients/portfolio-performance-over-time/index.ts

// Moved from apps/server/src/modules/clients/portfolio-performance-over-time/services/weekGrid.ts, apps/client/src/modules/clients/portfolio-performance-over-time/services/overTimeService.ts

export interface WeekGridEntry {
  weekStart: string;
  priorWeekStart: string;
  /** Cut short by the requested end date rather than running a full 7 days. */
  isPartial: boolean;
}

export interface WeekGrid {
  weeks: WeekGridEntry[];
  currentStartDate: string;
  currentEndDate: string;
  priorStartDate: string;
  priorEndDate: string;
}

export type LagMap = Record<
  string,
  { lag_days: number[]; search_lag: number[]; shopping_lag: number[] }
>;
