// packages/types/src/weekly-recap/index.ts

/** A stored weekly snapshot row, exactly as it sits in sem_weekly_recap_snapshots. */
export interface SnapshotRow {
  websiteId: number;
  weekStart: string;              // 'YYYY-MM-DD', always a Sunday
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionValue: number;
  searchImprShare: number | null; // 0..1, Google Ads only
  searchLostIsRank: number | null;
  searchLostIsBudget: number | null;
}

/** A snapshot row plus the metrics derived from it on read. */
export interface WeeklySnapshotPoint extends SnapshotRow {
  ctr: number | null;
  cpc: number | null;
  convRate: number | null;
  aov: number | null;
  roas: number | null;
  cos: number | null;
  cpa: number | null;
  /** Fractional change vs the stored row 52 weeks earlier; null when that row is absent. */
  cvYoy: number | null;
  /** False while the week is still inside the 35-day lag-maturity window. */
  isMature: boolean;
  /**
   * False when no snapshot row exists for this week. The point is still emitted so
   * the series length always matches the chart window, but every charted metric is
   * withheld — a gap must not be read as a real observation. See ControlChartService,
   * which drops nulls rather than zero-filling for the same reason.
   */
  hasData: boolean;
}

export type ControlChartMetricKey =
  | 'cvYoy' | 'convRate' | 'aov' | 'searchLostIsRank' | 'ctr' | 'cost' | 'roas';

/**
 * The Shewhart rules the chart reports. Trend (six consecutive monotonic points) was
 * dropped on 31 July 2026 at the project owner's request: on weekly ad data it fired
 * often and added little the shift rules did not already say. Removed from the union
 * rather than filtered at the edge, so it cannot quietly return.
 */
export type SpcRule =
  | 'one-point-outside' | 'run-8' | 'medium-shift' | 'small-shift';

export interface SpcSignal {
  rule: SpcRule;
  label: string;      // human-readable, e.g. 'One Point Outside Control Limits'
  weekStart: string;  // the week the rule fired on
}

export interface ControlChartMetric {
  key: ControlChartMetricKey;
  label: string;
  format: 'number' | 'currency' | 'percent';
  current: number | null;
  mean: number | null;
  sigma: number | null;
  ucl: number | null;
  lcl: number | null;
  /** 'at' means within 1 sigma of the mean (Shewhart Zone C). */
  direction: 'above' | 'below' | 'at';
  signals: SpcSignal[];
  cause: 'special' | 'common' | 'insufficient-history';
}

export interface ControlChartResult {
  window: { weeks: number; from: string; to: string };
  series: WeeklySnapshotPoint[];
  metrics: ControlChartMetric[];
  /** True when the reported week has not yet matured and its values are lag estimates. */
  provisionalWeek: boolean;
}

/** One row of the account summary. Mirrors the pivot table's hierarchy. */
export interface AccountSummaryRow {
  channel: string;
  label: string | null;           // null on channel-subtotal and grand-total rows
  rowType: 'label' | 'channelTotal' | 'grandTotal';
  clicks: number;
  conversions: number;
  cost: number;
  conversionValue: number;
  cpc: number | null;
  convRate: number | null;
  aov: number | null;
  cos: number | null;
  cpa: number | null;
  /** Fractional change vs the same week last year, per metric. Null when no comparison data. */
  changes: {
    clicks: number | null;
    conversions: number | null;
    cost: number | null;
    conversionValue: number | null;
    cpc: number | null;
    convRate: number | null;
    aov: number | null;
    cos: number | null;
    cpa: number | null;
  };
}

export interface AccountSummaryBlock {
  rows: AccountSummaryRow[];
  /**
   * True when at least one channel contributing to the grand total had no
   * prior-year counterpart, so some grand-total change figures are null rather
   * than a comparison against a partial prior period.
   */
  partialPriorCoverage: boolean;
}

export interface ProductPerfRow {
  productType: string;            // '--' when the feed has no product type at this level
  impressions: number;
  clicks: number;
  cost: number;
  conversionValue: number;
  conversions: number;
  convRate: number | null;
  valuePerConv: number | null;
  cos: number | null;
}

