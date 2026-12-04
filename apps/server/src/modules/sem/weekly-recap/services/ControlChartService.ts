// apps/server/src/modules/sem/weekly-recap/services/ControlChartService.ts
import {
  ControlChartMetric,
  ControlChartMetricKey,
  RECAP_MIN_POINTS,
  SpcRule,
  SpcSignal,
  Limits,
} from '@argos/types';

/** d2 for subgroup size 2 — the standard individuals-chart constant. */
const D2 = 1.128;


export const SPC_METRIC_DEFS: {
  key: ControlChartMetricKey;
  label: string;
  format: 'number' | 'currency' | 'percent';
}[] = [
  // Spelled out because it leads the section; the rest stay abbreviated.
  { key: 'cvYoy', label: 'Conversion Value YOY', format: 'percent' },
  { key: 'convRate', label: 'CVR', format: 'percent' },
  { key: 'aov', label: 'AOV', format: 'currency' },
  { key: 'searchLostIsRank', label: 'Search Lost IS (rank)', format: 'percent' },
  { key: 'ctr', label: 'CTR', format: 'percent' },
  { key: 'cost', label: 'Cost', format: 'currency' },
  { key: 'roas', label: 'ROAS', format: 'number' },
];

const RULE_LABELS: Record<SpcRule, string> = {
  'one-point-outside': 'One Point Outside Control Limits',
  'run-8': 'Run Rule (8)',
  'medium-shift': 'Medium Shift',
  'small-shift': 'Small Shift',
};

/**
 * Mean, sigma and 3-sigma limits over the window.
 * Null weeks are dropped entirely rather than zero-filled, which would drag the
 * center line toward zero and fabricate signals. Moving ranges are taken between
 * consecutive *surviving* values.
 */
export function computeLimits(values: (number | null)[]): Limits | null {
  const usable = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (usable.length < RECAP_MIN_POINTS) return null;

  const mean = usable.reduce((s, v) => s + v, 0) / usable.length;

  const movingRanges: number[] = [];
  for (let i = 1; i < usable.length; i++) {
    movingRanges.push(Math.abs(usable[i]! - usable[i - 1]!));
  }
  const mrBar = movingRanges.reduce((s, v) => s + v, 0) / movingRanges.length;
  const sigma = mrBar / D2;

  return { mean, sigma, ucl: mean + 3 * sigma, lcl: mean - 3 * sigma };
}

/**
 * The four reported Shewhart rules. Every rule that fires anywhere in the window is
 * reported, tagged with the week it fired on, so the report can name them.
 */
export function detectSignals(
  values: (number | null)[],
  weekStarts: string[],
  limits: Limits
): SpcSignal[] {
  const signals: SpcSignal[] = [];
  const { mean, sigma } = limits;
  if (sigma === 0) return signals;

  const add = (rule: SpcRule, index: number) => {
    signals.push({ rule, label: RULE_LABELS[rule], weekStart: weekStarts[index] ?? '' });
  };

  const z = values.map((v) => (v === null || !Number.isFinite(v) ? null : (v - mean) / sigma));

  for (let i = 0; i < z.length; i++) {
    const zi = z[i]!;
    if (zi === null) continue;

    // Rule 1: a single point beyond three sigma.
    if (Math.abs(zi) > 3) add('one-point-outside', i);

    // Rule 2: eight consecutive points on one side of the center line.
    if (i >= 7) {
      const run = z.slice(i - 7, i + 1);
      if (run.every((v) => v !== null && v > 0) || run.every((v) => v !== null && v < 0)) {
        add('run-8', i);
      }
    }

    // Rule 3: two of three consecutive points beyond two sigma on the same side.
    // A null anywhere in the window breaks the run, consistent with Rules 2 and 5.
    if (i >= 2) {
      const w = z.slice(i - 2, i + 1);
      if (w.every((v): v is number => v !== null)) {
        const hi = w.filter((v) => v > 2).length;
        const lo = w.filter((v) => v < -2).length;
        if (hi >= 2 || lo >= 2) add('medium-shift', i);
      }
    }

    // Rule 4: four of five consecutive points beyond one sigma on the same side.
    // A null anywhere in the window breaks the run, consistent with Rules 2 and 5.
    if (i >= 4) {
      const w = z.slice(i - 4, i + 1);
      if (w.every((v): v is number => v !== null)) {
        const hi = w.filter((v) => v > 1).length;
        const lo = w.filter((v) => v < -1).length;
        if (hi >= 4 || lo >= 4) add('small-shift', i);
      }
    }

    // The Trend rule (six consecutive monotonic points) used to sit here. Removed
    // 31 July 2026 at the project owner's request — see the note on SpcRule.
  }

  return signals;
}

/**
 * Assemble one metric's chart result. `values` and `weekStarts` are parallel arrays
 * ordered oldest-first, with the reported week last.
 */
export function buildMetric(
  key: ControlChartMetricKey,
  label: string,
  format: 'number' | 'currency' | 'percent',
  values: (number | null)[],
  weekStarts: string[]
): ControlChartMetric {
  const current = values.length > 0 ? values[values.length - 1]! : null;
  const limits = computeLimits(values);

  if (!limits) {
    return {
      key, label, format, current,
      mean: null, sigma: null, ucl: null, lcl: null,
      direction: 'at',
      signals: [],
      cause: 'insufficient-history',
    };
  }

  const signals = detectSignals(values, weekStarts, limits);

  // 'at' is Shewhart Zone C: within one sigma of the center line.
  let direction: 'above' | 'below' | 'at' = 'at';
  if (current !== null && Number.isFinite(current) && limits.sigma > 0) {
    const deviation = current - limits.mean;
    if (Math.abs(deviation) <= limits.sigma) direction = 'at';
    else direction = deviation > 0 ? 'above' : 'below';
  }

  // Special-cause status is a claim about the reported week specifically, not the
  // whole window: a rule that fired months ago must not mark the current week as
  // special cause. `signals` keeps every historical hit (the chart still marks
  // them, the stat bullets still reference them) — only `cause` looks at whether
  // the *last* week is among them. Guard against an empty weekStarts array so it
  // can't false-match the `?? ''` fallback used when building signals.
  const lastWeekStart = weekStarts.length > 0 ? weekStarts[weekStarts.length - 1] : undefined;
  const currentWeekIsSpecial =
    lastWeekStart !== undefined && signals.some((s) => s.weekStart === lastWeekStart);

  return {
    key, label, format, current,
    mean: limits.mean,
    sigma: limits.sigma,
    ucl: limits.ucl,
    lcl: limits.lcl,
    direction,
    signals,
    cause: currentWeekIsSpecial ? 'special' : 'common',
  };
}
