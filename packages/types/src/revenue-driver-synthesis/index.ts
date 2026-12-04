// packages/types/src/revenue-driver-synthesis/index.ts
/**
 * Revenue Driver Synthesis — skeleton schema (basketball-org pipeline).
 * One client finish package shape. Persistence DDL is draft-only until owner approves tables.
 */

/** Causality claim strength — never upgrade without the matching evidence. */
import type { AbSegmentAxes } from '../ab-testing/segmentation';
export type CausalityTier = 'A' | 'B' | 'C' | 'D' | 'E';

/** Coach play call after ranking a factor. */
export type SynthesisPlay = 'FIX' | 'IMPROVE' | 'TEST' | 'WATCH';

/** Matched Ads family in the production panel equations. */
export type PanelPairing = 'search' | 'shopping' | 'pmax' | 'pmax_clicks';

/** Bridge layer (L1–L6) a data source feeds. */
export type SynthesisBridgeLayer =
  | 'L1_revenue'
  | 'L1b_ads'
  | 'L2_changes'
  | 'L3_alerts'
  | 'L4_ab'
  | 'L5_analyst'
  | 'L6_synthesis';

/** Where a layer's data is fetched from — each can refresh independently. */
export type SynthesisDataSource =
  | 'argos_db'
  | 'google_ads_api'
  | 'ga4_api'
  | 'ab_python_api'
  | 'slack_api'
  | 'bigquery'
  | 'computed';

/** One refreshable layer in the synthesis pipeline. */
export interface SynthesisRefreshLayer {
  id: string;
  label: string;
  bridgeLayer: SynthesisBridgeLayer;
  sources: SynthesisDataSource[];
  script: string;
  artifact: string;
  dependsOn: string[];
  /** Env vars commonly required (documented for ops). */
  envHints?: string[];
  notes?: string;
}

/** Status after a layer refresh run. */
export interface SynthesisLayerRefreshResult {
  layerId: string;
  ok: boolean;
  startedAt: string;
  finishedAt: string;
  artifact?: string;
  error?: string;
  skipped?: boolean;
  skipReason?: string;
}

/** One row on the all-clients dose board (safe numbers). */
export interface ClientDoseBoardRow {
  websiteId: number;
  client: string;
  play: SynthesisPlay;
  pairing: PanelPairing | string;
  causalityTier: CausalityTier | string;
  dataLayers: string;
  dataScore: string;
  processReady: boolean;
  worstWeek: string;
  waterfallHoleUsd: number | null;
  vsSeason: string;
  ga4AdjPct: number | null;
  lever: string;
  safeDose: string;
  guardrail: string;
  labelAtRiskUsd: number | null;
  gaqlNote: string | null;
}

/** One matched equation scored on one website. */
export interface PanelPairingScore {
  pairing: PanelPairing;
  yLabel: string;
  xLabel: string;
  n: number;
  beta: number;
  meanY: number | null;
  meanX: number | null;
  corr: number | null;
  meanResid: number | null;
  worstWeek: string | null;
  worstResid: number | null;
}

/** Pooled panel β applied per website — association, not cause. */
export interface PanelClientScore {
  websiteId: number;
  websiteName: string;
  clientName: string;
  clientId: string | number;
  panelEligible: boolean;
  explodeSite: boolean;
  sharedAdsAccount: boolean;
  play: SynthesisPlay;
  causalityTier: CausalityTier;
  primaryPairing: PanelPairing | null;
  why: string;
  pairings: PanelPairingScore[];
}

/** Forecast / MAPE trust label from AB time series. */
export type ForecastTier = 'reliable' | 'rough' | 'unreliable' | 'unavailable';

/**
 * Basketball desk names ↔ Argos layers.
 * roster=hub, box_score=L1, film=L2, whistle=L3, lab=L4, coach_notes=L5
 */
export type SynthesisDesk =
  | 'roster'
  | 'box_score'
  | 'film'
  | 'whistle'
  | 'lab'
  | 'coach_notes'
  | 'training_load'
  | 'scouting';

/** Identity hub — prefer website_id; never name-only. */
export interface SynthesisRoster {
  websiteId: number;
  websiteName: string;
  clientId: string | number;
  recordId?: number;
  ga4Property?: string;
  googleAdsAccountId?: string;
  siblingWebsiteIds?: number[];
  brandCosTarget?: number;
  nonbrandCosTarget?: number;
  semAnalystSlackId?: string;
  slackChannelId?: string;
}

/**
 * One row per website × Sunday week — the feature matrix spine.
 * Join grain for all desks. Ads weeks come from `sem_weekly_recap_snapshots` (live spine).
 */
export interface WeeklyFeatureRow {
  websiteId: number;
  weekStart: string; // YYYY-MM-DD Sunday

  // Box score — GA4 L1
  ga4Revenue: number | null;
  ga4RevenueYoyPct: number | null;
  ga4RevenueDelta: number | null;

  // Box score — Ads recap L1b
  adsCv: number | null;
  adsCost: number | null;
  adsCos: number | null;
  adsCvYoyPct: number | null;
  adsCvDelta: number | null;

  // Film — L2
  changesTotal: number;
  changesSignal: number;
  changesCampaign: number;
  muteFilmOverlapN: number;

  // Whistle — L3
  alertN: number;
  triangleAlertN: number;
  triangleRules: string | null;
  alertCampaignIds: string | null;

  // Lab — L4 (null unless treatment week enriched)
  ga4VsForecastAdjPct: number | null;
  ga4TxnVsForecastAdjPct: number | null;
  ga4Mape: number | null;
  ga4ForecastTier: ForecastTier | null;
  adsVsForecastAdjPct: number | null;
  adsMape: number | null;
  labLabel: string | null;

  // Optional efficiency drill enrich (e.g. Jul waterfall)
  waterfallCvrLegUsd: number | null;
  waterfallPoolLegUsd: number | null;
  waterfallNetCvYoyPct: number | null;
  sitewideCvr: number | null;
  sitewideCvrLy: number | null;

