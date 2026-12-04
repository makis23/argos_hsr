// apps/server/src/modules/sem/weekly-recap/services/sections/controlChart.ts
import {
  ControlChartResult,
  RECAP_CHART_WEEKS,
  SnapshotRow,
  WeeklySnapshotPoint,
  RecapContext,
  SectionOutput,
} from '@argos/types';
import { SPC_METRIC_DEFS, buildMetric } from '../ControlChartService';
import { SnapshotTableMissingError, readRange } from '../SnapshotRepository';
import { ensureSnapshots } from '../SnapshotService';
import { isWeekMature, previousWeeks, shiftWeeks } from '../weeks';

function ratio(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

/** Derive read-time metrics, taking prior-year revenue from the W-52 row. */
function toPoints(
  rows: SnapshotRow[],
  chartWeeks: string[],
  todayIso: string
): WeeklySnapshotPoint[] {
  const byWeek = new Map(rows.map((r) => [r.weekStart, r]));

  return chartWeeks.map((week) => {
    const stored = byWeek.get(week);
    const row = stored ?? {
      websiteId: 0, weekStart: week,
      impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionValue: 0,
      searchImprShare: null, searchLostIsRank: null, searchLostIsBudget: null,
    };

    const priorYear = byWeek.get(shiftWeeks(week, -52));
    // A gap week has no real conversionValue to compare — the zero-filled row would
    // otherwise compute a fabricated -100% against a real W-52 row. cvYoy is derived,
    // not read, so it must stay null rather than carry an invented figure onto the
    // payload (unlike the additive raw fields, which honestly report "no row").
    const cvYoy =
      stored && priorYear && priorYear.conversionValue > 0
        ? (row.conversionValue - priorYear.conversionValue) / priorYear.conversionValue
        : null;

    return {
      ...row,
      ctr: ratio(row.clicks, row.impressions),
      cpc: ratio(row.cost, row.clicks),
      convRate: ratio(row.conversions, row.clicks),
      aov: ratio(row.conversionValue, row.conversions),
      roas: ratio(row.conversionValue, row.cost),
      cos: ratio(row.cost, row.conversionValue),
      cpa: ratio(row.cost, row.conversions),
      cvYoy,
      isMature: isWeekMature(week, todayIso),
      hasData: stored !== undefined,
    };
  });
}

function buildControlChart(points: WeeklySnapshotPoint[]): ControlChartResult {
  const weekStarts = points.map((p) => p.weekStart);
  const last = points[points.length - 1];

  return {
    window: {
      weeks: points.length,
      from: weekStarts[0] ?? '',
      to: weekStarts[weekStarts.length - 1] ?? '',
    },
    series: points,
    metrics: SPC_METRIC_DEFS.map((def) =>
      buildMetric(
        def.key,
        def.label,
        def.format,
        // A gap week (no stored snapshot row) must not be read as a real observation
        // on any metric, so every metric is withheld — not just cost/cvYoy, which
        // happen to be the only two that don't already self-null via a zero
        // denominator on a zero-filled row.
        points.map((p) => (p.hasData ? (p[def.key] as number | null) : null)),
        weekStarts
      )
    ),
    provisionalWeek: last ? !last.isMature : false,
  };
}

export async function buildControlChartSection(
  ctx: RecapContext
): Promise<SectionOutput<ControlChartResult | null>> {
  const warnings: string[] = [];
  const chartWeeks = previousWeeks(ctx.weekStart, RECAP_CHART_WEEKS);

  try {
    await ensureSnapshots(ctx.websiteId, ctx.clientId, ctx.weekStart, ctx.todayIso);
    // Read back 52 weeks beyond the chart window so CV YOY has its prior-year rows.
    const rows = await readRange(
      Number(ctx.websiteId), shiftWeeks(chartWeeks[0]!, -52), ctx.weekStart
    );
    const points = toPoints(rows, chartWeeks, ctx.todayIso);

    const stored = new Set(rows.map((r) => r.weekStart));
    const missing = chartWeeks.filter((w) => !stored.has(w));
    if (missing.length > 0) {
      // A week is also absent when the Ads fetch returned nothing for it — SnapshotService
      // deliberately declines to persist an all-zero week rather than fabricate one — so the
      // wording must not promise that a backfill will fix it.
      warnings.push(
        `${missing.length} of ${chartWeeks.length} charted weeks are absent — no snapshot is ` +
        `stored for them, so they are shown as gaps rather than as zeros. This is either ` +
        `history that has not been seeded yet or weeks the ad platforms returned no data for. ` +
        `Running the backfill will fill them if data is available.`
      );
    }

    return { data: buildControlChart(points), warnings };
  } catch (error) {
    // The missing-table case is expected on an un-seeded environment and is reported as a
    // plain warning rather than a failure; anything else rethrows so the orchestrator's
    // failure isolation logs it and marks the section failed.
    if (error instanceof SnapshotTableMissingError) {
      warnings.push(
        'The snapshot table sem_weekly_recap_snapshots does not exist yet, so the control ' +
        'chart is unavailable. Everything else on this report is unaffected.'
      );
      return { data: null, warnings };
    }
    throw error;
  }
}
