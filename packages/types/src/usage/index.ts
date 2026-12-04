// packages/types/src/usage/index.ts
//
// Types for the usage tracker that replaces the Session Monitor.
// Spec: Argos V2: Usage Tracking (Confluence 925171717).

/** IANA zone that defines a "day" on every usage screen. One zone for the whole company. */
export const USAGE_COMPANY_TIMEZONE = 'America/Chicago';

/** Seconds in one classification bucket. The browser and the server must agree. */
export const USAGE_BUCKET_SECONDS = 30;

/** Seconds without an input event before the page counts as idle. */
export const USAGE_IDLE_AFTER_SECONDS = 60;

/** A gap of at least this many seconds ends a work session. */
export const USAGE_SESSION_GAP_SECONDS = 30 * 60;

/** A visit shorter than this is a "quick exit" on the Features tab. */
export const USAGE_QUICK_EXIT_SECONDS = 5;

/** Days without activity before a feature is listed as dormant. */
export const USAGE_DORMANT_DAYS = 90;

// ---------------------------------------------------------------------------
// Ingest
// ---------------------------------------------------------------------------

/**
 * One flushed run of buckets for a single page, as the browser reports it.
 *
 * The browser sends the feature by slug rather than by id. An unrecognised slug
 * is still stored, and surfaces on the Features tab as an unmapped route; the
 * previous implementation discarded the row instead.
 */
export interface UsageIntervalInput {
  featureSlug: string;
  /** The route the person was on, kept for diagnosing a slug that does not resolve. */
  path: string;
  /** ISO 8601, UTC. */
  startedAt: string;
  /** ISO 8601, UTC. */
  endedAt: string;
  activeSecs: number;
  idleSecs: number;
}

export interface UsageIngestPayload {
  intervals: UsageIntervalInput[];
}

export interface UsageIngestResult {
  accepted: number;
  rejected: number;
}

// ---------------------------------------------------------------------------
// Shared query shapes
// ---------------------------------------------------------------------------

/** Inclusive date range in the company timezone, both `YYYY-MM-DD`. */
export interface UsageDateRange {
  startDate: string;
  endDate: string;
}

export interface UsageModuleSlice {
  moduleSlug: string | null;
  moduleName: string;
  minutes: number;
}

export interface UsageFeatureSlice {
  featureSlug: string;
  featureName: string;
  moduleSlug: string | null;
  minutes: number;
}

// ---------------------------------------------------------------------------
// Overview tab
// ---------------------------------------------------------------------------

export interface UsageOverviewTotals {
  activePeople: number;
  activeHours: number;
  modulesUsed: number;
  modulesTotal: number;
}

export interface UsageModuleAdoption {
  moduleSlug: string;
  moduleName: string;
  /** People holding access to the module, from `module_user_rel`. */
  withAccess: number;
  usedLast7Days: number;
  usedLast30Days: number;
  activeHours: number;
  /**
   * Percentage change in active hours against the mean of the four preceding
   * weeks. Null when there is no prior data to compare against.
   */
  changeVsFourWeekAverage: number | null;
}

/** One day of the stacked area chart. `hoursByModule` is keyed by module slug. */
export interface UsageTrendPoint {
  date: string;
  hoursByModule: Record<string, number>;
}

export interface UsageOverview {
  range: UsageDateRange;
  totals: UsageOverviewTotals;
  adoption: UsageModuleAdoption[];
  trend: UsageTrendPoint[];
  /** Date of the earliest stored interval, or null before any data exists. */
  dataStartsOn: string | null;
}

// ---------------------------------------------------------------------------
// People tab
// ---------------------------------------------------------------------------

export interface UsagePersonSummary {
  userId: number;
  email: string;
  name: string | null;
  profilePicture: string | null;
  /** ISO 8601 UTC, or null when the person has no activity in range. */
  lastActiveAt: string | null;
  activeHours: number;
  modules: UsageModuleSlice[];
}

export interface UsagePersonDay {
  /** `YYYY-MM-DD` in the company timezone. */
  date: string;
  activeMinutes: number;
  modules: UsageModuleSlice[];
}

export interface UsageWorkSession {
  /** ISO 8601, UTC. */
  startedAt: string;
  /** ISO 8601, UTC. */
  endedAt: string;
  activeMinutes: number;
  features: UsageFeatureSlice[];
}

export interface UsagePersonDetail {
  userId: number;
  range: UsageDateRange;
  days: UsagePersonDay[];
}

// ---------------------------------------------------------------------------
// Features tab
// ---------------------------------------------------------------------------

export interface UsageFeatureSummary {
  featureSlug: string;
  /** Falls back to the slug when no `feature` row matches. */
  featureName: string;
  moduleSlug: string | null;
  moduleName: string | null;
  users: number;
  activeHours: number;
  /** ISO 8601 UTC. First and last activity ever, not just within the range. */
  firstSeenAt: string;
  lastSeenAt: string;
  /**
   * Share (0-1) of people who used the feature in one week and used it again in
   * a later week. Null when fewer than one full week of data exists.
   */
  returnRate: number | null;
}

export interface UsageDormantFeature {
  featureSlug: string;
  featureName: string;
  moduleSlug: string | null;
  lastSeenAt: string | null;
}

export interface UsageQuickExitFeature {
  featureSlug: string;
  featureName: string;
  shortVisits: number;
  totalVisits: number;
}

export interface UsageUnmappedRoute {
  featureSlug: string;
  /** The most frequently seen path for this slug. */
  path: string;
  visits: number;
}

export interface UsageFeatureReport {
  range: UsageDateRange;
  features: UsageFeatureSummary[];
  dormant: UsageDormantFeature[];
  quickExits: UsageQuickExitFeature[];
  unmappedRoutes: UsageUnmappedRoute[];
}

// ---------------------------------------------------------------------------
// Logins tab
// ---------------------------------------------------------------------------

/** What survives of the Session Monitor: the open logins, and revoking one. */
export interface UsageLogin {
  id: number;
  userId: number;
  email: string;
  name: string | null;
  /** ISO 8601, UTC. */
  createdAt: string;
  expiresAt: string | null;
}