  // Training load
  brandCosTarget: number | null;
  nonbrandCosTarget: number | null;
  searchLagD1: number | null;

  // Coach flags
  desksLitN: number;
  desksLit: string; // pipe-joined SynthesisDesk-ish labels from pipeline
  gameWeek: boolean;
  gateGa4YoySoft: boolean;
  gateRecapYoySoft: boolean;
  gateMultiDesk: boolean;
  gateLabDirectional: boolean;
}

/** Ranked factor — four questions + play. */
export interface RankedDriver {
  rank: number;
  factor: string;
  magnitude: string;
  magnitudeUsdApprox: number | null;
  magnitudePct: number | null;
  statGate: string;
  gatePass: boolean;
  causalityTier: CausalityTier;
  week: string | null;
  evidence: string[];
  action: string;
  play: SynthesisPlay;
  /** Short role label for naive UI (replaces tier badge). */
  plainRole?: string | null;
  score?: number;
}

/** Timeline cell for coach board (Sunday week). */
export interface SynthesisTimelineWeek {
  week: string;
  ga4Yoy: number | null;
  ga4Delta: number | null;
  vsForecastAdj: number | null;
  adsCvYoy: number | null;
  adsDelta: number | null;
  cos: number | null;
  changesSignal: number;
  triangle: number;
  gameWeek: boolean;
  desks: string;
  note: string | null;
}

/** Closed answers for one client × window (manager-facing). */
export interface ClientCloseoutAnswers {
  isRevenueSoft: { answer: string; howMuch: string; confidence: string };
  softVsSeason: {
    answer: string;
    howMuch: string;
    confidence: string;
    causalityTier: CausalityTier;
  };
  julySecondCrash?: {
    answer: string;
    howMuch: string;
    confidence: string;
    causalityTier: string;
  };
  adsEfficiencyLever?: {
    answer: string;
    howMuch: string;
    confidence: string;
    causalityTier: CausalityTier;
  };
  semPlay: { answer: string; verify2w?: string };
}

/** Full one-client finish package. */
export interface ClientCloseout {
  status: 'FINISHED_ONE_CLIENT' | 'IN_PROGRESS' | 'BLOCKED';
  client: string;
  websiteId: number;
  window: { start: string; end: string };
  generatedAt: string;
  managerHeadline: string;
  answers: ClientCloseoutAnswers;
  rankedDrivers: RankedDriver[];
  timeline: SynthesisTimelineWeek[];
  matrixRows: number;
  stillCannot: string[];
}

/** Desk read blob for film-room deep dives (e.g. Jun 7 mechanism). */
export interface DeskRead {
  desk: SynthesisDesk;
  name: string;
  read: string;
  tier?: CausalityTier;
  gate?: string;
  play?: SynthesisPlay;
  metrics?: Record<string, string | number | null>;
}

/** Waterfall / dose lever kinds — what we track for progress. */
export type SynthesisLeverKind = 'pool' | 'cos' | 'cvr' | 'aov' | 'network' | 'label' | 'non_ads';

/** Lifecycle of a committed SEM action (ops control loop). */
export type SynthesisActionStatus =
  | 'proposed' // dose board recommendation only
  | 'accepted' // analyst agreed; start date set
  | 'active' // inside 2-week verify window
  | 'success' // guardrails met
  | 'partial' // lever moved; revenue inconclusive
  | 'fail' // guardrail tripped or wrong direction
  | 'rolled_back';

