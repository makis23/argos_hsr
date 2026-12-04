// packages/types/src/time/profitability/index.ts
import type { WebsiteRole } from '../../clients/website-roles';

/** One version of the forecast rates (hours per $ of invoice) and the CSM monthly limits. */
export interface ForecastRates {
  csmRate: number;
  semAnalystRate: number;
  semSpecialistRate: number;
  seoAnalystRate: number;
  seoSpecialistRate: number;
  csmMinHours: number;
  csmMaxHours: number;
}

/** A website's forecastable invoice for one month, by service line. */
export interface WebsiteForecastInput {
  websiteId: number;
  /** SEM + Feed Management invoice. */
  semInvoice: number;
  seoInvoice: number;
  /** An hourly contract on a line replaces that line's invoice calculation. */
  hourly: { line: 'SEM' | 'SEO'; hours: number } | null;
}

export type ForecastBasis = 'invoice' | 'hourly_contract';

/** Calculated forecast hours for one role on one website in one month. */
export interface RoleForecastRow {
  websiteId: number;
  role: WebsiteRole;
  basis: ForecastBasis;
  /** The invoice the hours came from; null when they came from an hourly contract. */
  invoiceBasis: number | null;
  hours: number;
}

/** A person's stint in a role on a website; effectiveTo exclusive, null while current. */
export interface RoleStint {
  websiteId: number;
  role: WebsiteRole;
  userId: number;
  /** The holder's whole percentage of the role during this stint (100 for a sole holder). */
  splitPct: number;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export type AttributedRole = WebsiteRole | 'UNASSIGNED';

/** Part of one time entry attributed to a website and role. */
export interface AttributedMinutes {
  websiteId: number;
  role: AttributedRole;
  minutes: number;
}

/** What attributing a time entry needs about one client and one month. */
export interface AttributionContext {
  /** Every website of the entry's client. */
  websiteIds: number[];
  /** Role stints on those websites that overlap the month. */
  stints: RoleStint[];
  /** Forecast hours keyed `${websiteId}|${role}`, to split between two non-CSM roles. */
  forecastHours: Map<string, number>;
  /** Each website's total forecast invoice that month (all lines), to split Unassigned time. */
  invoiceByWebsite: Map<number, number>;
}

/** Why part of a month's forecast could not be calculated. */
export interface ForecastInputWarning {
  clientRecordId: number;
  /** 'no-website-split': a multi-website client has a client-level row, so the client is left out.
   *  'unknown-service': a service name that maps to no line; that row is left out. */
  kind: 'no-website-split' | 'unknown-service';
  detail: string;
}

/** One snapshotted forecast row, as the admin screen and report read it. */
export interface RoleForecastSnapshotRow {
  forecastMonth: string;
  clientRecordId: number;
  clientName: string;
  websiteId: number;
  websiteName: string;
  role: WebsiteRole;
  basis: ForecastBasis;
  invoiceBasis: number | null;
  calculatedHours: number;
  overrideHours: number | null;
  overrideReason: string | null;
  overrideByName: string | null;
  /** overrideHours when set, otherwise calculatedHours. */
  effectiveHours: number;
  rateVersionId: number;
}

export interface RoleForecastMonth {
  /** 'YYYY-MM-01' */
  month: string;
  /** False until the month has been snapshotted. */
  snapshotted: boolean;
  /** 'YYYY-MM-DD HH:MM:SS' UTC of the latest run, null before the first. */
  snapshotAtUtc: string | null;
  rows: RoleForecastSnapshotRow[];
}

export interface SnapshotMonthResult {
  month: string;
  rowsWritten: number;
  /** Rows from an earlier run with no source this time, set to 0 hours (re-run only). */
  rowsZeroed: number;
  rateVersionId: number;
  warnings: ForecastInputWarning[];
}

/** A stored rate version. Dates 'YYYY-MM-DD'. */
export interface ForecastRateVersion extends ForecastRates {
  id: number;
  effectiveFrom: string;
  note: string | null;
  createdByName: string | null;
}

/** A website's hourly contract. effectiveTo exclusive; null while current. */
export interface HourlyContract {
  id: number;
  websiteId: number;
  websiteName: string;
  clientName: string;
  serviceLine: 'SEM' | 'SEO';
  contractedHours: number;
  effectiveFrom: string;
  effectiveTo: string | null;
}

// ---- Profitability by Client report (Phase 3) ----

export interface ProfitabilitySettings {
  /** Gross margin % below which a row is flagged; null = flag off. */
  marginTargetPct: number | null;
  /** A role is flagged when actual hours exceed forecast by more than this %... */
  roleOverBudgetPct: number;
  /** ...and by at least this many hours, so a small budget does not flag on a few minutes. */
  roleOverBudgetMinHours: number;
}

export type ProfitabilityFlag =
  | 'margin-below-target'
  | 'role-over-budget'
  | 'forecast-overridden'
  | 'no-forecast'
  | 'no-website-split';

/** Actual vs forecast hours for one role (or Unassigned) on a row. */
export interface RoleHours {
  actualHours: number;
  /** Null for Unassigned, which has no forecast. */
  forecastHours: number | null;
  /** actual - forecast; null when there is no forecast. */
  varianceHours: number | null;
}

/** One report row: a website, a client subtotal, or the portfolio total. */
export interface ProfitabilityRow {
  level: 'website' | 'client' | 'portfolio';
  clientRecordId: number | null;
  clientName: string;
  /** 0 for hours on a client with no website; null on client and portfolio rows. */
  websiteId: number | null;
  websiteName: string | null;
  semInvoice: number;
  seoInvoice: number;
  consultingInvoice: number;
  totalInvoice: number;
  laborCost: number;
  totalHours: number;
  /** laborCost / totalHours; null with no hours. */
  avgCostRate: number | null;
  grossMargin: number;
  /** grossMargin / totalInvoice; null with no invoice. */
  grossMarginPct: number | null;
  /** laborCost / totalInvoice; null with no invoice. */
  costToInvoicePct: number | null;
  roles: Record<AttributedRole, RoleHours>;
  /** Hours by time category code (R3.1's secondary breakdown). */
  hoursByCategory: Record<string, number>;
  flags: ProfitabilityFlag[];
}

export interface ProfitabilityReport {
  /** 'YYYY-MM-01' */
  month: string;
  settings: ProfitabilitySettings;
  /** Client subtotal rows, each followed by its website rows, sorted by client name. */
  clients: Array<{ client: ProfitabilityRow; websites: ProfitabilityRow[] }>;
  portfolio: ProfitabilityRow;
  /** False when the month has not been snapshotted: every forecast is then missing. */
  forecastSnapshotted: boolean;
}

/** One client's headline figures for one month, for the trend view. */
export interface ProfitabilityTrendPoint {
  month: string;
  totalInvoice: number;
  laborCost: number;
  grossMarginPct: number | null;
  totalHours: number;
  forecastHours: number;
}

export interface ProfitabilityTrend {
  months: string[];
  clients: Array<{ clientRecordId: number; clientName: string; points: ProfitabilityTrendPoint[] }>;
  portfolio: ProfitabilityTrendPoint[];
}

/** Everything composing one month's report needs, already read and attributed. */
export interface ProfitabilityInputs {
  month: string;
  settings: ProfitabilitySettings;
  forecastSnapshotted: boolean;
  clientNames: Map<number, string>;
  websites: Array<{ websiteId: number; clientRecordId: number; name: string }>;
  /** Newest-load invoice rows; websiteId 0 is a client-level row that could not be placed. */
  invoices: Array<{ clientRecordId: number; websiteId: number; line: 'SEM' | 'SEO' | 'CONSULTING'; amount: number }>;
  forecasts: Array<{ websiteId: number; role: WebsiteRole; effectiveHours: number; overridden: boolean }>;
  /** Time entries already split by attributeEntry; cost split in the same proportion. */
  attributed: Array<{ clientRecordId: number; websiteId: number; role: AttributedRole; minutes: number; cost: number; categoryCode: string }>;
}

// ---- My Clients (Phase 4) — hours only, never cost (R4.4) ----

/** One client and role a person works on this month. role UNASSIGNED = hours on a client where they hold no role. */
export interface MyClientRow {
  clientRecordId: number;
  clientName: string;
  role: AttributedRole;
  /** Websites of the client where they hold this role this month. */
  websiteCount: number;
  /** Their share of the role's forecast: prorated by the days they hold it this month. Null for UNASSIGNED. */
  forecastHours: number | null;
  /** Hours they have logged to this client and role so far this month. */
  loggedHours: number;
  /** forecast x the share of the month elapsed (today inclusive). Null for UNASSIGNED. */
  expectedByToday: number | null;
  /** forecast - logged, never below 0. Null for UNASSIGNED. */
  remainingHours: number | null;
}

export interface MyClientsView {
  profileId: number;
  displayName: string;
  /** 'YYYY-MM-01' */
  month: string;
  /** 'YYYY-MM-DD' in the person's timezone. */
  today: string;
  /** Share of the month elapsed, today inclusive; 1 for a past month. */
  elapsedShare: number;
  /** False until an admin snapshots the month's forecast: every forecast then reads 0. */
  forecastSnapshotted: boolean;
  rows: MyClientRow[];
  totals: {
    forecastHours: number;
    loggedHours: number;
    expectedByToday: number;
    /** Latest stored 13-week trailing weekly average x weeks in the month; null if none is stored. */
    capacityHours: number | null;
  };
}

/** Someone whose My Clients page the viewer may open: themselves, their coachees, or anyone for an admin. */
export interface MyClientsPerson {
  profileId: number;
  displayName: string;
  isSelf: boolean;
}

/** What composing one person's My Clients month needs, already read and attributed. */
export interface MyClientsInputs {
  userId: number;
  /** 'YYYY-MM-01' */
  month: string;
  /** 'YYYY-MM-DD' in the person's timezone. */
  today: string;
  clientNames: Map<number, string>;
  websitesByClient: Map<number, number[]>;
  /** Stints overlapping the month (anyone's; filtered to the person here). */
  stints: RoleStint[];
  /** Effective forecast hours keyed `${websiteId}|${role}`. */
  forecasts: Map<string, number>;
  /** The person's own entries this month, already split by attributeEntry. */
  attributed: Array<{ clientRecordId: number; websiteId: number; role: AttributedRole; minutes: number }>;
  /** Latest stored 13-week trailing weekly average; null when none is stored. */
  weeklyCapacity: number | null;
}

/** What an automatic recalculation did to each month after a forecast input changed. */
export interface ForecastRefreshSummary {
  /** 'snapshotted' = first snapshot of the month; 'rerun' = recalculated, overrides kept;
   *  'kept' = the current month already had a snapshot, so it was left as it was. */
  months: Array<{ month: string; action: 'snapshotted' | 'rerun' | 'kept'; rowsWritten: number }>;
  /** Months whose recalculation failed. The save that triggered it still stands. */
  failed: Array<{ month: string; error: string }>;
}
