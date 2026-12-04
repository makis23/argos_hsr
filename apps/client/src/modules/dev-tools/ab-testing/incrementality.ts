// apps/client/src/modules/dev-tools/ab-testing/incrementality.ts
import type { AbTestReport } from '@argos/types/src/ab-testing';
import type { IncrementalResult } from '@argos/types';


/**
 * What the test group earned above what it would have earned without the change.
 *
 * `ab_test_results.lift_pct` is a difference-in-differences in *percentage points*: each group's
 * change against its own baseline, subtracted. It exists so the significance test has something to
 * work on, and it answers no business question by itself — read as "the test group made 15.5% more
 * revenue than control" it is simply wrong, and understates the effect by about 40%.
 *
 * This is the other reading of the same dollars: scale the control group's change onto the test
 * group's baseline to get the counterfactual, then measure the actual against it. Scale-free — no
 * day counts, no variance adjustment — so it reconciles with a hand calculation off GA4, which the
 * reported percentage does not.
 *
 * `incremental` is the figure to show. A percentage still invites "percent of what"; the totals do
 * not, and they are the only numbers here that survive the method.
 *
 * Shared by the report and the test list so the two cannot drift apart — the list previously
 * printed `lift_pct` under the heading "Revenue Lift", which is the misreading this exists to stop.
 *
 * Null when a baseline is missing or zero: group totals are always present for a launched test,
 * but a generation written before baselines were stored has nothing to divide by.
 */
export function liftVsCounterfactual(
  rd: AbTestReport | null | undefined,
  metric: 'revenue' | 'transactions',
): IncrementalResult | null {
  if (!rd) return null;
  const ctrl = rd.groups.find((g) => g.groupRole === 'control');
  const tst = rd.groups.find((g) => g.groupRole === 'test');
  const res = rd.results.find((r) => r.metric === metric);
  if (!ctrl || !tst || !res) return null;
  const ctrlBase = metric === 'revenue' ? ctrl.baselineRevenue : ctrl.baselineTransactions;
  const tstBase = metric === 'revenue' ? tst.baselineRevenue : tst.baselineTransactions;
  if (!(ctrlBase > 0) || !(tstBase > 0)) return null;
  const counterfactual = tstBase * (res.controlTotal / ctrlBase);
  if (!(counterfactual > 0)) return null;
  const incremental = res.testTotal - counterfactual;

  // Uncertainty on the same scale as the amount above.
  //
  // The stored interval sits on the growth-gap scale, and both it and the gap convert onto the
  // counterfactual scale by the same divisor, (1 + control growth). Converting the two *bounds*
  // that way is exact arithmetic and still wrong to display, because `liftPct` carries the
  // CUPED-adjusted centre while `incremental` above comes from the raw ratio of totals. On Simply
  // Seattle those centres are 9.8% apart, so the converted bounds land at $35,781-$38,585 around
  // a figure of $33,539 — an interval that does not contain the number printed beside it.
  //
  // So only the half-width crosses over, applied around the amount actually shown. The width is
  // the part both estimators agree on; the centre is not, and picking the model's centre would
  // mean displaying a headline that no longer reconciles with a hand calculation off GA4.
  let range: { low: number; high: number } | null = null;
  const cg = res.controlGrowthPct;
  if (cg != null && Number.isFinite(cg)) {
    const divisor = 1 + cg / 100;
    if (divisor > 0 && Number.isFinite(res.ciLowerPct) && Number.isFinite(res.ciUpperPct)) {
      const halfWidthPts = Math.abs(res.ciUpperPct - res.ciLowerPct) / 2;
      const halfWidthAmount = (halfWidthPts / 100 / divisor) * counterfactual;
      range = { low: incremental - halfWidthAmount, high: incremental + halfWidthAmount };
    }
  }

  return {
    pct: (res.testTotal / counterfactual - 1) * 100,
    incremental,
    range,
  };
}

/** `+$33,539` / `+360` — signed, in the metric's own units. */
export function formatIncremental(value: number, metric: 'revenue' | 'transactions'): string {
  const sign = value < 0 ? '−' : '+';
  const magnitude = Math.round(Math.abs(value)).toLocaleString('en-US');
  return metric === 'revenue' ? `${sign}$${magnitude}` : `${sign}${magnitude}`;
}

/**
 * `+26.7%` — the same amount as a share of the counterfactual.
 *
 * Shown next to the total rather than instead of it. The total is the figure that answers the
 * question; this says how big it was relative to what the group would have done anyway, which is
 * the one comparison a reader can make across tests of different sizes.
 *
 * Deliberately not the same number as `liftPct`: that is the growth-rate gap in percentage points
 * and is the smaller of the two. Both appear on the report, in columns named so they cannot be
 * mistaken for each other.
 */
export function formatIncrementalPct(pct: number): string {
  const sign = pct < 0 ? '−' : '+';
  return `${sign}${Math.abs(pct).toFixed(1)}%`;
}