/** One committed action with safe dose — persisted when SEM executes. */
export interface SynthesisActionRecord {
  id: string;
  websiteId: number;
  play: SynthesisPlay;
  pairing: PanelPairing | string;
  lever: SynthesisLeverKind | string;
  safeDose: string;
  guardrails: string[];
  causalityTier: CausalityTier;
  /** Sunday week that motivated the action. */
  diagnosisWeek: string;
  /** When SEM applied the change (ISO date). */
  actionStartDate: string | null;
  status: SynthesisActionStatus;
  assignedSlackId?: string;
  /** Locked cause from film / analyst edit. */
  candidateCause?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

/** Point-in-time metrics for progress / revenue evolution charts. */
export interface SynthesisMetricSnapshot {
  weekStart: string;
  /** GA4 sitewide or matched channel — primary L1. */
  ga4Revenue: number | null;
  ga4RevenueYoyPct: number | null;
  ga4VsForecastAdjPct: number | null;
  ga4ForecastTier: ForecastTier | null;
  /** Ads on primary pairing family. */
  adsCv: number | null;
  adsCvYoyPct: number | null;
  adsCos: number | null;
  adsCvr: number | null;
  adsAov: number | null;
  adsClicks: number | null;
  /** Label MTD when relevant. */
  labelOverspendUsd: number | null;
}

/** Before → after read at end of verify window. */
export interface SynthesisVerifyResult {
  actionId: string;
  websiteId: number;
  verifyStartWeek: string;
  verifyEndWeek: string;
  baseline: SynthesisMetricSnapshot;
  outcome: SynthesisMetricSnapshot;
  /** Derived: did each guardrail pass? */
  guardrailResults: { rule: string; pass: boolean; detail: string }[];
  /** Primary success = revenue vs season improved OR lever target hit without volume collapse. */
  outcomeLabel: 'success' | 'partial' | 'fail';
  revenueEvolutionSummary: string;
}

/**
 * One client workspace — recommended primary UI payload (weekly grain).
 * Combines timeline + active action + evolution series.
 */
export interface ClientSynthesisWorkspace {
  websiteId: number;
  clientName: string;
  window: { start: string; end: string };
  play: SynthesisPlay;
  dataScore: string;
  headline: string;
  rankedDrivers: RankedDriver[];
  timeline: SynthesisTimelineWeek[];
  /** Weekly series for revenue evolution chart (GA4 + Ads + lever). */
  evolution: SynthesisMetricSnapshot[];
  activeAction: SynthesisActionRecord | null;
  lastVerify: SynthesisVerifyResult | null;
  generatedAt: string;
}

/** Portfolio-level tool efficiency — are we getting value from the pipeline? */
export interface PortfolioEfficiencySummary {
  asOf: string;
  nClients: number;
  nFullProcess: number;
  plays: Record<SynthesisPlay, number>;
  /** Actions in each lifecycle state. */
  actionsByStatus: Partial<Record<SynthesisActionStatus, number>>;
  /** % of closed verify windows that hit success. */
  verifySuccessRate: number | null;
  /** Median weeks from diagnosis → action start. */
  medianDaysToAction: number | null;
  /** Clients where GA4 vs-season improved after last action. */
  clientsImprovedVsSeason: number;
  layerFreshness: { layerId: string; generatedAt: string | null; stale: boolean }[];
}

/** Dose-board row as served to the local Dev Tools UI. */
export interface SynthesisDoseBoardRow {
  websiteId: number;
  client: string;
  clientId: string | number;
  play: SynthesisPlay;
  pairing: string;
  causalityTier: CausalityTier | string;
  dataLayers: string;
  dataScore: string;
  processReady: boolean;
  worstWeek: string | null;
  waterfallHoleUsd: number | null;
  vsSeason: string | null;
  ga4AdjPct: number | null;
  lever: string | null;
  safeDose: string | null;
  guardrail: string | null;
  labelAtRiskUsd: number | null;
  triangleAlerts: number | null;
  gaqlNote: string | null;
}

/** Mapped confidence for UI — not a calibrated posterior. */
export interface SynthesisConfidenceMap {
  softVsSeasonPct: number | null;
  mechanismPct: number | null;
  liftPrescriptionPct: number | null;
  /** One-line trust verdict for this client. */
  label: string;
  /** Client-specific bullets — why trust is high/low for this site. */
  details: string[];
  gates: string[];
}

/** Three manager questions the tool must answer. */
export interface SynthesisThreeAnswers {
  whyDecreased: {
    answer: string;
    evidence: string[];
    claimKind: 'what_happened' | 'causal_ish' | 'proven';
  };
  howLift: { answer: string; safeDose: string | null; guardrail: string | null };
  reliability: SynthesisConfidenceMap;
}

/** Prove-why workspace panel. */
export interface SynthesisProveWhyState {
  /** Same as suggestedCause when the tool has a best guess; user may override in UI. */
  candidateCause: string;
  /** Tool-picked Ads change from change history — best guess, not proven sole cause. */
  suggestedCause: string | null;
  suggestedCauseNote: string | null;
  treatmentDate: string | null;
  treatmentSource: string | null;
  ga4AdjPct: number | null;
  ga4Mape: number | null;
  ga4ForecastTier: ForecastTier | null;
  ga4Claim: string | null;
  adsAdjPct: number | null;
  adsMape: number | null;
  causalityTier: CausalityTier | string;
  nextStepToUpgrade: string;
}

/** Per-period Ads metrics carried on each side of a waterfall comparison. */
export interface SynthesisWaterfallMetrics {
  clicks: number | null;
  cvr: number | null;
  aov: number | null;
  cos: number | null;
  cpc: number | null;
}

/** Local Dev Tools workspace payload for one website. */
export interface SynthesisLocalWorkspace {
  localOnly: true;
  websiteId: number;
  clientName: string;
  dose: SynthesisDoseBoardRow;
  answers: SynthesisThreeAnswers;
  proveWhy: SynthesisProveWhyState;
  waterfall: {
    week: string | null;
    weekEnd: string | null;
    driver: string | null;
    driverUsd: number | null;
    helper: string | null;
    helperUsd: number | null;
    adsCvTy: number | null;
    adsCvLy: number | null;
    adsCvDelta: number | null;
    adsYoyPct: number | null;
    legs: { name: string; key?: string; usd: number; pct: number }[];
    ty: SynthesisWaterfallMetrics | null;
    ly: SynthesisWaterfallMetrics | null;
    do: string | null;
  } | null;
  /** Change history around treatment / worst week — pick one row to lock cause. */
  film: SynthesisFilmRow[];
  filmWindow: { from: string; to: string } | null;
  /** Last on-demand TS run saved under local JSON (not DB). */
  lastTimeSeries: SynthesisTimeSeriesSnapshot | null;
  evolution: SynthesisMetricSnapshot[];
  logResults: {
    alertRuleId: string;
    source: string;
    rows: {
      site_id?: number;
      campaign_id?: string | null;
      campaign_name?: string | null;
      severity?: string | null;
      spend_usd?: number | null;
    }[];
  }[];
  activeAction: SynthesisActionRecord | null;
  actions: SynthesisActionRecord[];
  capabilities: SynthesisLocalCapabilities;
  generatedAt: string;
}

/** One google_ads_change_history row for the prove-why film panel. */
export interface SynthesisFilmRow {
  changeDateTime: string;
  resourceType: string;
  operationType: string;
  resourceName: string | null;
  resourceId: string | null;
  campaignId: string | null;
  /** Denormalized campaign name when column + sync populated. */
  campaignName: string | null;
  /** advertising_channel_type when column + sync populated. */
  channelType: string | null;
  changeDescription: string | null;
  userEmail: string | null;
  oldValue: string | null;
  newValue: string | null;
}

/** Compact on-demand AB time series result (local cache only). */
export interface SynthesisTimeSeriesSnapshot {
  ranAt: string;
  treatmentDate: string;
  success: boolean;
  error?: string | null;
  /** Months of before-period lookback requested for this run. */
  lookbackMonths?: number;
  /**
   * Same as A/B Time Series validate: zero-revenue gap days dropped from the before-period
   * baseline before forecasting. 0 = no gaps excluded (or validate skipped).
   */
  gapDaysExcluded?: number;
  /** Usable before-period days after gap exclusion (null if validate did not run). */
  usableBaselineDays?: number | null;
  /** Spike days flagged by the same validate probe (informational; not auto-dropped). */
  spikeDayCount?: number;
  /** Up to 5 spike dates from validate (for display). */
  spikeDates?: string[];
  /** Why lookback was shortened (e.g. spike-driven 12→6 mo retry). */
  lookbackNote?: string | null;
  revenue?: {
    vsForecastPct: number | null;
    vsForecastAdjPct: number | null;
    mape: number | null;
    biasPct: number | null;
  } | null;
  narrative?: string | null;
}

/** Honest local-tool capability flags (what works vs still missing). */
export interface SynthesisSchemaCaps {
  /** google_ads_change_history.campaign_id (Ruben DDL Sep 2026) */
  changeHistoryCampaignId: boolean;
  /** google_ads_change_history.campaign_name (Ruben DDL Sep 2026) */
  changeHistoryCampaignName: boolean;
  /** google_ads_change_history.channel_type (Ruben DDL Sep 2026) */
  changeHistoryChannelType: boolean;
  /** job_execution_logs.website_id (Ruben DDL Sep 2026) */
  alertLogWebsiteId: boolean;
  /** ab_timeseries_results — AB tool table; not synthesis spine */
  abTimeseriesResults: boolean;
  /** ga4_website_daily — period GA4 cache (Ruben DDL Sep 2026) */
  ga4WebsiteDaily: boolean;
}

/** Honest local-tool capability flags (what works vs still missing). */
export interface SynthesisLocalCapabilities {
  filmInPage: boolean;
  runTimeSeriesInPage: boolean;
  actionLogLocalJson: boolean;
  persistActionDb: boolean;
  persistTimeSeriesDb: boolean;
  secondaryAlertSiteIdComplete: boolean;
  productionNav: boolean;
  schemaCaps?: SynthesisSchemaCaps;
}

/** One client in the period attribution picker. */
/** Data-quality flag on a period client row. */
export type SynthesisPeriodDataFlag =
  | 'inactive_client'
  | 'inactive_ads'
  | 'sparse_recap'
  | 'partial_recap'
  | 'sparse_changes'
  | 'partial_changes'
  | 'sparse_ads'
  | 'sparse_ga4';

export interface SynthesisPeriodClient {
  websiteId: number;
  /** Store / site name — primary label in the UI. */
  websiteName: string;
  /** Account / client name when different from the website. */
  clientName: string;
  clientId: string | number | null;
  clientStatus: string;
  ga4Property: string | null;
  matrixWeeks: number;
  weeksWithGa4: number;
  weeksWithAds: number;
  recapWeeksInWindow: number;
  changesInWindow: number;
  /** Passes loosened panel gates (Active + Ads + MIN recap/changes). */
  panelReady: boolean;
  flags: SynthesisPeriodDataFlag[];
  flagNotes: string[];
  defaultWindow: { from: string; to: string };
}

/**
 * Which half of the store moved: how many people arrived, and how many of them bought.
 *
 * Revenue is sessions x conversion x order value, so naming the moving term decides whether the
 * channel table is the right next screen at all. A conversion fall with flat traffic shows up
 * there as every channel declining together, which reads as several problems and is one.
 */
export interface SynthesisStoreVitals {
  window: { from: string; to: string };
  lyWindow: { from: string; to: string };
  sessionsTy: number;
  sessionsLy: number;
  sessionsYoyPct: number | null;
  ordersTy: number;
  ordersLy: number;
  ordersYoyPct: number | null;
  conversionTyPct: number | null;
  conversionLyPct: number | null;
  conversionYoyPct: number | null;
  aovTy: number | null;
  aovLy: number | null;
  aovYoyPct: number | null;
  /** Store revenue over the whole window. Absolute, because scale decides what can be tested. */
  revenueTy: number;
  /** Store revenue over the whole window against the same days last year. */
  revenueYoyPct: number | null;
  /** The most recent stretch of the same window, read on its own. Null when it cannot be measured. */
  recent: { from: string; to: string; days: number; revenueYoyPct: number | null } | null;
  /** How the recent stretch compares with the whole window. */
  trajectory: 'improving' | 'worsening' | 'steady';
  /** Set only when the two readings disagree enough that the annual figure misleads on direction. */
  trajectoryNote: string | null;
  shape:
    | 'fewer_visitors'
    | 'worse_conversion'
    | 'both'
    | 'smaller_baskets'
    | 'growth'
    | 'flat'
    /** Last year recorded no purchases, so no year-on-year figure on the screen means anything. */
    | 'no_prior_year';
  /** Sessions far up against conversion far down -- the arithmetic shape of traffic that does not buy. */
  suspectTraffic: boolean;
  plain: string;
}

/**
 * Whether the store was already moving when the proposed change landed.
 *
 * A seasonal check credits the after-period's difference to the change. That reasoning needs the
 * store to have been doing one thing beforehand; when it was already in motion, the check reports
 * the motion. Outdoor Research ranked three spend changes sitting on a curve that ran from -33%
 * to +38% year-on-year for reasons outside Ads.
 */
export interface SynthesisBaselineStability {
  treatmentDate: string;
  beforeWindow: { from: string; to: string };
  afterWindow: { from: string; to: string };
  beforeYoyPct: number | null;
  afterYoyPct: number | null;
  /** Absolute distance between the two readings, in percentage points. */
  gapPp: number;
  verdict: 'stable' | 'already_moving';
  plain: string;
}

/**
 * The model-free half of the proposed seasonal check, computed before anyone runs it.
 *
 * The plan says "if it answers the question, the holdout below is not needed" and then cannot tell
 * whether it did. This is the same-window-last-year figure the report itself falls back to whenever
 * the forecast is weak, which on these accounts is most of the time.
 */
export interface SynthesisCheckPreview {
  window: { from: string; to: string; days: number };
  lyWindow: { from: string; to: string; days: number };
  storeTy: number;
  storeLy: number;
  revenueYoyPct: number | null;
  ordersYoyPct: number | null;
  verdict: 'store_gained' | 'store_lost' | 'no_clear_move';
  plain: string;
}

/**
 * Stretches inside the window where visits surged and almost nobody bought.
 *
 * Every rate on this screen divides by the session count, so a stretch of traffic that does not buy
 * makes all of them wrong while the totals stay right -- the worst shape of error, because nothing
 * looks broken. The A/B report has warned about this since its guard merged, but only after a check
 * is opened, by which point the reader has already drawn a conclusion from section 1.
 */
export interface SynthesisTrafficQuality {
  stretches: {
    from: string;
    to: string;
    days: number;
    sessionsPerDay: number;
    normalSessionsPerDay: number;
    conversionPct: number;
    normalConversionPct: number;
    excessSessions: number;
  }[];
  totalDays: number;
  totalExcessSessions: number;
  plain: string;
}

/**
 * How much of the proposed holdout channel a Google geo exclusion can actually switch off.
 *
 * GA4's channel groups span platforms; Google Ads exclusions do not. A holdout on a channel that is
 * half Bing suppresses half of what it names, and the reported difference is diluted by the rest.
 */
export interface SynthesisHoldoutControllability {
  channel: string;
  googleSharePct: number;
  controllable: boolean;
  plain: string;
}

/**
 * A week the store itself began behaving differently, found without reference to anything we did.
 *
 * Section 3 lists our changes. This is the other half of the same question: what happened on its
 * own. The date is what makes the two comparable -- symptoms alone cannot be set beside a spend
 * step and asked which came first.
 */
export interface SynthesisStoreChange {
  date: string;
  direction: 'improved' | 'worsened';
  beforeYoyPct: number;
  afterYoyPct: number;
  shiftPp: number;
  /** Which term of revenue = visits x conversion x order value moved most across the date. */
  movedMost: 'visits' | 'conversion' | 'order_value';
  movedMostShiftPp: number;
  /** Proximity only. Null when we changed nothing nearby. */
  nearestOurChange: { date: string; label: string; weeksApart: number } | null;
  plain: string;
}

/** Period GA4 + Ads headline vs last year. */
export interface SynthesisPeriodHeadline {
  window: { from: string; to: string; nWeeks: number };
  ga4: {
    tyRevenue: number;
    lyRevenue: number;
    deltaUsd: number;
    yoyPct: number | null;
  } | null;
  ads: {
    tyConversionValue: number;
    lyConversionValue: number;
    yoyPct: number | null;
    tyClicks: number;
    lyClicks: number;
    tyCosPct: number | null;
    lyCosPct: number | null;
  } | null;
  mismatchNote: string | null;
  /** Null when the property has no GA4 or the window returned no sessions either year. */
  vitals: SynthesisStoreVitals | null;
}

/** Factor row — share of period change, not dollar rent. */
export interface SynthesisPeriodFactor {
  factor: string;
  layer: 'ads' | 'ga4_channel';
  /** What share of the total period change this factor accounts for. */
  shareOfChangePct: number | null;
  /** @deprecated Legacy UI — same as shareOfChangePct */
  affectionPct?: number | null;
  dollarsVsLy: number | null;
  yoyPct: number | null;
  tier: CausalityTier;
  note: string | null;
  /** GA4 channel only — how share % should read in the UI. */
  shareGapRole?: 'driver' | 'offset' | 'lift' | 'drag' | 'movement' | null;
}

/** Plain-language help text shown above each section. */
export interface SynthesisPeriodSectionHelp {
  headline: string;
  dataCoverage: string;
  firstMove: string;
  factors: string;
  /** How to read GA4 channel share column (why rows may not sum to 100%). */
  factorsGa4: string;
  /** How to read Ads waterfall share column. */
  factorsAds: string;
  regression: string;
  rankedDrivers: string;
  changes: string;
  alerts: string;
}

/** One plain-language card in the “Does Ads explain the store?” block. */
export interface SynthesisRegressionCard {
  title: string;
  question: string;
  matchPct: number | null;
  interpretation: string;
  /** primary = main diagnostic; background = de-emphasize in UI */
  emphasis: 'primary' | 'secondary' | 'background';
}

/** Honest weekly regression read for period attribution. */
export interface SynthesisPeriodRegression {
  nWeeks: number;
  /** Do big weekly totals move together? High = co-movement, not cause. */
  levelsMatchPct: number | null;
  /** Week-by-week YoY: does Ads CV move with GA4 YoY? */
  yoyAdsMatchPct: number | null;
  /** Week-by-week YoY: adds GA4 Paid Search + Direct channels. */
  yoyChannelsMatchPct: number | null;
  unexplainedPct: number | null;
  /** One-sentence takeaway for managers. */
  verdict: string;
  cards: {
    seasonalSize: SynthesisRegressionCard;
    adsTracksStoreYoY: SynthesisRegressionCard;
    withGa4Channels: SynthesisRegressionCard;
  };
  read: string;
  /** @deprecated Legacy UI — use levelsMatchPct */
  levelsR2?: number | null;
  /** @deprecated Legacy UI — use yoyAdsMatchPct */
  yoyAdsOnlyR2?: number | null;
  /** @deprecated Legacy UI — use yoyChannelsMatchPct */
  yoyWithChannelsR2?: number | null;
}

/** Change-week summary for period window. */
export interface SynthesisPeriodChangeWeek {
  week: string;
  signalCount: number;
  budget: number;
  status: number;
  troas: number;
  distinctCampaigns: number;
  samples: { day: string; desc: string; who: string | null; campaignId: string | null }[];
}

/** One alert result row from job_execution_logs.summary_json.results[]. */
export interface SynthesisPeriodAlertResult {
  entityId: string | null;
  campaignId: string | null;
  campaignName: string | null;
  label: string | null;
  severity: string | null;
  atRiskUsd: number | null;
  spendUsd: number | null;
}

/** Alert cron run matched to this website in the period window. */
export interface SynthesisPeriodAlertRun {
  logId: number;
  alertRuleId: string;
  alertLabel: string;
  startedAt: string;
  success: boolean | null;
  channelMode: string | null;
  joinSource: 'website_id_column' | 'summary_json';
  triangle: boolean;
  results: SynthesisPeriodAlertResult[];
}

/** Analyst reply intent from Slack thread (heuristic). */
export type SynthesisAlertReplyClass =
  | 'acted'
  | 'monitoring'
  | 'false_positive'
  | 'mute'
  | 'other'
  | 'no_reply';

/** One Ads change in the corroboration window after an alert. */
export interface SynthesisAlertChangeSample {
  changeDateTime: string;
  operationType: string;
  resourceType: string;
  description: string;
  userEmail: string | null;
  campaignId: string | null;
}

/**
 * Alert fire ↔ Slack thread replies ↔ change-history window.
 * Corroboration only — not proof the edit was caused by the alert.
 * No new DB tables; optional local JSON cache under ab_test_run_results.
 */
export interface SynthesisPeriodAlertEngagement {
  muteId: number;
  alertRuleId: string;
  alertLabel: string;
  entityId: string;
  entityName: string | null;
  slackChannelId: string;
  /** Where the alert was posted — includes #_alerts_uat when mute points there. */
  slackChannelKind: 'uat' | 'client' | 'test' | 'other';
  slackMessageTs: string;
  /** ISO date-time from Slack message ts. */
  firedAt: string;
  triangle: boolean;
  replyClass: SynthesisAlertReplyClass;
  replyCount: number;
  /** Human replies only (bots stripped); newest first, capped. */
  replySnippets: string[];
  replyFetchStatus: 'ok' | 'skipped' | 'error' | 'no_thread_pointer';
  /**
   * Material Ads edits only (budget / status / tROAS / bidding) in
   * [firedAt, firedAt + windowDays]. Keyword CREATE noise excluded.
   */
  changeCount: number;
  /** Unfiltered change rows in the same window (for honesty / noise gate). */
  changeCountAll: number;
  changeWindowDays: number;
  changeSamples: SynthesisAlertChangeSample[];
  /** Campaign ids present on both mute/results side and change rows (when available). */
  campaignOverlap: string[];
}

/** Period-first workspace — manager attribution screen. */
/**
 * One step in the ordered plan: what to do, why, what it costs, and the parameters to carry into
 * the tool. `state` is what makes the ordering visible — `later` means "do the free step above
 * first, it may make this unnecessary".
 */
export interface SynthesisTestPlanStep {
  order: number;
  id: 'ops_fix' | 'time_series' | 'split' | 'watch';
  label: string;
  why: string;
  state: 'do_now' | 'later' | 'blocked' | 'not_applicable';
  cost: 'free' | 'money';
  costNote: string | null;
  /** One plain sentence: what kind of answer this step comes back with. No statistics. */
  expects: string;
  params:
    | {
        kind: 'time_series';
        treatmentDate: string;
        /**
         * Last day to measure. Set to the day before the next intervention so the window covers
         * one change, not three. Null = measure to today.
         */
        endDate: string | null;
        dataSource: 'ga4' | 'google_ads';
        metric: string;
        segment: string;
        /** Ads segment when dataSource is google_ads. */
        googleAdsSegment: 'whole_account' | 'product' | 'non_product_search' | null;
        /**
         * Device / brand / campaign-type cuts the proposal is about.
         *
         * A bidding change on 26 campaigns is not an account-wide event, and measuring it across
         * All Ads buries it in the campaigns nobody touched. The A/B tool has taken these cuts
         * since the segmentation work; the plan simply never passed them.
         */
        segmentAxes: AbSegmentAxes | null;
        /**
         * The metric the verdict is judged on. A bidding change is read on ROAS or conversion
         * value; a feed or copy change is read on click-through rate, which moves first and is the
         * only metric precise enough to settle most accounts inside a sensible window.
         */
        primaryMetric: string | null;
        /** Context metrics for the report. The verdict never depends on them. */
        supportingMetrics: string[] | null;
        /**
         * Effect size worth detecting, in percent. Null leaves the tool's own default. The plan
         * sets it when it knows the metric, because 10% is wrong in both directions: too small to
         * be reachable on conversion value, far larger than needed on a ratio.
         */
        targetLiftPct: number | null;
        lookbackMonths: number;
        /** Pre-filled test name, so a saved run is identifiable later. */
        testName: string;
        note: string;
      }
    | {
        kind: 'split';
        channelFilter: string;
        testType: string;
        dataSource: 'ga4' | 'google_ads';
        metric: string;
        /**
         * Proposed first day. Always in the future: a holdout works by comparing regions where the
         * channel runs against regions where it does not, and that contrast does not exist in
         * history — it only exists once you create it.
         */
        startDate: string;
        /** Store-revenue move if the channel were fully incremental — the ceiling, not the estimate. */
        expectedEffectCeilingPct: number | null;
        /**
         * What to set Target Lift to. Half the ceiling, floored at 3%: the ceiling assumes the
         * channel is fully incremental, which it never is, and a target set at the ceiling sizes
         * the test for an effect that cannot happen. The default 10% is wrong more often.
         */
        targetLiftPct: number;
        /** How the audience is divided — states for a geo holdout. */
        splitUnit: string;
        numGroups: number;
        /**
         * The settings, spelled out, so they can be checked against the wizard without reading
         * the query string.
         */
        settings: { label: string; value: string }[];
        /** Pre-filled test name, so a saved run is identifiable later. */
        testName: string;
        note: string;
      }
    | null;
}

/** Cheapest evidence first: what to run, in order, with each step's cost stated. */
export interface SynthesisTestPlan {
  headline: string;
  /** Why steps were offered or withheld — the gates, in plain words. */
  gateNotes: string[];
  /**
   * Real findings that are not ours to test — non-paid declines with no Argos lever. Shown as
   * context so they are not mistaken for work the SEM analyst should pick up.
   */
  contextNotes: string[];
  /**
   * Why these tools in this order, in plain words. The screen is read by people who do not want a
   * statistics lesson, and the split/seasonal-check distinction is the one thing they must get
   * right — a seasonal check reads a change already made, a holdout creates one.
   */
  orderNote: string | null;
  steps: SynthesisTestPlanStep[];
}

/** What kind of intervention a regime change is, and which field moved. */
export type SynthesisRegimeField =
  | 'target_roas'
  | 'budget'
  | 'cpc_bid'
  | 'status'
  | 'spend'
  | 'launch';

/**
 * One dated intervention: either a field moved across many campaigns on one day, or weekly Ads
 * spend stepped off its own run-rate, held there, and diverged from the same week last year.
 * Use `date` directly as a time-series treatment date.
 */
export interface SynthesisRegimeChange {
  date: string;
  kind: 'edit_cluster' | 'spend_step' | 'campaign_launch';
  field: SynthesisRegimeField;
  /** One-line plain description, ready to show. */
  label: string;
  campaignsAffected: number | null;
  magnitudePct: number | null;
  /** Same week last year. Null = no prior-year week, so the season could not be ruled out. */
  yoyPct: number | null;
  sustainedWeeks: number | null;
  afterDays: number;
  /** False when there is not yet enough after-period to measure it. */
  measurable: boolean;
  score: number;
  /** Days before the next intervention lands — a seasonal check cannot separate the two. */
  cleanWindowDays: number | null;
  /** What ends the clean window. */
  contaminatedBy: { date: string; label: string } | null;
  /**
   * Which Ads segment the affected campaigns actually sit in, from their channel types. A tROAS
   * cluster on Shopping/PMax campaigns is invisible in "All Ads" once brand Search is averaged in,
   * so the proposed check is scoped to where the change happened. Null when the mix is too split
   * to name one, or channel type is unavailable.
   */
  adsSegment: 'whole_account' | 'product' | 'non_product_search' | null;
  /** Campaign types seen in the cluster, most common first — shown so the scoping is auditable. */
  channelTypes: string[];
  /** Ids of the campaigns that moved. Empty when the change was account-wide. */
  campaignIds: string[];
  /**
   * The same campaigns by name, which is what the A/B tool's campaign filter matches on. Empty
   * when any one of them could not be named, because a partial list would measure part of the
   * change and report it as the whole.
   */
  campaignNames: string[];
  /**
   * Whether anything actually moved after this date.
   *
   * The detectors rank a date by the size of the edit, which describes only the input. A date whose
   * outcome never cleared the account's own week-to-week variation can only ever return "no
   * effect", so it is not worth a test — and that was being discovered after the recommendation was
   * made rather than before. Null when Google Ads data was unavailable to check it.
   */
  confirmation: SynthesisRegimeConfirmation | null;
}

/** The outcome read that decides whether a date is worth proposing. */
export interface SynthesisRegimeConfirmation {
  /** Return on ad spend after the date against before it, in percent. */
  stepPct: number | null;
  /** Week-to-week variation of the before-period, as a percentage of its mean. */
  cvPct: number | null;
  /** The smallest step these two windows could have told apart from noise. */
  mdePct: number | null;
  weeksBefore: number;
  weeksAfter: number;
  verdict: 'moved' | 'below_noise' | 'not_enough_data';
  /** One line for the UI, in the reader's language. */
  plain: string;
}

/**
 * How much of what Google Ads added the store actually kept, over one measured window.
 *
 * The screen already showed both halves and left the reader to divide: store revenue moved
 * somewhere in section 1, Ads conversion value moved somewhere in the efficiency table, and
 * nothing put them side by side over the same days. On Dungarees' January scale-up the two numbers
 * are +$670,757 of Ads conversion value against +$683,812 of store revenue over the same 28 days —
 * the store kept all of the gain — which is the strongest single piece of evidence that the
 * scale-up was real, and it took manual arithmetic across three parts of the page to see it.
 *
 * Both sides are measured against the same calendar window a year earlier, so the season is
 * netted out of each rather than assumed away.
 *
 * This is an accounting comparison, NOT a causal one. It cannot tell new revenue from revenue that
 * moved: if Ads and the store both grew because demand grew, the ratio still reads well. Only the
 * holdout separates those. What it does do is size the question before anyone spends months on it.
 */
export interface SynthesisPaidVsStore {
  window: { from: string; to: string; days: number };
  lyWindow: { from: string; to: string; days: number };
  /** GA4 sitewide purchase revenue. */
  storeTy: number;
  storeLy: number;
  storeDelta: number;
  /** Google Ads conversion value from the weekly recap, summed over the same Sunday weeks. */
  adsCvTy: number;
  adsCvLy: number;
  adsCvDelta: number;
  /** Ads cost over the same weeks — what the gain cost to buy. */
  adsCostTy: number;
  adsCostLy: number;
  adsCostDelta: number;
  /**
   * storeDelta / adsCvDelta as a percentage. Null when Ads did not grow, since "how much of the
   * gain was kept" has no meaning without a gain.
   */
  keptPct: number | null;
  /** Which reading the numbers support, for the plain sentence on screen. */
  verdict: 'mostly_kept' | 'partly_kept' | 'not_kept' | 'store_grew_more' | 'ads_did_not_grow';
  /** One plain sentence, ready to show. */
  plain: string;
  /** Why the comparison is unavailable or shaky. Empty when it is clean. */
  caveats: string[];
}

export interface SynthesisPeriodWorkspace {
  /** False when roster/Ads weeks come from live argosPool (production path). */
  localOnly: boolean;
  websiteId: number;
  websiteName: string;
  clientName: string;
  clientId: string | number | null;
  headline: string;
  sectionHelp: SynthesisPeriodSectionHelp;
  period: SynthesisPeriodHeadline;
  dataCoverage: {
    matrixWeeks: number;
    regressionWeeks: number;
    changeHistoryFrom: string | null;
    changeHistoryTo: string | null;
    ga4ChannelSource: 'live_ga4' | 'ga4_daily_cache' | 'cached_pilot' | 'unavailable';
    panelReady: boolean;
    flags: SynthesisPeriodDataFlag[];
    flagNotes: string[];
    caveats: string[];
  };
  factors: SynthesisPeriodFactor[];
  regression: SynthesisPeriodRegression;
  ga4Channels: {
    channel: string;
    tyRevenue: number;
    lyRevenue: number;
    deltaUsd: number;
    yoyPct: number | null;
    shareOfGapPct: number | null;
    shareGapRole: 'driver' | 'offset' | 'lift' | 'drag' | 'movement' | null;
    /** Pre-formatted share label for the UI. */
    shareLabel: string | null;
  }[];
  changeWeeks: SynthesisPeriodChangeWeek[];
  /** L3 alert runs in period — direct website_id filter + summary_json fallback. */
  alertRuns: SynthesisPeriodAlertRun[];
  /**
   * Alert ↔ Slack replies ↔ change-history join (corroboration).
   * Built from alert_mutes + Slack API + google_ads_change_history — no new schema.
   */
  alertEngagements: SynthesisPeriodAlertEngagement[];
  /** Campaign ids appearing in both alert results and change history this period. */
  alertChangeCampaignOverlap: string[];
  schemaCaps: SynthesisSchemaCaps;
  topTreatmentDays: { day: string; score: number }[];
  /**
   * Dated interventions worth measuring — the treatment dates a time series should use.
   *
   * Distinct from topTreatmentDays, which ranks weeks by how many edits they contain. Busy is not
   * the same as meaningful: the busiest week is often routine maintenance, while the informative
   * event is a coordinated move on one field or a spend step that held and diverged from last
   * year. Best date first.
   */
  regimeChanges: SynthesisRegimeChange[];
  /**
   * Paid-vs-store accounting for the window the plan recommends measuring. Null when there is no
   * measurable date, or when either side of the comparison is unavailable.
   */
  paidVsStore: SynthesisPaidVsStore | null;
  /** Null when there is no proposed seasonal-check date, or no GA4 to measure it with. */
  baselineStability: SynthesisBaselineStability | null;
  /** Null when there is no proposed date with a bounded window, or no GA4. */
  checkPreview: SynthesisCheckPreview | null;
  /** Null when the daily cache is too thin to judge, or nothing was found. */
  trafficQuality: SynthesisTrafficQuality | null;
  /** Null when no holdout is proposed, or the channel drill returned nothing. */
  holdoutControllability: SynthesisHoldoutControllability | null;
  /** Weeks the store changed on its own. Empty when nothing stepped far enough to report. */
  storeChanges: SynthesisStoreChange[];
  /** Ordered plan: cheapest evidence first, each step with its cost and parameters. */
  testPlan: SynthesisTestPlan;
  firstMove: string;
  guardrail: string | null;
  /** Plain next steps + AB yes/no with suggested parameters. */
  nextSteps: SynthesisNextSteps;
  rankedDrivers: RankedDriver[];
  /** Legacy dose row when available — secondary context only. */
  doseHint: SynthesisDoseBoardRow | null;
  film: SynthesisFilmRow[];
  filmWindow: { from: string; to: string } | null;
  lastTimeSeries: SynthesisTimeSeriesSnapshot | null;
  capabilities: SynthesisLocalCapabilities;
  generatedAt: string;
}

/** Suggested A/B Configuration fields when next steps say to consider a test. */
export interface SynthesisNextStepsAbParams {
  /** geo = state geo split; product_or_geo = try product if geo power fails. */
  testType: 'geo' | 'product_or_geo';
  dataSource: 'GA4';
  geographicGranularity: 'State';
  country: string;
  channelFilter: string;
  metric: 'Revenue';
  groups: 2;
  holdoutPct: number;
  targetLiftPct: number;
  slackChannelHint: string;
  note: string;
}

export interface SynthesisNextStepsAbTest {
  recommend: 'run' | 'skip' | 'optional';
  reason: string;
  params: SynthesisNextStepsAbParams | null;
}

export interface SynthesisNextStepsExploreItem {
  id: 'channels' | 'drill' | 'contrast';
  label: string;
  detail: string;
}

/** Plain “what to do next” card for the period workspace. */
export interface SynthesisNextSteps {
  summary: string;
  do: string[];
  dont: string[];
  /** Checklist — UI ticks these after the user explores. */
  explore: SynthesisNextStepsExploreItem[];
  /** Largest soft GA4 channel to drill first (if any). */
  focusChannel: string | null;
  abTest: SynthesisNextStepsAbTest;
}

/** One source/medium row inside a GA4 session channel (Synthesis drill). */
export interface SynthesisGa4SourceMediumRow {
  sourceMedium: string;
  tyRevenue: number;
  lyRevenue: number;
  deltaUsd: number;
  yoyPct: number | null;
  /** Share of |channel Δ| — not sitewide. */
  shareOfChannelGapPct: number | null;
  shareGapRole: 'driver' | 'offset' | 'lift' | 'drag' | 'movement' | null;
  shareLabel: string | null;
}

/** Live GA4 drill: session source/medium inside one default channel group. */
export interface SynthesisGa4ChannelSourceDrill {
  websiteId: number;
  channel: string;
  /** Exact GA4 sessionDefaultChannelGroup value used in the API filter. */
  ga4ChannelFilter: string;
  window: { from: string; to: string };
  channelTyRevenue: number;
  channelLyRevenue: number;
  channelDeltaUsd: number;
  rows: SynthesisGa4SourceMediumRow[];
  /** Things about this channel's sources that make the channel-level number untrustworthy. */
  diagnostics: SynthesisDrillDiagnostic[];
}

/**
 * A channel row can be right in total and still be unreadable — one source split across casings,
 * revenue credited to the site's own domain, or a growing unattributed bucket. These name that.
 */
export type SynthesisDrillDiagnosticKind =
  | 'case_variants'
  | 'self_referral'
  | 'unattributed_growth'
  | 'platform_split'
  | 'single_source';

export interface SynthesisDrillDiagnostic {
  kind: SynthesisDrillDiagnosticKind;
  /** Plain sentence for the panel. */
  message: string;
  /** Dollars involved, when the check has a figure. */
  dollarsUsd?: number | null;
}

/** Body to accept / start a prove→act record (local JSON log). */
export interface SynthesisActionUpsertBody {
  websiteId: number;
  play: SynthesisPlay;
  pairing: string;
  lever: string;
  safeDose: string;
  guardrails: string[];
  causalityTier: CausalityTier;
  diagnosisWeek: string;
  actionStartDate?: string | null;
  status: SynthesisActionStatus;
  candidateCause?: string;
  notes?: string;
  id?: string;
}