/**
 * The breakdowns the product tables can be grouped by.
 *
 * A single level ('Product Type L2') groups by that level's value alone — 'jackets &
 * shells'. A path ('Product Type L1 > L2') groups by the levels joined — 'outdoor
 * clothing > jackets & shells' — which separates categories that share a name under
 * different parents.
 *
 * Deliberately narrower than the client email-sender's list:
 *
 * - **No Product ID or Product Title.** Measured on Outdoor Research, a 4-week window has
 *   5,633 distinct product IDs on Google and 9,560 on Microsoft; ~10,000 rows would also
 *   take the copy-and-paste stat block from 20 KB to several megabytes.
 * - **No Google Category.** `segments.product_category_levelN` returns a resource
 *   reference, not a name — rows read `productCategoryConstants/LEVEL1~166`. Nothing in
 *   Argos resolves those to labels, so the option was dropped rather than shipped as IDs
 *   in front of a client.
 * - **Custom labels stop at 4.** Merchant Center defines `custom_label_0` through `4`;
 *   there is no fifth. Bing rejects `CustomLabel5` outright.
 */
export type ProductBreakdown =
  | 'Brand'
  | 'Product Type L1'
  | 'Product Type L2'
  | 'Product Type L3'
  | 'Product Type L1 > L2'
  | 'Product Type L1 > L2 > L3'
  | 'Custom Label 0'
  | 'Custom Label 1'
  | 'Custom Label 2'
  | 'Custom Label 3'
  | 'Custom Label 4';

/** The second table may be switched off entirely. */
export type SecondaryProductBreakdown = ProductBreakdown | 'none';

/**
 * The allow-list, in the order the selectors present it. Shared so the client's dropdowns
 * and the server's validation cannot drift apart — the server maps each of these onto a
 * GAQL segment field and a Bing report column.
 */
export const PRODUCT_BREAKDOWNS: ProductBreakdown[] = [
  'Brand',
  'Product Type L1',
  'Product Type L2',
  'Product Type L3',
  'Product Type L1 > L2',
  'Product Type L1 > L2 > L3',
  'Custom Label 0',
  'Custom Label 1',
  'Custom Label 2',
  'Custom Label 3',
  'Custom Label 4',
];

/**
 * Defaults reproduce the tables this report shipped with — grouping by the level's own
 * value, not by its path.
 *
 * Deliberately the single-level options rather than 'Product Type L1 > L2': the two feeds
 * disagree at L1 (Google says 'outdoor clothing' where Microsoft says 'Clothing'), so a
 * path grouping splits every category into a Google row and a Microsoft row. Grouping by
 * L2 alone keeps them merged, which is the view the report was verified against.
 */
export const DEFAULT_PRIMARY_BREAKDOWN: ProductBreakdown = 'Product Type L2';
export const DEFAULT_SECONDARY_BREAKDOWN: SecondaryProductBreakdown = 'Product Type L3';

/**
 * Why Microsoft is or is not in a product table.
 *
 * The distinction that matters is between data that is *missing* and data that never
 * existed. A client with no Microsoft advertising has complete tables, and telling them
 * their figures are understated would be false; a client whose Bing report failed has
 * incomplete tables and must be told. Only the latter two states warrant a warning.
 */
export type MicrosoftProductStatus =
  /** Microsoft rows are merged into this table. */
  | 'merged'
  /** This client runs no Microsoft product advertising in this period — nothing is missing. */
  | 'not-running'
  /** Microsoft is advertising, but its report could not be retrieved. Figures understate. */
  | 'unavailable'
  /** Microsoft is advertising, but its feed carries no value for this dimension. */
  | 'no-values';

export interface ProductBreakdownTable {
  dimension: ProductBreakdown;
  rows: ProductPerfRow[];
  /**
   * Summed from this table's own rows, or null when it has none. Ratio metrics are
   * recomputed from the summed additives, never averaged across rows.
   */
  total: ProductPerfRow | null;
  /**
   * Per table rather than per block, because the two tables can use different dimensions
   * with different Microsoft coverage.
   */
  microsoft: MicrosoftProductStatus;
  /**
   * Share (0..1) of Microsoft product spend that carried a value for this dimension, or
   * null when there was no Microsoft spend to measure. Below a floor, Microsoft is dropped from
   * the table: its whole spend would otherwise land in one '--' row that reads as a real
   * category. Outdoor Research's Bing feed reports 0% on Custom Labels 0, 2, 3 and 4,
   * while Custom Label 1, Brand and the product types are populated.
   *
   * Note this measures *presence* of a value, not agreement with Google's. Where both
   * feeds carry values that simply differ — Google's product type L1 says 'outdoor
   * clothing' where Microsoft's says 'Clothing' — both appear as their own rows by
   * design, at the project owner's decision.
   */
  microsoftCoverage: number | null;
}

