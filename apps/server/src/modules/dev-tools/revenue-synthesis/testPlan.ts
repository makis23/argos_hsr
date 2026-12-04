// apps/server/src/modules/dev-tools/revenue-synthesis/testPlan.ts
/**
 * What to do, in what order, and what each step costs.
 *
 * The screen used to offer one thing — a split — gated on the biggest declining channel. That got
 * the order backwards. A split answers "what happens if I change X"; a time series answers "what
 * happened when X changed". You only need the first when the second cannot resolve it, and the
 * second is free. On Dungarees the tool proposed a ~$465k holdout on an account whose question was
 * already partly answerable from history, and sized it on a default 10% target lift when the real
 * expected effect was 4–6%.
 *
 * So: cheapest evidence first, each step stating its cost and what would make the next one
 * unnecessary. The gates are deliberately explicit rather than a score, because an analyst has to
 * be able to see why a step was offered or withheld.
 */
import type {
  AbSegmentAxes,
  AdsCampaignType,
  SynthesisNextStepsAbTest,
  SynthesisPeriodFactor,
  SynthesisPeriodHeadline,
  SynthesisRegimeChange,
  SynthesisTestPlan,
  SynthesisTestPlanStep,
} from '@argos/types';

function isPaidAdsChannel(name: string): boolean {
  return /paid search|paid shopping|cross-network|pmax|display/i.test(name);
}

