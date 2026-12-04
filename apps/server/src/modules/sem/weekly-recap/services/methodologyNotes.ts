// apps/server/src/modules/sem/weekly-recap/services/methodologyNotes.ts
import { MethodologyNoteSource } from '@argos/types';

/**
 * Order is load-bearing. RecapService assigns each note's marker from its index,
 * and StatBulletsService renders the same markers, so reordering this array
 * renumbers the notes everywhere at once. Never renumber by hand.
 *
 * Reviewed end to end on 31 July 2026 against what the report actually does. Two notes
 * had gone stale as the report changed and one described something invisible; the audit
 * is recorded in §9.9 of the design spec. A note that cannot be checked against current
 * behaviour is worse than no note, because it is read as a guarantee.
 */
export const METHODOLOGY_NOTES: MethodologyNoteSource[] = [
  {
    sections: ['control-chart'],
    text:
      'Search impression share is averaged across Google and Microsoft campaigns weighted by spend, ' +
      'because impression share is a ratio and cannot be summed. This will not match the Google Ads or ' +
      'Microsoft Advertising interfaces, which weight by eligible impressions. Weeks where a platform ' +
      'reports no value are left out of the average rather than counted as zero.',
  },
  {
    // Lag touches every figure on the page, not just the summary: the product tables carry
    // it on both platforms, and the snapshots behind the chart are written lag-adjusted.
    sections: ['account-summary', 'product-performance', 'control-chart'],
    text:
      'Recent conversions and revenue are uplifted by the account’s conversion-lag curve to estimate ' +
      'their final values, on every table and chart here. Platform interfaces show unadjusted figures, ' +
      'so recent periods will differ.',
  },
  {
    // Was: '"All StatBid Campaigns" means campaigns carrying a reporting_ label. Campaigns
    // without one are excluded from the control chart.' That phrase appears nowhere on the
    // page, and it described the exclusion without saying which sections it applies to.
    sections: ['account-summary', 'control-chart'],
    text:
      'The control chart and its weekly series cover only campaigns carrying a reporting_ label. The ' +
      'account summary lists every campaign, grouped by channel and label, so if a campaign has no ' +
      'reporting_ label the summary total will exceed the charted total.',
  },
  {
    sections: ['account-summary', 'control-chart'],
    text:
      'Year-over-year figures compare against the same week 52 weeks earlier, which keeps the week ' +
      'Sunday-aligned, rather than against the same calendar dates. Comparing the same dates would ' +
      'shift the week by one or two days and swap one weekend day for another, which moves the ' +
      'figure by several points. Platform interfaces default to calendar dates, so they will differ.',
  },
  {
    sections: ['product-performance'],
    text:
      'Product tables combine Google Ads Shopping and Performance Max with Microsoft Ads Shopping. ' +
      'Rows are matched on the feed’s product type ignoring capitalisation, because Google reports these ' +
      'values in lower case and Microsoft reports the feed’s own casing. A row of “--” means no product ' +
      'type is set on the feed at that level.',
  },
  {
    // New 31 July 2026, once both tables gained total rows.
    sections: ['account-summary', 'product-performance'],
    text:
      'On any subtotal or total row, the ratio metrics — conversion rate, AOV, COS, CPA, CPC, value ' +
      'per conversion — are recomputed from that row’s own totals rather than averaged across the rows ' +
      'above it. An average of ratios is not the ratio of the totals, and on spend-weighted rows the ' +
      'two differ materially.',
  },
  {
    sections: ['control-chart'],
    text:
      'Control limits use an individuals (XmR) chart: sigma is the mean moving range divided by 1.128, ' +
      'limits are the mean plus or minus three sigma, over the 30 trailing weeks including the current one. ' +
      '“At mean” means within one sigma. Flagged weeks name the rule that fired: One Point Outside ' +
      'Control Limits is a single week beyond three sigma; Medium Shift is two of three weeks beyond two ' +
      'sigma on the same side; Small Shift is four of five weeks beyond one sigma on the same side; Run ' +
      'Rule (8) is eight consecutive weeks on one side of the mean. Each detects a progressively smaller ' +
      'change in the underlying level, so one week can trigger more than one — that means the change is ' +
      'visible at more than one scale, not that it is more severe.',
  },
  {
    sections: ['control-chart'],
    text:
      'The current week is a lag-based estimate and will be re-snapshotted until it matures at about 35 days, ' +
      'so its value may move slightly. Weeks with no stored snapshot are drawn as a break in the line, not ' +
      'as zero, and they interrupt the rules rather than counting toward them.',
  },
];