export interface ProductPerformanceBlock {
  periodStart: string;
  periodEnd: string;
  primary: ProductBreakdownTable;
  /** Null when the secondary breakdown is 'none'. */
  secondary: ProductBreakdownTable | null;
}

/**
 * Every section the recap can render. Also keys MethodologyNoteSource.sections, which is
 * why this is one union and not two: a second identical union would drift the first time
 * a section is added.
 */
export type RecapSectionId =
  | 'account-summary' | 'product-performance' | 'control-chart' | 'stat-bullets';

/**
 * Display order. The selector lists sections in this order; a composition may reorder them.
 *
 * `as const` so this is a readonly tuple rather than a mutable array shared with every
 * caller — the same reason `defaultComposition()` is a function and not a shared constant.
 */
export const RECAP_SECTION_IDS = [
  'account-summary', 'product-performance', 'control-chart', 'stat-bullets',
] as const satisfies readonly RecapSectionId[];

/** The ordered constant in methodologyNotes.ts. */
export interface MethodologyNoteSource {
  /**
   * Every section this note applies to. A list, not a single value: the year-over-year
   * alignment rule governs both the account summary's change columns and the control
   * chart's Conversion Value YOY, and duplicating the sentence under each heading would
   * give one rule two markers.
   */
  sections: RecapSectionId[];
  text: string;
}

/** What reaches the payload. RecapService assigns marker once, globally. */
export interface MethodologyNote extends MethodologyNoteSource {
  marker: string;
}

/** Options belonging to the product-performance section. */
export interface ProductPerformanceOptions {
  primaryBreakdown: ProductBreakdown;
  secondaryBreakdown: SecondaryProductBreakdown;
}

/**
 * One requested section. A discriminated union rather than an id plus a loose options bag,
 * so a section that takes no options cannot be handed any, and TypeScript narrows options
 * by id at every call site.
 */
export type RecapSectionRequest =
  | { id: 'account-summary' }
  | { id: 'product-performance'; options: ProductPerformanceOptions }
  | { id: 'control-chart' }
  | { id: 'stat-bullets' };

/**
 * What the caller asks for. Array order is render order.
 *
 * Must stay plain JSON — no functions, no Date — because a saved report configuration will
 * store this object verbatim and replay it months later. `version` is load-bearing for the
 * same reason: without it, the first breaking change silently reinterprets stored configs.
 */
export interface RecapComposition {
  version: 1;
  sections: RecapSectionRequest[];
}

export interface StatBulletsBlock {
  /** The instruction block pasted above the bullets into a fresh Claude session. */
  prompt: string;
  bullets: string;
}

/**
 * One built section. `data` is nullable on every member because the orchestrator isolates
 * builder failures: a section that throws returns null data plus a warning, and its
 * siblings still render.
 */
export type RecapSectionResult =
  | { id: 'account-summary'; data: AccountSummaryBlock | null; warnings: string[] }
  | { id: 'product-performance'; data: ProductPerformanceBlock | null; warnings: string[] }
  | { id: 'control-chart'; data: ControlChartResult | null; warnings: string[] }
  | { id: 'stat-bullets'; data: StatBulletsBlock | null; warnings: string[] };

/**
 * The report as it shipped before the composition builder: all four sections, in order,
 * with the breakdowns that were the top-level request defaults.
 *
 * A function rather than a shared constant, so a caller that edits the returned object —
 * the page does, as the user ticks boxes — cannot corrupt the default for everyone else.
 */
export function defaultComposition(): RecapComposition {
  return {
    version: 1,
    sections: [
      { id: 'account-summary' },
      {
        id: 'product-performance',
        options: {
          primaryBreakdown: DEFAULT_PRIMARY_BREAKDOWN,
          secondaryBreakdown: DEFAULT_SECONDARY_BREAKDOWN,
        },
      },
      { id: 'control-chart' },
      { id: 'stat-bullets' },
    ],
  };
}

