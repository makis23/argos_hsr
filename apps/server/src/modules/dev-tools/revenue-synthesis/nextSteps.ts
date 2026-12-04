// apps/server/src/modules/dev-tools/revenue-synthesis/nextSteps.ts
/**
 * Plain “what to do next” + test-design guidance (prefer path, not bans).
 */
import type {
  SynthesisNextSteps,
  SynthesisNextStepsAbTest,
  SynthesisPeriodFactor,
  SynthesisPeriodHeadline,
  SynthesisPeriodRegression,
} from '@argos/types';

function isPaidAdsChannel(name: string): boolean {
  return /paid search|paid shopping|cross-network|pmax/i.test(name);
}

function isNonAdsStoreChannel(name: string): boolean {
  return /organic|direct|referral|email|unassigned|affiliat|sms|ai assistant|display|social/i.test(
    name,
  );
}

function formatDelta(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '';
  const sign = n >= 0 ? '+' : '−';
  return `${sign}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
}

function abParamsForChannel(channel: string): SynthesisNextStepsAbTest['params'] {
  const paidSearch = /paid search/i.test(channel);
  const paidShopping = /paid shopping/i.test(channel);
  const cross = /cross-network|pmax/i.test(channel);

  let channelFilter = 'Google Paid (all cpc)';
  let note = 'Run Analysis first; check how long the test needs before Launch.';

  if (paidShopping) {
    channelFilter = 'Paid Shopping';
    note = 'Try Product Split if states look too slow. Run Analysis before Launch.';
  } else if (paidSearch) {
    channelFilter = 'All Paid Search';
    note = 'Geo Split. Run Analysis first; check how long it needs before Launch.';
  } else if (cross) {
    channelFilter = 'Cross-network (PMax/DemandGen)';
    note = 'Best when you have one clear PMax change. Run Analysis before Launch.';
  }

  return {
    testType: paidShopping ? 'product_or_geo' : 'geo',
    dataSource: 'GA4',
    geographicGranularity: 'State',
    country: 'United States',
    channelFilter,
    metric: 'Revenue',
    groups: 2,
    holdoutPct: 0,
    targetLiftPct: 10,
    slackChannelHint: '_alerts_uat until real launch',
    note,
  };
}

function dedupeLines(lines: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of lines) {
    const key = line.toLowerCase().replace(/[“”"]/g, '').replace(/\s+/g, ' ').trim();
    // Collapse near-duplicate “don’t cut Ads” lines
    const cutAds = /do not cut.*(ads|budget)/i.test(key);
    const cutKey = cutAds ? '__no_cut_ads__' : key;
    if (seen.has(cutKey)) continue;
    seen.add(cutKey);
    out.push(line);
  }
  return out;
}

/**
 * Recommend next steps + AB from period headline, channels, and Ads match.
 * Client enriches Do/summary after source/medium drill.
 */
export function buildSynthesisNextSteps(opts: {
  period: SynthesisPeriodHeadline;
  ga4Factors: SynthesisPeriodFactor[];
  regression: SynthesisPeriodRegression;
  firstMove: string;
  guardrail: string | null;
}): SynthesisNextSteps {
  const { period, ga4Factors, regression, guardrail } = opts;
  const ga4Yoy = period.ga4?.yoyPct ?? null;
  const adsYoy = period.ads?.yoyPct ?? null;
  const matchPct = regression.yoyAdsMatchPct;
  const storeDown = ga4Yoy != null && ga4Yoy < -3;
  const storeUp = ga4Yoy != null && ga4Yoy > 5;
  const adsUpOrFlat = adsYoy == null || adsYoy >= -3;
  const adsClearlyDown = adsYoy != null && adsYoy < -5;
  const lowMatch = matchPct != null && matchPct < 45;
  const adsNotStory = Boolean(period.mismatchNote) || (storeDown && adsUpOrFlat && lowMatch);

  const hurt = [...ga4Factors]
    .filter((f) => (f.dollarsVsLy ?? 0) < 0)
    .sort((a, b) => (a.dollarsVsLy ?? 0) - (b.dollarsVsLy ?? 0));
  const help = [...ga4Factors]
    .filter((f) => (f.dollarsVsLy ?? 0) > 0)
    .sort((a, b) => (b.dollarsVsLy ?? 0) - (a.dollarsVsLy ?? 0));

  const topHurt = hurt[0] ?? null;
  const topHelp = help[0] ?? null;
  const topHurtPaid = topHurt ? isPaidAdsChannel(topHurt.factor) : false;
  const topHurtNonAds = topHurt ? isNonAdsStoreChannel(topHurt.factor) : false;

  /**
   * The biggest thing that happened, in either direction. Reading only the decliners misses the
   * account where a paid channel nearly doubled and the non-paid channels quietly gave the money
   * back — the largest mover there is a rise, and it never reaches the analyst.
   */
  const topMover =
    [...ga4Factors].sort(
      (a, b) => Math.abs(b.dollarsVsLy ?? 0) - Math.abs(a.dollarsVsLy ?? 0),
    )[0] ?? null;
  const topMoverIsRise = (topMover?.dollarsVsLy ?? 0) > 0;
  const topMoverPaid = topMover ? isPaidAdsChannel(topMover.factor) : false;

  /**
   * Gross movement vs the net. When channels moved several times more than the store did, the
   * year was a reshuffle, not a decline, and "where did the money go" is the wrong question.
   */
  const grossMovement = ga4Factors.reduce((s, f) => s + Math.abs(f.dollarsVsLy ?? 0), 0);
  const netMovement = Math.abs(ga4Factors.reduce((s, f) => s + (f.dollarsVsLy ?? 0), 0));
  const storeFlat = !storeDown && !storeUp;
  const isReshuffle = storeFlat && netMovement > 0 && grossMovement >= netMovement * 3;

  const focusChannel = storeUp
    ? (topHelp?.factor ?? null)
    : isReshuffle
      ? (topMover?.factor ?? null)
      : (topHurt?.factor ?? null);

  const explore: SynthesisNextSteps['explore'] = [
    {
      id: 'channels',
      label: 'Scan the channel table',
      detail: 'Which channels went down or up.',
    },
    {
      id: 'drill',
      // With no channels there is nothing to open, and "Open a soft channel" reads like an
      // instruction the analyst failed to follow rather than data we could not load.
      label: focusChannel
        ? `Open ${focusChannel} (source / medium)`
        : ga4Factors.length === 0
          ? 'Channel data unavailable'
          : storeUp
            ? 'Open a growth channel'
            : 'Open a soft channel',
      detail:
        ga4Factors.length === 0
          ? 'GA4 returned no channel rows for this window — see the data notes.'
          : storeUp
            ? 'See what is driving that lift.'
            : 'See what is inside that channel.',
    },
    {
      id: 'contrast',
      label: 'Compare edited vs left alone',
      detail: 'One busy edit week — Ads conversion value before/after.',
    },
  ];

  let summary: string;
  if (isReshuffle) {
    summary =
      `Store is flat${ga4Yoy != null ? ` (${ga4Yoy}%)` : ''} but channels moved ` +
      `${formatDelta(grossMovement).replace('+', '')} gross — the money moved rather than went missing. ` +
      `Biggest move: ${topMover?.factor ?? 'unclear'}${topMover?.dollarsVsLy != null ? ` (${formatDelta(topMover.dollarsVsLy)})` : ''}.`;
  } else if (storeDown && adsUpOrFlat) {
    summary = `Store down${ga4Yoy != null ? ` (${ga4Yoy}%)` : ''}; Ads CV flat/up — start on the soft store channels.`;
  } else if (storeDown && adsClearlyDown && !lowMatch) {
    summary = `Store and Ads both soft${matchPct != null ? ` · match ${matchPct}%` : ''}. Confirm with channels before cutting.`;
  } else if (storeUp) {
    summary = 'Store is up. Protect winners; only tune Ads if COS or a paid channel is off.';
  } else {
    summary = topHurt
      ? `Focus on ${topHurt.factor}${topHurt.dollarsVsLy != null ? ` (${formatDelta(topHurt.dollarsVsLy)})` : ''}.`
      : 'Review channels and Ads together before changing spend.';
  }

  const doList: string[] = [];
  const dontList: string[] = [];

  if (storeUp) {
    if (topHelp) {
      doList.push(
        `Protect ${topHelp.factor}${topHelp.dollarsVsLy != null ? ` (${formatDelta(topHelp.dollarsVsLy)})` : ''} — largest growth channel.`,
      );
    }
    if (topHelp && isNonAdsStoreChannel(topHelp.factor)) {
      doList.push('Open source / medium to see what is driving the lift.');
    }
    if (topHurt && Math.abs(topHurt.dollarsVsLy ?? 0) >= 50_000) {
      doList.push(
        `Optional check: ${topHurt.factor}${topHurt.dollarsVsLy != null ? ` (${formatDelta(topHurt.dollarsVsLy)})` : ''} is the largest drag.`,
      );
    }
    if (!doList.length) {
      doList.push('Protect the biggest growth channels; only tune Ads if a paid lever is off.');
    }
    if (topHelp && isPaidAdsChannel(topHelp.factor)) {
      dontList.push(`Don’t cut ${topHelp.factor} while it is leading growth.`);
    } else {
      dontList.push('Don’t cut Ads just because week-to-week match with the store is low.');
    }
  } else {
    if (isReshuffle && topMover && topMoverIsRise) {
      doList.push(
        `Biggest move is ${topMover.factor} ${formatDelta(topMover.dollarsVsLy)} — check whether that gain is new revenue or the other channels' revenue.`,
      );
    }
    if (topHurt) {
      doList.push(
        `Start with ${topHurt.factor}${topHurt.dollarsVsLy != null ? ` (${formatDelta(topHurt.dollarsVsLy)})` : ''}.`,
      );
    }
    if (topHurtNonAds) {
      doList.push(
        'Open source / medium on that channel — often Shopify, partners, SEO, or tagging.',
      );
    }
    if (topHurt && topHurtPaid) {
      doList.push(`Audit ${topHurt.factor} (mix, CVR, feed) before a budget cut.`);
    }
    if (topHelp && storeDown) {
      doList.push(`Keep ${topHelp.factor} intact — it helped offset the decline.`);
    }
    if (!doList.length) {
      doList.push('Review the channel table, then open the softest channel.');
    }
    if (storeDown && adsUpOrFlat) {
      dontList.push('Cutting Ads won’t close a non-Ads store gap.');
    }
    if (guardrail && /do not cut/i.test(guardrail) && !dontList.some((d) => /cut ads/i.test(d))) {
      dontList.unshift('Cutting Ads won’t close a non-Ads store gap.');
    }
    if (topHelp && storeDown && isPaidAdsChannel(topHelp.factor)) {
      dontList.push(
        `Pulling budget from ${topHelp.factor} removes an offset that is already helping.`,
      );
    } else if (topHelp && storeDown && isNonAdsStoreChannel(topHelp.factor)) {
      dontList.push(`${topHelp.factor} is carrying offset — don’t treat it as the problem to fix.`);
    }
  }

  let ab: SynthesisNextStepsAbTest;
  // A paid channel that rose while the store did not is the cannibalisation case, and a holdout is
  // the only thing that answers it. The old gate keyed on the biggest *decliner*, so this account
  // — the one that most needs the test — could never reach a "run" recommendation.
  if (!storeUp && topMover && topMoverIsRise && topMoverPaid) {
    ab = {
      recommend: 'run',
      reason:
        `${topMover.factor} grew ${formatDelta(topMover.dollarsVsLy)} while the store ` +
        `${storeDown ? `fell${ga4Yoy != null ? ` ${ga4Yoy}%` : ''}` : 'stayed flat'}. ` +
        `A holdout is the only way to tell whether that is new revenue or revenue the other channels used to get credit for.`,
      params: abParamsForChannel(topMover.factor),
    };
  } else if (storeUp && !adsClearlyDown) {
    ab = {
      recommend: 'optional',
      reason: 'Store is up. Use a split only when you want to test a specific Ads change.',
      params: null,
    };
  } else if (storeDown && (topHurtNonAds || adsNotStory)) {
    ab = {
      recommend: 'optional',
      reason: topHurt
        ? `Biggest hole is ${topHurt.factor} — fix that first. A split is for when Paid Search / Shopping / PMax is the main drop.`
        : 'Biggest hole is outside Ads. Come back to a split if a paid channel becomes #1.',
      params: null,
    };
  } else if (storeDown && topHurtPaid) {
    ab = {
      recommend: 'run',
      reason: `${topHurt!.factor} is the main drop — a split can tell you if changing Ads there really moves store sales.`,
      params: abParamsForChannel(topHurt!.factor),
    };
  } else if (storeDown && adsClearlyDown && !lowMatch) {
    ab = {
      recommend: 'optional',
      reason: 'Store and Ads both soft. A split helps once you pick one clear Ads change to test.',
      params: abParamsForChannel(topHurtPaid && topHurt ? topHurt.factor : 'Paid Search'),
    };
  } else {
    ab = {
      recommend: 'optional',
      reason: 'Start with channels. Use a split when one paid channel is clearly the hole.',
      params: null,
    };
  }

  return {
    summary,
    do: dedupeLines(doList).slice(0, 3),
    dont: dedupeLines(dontList).slice(0, 3),
    explore,
    focusChannel,
    abTest: ab,
  };
}