function usd(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '—';
  return `${n >= 0 ? '+' : '−'}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
}

/**
 * Latest sensible start for a holdout that will run for months. A test begun after this is either
 * cut short by the seasonal peak or reads mostly peak — and suppressing a paid channel across half
 * the country through Q4 is the most expensive time to do it.
 */
const Q4_BLACKOUT_FROM_MONTH = 9; // October (0-indexed)

/**
 * Shortest window worth reading. Below three full weeks the day-of-week cycle has not repeated
 * enough for the seasonal baseline to mean anything, so capping to it would trade one problem
 * (a window covering several changes) for a worse one (a window covering nothing).
 */
const MIN_READABLE_WINDOW_DAYS = 21;

/**
 * And a ceiling, whether or not another change follows.
 *
 * The cap used to exist only to stop at the next intervention, so a date with nothing after it ran
 * to today: Dungarees proposed 2026-02-23 measured over 216 days, which averages spring, summer
 * and autumn into one number and answers nothing. A seasonal check reads a change, not a season.
 */
const MAX_CHECK_WINDOW_DAYS = 56;

function shiftDays(ymd: string, days: number): string {
  const d = new Date(`${ymd.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function iso(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
    d.getUTCDate(),
  ).padStart(2, '0')}`;
}

/**
 * When a holdout could sensibly begin.
 *
 * A split has no date in the data — it measures a contrast between regions with the channel on and
 * regions with it off, and that contrast does not exist until someone creates it. So the date is
 * always forward-looking, and the only real constraints are: start on a week boundary so weekday
 * effects fall evenly, and do not run a paid channel dark through the seasonal peak.
 */
function nextHoldoutStart(today: Date): { date: string; deferredForQ4: boolean } {
  const base = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const nextMonday = (from: Date): Date => {
    const d = new Date(from);
    // 1 = Monday. Always move forward at least one day, so "today" is never proposed.
    do {
      d.setUTCDate(d.getUTCDate() + 1);
    } while (d.getUTCDay() !== 1);
    return d;
  };

  const soonest = nextMonday(base);
  if (soonest.getUTCMonth() < Q4_BLACKOUT_FROM_MONTH) {
    return { date: iso(soonest), deferredForQ4: false };
  }
  // Push to the first Monday of January: peak is over and a multi-month test gets a clean run.
  const jan = new Date(Date.UTC(soonest.getUTCFullYear() + 1, 0, 1));
  while (jan.getUTCDay() !== 1) jan.setUTCDate(jan.getUTCDate() + 1);
  return { date: iso(jan), deferredForQ4: true };
}

/**
 * Google Ads channel types, as the segmentation axis spells them.
 *
 * The API returns `PERFORMANCE_MAX`; the axis accepts `performance_max`. `axisCampaignTypes()`
 * silently drops anything it does not recognise, and an empty axis means no filter -- so handing it
 * the API's own spelling asked for 26 campaigns and measured the whole account, while the screen
 * reported the cut as applied. The axis has no value for VIDEO, HOTEL, LOCAL or SMART, so a change
 * touching one of those cannot be expressed as a cut at all; see ADS_CAMPAIGN_TYPE_AXIS below.
 */
const ADS_CHANNEL_TYPE_AXIS: Record<string, AdsCampaignType> = {
  SEARCH: 'search',
  SHOPPING: 'shopping',
  PERFORMANCE_MAX: 'performance_max',
  DEMAND_GEN: 'demand_gen',
  DISPLAY: 'display',
};

/**
 * The cut, or nothing.
 *
 * Returns null when any moved campaign type has no axis value: filtering to the expressible ones
 * would quietly measure a subset of the change, which is the same failure as measuring all of it,
 * only harder to notice.
 */
function campaignTypeAxis(channelTypes: string[]): AdsCampaignType[] | null {
  if (!channelTypes.length) return null;
  const out: AdsCampaignType[] = [];
  for (const t of channelTypes) {
    const mapped = ADS_CHANNEL_TYPE_AXIS[t.toUpperCase()];
    if (!mapped) return null;
    if (!out.includes(mapped)) out.push(mapped);
  }
  return out;
}

/**
 * Beyond this many campaigns, naming them stops being a filter and becomes a copy of the account.
 * The GAQL `IN` list and the deep link both still work; the reader just learns nothing from it.
 */
const MAX_NAMED_CAMPAIGNS = 60;

const ADS_SEGMENT_LABEL: Record<string, string> = {
  whole_account: 'All Ads',
  product: 'Ads using product data (Shopping + PMax)',
  non_product_search: 'Search text ads',
};

export function buildTestPlan(opts: {
  period: SynthesisPeriodHeadline;
  ga4Factors: SynthesisPeriodFactor[];
  regimeChanges: SynthesisRegimeChange[];
  abTest: SynthesisNextStepsAbTest;
  /** Sitewide store revenue this period, for sizing the expected holdout effect. */
  storeTyRevenue: number | null;
  /** TY revenue per channel, same source as the channel table. */
  channelTyRevenue: Record<string, number>;
  /**
   * Whether each candidate date can isolate anything, keyed by date.
   *
   * The plan used to rank first and check second, so the top recommendation could carry its own
   * refutation: Dungarees led with 2026-01-18 and then said the store ran -4.6% before it and
   * +15.1% after, 19.7 points apart, "read the result as a description of the period, not as the
   * effect of the change". Ranking now consumes the same check it used to print underneath.
   */
  stabilityByDate?: Map<string, { verdict: 'stable' | 'already_moving'; gapPp: number }>;
  today?: Date;
}): SynthesisTestPlan {
  const { period, ga4Factors, regimeChanges, abTest, storeTyRevenue, channelTyRevenue } = opts;
  const stabilityByDate = opts.stabilityByDate ?? new Map();
  const today = opts.today ?? new Date();

  /**
   * Below this many orders a year, no test on this screen can resolve anything.
   *
   * Five hundred orders is under ten a week. Split across two geo groups that is five a week
   * each, and a holdout would need months to separate a real effect from the week a customer
   * bought twice. The seasonal check fares no better: its windows are weeks long, so they contain
   * single-digit order counts.
   */
  const MIN_ORDERS_TO_TEST = 500;

  /**
   * And below this much revenue, the percentages themselves stop meaning anything.
   *
   * Biddy Murphy turned over $77,099 across the window and its screen reported +70.9%, a store
   * change of "+930.4 points" on conversion, and a proposed check previewing +101.1% — figures a
   * single large order moves by several points. Two hundred and fifty thousand is where a
   * one-percent move is $2,500, enough that a percentage describes a trend rather than an order.
   */
  const MIN_REVENUE_TO_TEST = 250_000;

  const vitals = period.vitals;
  const tooFewOrders = vitals != null && vitals.ordersTy < MIN_ORDERS_TO_TEST;
  const tooLittleRevenue = vitals != null && vitals.revenueTy < MIN_REVENUE_TO_TEST;

  const ga4Yoy = period.ga4?.yoyPct ?? null;
  const storeDown = ga4Yoy != null && ga4Yoy < -3;
  const storeUp = ga4Yoy != null && ga4Yoy > 5;

  const gross = ga4Factors.reduce((s, f) => s + Math.abs(f.dollarsVsLy ?? 0), 0);
  const net = Math.abs(ga4Factors.reduce((s, f) => s + (f.dollarsVsLy ?? 0), 0));
  const reshuffle = !storeDown && !storeUp && net > 0 && gross >= net * 3;

  const movers = [...ga4Factors].sort(
    (a, b) => Math.abs(b.dollarsVsLy ?? 0) - Math.abs(a.dollarsVsLy ?? 0),
  );
  const topMover = movers[0] ?? null;
  const topMoverPaid = topMover ? isPaidAdsChannel(topMover.factor) : false;
  const topMoverIsRise = (topMover?.dollarsVsLy ?? 0) > 0;
  const steps: SynthesisTestPlanStep[] = [];
  /** Findings that are real but not ours to test. */
  const contextNotes: string[] = [];

  // ── Gate 0 — is this store big enough for any of it to mean anything? ───────────────────────
  // Ahead of every other gate: a store this size produces percentages that move on single orders,
  // so "is there a question" cannot be answered before "can anything here be measured".
  if (vitals != null && (tooFewOrders || tooLittleRevenue)) {
    const parts: string[] = [];
    if (tooLittleRevenue) parts.push(`$${vitals.revenueTy.toLocaleString('en-US')} of revenue`);
    if (tooFewOrders)
      parts.push(
        `${vitals.ordersTy.toLocaleString('en-US')} orders (about ${Math.round(vitals.ordersTy / 52)} a week)`,
      );
    return {
      headline: 'Too small to measure',
      gateNotes: [
        `This store recorded ${parts.join(' and ')} across the window. Percentages on figures this ` +
          `small move on single orders, and neither tool here can separate a change from that: a ` +
          `holdout would split those orders across two groups, and a seasonal check reads windows ` +
          `only weeks long. Read the dollar amounts on this screen and treat every rate and ` +
          `percentage as indicative.`,
      ],
      contextNotes: [],
      orderNote: null,
      steps: [
        {
          order: 1,
          id: 'watch',
          label: 'Watch',
          why: 'Nothing here can be tested at this scale, whichever direction the numbers point.',
          state: 'do_now',
          cost: 'free',
          costNote: 'No spend, no risk.',
          expects:
            'Come back when the store is turning over enough that a percentage describes a trend ' +
            'rather than an order.',
          params: null,
        },
      ],
    };
  }

  // ── Gate A — is there a question at all? ────────────────────────────────────────────────────
  if (!storeDown && !storeUp && !reshuffle) {
    return {
      headline: 'Nothing to test here yet',
      gateNotes: [
        ga4Yoy == null
          ? // A missing year-on-year figure is not a small one. On a property whose ecommerce
            // tracking began partway through the window there is no last year to be within a few
            // percent of, and saying otherwise invents a comparison nobody made.
            `There is no year-on-year comparison available for this store — last year's weeks carry no revenue to compare against, so nothing here can be called a change yet.`
          : `Store is within a few percent of last year (${ga4Yoy}%) and no channel moved far enough to reshuffle it. Watch it; do not spend a test on it.`,
      ],
      contextNotes: [],
      orderNote: null,
      steps: [
        {
          order: 1,
          id: 'watch',
          label: 'Watch',
          why: 'No material decline and no large offsetting channel moves.',
          state: 'not_applicable',
          expects: 'Nothing to run. Check again when the store or a paid channel actually moves.',
          cost: 'free',
          costNote: null,
          params: null,
        },
      ],
    };
  }

  const gateNotes: string[] = [];
  gateNotes.push(
    reshuffle
      ? `Store is flat but channels moved ${usd(gross).replace('+', '')} gross — the question is where the money moved, not what was lost.`
      : storeDown
        ? `Store is down ${ga4Yoy}% — the question is what drove it.`
        : `Store is up ${ga4Yoy}% — the question is what to protect.`,
  );

  // ── Gate B — is this even ours? ─────────────────────────────────────────────────────────────
  // Klaviyo, SEO and Direct are not levers an SEM analyst holds: no budget to set, no split to
  // run, no Argos tool that touches them. Listing "Fix Email" as step 1 of a *test* plan, badged
  // "analyst time only", reads as work to pick up when it is really a hand-off. They stay on the
  // screen -- they are usually the largest real money and the honest answer to "what moved
  // revenue" -- but as context, not as a numbered step.
  const notOurs = ga4Factors
    .filter((f) => (f.dollarsVsLy ?? 0) < 0 && !isPaidAdsChannel(f.factor))
    .sort((a, b) => (a.dollarsVsLy ?? 0) - (b.dollarsVsLy ?? 0))
    .slice(0, 3);
  if (notOurs.length > 0) {
    contextNotes.push(
      `Not ours: ${notOurs
        .map((f) => `${f.factor} ${usd(f.dollarsVsLy)}`)
        .join(', ')}. No split or seasonal check explains these — hand them to whoever owns the ` +
        `channel. Worth knowing anyway: a decline here can distort a seasonal check on an Ads date.`,
    );
  }

  // ── Gate C — can history answer the Ads question? ───────────────────────────────────────────
  /**
   * A candidate is only worth ranking first if the window it proposes can be read.
   *
   * Two ways it cannot. The store may already have been moving across the date, in which case the
   * check measures the move and calls it the change. Or the next intervention may arrive before
   * enough clean days have passed, in which case the window covers two changes. Both were already
   * computed and printed as warnings; neither influenced which date came first.
   */
  const measurable = regimeChanges.filter((r) => r.measurable);
  const readable = measurable.filter((r) => {
    // Nothing moved by more than this account wobbles anyway, so a check here can only come back
    // "no effect" -- which says nothing about the change and wastes the reader's attention.
    if (r.confirmation?.verdict === 'below_noise') return false;
    const stability = stabilityByDate.get(r.date);
    if (stability?.verdict === 'already_moving') return false;
    const clean = r.cleanWindowDays;
    if (r.contaminatedBy != null && (clean == null || clean < MIN_READABLE_WINDOW_DAYS)) {
      return false;
    }
    return true;
  });
  // Fall back to the old behaviour rather than proposing nothing: a compromised date with its
  // warning attached is still more use than an empty plan.
  const bestRegime = readable[0] ?? measurable[0] ?? null;
  const skipped = measurable.length - readable.length;
  /**
   * Nothing on this account can be read cleanly, and we are proposing the least bad of a bad set.
   * Saying so is the point: presenting a compromised date as a confident first move is how
   * Dungarees came to lead with 2026-01-18 and then explain, underneath, that the store was
   * already moving 19.7 points across it.
   */
  const fellBackToCompromised = readable.length === 0 && measurable.length > 0;
  if (skipped > 0 && readable.length > 0) {
    gateNotes.push(
      `${skipped} earlier date${skipped > 1 ? 's were' : ' was'} skipped: nothing moved after ` +
        `${skipped > 1 ? 'them' : 'it'} by more than these campaigns vary week to week, the store ` +
        `was already moving across ${skipped > 1 ? 'them' : 'it'}, or the next change arrived ` +
        `before enough clean days had passed to read one on its own.`,
    );
  }
  if (fellBackToCompromised) {
    gateNotes.push(
      `None of the ${measurable.length} dated change${measurable.length > 1 ? 's' : ''} on this ` +
        `account can be measured cleanly — the store was already moving across ` +
        `${measurable.length > 1 ? 'them' : 'it'}, or the next change arrived too soon. The date ` +
        `below is the least compromised, not a clean read.`,
    );
  }
  if (bestRegime) {
    // Cap the measurement window at the next intervention. Without this the check runs to today:
    // a January date on Dungarees measured 234 days, swallowing the spend step, its wind-down and
    // the quiet months after — three regimes averaged into one number, which is why the forecast
    // scored 21/100. Only cap when what is left is still long enough to read.
    const clean = bestRegime.cleanWindowDays;
    // Stop at whichever comes first: the next change, or the ceiling. Without the ceiling a date
    // with nothing after it measures every month that follows it.
    const capAtNextChange =
      bestRegime.contaminatedBy && clean != null && clean >= MIN_READABLE_WINDOW_DAYS
        ? shiftDays(bestRegime.contaminatedBy.date, -1)
        : null;
    const capAtCeiling = shiftDays(bestRegime.date, MAX_CHECK_WINDOW_DAYS);
    const capEndDate =
      capAtNextChange && capAtNextChange < capAtCeiling ? capAtNextChange : capAtCeiling;
    const windowTooShortToCap =
      bestRegime.contaminatedBy != null && (clean == null || clean < MIN_READABLE_WINDOW_DAYS);

    // Where the change is actually visible. A bidding move on 26 Shopping campaigns does not show
    // up in sitewide store revenue -- Ads is a fraction of the store and the rest drowns it. A
    // spend step is the whole account moving, so store revenue is the right place to read that one.
    const readInAds = bestRegime.kind === 'edit_cluster' && bestRegime.adsSegment != null;
    const adsSegment = readInAds ? bestRegime.adsSegment : null;
    const segmentLabel = adsSegment ? (ADS_SEGMENT_LABEL[adsSegment] ?? 'All Ads') : null;

    // Whether the scoping was determined or fallen back to. "All Ads" arrived at because the
    // campaigns really do span everything is a different claim from "All Ads" because we could not
    // find out, and an analyst deciding how much to trust the read needs to know which it is.
    const typesKnown = bestRegime.channelTypes.length > 0;
    /**
     * Judge it on what the lever actually moved.
     *
     * Every Ads lever here moves spend, so conversion value rises with a budget increase by
     * construction and the check credits arithmetic as a result. Return on ad spend asks the
     * question the change was making -- did this money come back at a better rate -- and it is the
     * same metric the date was confirmed on, so the two screens cannot disagree.
     */
    const proposedPrimaryMetric = readInAds ? 'roas' : null;
    /**
     * Ask for the campaigns that moved, by name.
     *
     * A campaign-type cut only narrows anything when the change sat in one part of the account.
     * Dungarees' Target ROAS move spans Search, Shopping, PMax, Demand Gen and Display, so a type
     * filter naming all five selects every campaign and calls itself a cut — the exact thing that
     * made "All Ads" the answer before. The 26 campaigns are the specific thing here, and the tool
     * matches them on name, so that is what the proposal asks for.
     */
    const namedCampaigns =
      readInAds &&
      bestRegime.campaignNames.length > 0 &&
      bestRegime.campaignNames.length <= MAX_NAMED_CAMPAIGNS
        ? bestRegime.campaignNames
        : null;
    /** Only when it narrows: `whole_account` means the mix was too split to name one part. */
    const typeAxis =
      readInAds && typesKnown && bestRegime.adsSegment !== 'whole_account'
        ? campaignTypeAxis(bestRegime.channelTypes)
        : null;
    const proposedAxes: AbSegmentAxes | null = namedCampaigns
      ? { campaign: namedCampaigns }
      : typeAxis
        ? { adsCampaignType: typeAxis }
        : null;
    /**
     * Size the test to this account, not to the 10% default.
     *
     * The confirmation already measured both numbers: how far the outcome actually moved, and the
     * smallest step these campaigns' own week-to-week variation would let anyone see. Aim at the
     * observed effect, but never below the floor -- a target under the floor sizes a test that
     * cannot finish.
     */
    const confirmed = bestRegime.confirmation;
    /**
     * Only where it was measured.
     *
     * The confirmation reads Google Ads return on ad spend. A spend step is proposed against GA4
     * store revenue instead, and those two series have nothing to do with each other's variance --
     * carrying the number across sized a store-revenue test from Ads volatility and told
     * QuickShipToner to look for 54.7%. Where the proposal reads GA4, the A/B setup screen
     * estimates the target from GA4's own before-period, which is the right source.
     */
    const proposedTargetLiftPct: number | null = !readInAds
      ? null
      : confirmed?.verdict === 'moved' && confirmed.stepPct != null && confirmed.mdePct != null
        ? Math.round(Math.max(Math.abs(confirmed.stepPct), confirmed.mdePct) * 10) / 10
        : (confirmed?.mdePct ?? null);
    const cutLabel = readInAds && !namedCampaigns ? typeAxis : null;
    const scopeNote = readInAds
      ? `Reads Google Ads return on ad spend, not store revenue. That is where a bidding change ` +
        `shows up, and conversion value alone would rise with the extra spend whatever the change ` +
        `did` +
        (namedCampaigns
          ? `. Narrowed to the ${namedCampaigns.length} campaigns that actually moved, by name, so ` +
            `the ones nobody touched cannot dilute the reading — the change spans ` +
            `${bestRegime.channelTypes.length} campaign types, so filtering by type would have ` +
            `selected the whole account.`
          : cutLabel
            ? `. Narrowed to ${cutLabel.join(', ').replace(/_/g, ' ')} campaigns — the types that ` +
              `actually moved — so the campaigns nobody touched cannot dilute the reading.`
            : typesKnown
              ? `. The campaigns that moved (${bestRegime.channelTypes.slice(0, 3).join(', ')}) ` +
                `include a type the segment filter cannot express, so this runs against all ` +
                `campaigns rather than measure part of the change and call it the whole.`
              : `. We could not identify which campaign types moved on this account, so the check is ` +
                `not narrowed any further — if most of the change was in Shopping or PMax, running ` +
                `it against product ads instead would read it more sharply.`) +
        ` It tells you whether the lever did what it was meant to; it does not tell you the store ` +
        `made more money, which is what the holdout is for.`
      : 'Reads GA4 store revenue for the whole site — a spend change of this size should be visible there.';

    const windowNote = capEndDate
      ? capAtNextChange && capEndDate === capAtNextChange
        ? `Measured ${bestRegime.date} → ${capEndDate} (${clean} days), stopping the day before ` +
          `${bestRegime.contaminatedBy!.date} so the window covers this change and nothing else.`
        : `Measured ${bestRegime.date} → ${capEndDate} (${MAX_CHECK_WINDOW_DAYS} days). A check ` +
          `reads a change, not a season, so the window stops there rather than running to today.`
      : windowTooShortToCap
        ? `Only ${clean ?? 0} days before ${bestRegime.contaminatedBy!.date} brings another change ` +
          `— too short to measure on its own, so the window runs past it and reads both together. ` +
          `Read the direction, not the number.`
        : 'Measured from this date to the latest data available.';

    steps.push({
      order: steps.length + 1,
      id: 'time_series',
      label: fellBackToCompromised
        ? `Measure ${bestRegime.date} — but nothing here reads cleanly`
        : `Measure ${bestRegime.date} with a seasonal check`,
      why:
        (fellBackToCompromised
          ? `No date on this account can be read on its own, so this is the least compromised of ` +
            `${measurable.length}, not a clean measurement. Treat whatever it returns as a ` +
            `description of the period. `
          : '') +
        `${bestRegime.label}. ` +
        (confirmed?.verdict === 'moved'
          ? `${confirmed.plain} `
          : confirmed?.verdict === 'not_enough_data'
            ? `We could not check whether the account responded — ${confirmed.plain.charAt(0).toLowerCase()}${confirmed.plain.slice(1)} So this is the biggest change on the account, not a change we know did anything. `
            : '') +
        `This already happened, so it can be measured for nothing — and if it answers the ` +
        `question, the holdout below is not needed. ${windowNote}`,
      state: 'do_now',
      cost: 'free',
      costNote: 'No spend, no risk. Reads history.',
      expects: readInAds
        ? `An answer of the form: "after this change, ${namedCampaigns ? `the ${namedCampaigns.length} campaigns that moved` : cutLabel ? cutLabel.join(' / ').replace(/_/g, ' ') + ' campaigns' : segmentLabel} earned X% more or less per dollar of spend than the season would predict."`
        : 'An answer of the form: "after this change, the store earned X% more or less per day than the season would predict."',
      params: {
        kind: 'time_series',
        treatmentDate: bestRegime.date,
        endDate: capEndDate,
        dataSource: readInAds ? 'google_ads' : 'ga4',
        metric: readInAds ? 'roas' : 'revenue',
        segment: segmentLabel ?? 'sitewide',
        googleAdsSegment: adsSegment,
        // Hand the A/B tool the cut and the metric, not just a date. Without these the check runs
        // against All Ads on the default metric, which buries a 26-campaign bidding change in the
        // campaigns nobody touched.
        segmentAxes: proposedAxes,
        primaryMetric: proposedPrimaryMetric,
        supportingMetrics: null,
        targetLiftPct: proposedTargetLiftPct,
        lookbackMonths: 12,
        testName: `Seasonal check · ${bestRegime.date} · ${segmentLabel ?? 'store revenue'}`,
        note:
          `${scopeNote} ${windowNote} Check the forecast reliability score before reading the ` +
          `effect — if it is weak, read the same-window-last-year panel instead, which needs no model.`,
      },
    });
  } else if (regimeChanges.length > 0) {
    const soonest = regimeChanges[0]!;
    gateNotes.push(
      `The clearest dated change (${soonest.date}) has only ${soonest.afterDays} days after it — a seasonal check needs about 28. It becomes measurable later.`,
    );
  } else {
    gateNotes.push(
      'No dated change big enough to measure, so there is nothing to check retrospectively — a forward test is the only option.',
    );
  }

  // ── Gate D/E — should we spend on a holdout, and can it be sized? ───────────────────────────
  if (abTest.recommend === 'run' && topMover && topMoverPaid) {
    const channelTy = channelTyRevenue[topMover.factor] ?? null;
    // If the channel were fully incremental, switching it off would cost the store its whole
    // share. That is the ceiling on the effect, not the expectation — the real number is that
    // share times however much of it is incremental.
    const sharePct =
      channelTy != null && storeTyRevenue && storeTyRevenue > 0
        ? (channelTy / storeTyRevenue) * 100
        : null;
    const { date: startDate, deferredForQ4 } = nextHoldoutStart(today);

    // Half the ceiling, floored at 3%. Sizing is the single most common way a holdout is wasted:
    // Target Lift left at the 10% default on a channel that can move the store by 4-6% asks the
    // test to detect something impossible, so it runs its months and ends "inconclusive".
    const targetLiftPct =
      sharePct != null && sharePct > 0 ? Math.max(3, Math.round((sharePct / 2) * 10) / 10) : 5;
    // 'product_or_geo' means either would work. Geo is the right one for holding out a whole
    // channel: a product split cannot switch a channel off, it only changes which products it
    // advertises.
    const testType = 'geo';
    const splitUnit = 'US states';
    const channelFilter = abTest.params?.channelFilter ?? topMover.factor;

    const sizingNote = sharePct
      ? `${topMover.factor} is ${sharePct.toFixed(0)}% of store revenue, so switching it off in the test states moves total store revenue by at most ${sharePct.toFixed(0)}% — and by roughly nothing if the growth was cannibalised. Set Target Lift to the fraction you actually expect, not the 10% default: a 10% setting on a 4–6% effect sizes the test too short to see it.`
      : 'Set Target Lift from the effect you expect, not the 10% default.';

    steps.push({
      order: steps.length + 1,
      id: 'split',
      label: `Holdout on ${topMover.factor} — start ${startDate}`,
      why:
        `${topMover.factor} ${topMoverIsRise ? 'grew' : 'fell'} ${usd(topMover.dollarsVsLy)} while the store did not follow. ` +
        `Only a holdout separates new revenue from revenue the other channels used to get credit for. ` +
        `The date is in the future because a holdout has no past: it works by running the channel in ` +
        `some regions and not others, and that has never happened here, so there is nothing to look ` +
        `back at. Run it after the seasonal check above — that may already answer it.` +
        (deferredForQ4
          ? ` Proposed for ${startDate} rather than sooner: a test starting now would run through the seasonal peak, when switching a paid channel off is at its most expensive.`
          : ''),
      state: bestRegime ? 'later' : 'do_now',
      cost: 'money',
      costNote: deferredForQ4
        ? 'Costs real revenue while it runs, and a multi-month test started now runs into the seasonal peak — hence the January start.'
        : 'Costs real revenue while it runs: the test states keep their budget switched off.',
      expects:
        `An answer of the form: "the regions we switched ${topMover.factor} off in earned X% less ` +
        `than the regions we left running." That is the only number here that is caused rather than ` +
        `observed — nothing else on this screen can tell you whether the channel creates sales or ` +
        `takes credit for them.`,
      params: {
        kind: 'split',
        channelFilter,
        testType,
        dataSource: 'ga4',
        metric: 'revenue',
        startDate,
        expectedEffectCeilingPct: sharePct != null ? Math.round(sharePct * 10) / 10 : null,
        targetLiftPct,
        splitUnit,
        numGroups: 2,
        settings: [
          { label: 'Test type', value: 'Geo holdout' },
          { label: 'Channel to hold out', value: channelFilter },
          { label: 'Split by', value: splitUnit },
          { label: 'Groups', value: '2 — one running, one switched off' },
          { label: 'Measured on', value: 'GA4 store revenue' },
          { label: 'Start', value: startDate },
          {
            label: 'Target Lift',
            value:
              sharePct != null
                ? `${targetLiftPct}% (not the 10% default — ${channelFilter} can move the store by at most ${sharePct.toFixed(0)}%)`
                : `${targetLiftPct}% (not the 10% default)`,
          },
        ],
        testName: `Holdout · ${channelFilter} · from ${startDate}`,
        note: sizingNote,
      },
    });
  }

  if (steps.length === 0) {
    steps.push({
      order: 1,
      id: 'watch',
      label: 'Watch',
      why: 'The movement is real but no tool on hand answers it — revisit when a dated change lands or a paid channel becomes the mover.',
      state: 'not_applicable',
      expects: 'Nothing to run yet. The movement sits in channels these two tools cannot reach.',
      cost: 'free',
      costNote: null,
      params: null,
    });
  }

  const doNow = steps.find((s) => s.state === 'do_now');
  const nothingActionable = steps.every((s) => s.id === 'watch');

  // The one distinction that has to land, in words that need no statistics background. Analysts
  // kept reaching for a holdout to explain something that had already happened, and for a seasonal
  // check to prove a channel was worth its budget. Each answers only its own question.
  const hasTs = steps.some((s) => s.id === 'time_series');
  const hasSplit = steps.some((s) => s.id === 'split');
  const orderNote =
    hasTs && hasSplit
      ? 'Two different questions, so two different tools. The seasonal check looks back at a change ' +
        'that was already made and asks whether the numbers after it beat what the time of year ' +
        'would predict — free, immediate, but it cannot rule out everything else that moved. The ' +
        'holdout creates a fresh comparison on purpose, by keeping the channel off in some regions, ' +
        'and is the only one that proves cause — but it costs revenue and takes months. Run the free ' +
        'one first; book the expensive one only if the answer is still unclear.'
      : hasTs
        ? 'The seasonal check looks back at a change already made and asks whether what followed beat ' +
          'what the time of year would predict. It is free and immediate, but other things moved in ' +
          'the same window, so read it as strong evidence rather than proof.'
        : hasSplit
          ? 'A holdout is the only tool here that proves cause: it keeps the channel switched off in ' +
            'some regions and compares. That comparison does not exist in the past, so the start date ' +
            'is always in the future — and it costs real revenue while it runs.'
          : null;

  return {
    headline: nothingActionable
      ? 'Nothing here for us to test'
      : doNow
        ? `Start with: ${doNow.label}`
        : 'Watch — nothing worth testing yet',
    gateNotes,
    contextNotes,
    orderNote,
    steps,
  };
}