/**
 * Which stat-bullet inputs the composition leaves out.
 *
 * Stat bullets are derived from the other three sections. A composition may include them
 * anyway — the bullets narrow to whatever is present rather than failing — so this exists
 * to warn the user up front about what the bullets will omit, and returns empty when stat
 * bullets were not requested at all.
 */
export function missingStatBulletInputs(composition: RecapComposition): RecapSectionId[] {
  const present = new Set(composition.sections.map((s) => s.id));
  if (!present.has('stat-bullets')) return [];
  const inputs: RecapSectionId[] = ['account-summary', 'product-performance', 'control-chart'];
  return inputs.filter((id) => !present.has(id));
}

export interface WeeklyRecapPayload {
  meta: {
    websiteId: number;
    websiteName: string;
    clientName: string;
    weekStart: string;
    weekEnd: string;
    generatedAt: string;
  };
  /** In composition order. Only requested sections appear. */
  sections: RecapSectionResult[];
  notes: MethodologyNote[];
  /** Recap-level only. A warning about one section's data lives on that section. */
  warnings: string[];
}

export interface WeeklyRecapRequest {
  websiteId: string;
  clientId?: string;
  weekStart: string;
  composition: RecapComposition;
}

export interface BackfillRequest {
  websiteId: string;
  clientId?: string;
  chartWeeks?: number;
}

export interface BackfillResult {
  weeksWritten: number;
  from: string;
  to: string;
}

/** Number of weeks on the control chart, including the reported week. */
export const RECAP_CHART_WEEKS = 30;
/** Minimum usable points before limits are drawn at all. */
export const RECAP_MIN_POINTS = 10;
/** A week is mature once its end is this many days in the past. */
export const RECAP_MATURITY_DAYS = 35;

/** One Microsoft campaign-day of impression-share data, normalized to 0..1 fractions. */
export interface MicrosoftImpressionShareRow {
  date: string;                          // 'YYYY-MM-DD'
  campaignId: string;
  campaignName: string;
  labels: string[];
  cost: number;
  searchImprShare: number | null;
  searchLostIsRank: number | null;
  searchLostIsBudget: number | null;
}

/**
 * One Microsoft product row for one day, from the ProductDimensionPerformanceReport.
 *
 * `values` is keyed by the Bing column requested — `ProductType2`, `Brand`,
 * `ProductCategory1`, `CustomLabel1` and so on — with '' where the feed carries no value
 * at that level. These are the shopping feed's own fields, the same source Google exposes
 * as `segments.product_type_lN` and friends, so the two platforms are comparable. Note
 * that Google's API lowercases them while Microsoft preserves the feed's casing, so any
 * cross-platform grouping must normalize case.
 */
export interface MicrosoftProductDimensionRow {
  date: string;                          // 'YYYY-MM-DD'
  accountId: string;
  values: Record<string, string>;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionValue: number;
}

/**
 * Product rows plus the per-account outcome of fetching them.
 *
 * accountsFailed is reported rather than swallowed so callers can tell a genuine
 * absence of product data from a failed report request. Merging rows from a partial
 * fetch would silently understate every affected category.
 */
export interface MicrosoftProductDimensionResult {
  rows: MicrosoftProductDimensionRow[];
  accountsQueried: number;
  accountsFailed: number;
}

/** Cost-weighted search impression share for one week, across Google and Microsoft. */
export interface ImpressionShareWeek {
  searchImprShare: number | null;
  searchLostIsRank: number | null;
  searchLostIsBudget: number | null;
}

/** What the narrative prompt needs to describe the data that follows it. */
export interface NarrativePromptInput {
  websiteName: string;
  weekStart: string;
  weekEnd: string;
  chartWeeks: number;
  /** False when the control chart is unavailable, so the prompt must not ask for SPC reasoning. */
  hasControlChart: boolean;
  /**
   * False when the account summary is unavailable — either not requested in this
   * composition, or its builder failed. The no-chart bullet structure is entirely grounded
   * in the account summary's year-over-year figures, so the prompt must not order bullets
   * it cannot support when this is false. Mirrors hasControlChart's pattern.
   */
  hasAccountSummary: boolean;
  /** True when the reported week is still lag-estimated. */
  provisionalWeek: boolean;
  /** False when the product tables are Google-only for this run. */
  microsoftIncluded: boolean;
}

