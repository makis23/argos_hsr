// packages/types/src/sem/sem-budgets/index.ts

export interface MonthlyBudget {
  month: string; // YYYY-MM
  amount: number;
}

export interface MonthlyCost {
  month: string; // YYYY-MM
  cost: number;
}

export interface DailyCost {
  date: string; // YYYY-MM-DD
  cost: number;
}

export interface SiteBreakdown {
  siteId: string;
  siteName: string;
  budgets: {
    google: MonthlyBudget[];
    microsoft: MonthlyBudget[];
  };
  costs: {
    google: MonthlyCost[];
    microsoft: MonthlyCost[];
  };
  /**
   * Same months as `costs`, keyed to the current-year month the spend is compared against:
   * October 2025 spend appears under `2026-10`.
   */
  lastYearCosts: {
    google: MonthlyCost[];
    microsoft: MonthlyCost[];
  };
  /**
   * True for the synthetic entry holding spend the account total carries but no site claims —
   * campaigns with no site label. It is not a real website, so it carries no budget and is
   * excluded from any count of sites.
   */
  isResidual?: boolean;
}

export interface BudgetData {
  budgets: {
    google: MonthlyBudget[];
    microsoft: MonthlyBudget[];
  };
  costs: {
    google: MonthlyCost[];
    microsoft: MonthlyCost[];
  };
  lastYearCosts: {
    google: MonthlyCost[];
    microsoft: MonthlyCost[];
  };
  dailyCosts: {
    google: DailyCost[];
    microsoft: DailyCost[];
  };
  lastYearDailyCosts: {
    google: DailyCost[];
    microsoft: DailyCost[];
  };
  sites?: SiteBreakdown[]; // per-site breakdown, only present when websiteId === 'ALL'
}

export interface BudgetDataRequest {
  websiteId: string;
  clientId: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
}

// Moved from apps/server/src/modules/sem/sem-budgets/services/buildNoSiteLabelSection.ts, apps/client/src/modules/sem/sem-budgets/SemBudgets.tsx

export interface SiteCosts {
  costs: { google: MonthlyCost[]; microsoft: MonthlyCost[]; };
  lastYearCosts: { google: MonthlyCost[]; microsoft: MonthlyCost[]; };
}

export interface NoSiteLabelSection {
  siteId: string;
  siteName: string;
  budgets: { google: MonthlyBudget[]; microsoft: MonthlyBudget[]; };
  costs: { google: MonthlyCost[]; microsoft: MonthlyCost[]; };
  lastYearCosts: { google: MonthlyCost[]; microsoft: MonthlyCost[]; };
  isResidual: true;
}

/** What the account total and the unattributed rows amount to for one year of the report. */
export interface UnattributedYear {
  google: Record<string, number>;
  microsoftAccount: Record<string, number>;
}

export type ComparisonMode = 'budget' | 'lastYear';