export interface StatBulletsInput {
  weekStart: string;
  weekEnd: string;
  clientName: string;
  websiteName: string;
  accountSummary: AccountSummaryBlock | null;
  productPerformance: ProductPerformanceBlock | null;
  controlChart: ControlChartResult | null;
  /**
   * True when the control chart was part of the composition (whether or not it built
   * successfully). Distinguishes "not included in this report" (not requested) from
   * "unavailable (snapshot history not yet provisioned)" (requested, but null) in the
   * printed CONTROL CHART line — the two used to be the same case before compositions
   * could omit sections.
   */
  controlChartRequested: boolean;
  notes: MethodologyNote[];
}

/**
 * One control-chart plot captured as a bitmap for the PDF export.
 *
 * The plot is the only part of the recap that cannot be redrawn from the payload as
 * text — everything else in the exported document is real, selectable type. The SVG is
 * rasterized instead of vectorized because it carries HTML axis labels positioned over
 * it, which no SVG-to-PDF converter would pick up.
 */
export interface RecapPdfPlot {
  key: ControlChartMetricKey;
  /** Aspect ratio as rendered on screen (width / height), so the PDF never distorts it. */
  aspect: number;
  /** PNG data URL. */
  dataUrl: string;
}

// Moved from apps/server/src/modules/sem/weekly-recap/services/ControlChartService.ts, apps/server/src/modules/sem/weekly-recap/services/productBreakdowns.ts, apps/server/src/modules/sem/weekly-recap/services/sections/registry.ts, apps/server/src/modules/sem/weekly-recap/services/sections/types.ts

export interface Limits {
  mean: number;
  sigma: number;
  ucl: number;
  lcl: number;
}

/**
 * How one breakdown maps onto each platform.
 *
 * `googleCategory` is passed to googleAdsShoppingService verbatim — a key of its own
 * category map, which drives the GAQL SELECT list. `googleSegments` and `bingColumns` are
 * the fields whose values form the row identity, **in order**: one entry groups by that
 * level alone ('jackets & shells'), several join into a path ('outdoor clothing > jackets
 * & shells'). A single-level option still has to request the deeper category from Google,
 * because that is how its map exposes the deeper segment.
 *
 * The Bing columns are verified live against the ProductDimensionPerformanceReport. Worth
 * recording what is *not* here: `ProductCategoryN` is accepted by Bing but Google returns
 * category levels as resource references rather than names, so those options were dropped;
 * `CustomLabel5` is rejected outright, and Merchant Center only defines labels 0 to 4.
 */
export interface BreakdownMapping {
  googleCategory: string;
  googleSegments: string[];
  bingColumns: string[];
}

export interface SectionEntry {
  /**
   * Sections this builder reads the output of. Non-empty means the builder runs in the
   * derived phase, after every independent builder has settled. A field rather than a
   * special case in the orchestrator, because further derived reports are planned.
   */
  dependsOn: RecapSectionId[];
  /**
   * Throws with a human-readable message when the request's options are wrong. Returns
   * the options the builder will be called with. Runs before any data is fetched.
   */
  validate: (request: RecapSectionRequest) => unknown;
  build: (
    ctx: RecapContext, options: any, built: BuiltSections
  ) => Promise<SectionOutput<unknown>>;
  /**
   * False for sections that must never go out on a schedule. Stat bullets are a working
   * artefact: they exist so a person pastes them into an LLM and READS the narrative before
   * a client does, and the prompt itself cannot guarantee against invented causes. A
   * scheduled send has nobody in that loop.
   */
  schedulable: boolean;
}

/** Everything every builder needs, resolved once per request. */
export interface RecapContext {
  websiteId: string;
  clientId: string | undefined;
  weekStart: string;
  weekEnd: string;
  /** Today's LOCAL calendar date, YYYY-MM-DD. Never derived from toISOString(). */
  todayIso: string;
  websiteName: string;
  clientName: string;
  /** Markers already assigned, so every section cites the same numbering. */
  notes: MethodologyNote[];
}

export interface SectionOutput<D> {
  data: D;
  warnings: string[];
}

/**
 * What earlier-phase sections produced, keyed by id. Only derived builders read it, and
 * only for sections the composition actually included — a key is absent when its section
 * was not requested, and null when its builder failed.
 */
export type BuiltSections = {
  [K in RecapSectionId]?: Extract<RecapSectionResult, { id: K }>['data'];
};
