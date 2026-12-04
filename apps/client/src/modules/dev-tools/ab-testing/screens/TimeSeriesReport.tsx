// apps/client/src/modules/dev-tools/ab-testing/screens/TimeSeriesReport.tsx
import { useState, useEffect, useMemo, useRef, type MouseEvent as ReactMouseEvent } from 'react';
import { Clock, Loader2, AlertCircle, ChevronRight, StopCircle } from 'lucide-react';
import { tokens } from '../tokens';
import {
  METRIC_LABELS,
  GOOGLE_ADS_METRIC_LABELS,
  defaultPrimaryMetric,
  MAX_SENSIBLE_TEST_DAYS,
  metricLabel,
  metricLabelInline,
  reportMetricList,
} from '../metrics';
import { Button } from '../components/Button';
import { StepIndicator } from '../components/StepIndicator';
import { Modal, ModalBtn } from '../components/Modal';
import {
  runTimeSeries,
  launchTimeSeries,
  validateTimeSeries,
  fetchLatestTimeSeriesAfterEnd,
  endTest,
  TimeSeriesResult,
} from '../abApi';
import { configuredTsEndDate } from '../saveDraft';
import type {
  TestDraft,
  TestRow,
  TimeSeriesYoyMatched,
  TimeSeriesMetricResult,
  ModelQuality,
} from '@argos/types';
import { GA4_CHANNEL_SEGMENT_OPTIONS, axisCampaignTypes, axisValueList } from '@argos/types';

interface TimeSeriesReportProps {
  setCurrentScreen: (screen: string) => void;
  testDraft: TestDraft;
  onAddTest?: (test: TestRow) => void;
  // Raw screen setter for step-indicator navigation — does NOT reset the draft.
  onStepNavigate?: (screen: string) => void;
}

/**
 * Metrics that are a ratio rather than a count.
 *
 * The distinction matters in three places and getting it wrong is visible immediately: a ratio
 * rounds to nothing useful as an integer (a 1.76% click-through rate renders as "2"), it is not
 * a per-day quantity so "/day" is meaningless, and above all it cannot be summed. Projecting a
 * month of click-through rate forward the way revenue is projected produces "46", which is thirty
 * days of a percentage added together and means nothing at all.
 */
const RATIO_METRICS = new Set(['ctr', 'cpc', 'roas']);

export function isRatioMetric(metric: string): boolean {
  return RATIO_METRICS.has(metric);
}

/**
 * Metrics where a fall is the good outcome.
 *
 * Every verdict on this page read direction straight off the sign of the effect, so a change that
 * pushed cost per click up 6.5% was announced as a winner worth keeping. Complete for the metric
 * enum as it stands; anything not listed is treated as better when it rises, which is right for
 * revenue, conversions, ROAS, click-through rate, clicks, impressions and sessions.
 */
const LOWER_IS_BETTER = new Set(['cpc']);

/**
 * End Test, matching the split report's header button.
 *
 * A time series test had no way to be ended from the UI: it ran on past its end dates and
 * kept sending Slack alerts, because only the split report carried this control.
 */
function EndTestBtn({ onClick, busy }: { onClick: () => void; busy: boolean }) {
  const [hov, setHov] = useState(false);
  const active = hov && !busy;
  const color = active ? tokens.dangerRed : tokens.textSecondary;
  return (
    <button
      onClick={busy ? undefined : onClick}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      disabled={busy}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        height: '32px',
        padding: '0 12px',
        marginLeft: 'auto',
        border: `1px solid ${active ? tokens.dangerRed : tokens.border}`,
        borderRadius: tokens.radius.md,
        background: tokens.surfaceBg,
        color,
        fontFamily: tokens.fontUI,
        fontSize: tokens.fontSize.sm,
        fontWeight: tokens.fontWeight.medium,
        cursor: busy ? 'default' : 'pointer',
        opacity: busy ? 0.6 : 1,
        transition: 'border-color 150ms, color 150ms',
      }}
    >
      <StopCircle style={{ color: color }} size={14} strokeWidth={2} />
      {busy ? 'Ending…' : 'End Test'}
    </button>
  );
}

/** True when the move helped, given what the metric is. */
function moveIsGood(metric: string, effectPct: number): boolean {
  return LOWER_IS_BETTER.has(metric) ? effectPct < 0 : effectPct > 0;
}

function fmt(metric: string, value: number): string {
  if (metric === 'revenue' || metric === 'cpc')
    return `$${value.toLocaleString(undefined, {
      minimumFractionDigits: metric === 'cpc' ? 2 : 0,
      maximumFractionDigits: metric === 'cpc' ? 2 : 0,
    })}`;
  if (metric === 'ctr') return `${value.toFixed(2)}%`;
  if (metric === 'roas') return `${value.toFixed(2)}x`;
  return value.toLocaleString(undefined, { maximumFractionDigits: 0 });
}

/** "/day" belongs on counts only. A rate is already a rate. */
function perDaySuffix(metric: string): string {
  return isRatioMetric(metric) ? '' : '/day';
}

/** Same sign (or either ~0) → size conflict only; opposite signs → real disagreement. */
function sameDirection(a: number, b: number): boolean {
  if (Math.abs(a) < 0.5 || Math.abs(b) < 0.5) return true;
  return a > 0 === b > 0;
}

// Single verdict on whether the forecast can be trusted, derived from the three quality signals.
// Drives what the report emphasizes: a reliable forecast → trust "vs forecast" (seasonally
// adjusted); an unreliable one → fall back to the raw before → after change.
type ReliabilityTier = 'reliable' | 'rough' | 'unreliable';

// Holdout-based Reliability X/100 for the forecast itself (shown on the banner even when Project
// forward is Off). Precision × band coverage → score. Label is gated by the forecast tier so a
// "rough" / "unreliable" forecast can never read as Good.
function forecastHoldoutReliability(
  mq?: ModelQuality | null,
  tier?: ReliabilityTier,
): {
  score: number;
  label: 'Good' | 'Moderate' | 'Weak';
  mape: number;
  biasPct: number | null;
  coverage: number | null;
} | null {
  if (!mq || mq.mape == null) return null;
  const precisionFactor = Math.max(0, Math.min(1, 1 - mq.mape / 100));
  const coverageFactor = Math.max(0, Math.min(1, (mq.coverage ?? 0) / 100));
  const score = Math.round(100 * precisionFactor * coverageFactor);
  // Tier wins over the raw score band: rough ⇒ at most Moderate; unreliable ⇒ Weak.
  let label: 'Good' | 'Moderate' | 'Weak' =
    score >= 70 ? 'Good' : score >= 40 ? 'Moderate' : 'Weak';
  if (tier === 'unreliable') label = 'Weak';
  else if (tier === 'rough' && label === 'Good') label = 'Moderate';
  return {
    score,
    label,
    mape: mq.mape,
    biasPct: mq.bias_pct ?? null,
    coverage: mq.coverage ?? null,
  };
}

function forecastReliability(
  mq?: ModelQuality | null,
  // Effective usable before-period days from the run (after gap/period selection) — never the
  // configured lookbackMonths stepper, which can still read "24 months" when only ~260 days remain.
  ctx?: { beforeDays?: number },
): {
  tier: ReliabilityTier;
  label: string;
  color: string;
  bg: string;
  border: string;
  guidance: string;
} {
  if (!mq || mq.mape == null) {
    return {
      tier: 'unreliable',
      label: 'No seasonal guess',
      color: tokens.textSecondary,
      bg: 'rgba(0,0,0,0.04)',
      border: tokens.border,
      guidance: 'No usable seasonal guess. Read the plain before and after change.',
    };
  }
  const mapeOk = mq.mape < 15;
  const coverageOk = mq.coverage >= 85 && mq.coverage <= 97;
  const biasOk = Math.abs(mq.bias_pct) < 5;
  // Fix 4: large bias alone is not fatal when month-CV shows it is stable (correctable).
  const severeBias = Math.abs(mq.bias_pct) >= 40 && !mq.bias_correctable;
  const severe = mq.mape >= 50 || mq.coverage < 60 || severeBias;
  if (severe) {
    // ~330 days ≈ 11 months of usable baseline. Gate on effective days only so a short selected
    // period (e.g. 262d) does not get the "already spans a year" advice just because lookback=24.
    const longBaseline = (ctx?.beforeDays ?? 0) >= 330;
    // Whether month-of-year skill could be measured at all. With a single year of history no
    // calendar month repeats, so there is one observation per month and nothing to validate
    // against -- an unanswerable question rather than a bad model. Saying "too weak to trust"
    // there reads as a data-quality problem the account does not have, and sends people off to
    // hunt for sparse stretches that are not the cause.
    const skillUnmeasurable = mq.monthly_skill_assessable === false;
    return {
      tier: 'unreliable',
      label: skillUnmeasurable ? 'Seasonal fit not measurable' : 'Seasonal guess too weak',
      color: tokens.dangerRed,
      bg: 'rgb(var(--ds-brand-error) / 0.08)',
      border: 'rgb(var(--ds-brand-error) / 0.25)',
      guidance: skillUnmeasurable
        ? 'We cannot check the seasonal guess here, so ignore vs season. Use the same window last year ' +
          'instead. This property has under two years of history, so each calendar month appears ' +
          'once and there is no second January to test a January forecast against. That is a limit ' +
          'of the history available, not a sign the data is poor. It resolves on its own as another ' +
          'year accumulates; nothing needs fixing in the meantime.'
        : // Not "read the raw before → after": that compares a whole-lookback daily average against
          // a short window, which on a seasonal account reads as growth that is really just the
          // season. Point at the same-window-last-year figures instead.
          'The seasonal guess is too weak to trust, so ignore vs season. Use the same window last year instead. ' +
          'The plain before → after change compares a full-lookback daily average against a short window, ' +
          'so on a seasonal account it mostly measures the season. ' +
          (longBaseline
            ? 'The effective baseline already spans roughly a year. A longer lookback would give the monthly model more than one observation per calendar month, which is what is failing here; failing that, drop sparse or regime-shifted stretches from the data-period selection.'
            : 'Extend the effective baseline toward a full 12–13 months (longer lookback and/or more data periods) to improve it.'),
    };
  }
  // Stable/correctable bias: keep Effect visible; label as rough so users lean on the interval.
  if (mq.bias_correctable && Math.abs(mq.bias_pct) >= 15) {
    return {
      tier: 'rough',
      label: 'Seasonal guess is rough',
      color: tokens.warningAmber,
      bg: 'rgb(var(--ds-brand-warning) / 0.08)',
      border: 'rgb(var(--ds-brand-warning) / 0.25)',
      guidance:
        'The seasonal guess usually runs high or low by a steady amount, and we adjust for that. Treat vs season as a trend, not an exact number.',
    };
  }
  if (mapeOk && coverageOk && biasOk) {
    return {
      tier: 'reliable',
      label: 'Seasonal guess looks solid',
      color: tokens.successGreen,
      bg: 'rgb(var(--ds-brand-success) / 0.08)',
      border: 'rgb(var(--ds-brand-success) / 0.25)',
      guidance: 'You can trust the vs-season column as the seasonality-adjusted read.',
    };
  }
  return {
    tier: 'rough',
    label: 'Seasonal guess is rough',
    color: tokens.warningAmber,
    bg: 'rgb(var(--ds-brand-warning) / 0.08)',
    border: 'rgb(var(--ds-brand-warning) / 0.25)',
    guidance:
      'Treat vs season as a soft trend, not an exact %. The plain before → after % still includes normal seasonality.',
  };
}

// Prominent one-line verdict so the user knows, up front, whether to trust vs season.

// --- Chart helpers ---

function aggregateWeekly(
  series: { date: string; value: number }[],
): { date: Date; value: number }[] {
  const weeks = new Map<string, { sum: number; count: number }>();
  for (const { date, value } of series) {
    const d = new Date(date);
    const monday = new Date(d);
    const day = d.getDay();
    monday.setDate(d.getDate() - (day === 0 ? 6 : day - 1));
    const key = monday.toISOString().slice(0, 10);
    const e = weeks.get(key) ?? { sum: 0, count: 0 };
    weeks.set(key, { sum: e.sum + value, count: e.count + 1 });
  }
  return [...weeks.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, { sum, count }]) => ({ date: new Date(k), value: sum / count }));
}

function fmtYAxis(metric: string, v: number): string {
  // A ratio's whole range is usually under 5, so rounding to whole numbers collapses the axis to
  // "0 1 1 2 2" and the chart stops carrying any information. Two decimals on click-through, two
  // on ROAS and cost-per-click, which is the precision those metrics are read at anyway.
  if (metric === 'ctr') return `${v.toFixed(2)}%`;
  if (metric === 'roas') return `${v.toFixed(2)}x`;
  if (metric === 'cpc') return `$${v.toFixed(2)}`;
  if (metric === 'revenue') {
    if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(1)}M`;
    if (v >= 1_000) return `$${(v / 1_000).toFixed(0)}K`;
    return `$${v.toFixed(0)}`;
  }
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(0)}K`;
  return `${v.toFixed(0)}`;
}

function TimeSeriesChart({
  metric,
  beforeSeries,
  afterSeries,
  forecast,
  treatmentDate,
  projection,
  effectPct,
}: {
  metric: string;
  beforeSeries: { date: string; value: number }[];
  afterSeries: { date: string; value: number }[];
  forecast?: { dates: string[]; point: number[]; lower: number[]; upper: number[] } | null;
  treatmentDate: string;
  projection?: { dates: string[]; point: number[]; lower: number[]; upper: number[] } | null;
  effectPct?: number | null;
}) {
  const containerRef = useRef<SVGSVGElement>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const pLeft = 58,
    pRight = 16,
    pTop = 12,
    pBottom = 32;
  const H = 180;
  const W = 760;
  const cW = W - pLeft - pRight;
  const cH = H - pTop - pBottom;

  const wBefore = aggregateWeekly(beforeSeries);
  const wAfter = aggregateWeekly(afterSeries);

  // Aggregate forecast to weekly averages
  const wForecast: { date: Date; point: number; lower: number; upper: number }[] = [];
  if (forecast && forecast.dates.length > 0) {
    const raw = forecast.dates.map((d, i) => ({
      date: d,
      point: forecast.point[i] ?? 0,
      lower: forecast.lower[i] ?? 0,
      upper: forecast.upper[i] ?? 0,
    }));
    const wkMap = new Map<string, { pSum: number; lSum: number; uSum: number; cnt: number }>();
    for (const r of raw) {
      const d = new Date(r.date);
      const mon = new Date(d);
      const day = d.getDay();
      mon.setDate(d.getDate() - (day === 0 ? 6 : day - 1));
      const k = mon.toISOString().slice(0, 10);
      const e = wkMap.get(k) ?? { pSum: 0, lSum: 0, uSum: 0, cnt: 0 };
      wkMap.set(k, {
        pSum: e.pSum + r.point,
        lSum: e.lSum + r.lower,
        uSum: e.uSum + r.upper,
        cnt: e.cnt + 1,
      });
    }
    for (const [k, { pSum, lSum, uSum, cnt }] of [...wkMap.entries()].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      wForecast.push({
        date: new Date(k),
        point: pSum / cnt,
        lower: lSum / cnt,
        upper: uSum / cnt,
      });
    }
  }

  // Projection (forward months) aggregated to weekly, same as the forecast. "with effect" is the
  // baseline point scaled by the measured effect. Present only when a projection was requested.
  const wProjection: { date: Date; point: number; lower: number; upper: number }[] = [];
  if (projection && projection.dates.length > 0) {
    const wkMap = new Map<string, { pSum: number; lSum: number; uSum: number; cnt: number }>();
    projection.dates.forEach((ds, i) => {
      const d = new Date(ds);
      const mon = new Date(d);
      const day = d.getDay();
      mon.setDate(d.getDate() - (day === 0 ? 6 : day - 1));
      const k = mon.toISOString().slice(0, 10);
      const e = wkMap.get(k) ?? { pSum: 0, lSum: 0, uSum: 0, cnt: 0 };
      wkMap.set(k, {
        pSum: e.pSum + (projection.point[i] ?? 0),
        lSum: e.lSum + (projection.lower[i] ?? 0),
        uSum: e.uSum + (projection.upper[i] ?? 0),
        cnt: e.cnt + 1,
      });
    });
    for (const [k, { pSum, lSum, uSum, cnt }] of [...wkMap.entries()].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      wProjection.push({
        date: new Date(k),
        point: pSum / cnt,
        lower: lSum / cnt,
        upper: uSum / cnt,
      });
    }
  }
  const effMul = effectPct != null ? 1 + effectPct / 100 : null;

  // The projected days are on the chart, so they have to be hoverable. Leaving them out of the
  // hover set meant every position past the last real day snapped back to that day and showed its
  // numbers again, which reads as the tooltip being broken rather than as "nothing here".
  const allPts = [
    ...wBefore.map((x) => ({ ...x, projected: false })),
    ...wAfter.map((x) => ({ ...x, projected: false })),
    ...wProjection.map((x) => ({ date: x.date, value: x.point, projected: true })),
  ];
  if (allPts.length < 2) return null;

  const minDate = allPts[0]!.date.getTime();
  const lastActual = allPts[allPts.length - 1]!.date.getTime();
  // Scale end extends to include the projection horizon (if any).
  const maxDate = wProjection.length
    ? Math.max(lastActual, wProjection[wProjection.length - 1]!.date.getTime())
    : lastActual;
  // Scale Y to actuals + projection point lines (not the widening band — it clips at the boundary).
  const projScaleVals = wProjection.flatMap((p) =>
    effMul != null ? [p.point, p.point * effMul] : [p.point],
  );
  const allVals = [...allPts.map((p) => p.value), ...projScaleVals];
  const maxVal = Math.max(...allVals) * 1.15;
  const minVal = 0;

  const xPx = (d: Date) => pLeft + ((d.getTime() - minDate) / (maxDate - minDate)) * cW;
  const yPx = (v: number) => pTop + cH - ((v - minVal) / (maxVal - minVal || 1)) * cH;
  const todayX = xPx(new Date(lastActual));
  const treatX = xPx(new Date(treatmentDate.slice(0, 10) + 'T12:00:00Z'));

  // Hover: map the mouse to the nearest weekly actual point; forecast value comes from the closest
  // forecast week (within ~4 days) so the tooltip can show actual vs expected side by side.
  const onMove = (e: ReactMouseEvent<SVGSVGElement>) => {
    const svg = containerRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / rect.width) * W;
    let best = 0;
    let bestD = Infinity;
    allPts.forEach((p, i) => {
      const d = Math.abs(xPx(p.date) - sx);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    setHoverIdx(best);
  };
  const nearestForecast = (d: Date) => {
    let best: (typeof wForecast)[number] | null = null;
    let bestD = Infinity;
    for (const f of wForecast) {
      const diff = Math.abs(f.date.getTime() - d.getTime());
      if (diff < bestD) {
        bestD = diff;
        best = f;
      }
    }
    return bestD <= 4 * 864e5 ? best : null;
  };

  const linePath = (pts: { date: Date; value: number }[]) =>
    pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${xPx(p.date).toFixed(1)},${yPx(p.value).toFixed(1)}`)
      .join(' ');

  const bandPath =
    wForecast.length > 1
      ? [
          ...wForecast.map(
            (f, i) =>
              `${i === 0 ? 'M' : 'L'}${xPx(f.date).toFixed(1)},${yPx(Math.min(f.upper, maxVal)).toFixed(1)}`,
          ),
          ...wForecast
            .slice()
            .reverse()
            .map((f) => `L${xPx(f.date).toFixed(1)},${yPx(Math.max(f.lower, minVal)).toFixed(1)}`),
          'Z',
        ].join(' ')
      : '';

  // Y-axis ticks
  const yTicks = Array.from({ length: 5 }, (_, i) => minVal + (maxVal - minVal) * (i / 4));

  // X-axis ticks: one per month
  const xTicks: { date: Date; label: string }[] = [];
  const start = new Date(minDate);
  start.setDate(1);
  start.setMonth(start.getMonth() + 1);
  const end = new Date(maxDate);
  while (start <= end) {
    if (start.getTime() >= minDate) {
      xTicks.push({
        date: new Date(start),
        label: start.toLocaleDateString('en-US', { month: 'short', year: '2-digit' }),
      });
    }
    start.setMonth(start.getMonth() + 1);
  }
  // Thin out x ticks if too many
  const maxTicks = Math.floor(cW / 60);
  const step = Math.max(1, Math.ceil(xTicks.length / maxTicks));
  const visibleXTicks = xTicks.filter((_, i) => i % step === 0);

  // Three dashed lines on one chart need three colours. Forecast and Projected (baseline) were
  // both #6366f1 -- the same hex, not merely similar -- and Projected (with effect) was the brand
  // blue the After line already uses, so the legend named three things and the chart drew two.
  // Indigo stays with the forecast it has always meant; the two projections take hues that are
  // unambiguous against it, against each other, and against the slate/blue/amber already in use.
  const FORECAST_COLOR = '#6366f1';
  const PROJECTION_BASE_COLOR = '#0d9488';
  const PROJECTION_EFFECT_COLOR = '#c026d3';

  const legendItems = [
    { label: 'Before', color: '#94a3b8', dashed: false },
    { label: 'After', color: tokens.accentBlue, dashed: false },
    { label: 'Treatment', color: tokens.warningAmber, dashed: true },
    ...(wForecast.length > 0 ? [{ label: 'Forecast', color: FORECAST_COLOR, dashed: true }] : []),
    ...(wProjection.length > 0
      ? [
          { label: 'Projected (baseline)', color: PROJECTION_BASE_COLOR, dashed: true },
          ...(effMul != null
            ? [{ label: 'Projected (with effect)', color: PROJECTION_EFFECT_COLOR, dashed: true }]
            : []),
        ]
      : []),
  ];
  return (
    <div style={{ width: '100%' }}>
      {/* HTML legend above the chart — kept out of the SVG so it can never collide with the
          treatment marker or the plotted lines (the previous in-SVG top-right legend did). */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'flex-end',
          gap: '14px',
          marginBottom: '2px',
        }}
      >
        {legendItems.map((it) => (
          <span
            key={it.label}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              fontFamily: tokens.fontUI,
              fontSize: '11px',
              color: tokens.textSecondary,
            }}
          >
            <span
              style={{
                width: '16px',
                borderTop: `2px ${it.dashed ? 'dashed' : 'solid'} ${it.color}`,
              }}
            />
            {it.label}
          </span>
        ))}
      </div>
      <svg
        ref={containerRef}
        viewBox={`0 0 ${W} ${H}`}
        style={{ width: '100%', height: 'auto', display: 'block' }}
        preserveAspectRatio="xMidYMid meet"
        onMouseMove={onMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        {/* Gridlines */}
        {yTicks.map((v, i) => (
          <line
            style={{ stroke: tokens.border }}
            key={i}
            x1={pLeft}
            x2={W - pRight}
            y1={yPx(v)}
            y2={yPx(v)}
            strokeWidth="0.5"
          />
        ))}

        {/* Forecast band */}
        {bandPath && <path d={bandPath} fill="rgba(99,102,241,0.12)" stroke="none" />}

        {/* Forecast point line */}
        {wForecast.length > 1 && (
          <path
            style={{ stroke: FORECAST_COLOR }}
            d={wForecast
              .map(
                (f, i) =>
                  `${i === 0 ? 'M' : 'L'}${xPx(f.date).toFixed(1)},${yPx(f.point).toFixed(1)}`,
              )
              .join(' ')}
            fill="none"
            strokeWidth="1.2"
            strokeDasharray="4 3"
            opacity="0.8"
          />
        )}

        {/* Before line */}
        <path d={linePath(wBefore)} fill="none" stroke="#94a3b8" strokeWidth="1.8" />

        {/* After line */}
        <path
          style={{ stroke: tokens.accentBlue }}
          d={linePath(wAfter)}
          fill="none"
          strokeWidth="2"
        />

        {/* Forward projection (future region: shading, today marker, band, baseline + with-effect) */}
        {wProjection.length > 0 && (
          <>
            <rect
              x={todayX}
              y={pTop}
              width={Math.max(0, W - pRight - todayX)}
              height={cH}
              fill="rgba(99,102,241,0.04)"
            />
            <line
              style={{ stroke: tokens.textSecondary }}
              x1={todayX}
              x2={todayX}
              y1={pTop}
              y2={H - pBottom}
              strokeWidth="1"
              strokeDasharray="2 2"
            />
            {wProjection.length > 1 && (
              <path
                d={[
                  ...wProjection.map(
                    (f, i) =>
                      `${i === 0 ? 'M' : 'L'}${xPx(f.date).toFixed(1)},${yPx(Math.min(f.upper, maxVal)).toFixed(1)}`,
                  ),
                  ...wProjection
                    .slice()
                    .reverse()
                    .map(
                      (f) =>
                        `L${xPx(f.date).toFixed(1)},${yPx(Math.max(f.lower, minVal)).toFixed(1)}`,
                    ),
                  'Z',
                ].join(' ')}
                fill="rgba(99,102,241,0.10)"
                stroke="none"
              />
            )}
            <path
              style={{ stroke: PROJECTION_BASE_COLOR }}
              d={wProjection
                .map(
                  (f, i) =>
                    `${i === 0 ? 'M' : 'L'}${xPx(f.date).toFixed(1)},${yPx(f.point).toFixed(1)}`,
                )
                .join(' ')}
              fill="none"
              strokeWidth="1.4"
              strokeDasharray="4 3"
              opacity="0.85"
            />
            {effMul != null && (
              <path
                style={{ stroke: PROJECTION_EFFECT_COLOR }}
                d={wProjection
                  .map(
                    (f, i) =>
                      `${i === 0 ? 'M' : 'L'}${xPx(f.date).toFixed(1)},${yPx(Math.min(f.point * effMul, maxVal)).toFixed(1)}`,
                  )
                  .join(' ')}
                fill="none"
                strokeWidth="1.6"
                strokeDasharray="4 3"
              />
            )}
          </>
        )}

        {/* Treatment date marker */}
        <line
          style={{ stroke: tokens.warningAmber }}
          x1={treatX}
          x2={treatX}
          y1={pTop}
          y2={H - pBottom}
          strokeWidth="1.5"
          strokeDasharray="5 3"
        />
        {/* Treatment is labeled in the HTML legend above; the dashed amber line marks the date. */}

        {/* Y axis */}
        {yTicks.map((v, i) => (
          <text
            style={{ fill: tokens.textSecondary }}
            key={i}
            x={pLeft - 4}
            y={yPx(v) + 3}
            textAnchor="end"
            fontFamily={tokens.fontUI}
            fontSize="9"
          >
            {fmtYAxis(metric, v)}
          </text>
        ))}

        {/* X axis */}
        {visibleXTicks.map((t, i) => {
          const x = xPx(t.date);
          if (x < pLeft || x > W - pRight) return null;
          return (
            <text
              style={{ fill: tokens.textSecondary }}
              key={i}
              x={x}
              y={H - pBottom + 12}
              textAnchor="middle"
              fontFamily={tokens.fontUI}
              fontSize="9"
            >
              {t.label}
            </text>
          );
        })}

        {/* Hover crosshair + tooltip (actual vs forecast at the hovered week) */}
        {hoverIdx != null &&
          allPts[hoverIdx] &&
          (() => {
            const p = allPts[hoverIdx]!;
            const hx = xPx(p.date);
            const hy = yPx(p.value);
            const isBefore =
              p.date.getTime() < new Date(treatmentDate.slice(0, 10) + 'T12:00:00Z').getTime();
            const fc = nearestForecast(p.date);
            const lines = [
              p.date.toLocaleDateString('en-US', {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              }),
              p.projected
                ? `Projected: ${fmt(metric, p.value)}`
                : `Actual: ${fmt(metric, p.value)}`,
              ...(fc && !p.projected ? [`Forecast: ${fmt(metric, fc.point)}`] : []),
            ];
            const boxW = 136;
            const boxH = 12 + lines.length * 13;
            const bx = Math.min(Math.max(hx + 8, pLeft), W - pRight - boxW);
            return (
              <g pointerEvents="none">
                <line
                  style={{ stroke: tokens.textSecondary }}
                  x1={hx}
                  x2={hx}
                  y1={pTop}
                  y2={H - pBottom}
                  strokeWidth="0.75"
                  strokeDasharray="3 2"
                />
                {fc && !p.projected && (
                  <circle style={{ fill: FORECAST_COLOR }} cx={hx} cy={yPx(fc.point)} r="2.5" />
                )}
                <circle
                  style={{ fill: isBefore ? '#94a3b8' : tokens.accentBlue }}
                  cx={hx}
                  cy={hy}
                  r="3"
                />
                <rect
                  style={{ fill: tokens.surfaceBg, stroke: tokens.border }}
                  x={bx}
                  y={pTop + 2}
                  width={boxW}
                  height={boxH}
                  rx="4"
                  strokeWidth="0.75"
                />
                {lines.map((ln, i) => (
                  <text
                    style={{
                      fill:
                        i === 0
                          ? tokens.textPrimary
                          : ln.startsWith('Forecast')
                            ? FORECAST_COLOR
                            : tokens.textSecondary,
                    }}
                    key={i}
                    x={bx + 8}
                    y={pTop + 15 + i * 13}
                    fontFamily={tokens.fontUI}
                    fontSize="9.5"
                    fontWeight={i === 0 ? 600 : 400}
                  >
                    {ln}
                  </text>
                ))}
              </g>
            );
          })()}
      </svg>
    </div>
  );
}

// --- End chart helpers ---

// An interval that is safe to show next to the displayed effect, or null when it is not.
//
// Two failure modes this guards against:
//  - Not centred on what we display. The Effect column shows the period-level bias-adjusted effect,
//    while significance.ci_* comes from the formal test. Those are the same quantity, so any
//    residual offset is rounding/bias-adjustment — we therefore centre the band on the effect the
//    user actually sees rather than printing a band whose midpoint disagrees with it.
//  - Implausibly wide. A band wider than this is not information; printing "-283% to +290%" (or
//    dollarising it into millions) is worse than saying nothing. Historically this came from the
//    Python null being a mean of per-day ratios, which a single low-forecast day could blow up.
const MAX_INTERVAL_HALF_WIDTH_PP = 100;

// A baseline shorter than this cannot contain every calendar month, so a multi-month projection
// would run through months the model has no history for.
const DAYS_FOR_ANNUAL_CYCLE = 365;

// Per-metric reliability tier: the metric's own forecast quality when present, else the
// report-level tier. When this is 'unreliable' the bias term feeding vs_forecast_adjusted_pct is
// itself untrustworthy, so the adjusted effect must not be shown as a number.
function metricTier(data: TimeSeriesMetricResult, fallback: ReliabilityTier): ReliabilityTier {
  const mq = data.model_quality ?? null;
  return mq ? forecastReliability(mq).tier : fallback;
}

// Minimum bias magnitude before the "correction dominates" rule engages, so it does not fire on
// noise-level pairs where both numbers are near zero and the adjustment is harmless either way.
const BIAS_DOMINANCE_FLOOR_PP = 5;

type EffectMode = 'adjusted' | 'none';

// What the Effect column (and Verdict / Significance / projections) may honestly display.
//
// vs_forecast_adjusted_pct is (1+vs)(1+bias)-1. When the seasonal guess's usual miss is LARGER
// than the gap it is correcting, the "effect" is mostly the correction — and it can flip the sign:
// a real account showed revenue down 6.4% raw and 4.1% below forecast, yet reported +10.9% because
// the bias term was +15.7%. Showing the uncorrected vs-forecast % next to a Clear read on
// the adjusted estimate was worse: users saw +20%* beside Clear ↓. When bias dominates, withhold
// vs season and Clear — read as-is before → after instead.
function biasDominates(data: TimeSeriesMetricResult): boolean {
  const vsRaw = data.vs_forecast_pct ?? null;
  const bias = data.model_quality?.bias_pct ?? null;
  // Fix 4: stable/correctable bias is applied on purpose — do not withhold Effect.
  if (data.model_quality?.bias_correctable) return false;
  return (
    vsRaw != null &&
    bias != null &&
    Math.abs(bias) >= BIAS_DOMINANCE_FLOOR_PP &&
    Math.abs(bias) > Math.abs(vsRaw)
  );
}

// Horizons offered; filtered to what the baseline can support.
const PROJECTION_HORIZON_OPTIONS = [1, 3, 6];
// Never project further ahead than this regardless of baseline length.
const PROJECTION_MAX_MONTHS = 6;

interface ProjectionReliability {
  score: number; // 0-100
  label: 'Good' | 'Moderate' | 'Weak';
  bandPct: number | null; // +/- half-width of the projected TOTAL, as % of that total
  monthsCovered: number;
  monthsTotal: number;
}

// A reliability figure for a projection, derived from the model rather than invented:
//
//   precision = the band the forecaster itself returned, as +/-% of the projected total. The band
//               widens with horizon, so a longer projection scores lower automatically.
//   coverage  = share of the projected calendar months that actually occur in the baseline. A
//               baseline of Oct..Jul projected into Aug/Sep has no history for those months, so the
//               forecaster falls back to an overall average there — that must cost reliability.
//
// score = 100 * precision * coverage. Multiplicative so either factor collapsing collapses the
// score, and both are reported next to it so the number is auditable rather than a black box.
function projectionReliability(d: TimeSeriesMetricResult): ProjectionReliability | null {
  const proj = d.projection;
  if (!proj || !proj.point.length) return null;

  const total = proj.point.reduce((a, b) => a + b, 0);
  const lo = proj.lower.reduce((a, b) => a + b, 0);
  const hi = proj.upper.reduce((a, b) => a + b, 0);
  const bandPct = total > 0 ? ((hi - lo) / 2 / total) * 100 : null;

  // Month-of-year (MM) present in the baseline vs required by the projection. Weighted by DAYS
  // rather than by distinct months, so a projection that merely clips the edge of an uncovered
  // month is not penalised as heavily as one that sits inside it.
  const baseMonths = new Set((d.before_series ?? []).map((pt) => pt.date.slice(5, 7)));
  const coveredDays = proj.dates.filter((dt) => baseMonths.has(dt.slice(5, 7))).length;
  const projMonths = [...new Set(proj.dates.map((dt) => dt.slice(5, 7)))];
  const monthsCovered = projMonths.filter((m) => baseMonths.has(m)).length;

  const precisionFactor = bandPct == null ? 0 : Math.max(0, Math.min(1, 1 - bandPct / 100));
  const coverageFactor = proj.dates.length > 0 ? coveredDays / proj.dates.length : 0;
  const score = Math.round(100 * precisionFactor * coverageFactor);

  return {
    score,
    label: score >= 70 ? 'Good' : score >= 40 ? 'Moderate' : 'Weak',
    bandPct,
    monthsCovered,
    monthsTotal: projMonths.length,
  };
}

function effectDisplay(
  data: TimeSeriesMetricResult,
  fallbackTier: ReliabilityTier,
): { value: number | null; mode: EffectMode; tip: string } {
  if (metricTier(data, fallbackTier) === 'unreliable') {
    return {
      value: null,
      mode: 'none',
      tip: 'The seasonal guess is not solid enough to adjust for seasonality. Use Change % instead.',
    };
  }
  const vsRaw = data.vs_forecast_pct ?? null;
  const adjusted = data.vs_forecast_adjusted_pct ?? vsRaw;
  if (biasDominates(data)) {
    return {
      value: null,
      mode: 'none',
      tip: 'We cannot cleanly adjust for seasonality on this metric. The seasonal guess is usually off by more than the gap after your change. Use Change % instead.',
    };
  }
  return { value: adjusted, mode: 'adjusted', tip: '' };
}

function effectInterval(
  data: TimeSeriesMetricResult,
  fallbackTier: ReliabilityTier,
): { lo: number; hi: number } | null {
  // Only centre a band on an effect we are willing to display.
  const eff = effectDisplay(data, fallbackTier);
  if (eff.mode !== 'adjusted' || eff.value == null) return null;
  const sig = data.significance ?? null;
  if (!sig) return null;
  const halfWidth = Math.abs(sig.ci_high - sig.ci_low) / 2;
  if (!Number.isFinite(halfWidth) || halfWidth > MAX_INTERVAL_HALF_WIDTH_PP) return null;
  return { lo: eff.value - halfWidth, hi: eff.value + halfWidth };
}

// Per-metric read for the results table. Shares effectDisplay so vs season / Read / How sure?
// never disagree (e.g. +20%* next to Clear ↓). Prefers the formal confidence check; falls back
// to the average-miss ± band heuristic; downgrades to Unclear when vs season is withheld.
/** Gap in percentage points beyond which the forecast and the like-for-like read disagree. */
const VERDICT_DISAGREE_PP = 8;

/**
 * How fast this metric is growing on this account, from its own series: the last 365 days against
 * the 365 before them.
 *
 * The forecast deliberately carries no growth trend — the control under the chart says so — which
 * on a growing account makes every planning total too low. Dungarees impressions grew 27% year on
 * year, and July was projected at 5,985,492 against an actual 8,160,719: a miss larger than the
 * entire uplift the same panel attributed to the change. Rather than change the model on one
 * account's evidence, state the growth the projection is leaving out.
 */
function yoyGrowthPct(data: TimeSeriesMetricResult): number | null {
  const series = [...(data.before_series ?? []), ...(data.after_series ?? [])];
  if (series.length < 600) return null;
  const recent = series.slice(-365);
  const prior = series.slice(-730, -365);
  if (recent.length < 300 || prior.length < 300) return null;
  const mean = (a: { value: number }[]) => a.reduce((x, r) => x + r.value, 0) / a.length;
  const p = mean(prior);
  if (!(p > 0)) return null;
  const g = ((mean(recent) - p) / p) * 100;
  return Number.isFinite(g) ? g : null;
}

/**
 * Projection trust below which no effect is projected at all.
 *
 * Not a statistical threshold so much as a refusal to contradict ourselves: a panel that prints
 * "Trust score 12/100" has already said the model cannot carry a planning number, and printing one
 * underneath invites it into a client deck anyway.
 *
 * Set to the same boundary the label uses, which it was not. At 30 the scores between 30 and 39
 * were called "Weak" by the badge and treated as sound by the gate, so QuickShipToner's sessions
 * panel read "Trust score 38/100 · Weak" above "Extra from the change +9,323 · likely between
 * 6,030 and 12,616" -- a range projected from traffic the same screen flags as three stretches of
 * visits that did not buy. Weak now means weak everywhere on the page.
 */
const MIN_PROJECTION_TRUST = 40;

/**
 * How far apart the forecast's effect and the same-window-last-year figure are, in points.
 * Null when there is nothing to compare. sameDirection is set when both sides exist.
 */
function methodComparison(
  key: string,
  data: TimeSeriesMetricResult,
  reliability: ReliabilityTier,
  yoy?: TimeSeriesYoyMatched | null,
): { gap: number | null; sameDirection: boolean | null } {
  if (!yoy?.available) return { gap: null, sameDirection: null };
  const y = yoy.metrics[key]?.deltaPct;
  if (y == null) return { gap: null, sameDirection: null };
  const eff = effectDisplay(data, reliability);
  if (eff.mode === 'none' || eff.value == null) return { gap: null, sameDirection: null };
  return {
    gap: Math.abs(eff.value - y),
    sameDirection: sameDirection(eff.value, y),
  };
}

/**
 * Whether this metric's effect is solid enough to be carried into a planning total.
 *
 * Every condition here was added because the panel printed something it could not stand behind:
 *
 *   - the bias-adjusted effect has to be reportable. An unreliable forecast means the correction
 *     behind it is itself broken -- a metric can read "+1.8%" while raw sessions halved.
 *   - projection trust has to clear the floor the badge uses. QuickShipToner read "Trust score
 *     38/100 - Weak" above "Extra from the change +9,323 - likely between 6,030 and 12,616".
 *   - the verdict has to be callable. Clicks read "Unclear - the range covers both better and
 *     worse" in the table and "+44,156 extra from the change" in the panel underneath it.
 *
 * Which leaves the growth and confounding checks, both folded into the verdict: a count metric on
 * a growing account is measuring trend, and an effect the account's own drift can account for is
 * not an effect to price.
 *
 * Ratio metrics are excluded by the caller rather than here, because a ratio still has a usable
 * effect -- it just has no total to project it onto.
 */
/** Small counts read as words in a sentence; past ten the digits are clearer. */
const COUNT_WORDS = [
  'no',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
];
function countWord(count: number): string {
  return COUNT_WORDS[count] ?? String(count);
}

/** A counted word starting a sentence. */
function sentenceCase(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/**
 * Metrics whose label is a plural noun, so the summary line can agree with it.
 *
 * "Clicks is up 6.3%" and "Conversions is up" are the whole reason this exists. Complete for the
 * metric enum as it stands; a key that is not here is treated as singular, which is right for
 * revenue, ROAS, CPC and click-through rate.
 */
const PLURAL_METRICS = new Set(['transactions', 'sessions', 'clicks', 'impressions']);

interface MetricOutcome {
  key: string;
  /** Sentence-leading label, e.g. "ROAS". */
  label: string;
  /** Mid-sentence label, e.g. "click-through rate". */
  inlineLabel: string;
  /** Survived the same checks the metric's own verdict box applies. */
  decided: boolean;
  effectPct: number | null;
  /** Its window is still open. */
  running: boolean;
  /** The run returned a significance result for it at all. */
  hasData: boolean;
}

/**
 * The one line at the top of the report, built from the metrics on it and nothing else.
 *
 * The page used to open with a full-width verdict on the primary metric, which moved down onto
 * that metric's own chart. What was left is a report that opens with a header and then seven
 * charts, and no statement of what happened. This is that statement.
 *
 * It counts rather than judges: how many metrics answered, what they said, how many could not be
 * separated from the account's own movement, how many are still collecting. "Decided" is the same
 * test each metric's verdict box applies, so the line can never name a result the metric itself
 * refuses two inches below.
 *
 * No recommendation. One metric out of seven reading as a loss is a fact worth stating and not a
 * page-level instruction to act; the metric's own box carries that.
 */
function reportSummaryLine(outcomes: MetricOutcome[], nextEnd: string | null): string {
  if (!outcomes.length) return '';
  if (!outcomes.some((o) => o.hasData)) {
    return nextEnd
      ? `Too early. No metric has enough data yet. The first answer is expected around ${nextEnd}.`
      : 'Too early. No metric has enough data yet.';
  }

  const NOT_SEPARABLE = 'cannot be told apart from what this account was already doing on its own';
  const decided = outcomes.filter((o) => o.decided && o.effectPct != null);
  const rest = outcomes.length - decided.length;
  const stillRunning = outcomes.filter((o) => !o.decided && o.running).length;

  if (!decided.length) {
    const tail =
      stillRunning === 1
        ? ' One metric is still collecting.'
        : stillRunning > 1
          ? ` ${sentenceCase(countWord(stillRunning))} metrics are still collecting.`
          : '';
    // Not NOT_SEPARABLE: that clause is already negative, and after "Nothing" it reads as a double
    // negative -- "Nothing on this report cannot be told apart from ...".
    return `Nothing on this report can be told apart from what this account was already doing on its own.${tail}`;
  }

  const moved = (o: MetricOutcome, first: boolean) => {
    const verb = PLURAL_METRICS.has(o.key) ? 'are' : 'is';
    const dir = o.effectPct! > 0 ? 'up' : 'down';
    return `${first ? o.label : o.inlineLabel} ${verb} ${dir} ${Math.abs(o.effectPct!).toFixed(1)}%`;
  };
  // A test where everything answers would otherwise name all seven in one sentence.
  const NAMED = 3;
  const named = decided.slice(0, NAMED).map((o, i) => moved(o, i === 0));
  const unnamed = decided.length - named.length;
  // The "and" belongs to whichever clause ends the list: the last named metric, or the count of
  // the ones not named. Both took it and the sentence read "... and clicks are up 6.3%, and four
  // more moved too".
  const list =
    named.length === 1
      ? named[0]!
      : unnamed > 0
        ? named.join(', ')
        : `${named.slice(0, -1).join(', ')} and ${named.at(-1)!}`;
  const withMore = unnamed > 0 ? `${list}, and ${countWord(unnamed)} more moved too` : list;

  if (rest === 0) {
    return `${withMore}. All ${countWord(outcomes.length)} metrics have answered.`;
  }
  const others = rest === 1 ? 'The other metric' : `The other ${countWord(rest)} metrics`;
  const runningTail =
    stillRunning === 1
      ? ', and one of them is still collecting.'
      : stillRunning > 1
        ? `, and ${countWord(stillRunning)} of them are still collecting.`
        : '.';
  return `${withMore}. ${others} ${NOT_SEPARABLE}${runningTail}`;
}

function projectableEffect(
  metric: string,
  data: TimeSeriesMetricResult,
  reliability: ReliabilityTier,
  yoy: TimeSeriesYoyMatched | null | undefined,
  countGrowthPct: number | null,
  targetLift: number,
): boolean {
  const projRel = projectionReliability(data);
  if (projRel != null && projRel.score < MIN_PROJECTION_TRUST) return false;
  if (effectDisplay(data, reliability).mode !== 'adjusted') return false;
  const read = metricVerdict(
    data,
    reliability,
    methodComparison(metric, data, reliability, yoy),
    !isRatioMetric(metric) && countGrowthPct != null && countGrowthPct >= 15,
    effectIsConfounded(data, data.significance?.effect_pct ?? 0),
    targetLift,
  );
  return read.label.startsWith('Clear');
}

function metricVerdict(
  data: TimeSeriesMetricResult,
  reliability: ReliabilityTier,
  /**
   * Both readings of the same window. Large gap + opposite signs → "Methods disagree".
   * Large gap + same direction → "Size unclear" (direction still usable).
   */
  comparison?: { gap: number | null; sameDirection: boolean | null },
  /**
   * True for a count metric on an account whose own growth the forecast does not model. The gap
   * against expectation is then mostly trend: a placebo window on Dungarees where nothing was
   * changed still read +19% on impressions. Calling that "Clear up" claims the change caused it.
   */
  growthConfounded?: boolean,
  /**
   * The effect cannot be told apart from the account's own drift, same test the verdict applies.
   *
   * Click-through rate read "Clear up" and "+7.4%" immediately above a verdict saying we cannot
   * separate the change from what was already happening. Both were true of different questions,
   * and the reader was left to notice that.
   */
  confounded?: boolean,
  /**
   * The size worth acting on, chosen at setup. The chip used to answer a different question from
   * the verdict beside it — cost per click read "Clear up" at +7.3% against a 10% bar while the
   * verdict said there was nothing worth acting on. Both are true, but two different-looking
   * answers side by side is the reader's problem, not the page's.
   */
  targetPp?: number,
): { label: string; color: string; range: string | null } {
  const mq = data.model_quality ?? null;
  const mape = mq?.mape ?? null;
  const sig = data.significance ?? null;
  const fmtR = (lo: number, hi: number) =>
    `${lo > 0 ? '+' : ''}${lo.toFixed(1)}% to ${hi > 0 ? '+' : ''}${hi.toFixed(1)}%`;
  const methodGap = comparison?.gap ?? null;
  const methodsSameWay = comparison?.sameDirection;

  if (data.after_days < 14) return { label: 'Too early', color: tokens.textSecondary, range: null };

  const eff = effectDisplay(data, reliability);
  if (eff.mode === 'none') {
    return {
      label: 'Unclear',
      color: tokens.textSecondary,
      // Keep tip on hover via effectDisplay; table shows a short note only.
      range: 'Cannot remove seasonality. Use Change %',
    };
  }
  if (eff.value == null)
    return { label: 'No seasonal guess', color: tokens.textSecondary, range: null };

  const vsAdj = eff.value;

  const gapLabel = (): { label: string; color: string } | null => {
    if (methodGap == null || methodGap < VERDICT_DISAGREE_PP) return null;
    if (methodsSameWay === false) {
      return { label: 'Methods disagree', color: tokens.textSecondary };
    }
    // Same direction (or unknown): size conflict only — not a red-flag disagreement.
    return { label: 'Size unclear', color: tokens.textSecondary };
  };

  if (sig) {
    const band = effectInterval(data, reliability);
    const range = band ? fmtR(band.lo, band.hi) : null;
    // Was "Growth, not proven", which read oddly above an effect of -0.1% -- that row claims no
    // growth. Both this and the confounding branch below mean the same thing to a reader: the
    // change cannot be told apart from what the account was doing anyway. Say it the same way.
    if (growthConfounded)
      return {
        label: 'Not separable',
        color: tokens.textSecondary,
        range: range ?? 'account growth not modelled',
      };
    if (sig.strength === 'Inconclusive')
      return { label: 'Unclear', color: tokens.textSecondary, range };
    const gapHit = gapLabel();
    if (gapHit) return { ...gapHit, range };
    // Direction comes from the significance effect, the same number the banner decides on and the
    // same one printed beside this label. It used to come from the seasonally adjusted figure, a
    // different field, and the two can point opposite ways: Dungarees' 2026-04-01 product_detail
    // check read "LOSER - ROLL IT BACK" in the banner and "3.49x -> 3.38x - -6.0%" on the card,
    // with "Clear UP" in green sitting between them. Whichever number is right, one label cannot
    // contradict the two things either side of it.
    const dir = sig.effect_pct;
    if (confounded) return { label: 'Not separable', color: tokens.textSecondary, range };
    // Direction first, because it is the thing that was measured and it is worth saying plainly.
    // The target is a second, separate fact and reads as one: the move is real and it is smaller
    // than the size asked for. Replacing "Clear up" with a judgement hid the measurement.
    const clear = dir > 0 ? 'Clear ↑' : 'Clear ↓';
    const underTarget = targetPp != null && targetPp > 0 && Math.abs(dir) < targetPp;
    return {
      label: underTarget ? `${clear} · under the target lift of ${targetPp}%` : clear,
      color: dir > 0 ? tokens.successGreen : tokens.dangerRed,
      range,
    };
  }
  const gapHit = gapLabel();
  if (gapHit) return { ...gapHit, range: null };
  // No formal test available. Average miss can hint at direction but must never produce "Clear".
  if (mape != null) {
    const lo = vsAdj - mape,
      hi = vsAdj + mape;
    if (lo < 0 && hi > 0)
      return {
        label: 'Unclear',
        color: tokens.textSecondary,
        range: fmtR(lo, hi),
      };
    return {
      label: vsAdj > 0 ? 'Soft hint ↑' : 'Soft hint ↓',
      color: tokens.textSecondary,
      range: fmtR(lo, hi),
    };
  }
  return { label: 'Unclear', color: tokens.textSecondary, range: null };
}

/**
 * The size of effect we assume someone cares about, in percentage points.
 *
 * Chosen at setup and stored in `ab_tests.target_lift_pct`. This value is only the fallback for
 * tests launched before the setup screen collected it, which wrote a literal 0.
 */
const DEFAULT_TARGET_PP = 5;

/**
 * Days until the test can be called, by whichever route gets there first.
 *
 * Read as an order of magnitude, not a delivery date. It rests on the interval narrowing with the
 * square root of the days, and measured against this account that holds only loosely: across seven
 * readings of one test, half-width x sqrt(days) ran 39, 77, 74, 81, 46, 51, 47 -- a factor of two,
 * and the interval widened between day 25 and day 66 before it narrowed. The error squares into
 * the day count, which is why nothing here is phrased as a promise.
 *
 * Returns null when the answer is already in hand.
 */
function daysToCall(
  halfWidthPp: number,
  effectPct: number,
  daysSoFar: number,
  targetPp: number,
): { total: number; remaining: number; hopeless: boolean } | null {
  if (!(halfWidthPp > 0) || !(daysSoFar > 0) || !(targetPp > 0)) return null;
  const effect = Math.abs(effectPct);

  // The interval narrows with the square root of the days, so reaching a given half-width takes
  // (now / wanted)^2 times the data collected so far.
  const daysFor = (wantedHalfWidth: number) =>
    wantedHalfWidth > 0 ? daysSoFar * (halfWidthPp / wantedHalfWidth) ** 2 : Infinity;

  // Three ways a test can end, and whichever lands first is the date. The first two assume the
  // current point estimate is the true effect, which early on it is not -- on the Dungarees
  // click-through test the estimate read 1.2, 0.9, 1.6, 3.4, then 7.2 on successive readings. The
  // third assumes nothing about it: it is the day the interval alone is as tight as the effect
  // being looked for, past which a target-sized effect cannot hide inside the range.
  const toSignificance = effect > 0 ? daysFor(effect) : Infinity;
  const toEquivalence = effect < targetPp ? daysFor(targetPp - effect) : Infinity;
  const toResolveTarget = daysFor(targetPp);

  const soonest = Math.min(toSignificance, toEquivalence, toResolveTarget);
  if (!Number.isFinite(soonest)) return null;
  const total = Math.ceil(soonest);
  const remaining = total - daysSoFar;
  if (remaining <= 0) return null;
  // Refusing the test is the one consequential call here, so it takes all three routes being out
  // of reach, not the one that happens to be shortest today. Judging it on the estimate-driven
  // routes alone told the reader to abandon the click-through test on day 66 and again on day 86 --
  // it came back a clear winner on day 106, and the 570-day figure behind the second refusal was
  // out by a factor of five. Dropping those routes instead was no better: clicks and impressions
  // both resolved on the strength of a large effect, ~40 days after a target-only rule would have
  // called them hopeless.
  //
  // It also takes the estimate exceeding the ceiling by more than the estimate's own error, rather
  // than merely exceeding it. The day count is (halfWidth / target)^2 scaled by the days so far,
  // and the half-width does not scale: across 27 measured series halfWidth * sqrt(days) ran 39 to
  // 81, a factor of two, which squares to four in the day count. Refusing at exactly the ceiling
  // refuses tests whose true length is inside it -- cost per click on the Dungarees test came out
  // at 435 days on day 89, tripped the 365-day ceiling, and was a clear winner by day 175.
  const REFUSAL_MARGIN = 4;
  return { total, remaining, hopeless: total > MAX_SENSIBLE_TEST_DAYS * REFUSAL_MARGIN };
}

/**
 * Which way an interval that spans zero leans, in words.
 *
 * "Covers both a win and a loss" is true of -0.9% to +10.6% and of -12% to +2%, and treats them as
 * the same finding. They are not: nine tenths of the first range is a gain. The test still cannot
 * claim an effect, because the range includes no change at all, but reading it as a coin flip
 * throws away most of what was measured.
 *
 * Deliberately the share of the range either side of zero and not a probability. The interval it is
 * computed from is the one measured at about 3.7x too narrow, so a number like "83% likely to be a
 * gain" would carry a precision nothing here supports.
 */
function intervalLean(lo: number, hi: number): string {
  if (lo >= 0 || hi <= 0) return '';
  const posShare = hi / (hi - lo);
  if (posShare >= 0.75)
    return 'most of that range is a gain, but it still includes no change at all';
  if (posShare <= 0.25)
    return 'most of that range is a loss, but it still includes no change at all';
  return 'which covers a win and a loss about equally';
}

/**
 * Whether the reported effect can be told apart from what the account was doing anyway.
 *
 * Two independent reasons to doubt it, both computed by the forecast service:
 *
 *   - the metric drifted on its own across the baseline by as much as the effect. The forecast
 *     level is the median of the baseline, so a trending metric is compared against where it was
 *     a year ago rather than the week before the change.
 *   - a model-free reading of the same window (year-over-year difference-in-differences)
 *     disagrees with the forecast by a wide margin. Where the two agree the forecast is carrying
 *     the account correctly; where they diverge it is reporting trend as effect.
 *
 * On Dungarees click-through: effect +7.4%, drift +10.7%, model-free reading +2.3%. Both fire,
 * and against the level immediately before the change the metric is down 2.1%.
 */
function effectIsConfounded(data: TimeSeriesMetricResult | undefined, effectPct: number): boolean {
  const c = data?.confounding;
  if (!c) return false;
  const eff = Math.abs(effectPct);
  const drift = c.baseline_drift_pct;
  if (drift != null && Number.isFinite(drift) && Math.abs(drift) >= eff) return true;
  const did = c.yoy_did_pct;
  if (did != null && Number.isFinite(did) && Math.abs(effectPct - did) >= Math.max(2, eff * 0.5)) {
    return true;
  }
  return false;
}

function addDays(iso: string, days: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Inclusive day count, matching the convention `after_days` uses: 1 Apr to 1 Jul is 92, not 91. */
function daysInclusive(startIso: string, endIso: string): number {
  const a = Date.parse(startIso + 'T00:00:00Z');
  const b = Date.parse(endIso + 'T00:00:00Z');
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86400000) + 1;
}

/**
 * Why a metric whose range clears zero still reads INCONCLUSIVE — the numbers behind the banner.
 *
 * Lives only inside the arrow expand (with the rest of "Why we think so"). Printing it again under
 * the closed box duplicated the expand and, when YoY lived only on `confounding`, sat next to a
 * cross-check that said there was no second way to check the window.
 */
function confoundDetail(
  data: TimeSeriesMetricResult | undefined,
  effectPct: number,
): string | null {
  const c = data?.confounding;
  if (!c) return null;
  const pct = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`;
  const eff = Math.abs(effectPct);
  const drift = c.baseline_drift_pct;
  if (drift != null && Number.isFinite(drift) && Math.abs(drift) >= eff) {
    return (
      `Before the treatment date this metric was already moving ${pct(drift)} on its own, ` +
      `against the ${pct(effectPct)} measured after it. The drift it was already carrying is the ` +
      `bigger of the two, so this window cannot say which of them moved the number.`
    );
  }
  const did = c.yoy_did_pct;
  if (did != null && Number.isFinite(did) && Math.abs(effectPct - did) >= Math.max(2, eff * 0.5)) {
    return (
      `Measured against the same dates last year the change comes out at ${pct(did)}, against ` +
      `${pct(effectPct)} here. The two methods are too far apart to settle it.`
    );
  }
  return null;
}

/**
 * Interval half-width beyond which a metric cannot answer the question at all, whatever the
 * effect. At ±25 points a disaster and a triumph look the same, so more days will not help —
 * the metric is the problem, not the sample.
 */
const UNMEASURABLE_HALF_WIDTH_PP = 25;

type VerdictState = 'winner' | 'loser' | 'inconclusive' | 'collecting' | 'unmeasurable';

interface PageVerdict {
  state: VerdictState;
  /** The banner line: one status and one action. */
  banner: string;
  /** One sentence stating the finding, with its range. */
  headline: string;
  /** The chain of why, shortest first. */
  why: string[];
  color: string;
}

/**
 * One verdict for the whole page, from the primary metric.
 *
 * Everything here is already computed by the Python and thrown away by the report, which prints
 * `vs_forecast` and `pct_change` instead. `significance` carries the de-biased effect, its
 * interval, and a strength label, all derived from out-of-sample backtest windows on this
 * account's own history — so the confidence statement is measured rather than assumed.
 *
 * `metricKey` is a parameter rather than a constant because `ab_tests.optimization_metric` already
 * exists and only needs wiring; when it is, the caller passes it and nothing here changes.
 */
function pageVerdict(
  data: TimeSeriesMetricResult | undefined,
  metricLabel: string,
  reliability: ReliabilityTier,
  targetPp: number,
  /** Last day of measured data, so "still collecting" can name the date it expects to call. */
  asOfIso: string,
  /**
   * A count metric on an account whose own growth the forecast does not model.
   *
   * The chip and the projection panel both already refuse to read a confounded count. The banner
   * did not know, so it went on making the most confident statement on the page about a number the
   * rest of the page disowns: Dungarees' impressions read "NO DETECTABLE EFFECT - LEAVE IT AS IS"
   * and "the change simply did not move this metric" directly above a chip saying "Growth, not
   * proven". Clicks promised an answer in January from the same confounded series.
   */
  growthConfounded: boolean,
  /**
   * The day the test is configured to stop, if it has one.
   *
   * Without it the report projected a call date off the end of the test and told the reader to
   * "leave it running until then" -- on a run whose after-period the setup screen had already
   * locked. Naming a date the test never reaches is worse than naming none.
   */
  endIso: string | null,
  /**
   * A rate metric this reader can be sent to instead, or null.
   *
   * Null when the verdict is already being called on one — telling someone reading the impressions
   * row to "judge it on click-through rate" when click-through rate is the verdict metric at the
   * top of the same page is an instruction they have already followed. Also null on GA4, which
   * offers sessions, transactions and revenue and no rate at all.
   */
  rateFallback: string | null,
  /** Whether the run is against the ad platform at all — GA4 has no rate to offer. */
  isGoogleAdsSource: boolean,
  /**
   * The forecast and the same-window-last-year figure are far apart and point opposite ways.
   *
   * The table carried this as a "Methods disagree" chip while the banner above it went on calling a
   * winner off one of the two. Two readings of one window that contradict each other is not a
   * finding with a caveat, it is no finding: the page should say so once, at the top, rather than
   * leave the reader to spot the chip and work out which number to believe.
   */
  methodsDisagree: boolean,
  /** The effect cannot be told apart from the account's own drift. See effectIsConfounded. */
  confounded: boolean,
  /**
   * The metric's own key, so the verdict can tell an improvement from a deterioration.
   *
   * The label alone cannot: "Cost per click moved +6.5%" is a worse result, and every branch here
   * was reading direction off the sign of the effect as though up were always good.
   */
  metricKey: string,
): PageVerdict | null {
  if (!data) return null;
  const sig = data.significance ?? null;
  const days = data.after_days ?? 0;
  const mq = data.model_quality ?? null;
  const mape = mq?.mape ?? null;
  // Acronyms stay upright mid-sentence; "roas moved +5.9%" reads like a typo.
  const lower = metricLabel === metricLabel.toUpperCase() ? metricLabel : metricLabel.toLowerCase();

  // Coverage is how often the backtest's own range actually contained the truth. A 95% range that
  // only holds 78% of the time is a caution, not a credential — reading it out as though it
  // supported the verdict was the page reassuring the reader with its own weakest number.
  const coverage = mq?.coverage ?? null;
  const coverageHolds = coverage == null || coverage >= 90;
  const coverageLine =
    coverage == null
      ? ''
      : coverageHolds
        ? ' When it gave a range, the real answer fell inside it about as often as it should.'
        : ` It was also too sure of itself. The real answer fell inside its range ${coverage.toFixed(0)}% of the time instead of 95%, so the range above is narrower than real life.`;
  const accuracyLine =
    mape != null
      ? `We tested that guess on ${sig?.n_windows ?? 'several'} earlier stretches where nothing changed. It was off by about ${mape.toFixed(0)}% each time.${coverageLine}`
      : 'We could not test how good that guess is on this account, so treat the figure loosely.';

  // Nothing to test against yet.
  if (days < 14) {
    return {
      state: 'collecting',
      banner: 'NOT ENOUGH DATA',
      headline: `Too early. Only ${days} days have passed since the change.`,
      why: [
        `A few days of ${lower} can move for all sorts of reasons, so there is not yet enough to tell your change apart from an ordinary week.`,
        'Nothing has gone wrong. Leave it running and check back.',
      ],
      color: tokens.textSecondary,
    };
  }

  if (!sig) {
    return {
      state: days >= 28 ? 'unmeasurable' : 'collecting',
      banner: days >= 28 ? 'INCONCLUSIVE' : 'NOT ENOUGH DATA',
      headline: `We cannot tell you how reliable the ${lower} figure is on this account.`,
      why: [
        `There is too much unpredictable movement in ${lower} on this account for us to build a trustworthy picture of what it would have done anyway.`,
        'Without that picture there is nothing to compare your change against.',
        'A steadier metric would give you an answer this one cannot.',
      ],
      color: tokens.textSecondary,
    };
  }

  // Neither a verdict nor a schedule for one. On this account the seasonal model misses counts by
  // about 20% against 7% on click-through rate, and the two estimates of the same effect sit 20
  // points apart -- opposite signs on impressions, where the adjusted figure reads +19.7% and the
  // de-biased one -0.8%. Reporting either as settled, or promising a date when it will be, is the
  // page vouching for a number it cannot stand behind.
  if (growthConfounded) {
    return {
      state: 'unmeasurable',
      // Name the metric to switch to, not the category it belongs to. "Read a rate instead" is
      // the tool's own vocabulary: it tells someone who already knows the answer what to do, and
      // tells everyone else nothing. Only the ad-platform source has one to offer -- GA4 here
      // carries sessions, transactions and revenue, all counts -- so on GA4 the banner must not
      // send the reader looking for a metric that is not in the dropdown.
      banner: 'INCONCLUSIVE',
      headline: `This account is growing, so we cannot tell your change apart from the growth in ${lower}.`,
      why: [
        // The metric name never opens a sentence: it arrives lowercased, and a plural one takes a
        // plural verb, so "${lower} is a count" renders as "impressions is a count".
        `${lower.charAt(0).toUpperCase()}${lower.slice(1)} is a count, and counts rise when the account grows. If the account grew 20%, this number would rise 20% with nobody doing anything. What we see after your change holds both, and we cannot split them.`,
        'Nothing has gone wrong with the test. This metric just cannot answer the question.',
        rateFallback
          ? `${rateFallback.charAt(0).toUpperCase()}${rateFallback.slice(1)} is a rate. Growth lifts the top and the bottom of it together, so it cancels out and only a real change moves the number. Go back to configuration, set the primary metric to ${rateFallback} and run it again.`
          : isGoogleAdsSource
            ? 'The verdict at the top of the page is on a rate, which does not have this problem. Read that one. This row is background.'
            : 'Sessions, transactions and revenue are all counts, so switching between them will not help. Run the test on Google Ads instead, where click-through rate and cost per click are available.',
      ],
      color: tokens.textSecondary,
    };
  }

  const halfWidth = Math.abs(sig.ci_high - sig.ci_low) / 2;
  const lo = `${sig.ci_low > 0 ? '+' : ''}${sig.ci_low.toFixed(1)}%`;
  const hi = `${sig.ci_high > 0 ? '+' : ''}${sig.ci_high.toFixed(1)}%`;
  // "runs A to B" takes the preposition, "between A and B" takes the conjunction. One string used
  // for both produced "between +2.2% to +9.6%".
  const range = `${lo} to ${hi}`;
  const rangeAnd = `${lo} and ${hi}`;
  const eff = `${sig.effect_pct > 0 ? '+' : ''}${sig.effect_pct.toFixed(1)}%`;

  // Placed after the numbers are formatted and before any verdict is reached: whatever the
  // significance test says, two readings of one window that point opposite ways is not a finding.
  if (methodsDisagree) {
    return {
      state: 'inconclusive',
      banner: 'INCONCLUSIVE',
      headline: `Two ways of reading this window give opposite answers on ${lower}, so there is nothing to act on.`,
      why: [
        `Against the seasonal forecast, ${lower} came in ${eff}. Against the same calendar days a year earlier, it went the other way, and by a wide margin.`,
        'When the two disagree by that much, the difference is coming from the method rather than from the change. Neither reading is worth acting on.',
        'Test a bigger change, a narrower slice of the account, or a steadier metric.',
      ],
      color: tokens.textSecondary,
    };
  }

  // Under the bar set at setup, whether or not it is clear of zero. One outcome, not two: an
  // interval of +1.0% to +4.5% against a 5% target and an interval of -2% to +3% are the same
  // answer to the reader, which is "leave it alone". Splitting them into "no detectable effect" and
  // "too small to act on" made the page argue with itself over a distinction that changes nothing.
  //
  // Checked before the winner branch, not after it. That branch fires on the interval clearing
  // zero, so a +1.0% to +4.5% reading used to return "WINNER — KEEP THE CHANGE" on a change the
  // reader had already said was too small to be worth having. Significance answers "is it there",
  // not "is it worth anything".
  // Checked before the under-target branch, not after it. That branch returns on the size of the
  // effect alone, so a confounded metric never reached this test: Dungarees' cost per click showed
  // the "Not separable" chip and "CLEAR RESULT — UNDER THE TARGET LIFT" directly beneath it, and
  // the summary line at the top counted it among the metrics that could not be told apart.
  if (sig.strength !== 'Inconclusive' && confounded) {
    return {
      state: 'inconclusive',
      banner: 'INCONCLUSIVE',
      headline: `${metricLabel} was already moving this way before your change, so we cannot tell the two apart.`,
      why: [
        `In the months before ${'\u2018'}the treatment date${'\u2019'} it was already drifting by about as much as your change appears to have moved it.`,
        'Nothing has gone wrong with the test. This window cannot separate them.',
      ],
      color: tokens.textSecondary,
    };
  }

  const belowBar = Math.abs(sig.effect_pct) < targetPp;
  const intervalFitsTarget = Math.abs(sig.ci_low) <= targetPp && Math.abs(sig.ci_high) <= targetPp;
  // Only a trustworthy interval can rule the target out. Where coverage failed the range is
  // narrower than real life, so "nothing there" would be a claim the page has just undermined.
  const wholeIntervalInside = intervalFitsTarget && coverageHolds;
  if (wholeIntervalInside || (sig.strength !== 'Inconclusive' && belowBar)) {
    return {
      state: 'inconclusive',
      // Two different findings, and only one of them is "nothing happened". A metric that moved
      // +7.4% with a range clear of zero has produced a result; it is simply smaller than the size
      // asked for. Reporting that as "nothing worth acting on" throws away the measurement and
      // reads as a failed test, which it is not.
      banner: wholeIntervalInside
        ? 'NO CHANGE WORTH ACTING ON. LEAVE IT AS IS'
        : moveIsGood(metricKey, sig.effect_pct)
          ? `REAL CHANGE, SMALLER THAN YOUR ${targetPp}% TARGET`
          : `REAL CHANGE, WRONG WAY, SMALLER THAN YOUR ${targetPp}% TARGET`,
      headline: wholeIntervalInside
        ? `${metricLabel} moved ${eff}. The whole range, ${rangeAnd}, is smaller than your ${targetPp}% target, so there is nothing here to keep or roll back.`
        : `${metricLabel} moved ${eff}. That is a real change, just smaller than the ${targetPp}% you set as worth acting on.`,
      why: [
        `We used this account's own history to work out what ${lower} would have done with no change. It came in ${eff} against that.`,
        accuracyLine,
        wholeIntervalInside
          ? // This branch now only runs when coverage held, so the range can be trusted to rule
            // the target out. It used to run either way, and printed "not quite ruled out"
            // underneath a banner saying there was no effect.
            `You asked for a change of ${targetPp}% or more. There is enough data now that a change that big would show up, and it does not.`
          : `The range is ${rangeAnd}, which does not include zero, so ${lower} did move. It is just smaller than the ${targetPp}% you called worth having.`,
        wholeIntervalInside
          ? 'That is an answer, not a failed test.'
          : // Direction, not just size. Cost per click up 6.5% and ROAS down 6.1% both used to end
            // "Keep the change" -- advice to hold on to a change that raised costs and cut return.
            moveIsGood(metricKey, sig.effect_pct)
            ? 'Keep the change. What it does not support is spending more to get more of it.'
            : `This moved ${lower} the wrong way. It is small enough that rolling it back is a judgement call rather than an emergency, but nothing here argues for keeping it.`,
      ],
      color: tokens.textSecondary,
    };
  }

  // A real result, in one direction or the other.
  if (sig.strength !== 'Inconclusive') {
    // Not the sign of the effect: on cost per click a rise is the losing outcome.
    const up = moveIsGood(metricKey, sig.effect_pct);
    return {
      state: up ? 'winner' : 'loser',
      banner: up ? 'WINNER. KEEP THE CHANGE' : 'LOSER. ROLL IT BACK',
      headline: coverageHolds
        ? `${metricLabel} moved ${eff}, and we are confident the real figure is between ${rangeAnd}.`
        : `${metricLabel} moved ${eff}. Our best estimate of the real figure is between ${rangeAnd}, and probably a bit wider than that. See below.`,
      why: [
        `We used this account's own history to work out what ${lower} would have done with no change. It came in ${eff} against that.`,
        accuracyLine,
        `A move this big is more than the normal week-to-week swing in ${lower}, so it is unlikely to be luck.`,
      ],
      color: up ? tokens.successGreen : tokens.dangerRed,
    };
  }

  // Inconclusive, but for one of three quite different reasons.
  if (halfWidth > UNMEASURABLE_HALF_WIDTH_PP && days >= 90) {
    return {
      state: 'unmeasurable',
      banner: 'INCONCLUSIVE',
      headline: `After ${days} days the best we can say is "somewhere between ${rangeAnd}", and waiting will not narrow it.`,
      why: [
        `${lower} moves around so much on this account that a ${targetPp}% change would be lost in the normal week-to-week swing.`,
        'That is about the metric, not about your change. The same change might show up clearly on something steadier.',
        'Try a bigger change, a narrower slice of the account, or a different metric.',
      ],
      color: tokens.textSecondary,
    };
  }

  const settle = daysToCall(halfWidth, sig.effect_pct, days, targetPp);

  // A run longer than anyone will come back to read is not a plan, it is a refusal. Say so with
  // the number, rather than offering a date more than a year out as though it were a schedule.
  if (settle?.hopeless) {
    return {
      state: 'unmeasurable',
      banner: 'INCONCLUSIVE',
      headline: `Settling a ${targetPp}% question on ${lower} would take around ${settle.total} days of data in total, and only ${days} have passed.`,
      why: [
        `${lower.charAt(0).toUpperCase()}${lower.slice(1)} swings a lot week to week on this account, so telling a ${targetPp}% change apart from that swing takes far more data than it sounds.`,
        `After ${days} days the range is still "somewhere between ${rangeAnd}", nowhere near tight enough to place a ${targetPp}% change.`,
        'Look for a bigger change, test a narrower slice of the account, or judge this on a steadier metric.',
      ],
      color: tokens.textSecondary,
    };
  }

  const callDate = settle ? addDays(asOfIso, settle.remaining) : null;

  // The test stops before the interval closes. Nothing is wrong with the data; the run was simply
  // sized shorter than the question, and the only useful thing the page can say is by how much.
  if (callDate && endIso && callDate > endIso) {
    const shortBy = Math.round(
      (new Date(callDate + 'T00:00:00Z').getTime() - new Date(endIso + 'T00:00:00Z').getTime()) /
        86400000,
    );
    return {
      state: 'inconclusive',
      banner: 'NOT ENOUGH DATA',
      headline: `This test stops on ${endIso}, about ${shortBy} days before ${lower} could settle a ${targetPp}% question.`,
      why: [
        `So far the answer is "somewhere between ${rangeAnd}"${
          intervalLean(sig.ci_low, sig.ci_high)
            ? `, and ${intervalLean(sig.ci_low, sig.ci_high)}`
            : ', which covers both a win and a loss'
        }.`,
        `Narrowing that needs about ${settle!.remaining} more days of data, so around ${callDate}. The test ends on ${endIso}.`,
        `Either move the end date to ${callDate} and let it run, or accept that this window cannot settle it and read a steadier metric.`,
      ],
      color: tokens.textSecondary,
    };
  }

  return {
    state: 'collecting',
    banner: 'NOT ENOUGH DATA',
    // Phrased without a verb so plural metric names do not read as "Impressions is running".
    headline: `Too early to call. ${metricLabel}: ${eff} so far, but the range is still ${range}.`,
    why: [
      `So far the answer is "somewhere between ${rangeAnd}", and ${
        intervalLean(sig.ci_low, sig.ci_high) || 'which still covers both a win and a loss'
      }, so there is nothing to act on yet.`,
      `Every extra week tightens that. We will call it once we can either confirm a real change or rule out a ${targetPp}% one.`,
      callDate
        ? `At the current rate that is another ${settle!.remaining} days or so, around ${callDate}. Treat it as a rough guide rather than a date, because it assumes the range keeps narrowing steadily, and on this account it does not always. Leave the test running and read it again.`
        : `It is tightening too slowly to put a date on. ${lower} may simply be too jumpy on this account to settle a ${targetPp}% question.`,
    ],
    color: tokens.textSecondary,
  };
}

/**
 * One metric's verdict, on request: the banner, the finding, and the chain of why.
 *
 * A chart showed a chip and a percentage, which says what happened but not whether to believe it:
 * "Not separable" and "+10.8% (could be anywhere from -24.3% to +46.0%)" side by side leave the
 * reader to work out that the second is the reason for the first.
 *
 * Every metric gets this box, including the one the test is judged on. That verdict used to be a
 * full-width banner above the whole report, which put the finding a long way from the chart it was
 * made on and read as the verdict on the test rather than on one metric -- awkward on a page where
 * the headline metric is inconclusive and a supporting one is a clear loser. The metric carries
 * its own verdict now, in the same box and the same place as every other.
 *
 * Closed by default.
 */
function MetricVerdictDisclosure({ verdict }: { verdict: PageVerdict }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ marginBottom: '10px' }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          width: '100%',
          padding: '7px 10px',
          background: tokens.surfaceBg,
          border: `1px solid ${tokens.border}`,
          borderRadius: tokens.radius.lg,
          cursor: 'pointer',
          textAlign: 'left',
          fontFamily: tokens.fontUI,
          fontSize: tokens.fontSize.hint,
          fontWeight: tokens.fontWeight.semibold,
          color: verdict.color,
          letterSpacing: '0.3px',
        }}
      >
        <ChevronRight
          size={14}
          strokeWidth={2}
          style={{
            flexShrink: 0,
            transform: open ? 'rotate(90deg)' : 'none',
            transition: 'transform 120ms',
            color: tokens.textSecondary,
          }}
        />
        {verdict.banner}
      </button>
      {open && (
        <div
          style={{
            border: `1px solid ${tokens.border}`,
            borderTop: 'none',
            borderRadius: `0 0 ${tokens.radius.lg} ${tokens.radius.lg}`,
            padding: '12px 14px 14px',
            margin: '-6px 0 0',
          }}
        >
          <p
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.sm,
              color: tokens.textPrimary,
              lineHeight: 1.55,
              margin: '0 0 10px',
            }}
          >
            {verdict.headline}
          </p>
          <p
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.hint,
              fontWeight: tokens.fontWeight.semibold,
              color: tokens.textSecondary,
              margin: '0 0 6px',
            }}
          >
            Why we think so
          </p>
          <ul
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.sm,
              color: tokens.textSecondary,
              lineHeight: 1.55,
              margin: 0,
              paddingLeft: '18px',
            }}
          >
            {verdict.why.map((w, i) => (
              <li key={i} style={{ marginBottom: '4px' }}>
                {w}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// Clean results table: two clear groups — Change % includes seasonality; vs season removes it when trustworthy.
/**
 * The one line that stands for the whole check, shown on the closed section header.
 *
 * This section exists to answer one question — does anything else in this window contradict the
 * verdict — and it answered it with a year-ago panel, a reliability score, a five-column table
 * printing the same number three ways with a column saying which to believe, and a paragraph per
 * metric. That is the working. Someone who has just read "WINNER — KEEP THE CHANGE" needs to know
 * whether to trust it, not to referee four readings and reach their own conclusion; the four
 * readings are one click down, unchanged.
 *
 * So the line only ever says one of three things: nothing contradicts the verdict, something does,
 * or there is nothing to compare against. It reads the same direction as the banner by
 * construction, because it is a statement about the banner rather than a fifth opinion.
 */
function crossCheckLine(
  data: TimeSeriesMetricResult | undefined,
  reliability: ReliabilityTier,
  /** Growth-confounded counts: the year-ago figure carries the same growth, so it cannot vouch. */
  growthConfounded: boolean,
  /**
   * The verdict refused the effect because the account's own drift accounts for it.
   *
   * Read off the significance field alone, this line said "Nothing contradicts it: the same window
   * last year moved +4.4%, the same way as the verdict" directly under a verdict stating we cannot
   * separate the change from what was already happening. The significance test had decided; the
   * confounding check overruled it, and this line did not know.
   */
  effectConfounded: boolean,
  yoy?: TimeSeriesYoyMatched | null,
  primaryKey?: string,
): string {
  if (growthConfounded) {
    return 'Checking against last year does not help here, because last year carries the same growth.';
  }
  // Prefer the matched YoY panel; fall back to the confounding DiD so this line cannot deny a
  // year-ago figure that confoundDetail (or the banner) already used.
  const yoyDelta =
    (primaryKey && yoy?.available ? yoy.metrics[primaryKey]?.deltaPct : null) ??
    (data?.confounding?.yoy_did_pct != null && Number.isFinite(data.confounding.yoy_did_pct)
      ? data.confounding.yoy_did_pct
      : null);
  const eff = data ? effectDisplay(data, reliability) : null;
  // The same test the banner uses to reach winner or loser, read off the same field, so the two
  // lines cannot end up describing different findings.
  const decided =
    !!data?.significance && data.significance.strength !== 'Inconclusive' && !effectConfounded;

  if (yoyDelta == null || !eff || eff.mode === 'none' || eff.value == null) {
    return 'There is no second way to check this window.';
  }
  const sign = `${yoyDelta > 0 ? '+' : ''}${yoyDelta.toFixed(1)}%`;
  if (!sameDirection(eff.value, yoyDelta)) {
    return `Measured a second way, against the same dates last year, the change comes out at ${sign}. That points the other way, so the two methods do not agree and neither is settled.`;
  }
  return decided
    ? `Measured a second way, against the same dates last year, the change comes out at ${sign}. Two methods, same answer.`
    : `Measured a second way, against the same dates last year, the change comes out at ${sign}. That agrees, but on its own it does not settle anything.`;
}

export function TimeSeriesReport({
  setCurrentScreen,
  testDraft,
  onAddTest,
  onStepNavigate,
}: TimeSeriesReportProps) {
  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState<TimeSeriesResult | null>(null);
  // Read inside the fetch callback, which closes over the state from the render that started the
  // request. A ref gives it the current value, so a failed re-run can tell whether there is still
  // a good report on screen underneath it.
  const resultRef = useRef<typeof result>(null);
  useEffect(() => {
    resultRef.current = result;
  }, [result]);
  const [error, setError] = useState<string | null>(null);
  const [showDraftToast, setShowDraftToast] = useState(false);
  const [showLaunchToast, setShowLaunchToast] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [launchWarning, setLaunchWarning] = useState<string | null>(null);
  // Forward projection horizon in months (0 = off). Changing it re-runs the analysis.
  const [projectionMonths, setProjectionMonths] = useState(0);
  // End date used for this report run. Prefer the draft (what was launched); for older live rows
  // with a null end_date, fall back to the last stored after_end_date so View Report does not
  // silently extend the window to today.
  const [resolvedEndDate, setResolvedEndDate] = useState<string | undefined>(
    configuredTsEndDate(testDraft) || undefined,
  );

  const hasForecast = Object.values(result?.results ?? {}).some(
    (r) => (r as TimeSeriesMetricResult).forecast != null,
  );
  // The baseline must actually span a year. used_monthly alone is not sufficient: the forecaster
  // reports it whenever it can build per-month averages, so a 9.1-month baseline still sets it —
  // even though the calendar months missing from that baseline (e.g. Aug/Sep) have no history at
  // all and would be projected from a fallback rather than from their own seasonality.
  const coversAnnualCycle = (result?.before_days ?? 0) >= DAYS_FOR_ANNUAL_CYCLE;
  // You cannot credibly project further ahead than the history you have, so the horizon is bounded
  // by the baseline length (278 days of baseline -> up to 9 months). Beyond that the earlier hard
  // 1-month cap is replaced by an informed choice: longer horizons stay available, and each
  // projection reports its own reliability score (see projectionReliability) so a weak one is
  // visible rather than implied.
  const baselineMonths = Math.floor((result?.before_days ?? 0) / 30.44);
  const maxProjectionMonths = Math.max(
    1,
    Math.min(PROJECTION_MAX_MONTHS, baselineMonths || PROJECTION_MAX_MONTHS),
  );

  // Report-level forecast reliability, used as the fallback when a metric has no quality block of
  // its own. Hoisted so the results table and the per-metric charts cannot diverge.
  const reportReliabilityTier: ReliabilityTier =
    testDraft.forecastEnabled && result?.model_quality
      ? forecastReliability(result.model_quality).tier
      : 'reliable';
  const projectionCapped = hasForecast && !coversAnnualCycle;
  const isLaunched = testDraft.readOnly === true; // opened from the list = already live
  const canLaunch = !!testDraft.websiteId && !!testDraft.treatmentDate && !isLaunched;
  const [showEndModal, setShowEndModal] = useState(false);
  const [ending, setEnding] = useState(false);
  const [endError, setEndError] = useState('');

  /**
   * Mark the test ended, then go back to the list.
   *
   * POST /tests/:id/end is the same route the split report uses and is not split-specific —
   * it sets status and fills end_date on the ab_tests row whatever the test type.
   */
  async function handleEndTest() {
    const testId = testDraft.dbTestId;
    if (typeof testId !== 'number') return;
    setEnding(true);
    try {
      await endTest(testId);
      setShowEndModal(false);
      setCurrentScreen('testList');
    } catch (e) {
      // Leave the modal open and say so, rather than navigating away as though it worked.
      setEndError(e instanceof Error ? e.message : 'Could not end the test.');
    } finally {
      setEnding(false);
    }
  }

  async function handleLaunch() {
    if (launching || !canLaunch) return;
    setLaunching(true);
    try {
      // Pin the measured-through date at launch. Prefer the plan (per-metric map, else tsEndDate);
      // if missing, use the last day of the after-series from this report so View Report cannot
      // widen to today. Settle-filled plans used to leave tsEndDate blank — configuredTsEndDate
      // reads the map so those launches still pin.
      let endDate = configuredTsEndDate(testDraft) || resolvedEndDate || null;
      if (!endDate && result?.results) {
        let last = '';
        for (const m of Object.values(result.results)) {
          const series = m?.after_series;
          if (!series?.length) continue;
          const d = series[series.length - 1]?.date;
          if (d && d > last) last = d;
        }
        endDate = last || null;
      }
      const launched = await launchTimeSeries({
        websiteId: Number(testDraft.websiteId),
        websiteName: testDraft.website,
        testName: testDraft.testName || 'Untitled Time Series',
        treatmentDate: testDraft.treatmentDate ?? '',
        beforeLookbackMonths: testDraft.beforeLookbackMonths ?? 12,
        forecastEnabled: !!testDraft.forecastEnabled,
        dataSource: testDraft.dataSource,
        channelValue:
          testDraft.tsSegmentFilterType === 'channel'
            ? (testDraft.tsSegmentFilterValue ?? null)
            : null,
        googleAdsSegment:
          testDraft.dataSource === 'google_ads'
            ? testDraft.tsSegmentFilterValue || 'whole_account'
            : null,
        endDate,
        beforePeriods:
          testDraft.tsSelectedPeriods && testDraft.tsSelectedPeriods.length > 0
            ? testDraft.tsSelectedPeriods
            : undefined,
        // The cuts the run was configured with. Launched without them, the saved test recorded a
        // narrower analysis than it would reproduce on re-run.
        segmentAxes: testDraft.segmentAxes ?? null,
        // What the test is judged on, so a reopened report reaches the same verdict.
        primaryMetric: primaryMetricKey,
        // Context metrics ticked at setup. Empty = primary only — without this, View Report used
        // to invent every metric the source offers and stamp the same end date on each.
        supportingMetrics: supportingMetricKeys ?? [],
        metricEndDates: testDraft.tsMetricEndDates ?? null,
        targetLiftPct: targetLiftPct,
      });
      // The cuts this test was built on may have nowhere to be stored. Say so now, while the
      // reader still knows what they configured — reopened later, the test would quietly measure
      // every campaign type, and on this account that is the difference between a winner and a
      // loser on the same change.
      const cutsRequested = Object.keys(testDraft.segmentAxes ?? {}).length > 0;
      if (cutsRequested && launched.data?.segmentationSaved === false) {
        setLaunchWarning(
          'Saved, but this test’s segment filters could not be stored. Re-opening it will ' +
            'measure every campaign type, not the cut you selected, and the verdict can change ' +
            'sign. Ask for the ab_tests.segment_axes column before relying on a re-run.',
        );
        setLaunching(false);
        return;
      }
      setShowLaunchToast(true);
      setTimeout(() => {
        setShowLaunchToast(false);
        setCurrentScreen('testList');
      }, 1500);
    } catch {
      setLaunching(false);
    }
  }

  function handleSaveAsDraft() {
    const newTest: TestRow = {
      id: Date.now(),
      name: testDraft.testName || 'Untitled Test',
      client: testDraft.client || '',
      website: testDraft.website || '',
      type: 'Time Series',
      status: 'Draft',
      startDate: null,
      endDate: null,
      draft: { ...testDraft },
    };
    if (onAddTest) onAddTest(newTest);
    setShowDraftToast(true);
    setTimeout(() => {
      setShowDraftToast(false);
      setCurrentScreen('testList');
    }, 1500);
  }

  const goStep = (s: number) =>
    (onStepNavigate ?? setCurrentScreen)(
      s === 1 ? 'testIdentity' : s === 2 ? 'testConfig' : 'timeSeriesReport',
    );

  const isGoogleAds = testDraft.dataSource === 'google_ads';
  /**
   * What the test is judged on, chosen at setup. Older tests were saved before the setup screen
   * asked, so they fall back to the same defaults the setup screen offers.
   */
  const primaryMetricKey = testDraft.primaryMetric || defaultPrimaryMetric(isGoogleAds);
  /**
   * The rate to send a confounded count to — unless the verdict is already on one, in which case
   * there is nowhere better to send anyone and the row should stop pretending there is.
   */
  const rateFallbackMetric =
    isGoogleAds && !isRatioMetric(testDraft.primaryMetric || defaultPrimaryMetric(isGoogleAds))
      ? metricLabelInline('ctr', true)
      : null;
  /** The target lift this metric was given at setup, falling back to the test's own. */
  const metricTargetLift = (metric: string) =>
    testDraft.tsMetricTargetLifts?.[metric] ?? targetLiftPct;
  /** The end date this metric was given at setup, falling back to the test's own / resolved pin. */
  const metricEndDate = (metric: string) =>
    testDraft.tsMetricEndDates?.[metric] || testDraft.tsEndDate || resolvedEndDate || '';
  const targetLiftPct =
    testDraft.targetLiftPct && testDraft.targetLiftPct > 0
      ? testDraft.targetLiftPct
      : DEFAULT_TARGET_PP;
  /**
   * Exactly what was chosen at setup: the primary metric, then whichever context metrics were
   * ticked. The report used to request and print every metric the source could return, which left
   * the reader to guess which one the test was actually about.
   */
  const supportingMetricKeys = testDraft.supportingMetrics;
  const reportMetrics = useMemo(
    () => reportMetricList(primaryMetricKey, supportingMetricKeys),
    [primaryMetricKey, supportingMetricKeys],
  );
  const channelFilterValue =
    !isGoogleAds && testDraft.tsSegmentFilterType === 'channel'
      ? (testDraft.tsSegmentFilterValue ?? undefined)
      : undefined;
  // Google Ads (#779 Tier-3): tsSegmentFilterValue carries the ad-platform segment.
  const googleAdsSegment = isGoogleAds
    ? testDraft.tsSegmentFilterValue || 'whole_account'
    : undefined;

  const segmentLabel = (() => {
    const axes = testDraft.segmentAxes ?? {};
    const axisBits: string[] = [];
    if (axes.device && axes.device !== 'all') axisBits.push(`Device: ${axes.device}`);
    if (axes.newVsReturning && axes.newVsReturning !== 'all')
      axisBits.push(`Users: ${axes.newVsReturning}`);
    const typeList = axisCampaignTypes(axes.adsCampaignType);
    if (typeList.length) axisBits.push(`Campaign type: ${typeList.join(', ')}`);
    if (axes.brand && axes.brand !== 'all') axisBits.push(`Brand: ${axes.brand}`);
    // A count is not a filter. "Products: 3" says a cut was applied and then withholds which one,
    // so two reports of the same treatment date on different product groups read identically. Name
    // them, the way campaign type already does, and cap the list so a wide selection does not run
    // away with the header.
    const NAMES_SHOWN = 4;
    const namedAxis = (values: string[], one: string, many: string) => {
      if (!values.length) return;
      if (values.length === 1) {
        axisBits.push(`${one}: ${values[0]}`);
        return;
      }
      const rest = values.length - NAMES_SHOWN;
      axisBits.push(
        `${many}: ${values.slice(0, NAMES_SHOWN).join(', ')}${rest > 0 ? ` +${rest} more` : ''}`,
      );
    };
    namedAxis(axisValueList(axes.campaign), 'Campaign', 'Campaigns');
    namedAxis(axisValueList(axes.landingPage), 'Landing', 'Landings');
    namedAxis(axisValueList(axes.productGroup), 'Product', 'Products');
    // Every axis that was narrowed has to reach the title. Two reports of the same treatment date
    // on different cuts are different tests, and a cut that is applied but not named is the reader
    // comparing two numbers that were never measuring the same thing.
    if (axes.adsSearchPartners && axes.adsSearchPartners !== 'include')
      axisBits.push(
        `Network: ${axes.adsSearchPartners === 'search_only' ? 'search only' : 'partners only'}`,
      );
    if (axes.adsConversionAction && axes.adsConversionAction !== 'all')
      axisBits.push(`Conversions: ${String(axes.adsConversionAction).replace(/_/g, ' ')}`);
    const axisSuffix = axisBits.length ? ` · ${axisBits.join(' · ')}` : '';

    if (isGoogleAds) {
      // "All Ads" is the delivery cut, not the whole population. Beside a campaign-type filter it
      // read as "Google Ads: All Ads · Campaign type: shopping, performance_max", which says the
      // test covers everything and then says it does not. Name the axis it belongs to.
      const labels: Record<string, string> = {
        whole_account: 'all delivery types',
        product: 'ads using product data',
        non_product_search: 'search text ads (no products)',
      };
      const delivery = labels[googleAdsSegment ?? 'whole_account'] ?? googleAdsSegment;
      return `Google Ads · Delivery: ${delivery}${axisSuffix}`;
    }
    if (testDraft.tsSegmentFilterType === 'channel') {
      const key = testDraft.tsSegmentFilterValue ?? 'sitewide';
      const opt = GA4_CHANNEL_SEGMENT_OPTIONS.find((o) => o.value === key);
      return `Channel: ${opt?.label ?? key}${axisSuffix}`;
    }
    return `All store traffic${axisSuffix}`;
  })();

  useEffect(() => {
    if (!testDraft.websiteId || !testDraft.treatmentDate) {
      setError('Missing website or treatment date.');
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);

    (async () => {
      // Resolve the after-window end date before fetching. Plan first (metric map or tsEndDate);
      // for live tests missing end_date, reuse the last stored after_end_date so the window stays
      // frozen instead of widening to today.
      let endDate = configuredTsEndDate(testDraft) || undefined;
      if (!endDate && testDraft.readOnly && testDraft.dbTestId) {
        try {
          const stored = await fetchLatestTimeSeriesAfterEnd(testDraft.dbTestId);
          if (stored) endDate = stored;
        } catch {
          /* leave undefined → server uses today only as last resort */
        }
      }
      if (cancelled) return;
      setResolvedEndDate(endDate);

      // Legacy launches (before before_periods column): re-validate and apply all usable segments.
      let beforePeriods = testDraft.tsSelectedPeriods;
      if (!beforePeriods?.length && testDraft.readOnly) {
        try {
          const val = await validateTimeSeries({
            websiteName: testDraft.website,
            treatmentDate: testDraft.treatmentDate,
            lookbackMonths: testDraft.beforeLookbackMonths ?? 12,
            channelFilter: channelFilterValue,
            dataSource: testDraft.dataSource,
            websiteId: testDraft.websiteId,
            googleAdsSegment,
            segmentAxes: testDraft.segmentAxes,
          });
          if (val.success && val.data?.segments?.length) {
            beforePeriods = val.data.segments.map((s) => ({
              startDate: s.startDate,
              endDate: s.endDate,
            }));
          }
        } catch {
          /* fall back to full lookback window */
        }
      }

      if (cancelled) return;

      // Metrics grouped by the end date each was given at setup. The forecast, the backtest null
      // and the interval are all computed over the requested window server-side, so a metric read
      // to a different date is a different run -- it cannot be trimmed out of a longer one here.
      // Most tests have one group and this is one call, as before.
      const endDateFor = (metric: string) => testDraft.tsMetricEndDates?.[metric] || endDate || '';
      const groups = new Map<string, string[]>();
      for (const metric of reportMetrics) {
        const key = endDateFor(metric);
        groups.set(key, [...(groups.get(key) ?? []), metric]);
      }
      const primaryEnd = endDateFor(reportMetrics[0] ?? '');

      /**
       * One group's run, retried twice on a dropped connection.
       *
       * Each run is several seconds of model fitting and the forecast service drops connections
       * under load. Queueing the groups stopped the whole report failing, but a group that lost its
       * connection still took its metrics down with it -- a five-metric plan came back with clicks
       * and conversions simply missing and a line of apology in their place. A dropped socket is
       * not an answer about the data, so it is worth asking again before reporting it as one.
       */
      const runGroupOnce = (endDate: string, metrics: string[]) =>
        runTimeSeries({
          websiteId: testDraft.websiteId,
          websiteName: testDraft.website,
          treatmentDate: testDraft.treatmentDate,
          beforeLookbackMonths: testDraft.beforeLookbackMonths ?? 3,
          forecastEnabled: testDraft.forecastEnabled ?? false,
          channelFilter: channelFilterValue,
          endDate: endDate || undefined,
          // Only the metric chosen at setup and the parts it decomposes into. Requesting the rest
          // cost a fetch per metric and put columns on the report that no one asked for.
          metrics,
          dataSource: testDraft.dataSource,
          googleAdsSegment,
          segmentAxes: testDraft.segmentAxes,
          beforePeriods,
          projectionMonths,
          // Saved tests persist their findings server-side; an unsaved draft has no id and stays
          // ad hoc.
          testId: testDraft.dbTestId,
        });

      const runGroup = async (endDate: string, metrics: string[]) => {
        let last: unknown = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          if (attempt > 0) await new Promise((r) => setTimeout(r, 1200 * attempt));
          try {
            const res = await runGroupOnce(endDate, metrics);
            if (res.success) return res;
            last = new Error(res.error ?? 'Analysis failed.');
          } catch (e) {
            last = e;
          }
        }
        throw last instanceof Error ? last : new Error('Analysis failed.');
      };

      // One group at a time, and a failure in one does not take the others down.
      //
      // Fired in parallel, seven end dates meant seven concurrent forecast runs and the service
      // dropped the connections -- the whole report came back as "read ECONNRESET" with nothing on
      // it, including the metrics that had nothing wrong with them. Each run is already a few
      // seconds of model fitting, so they queue. With the suggested date now shared across metrics
      // this is one group and one call unless someone deliberately splits them.
      (async () => {
        const runs: (readonly [string, TimeSeriesResult])[] = [];
        const unreadable: string[] = [];
        let lastError: string | null = null;
        for (const [end, ms] of groups) {
          if (cancelled) return;
          try {
            const r = await runGroup(end, ms);
            if (r.success && r.results) runs.push([end, r] as const);
            else {
              unreadable.push(...ms);
              lastError = r.error ?? lastError;
            }
          } catch (e) {
            unreadable.push(...ms);
            lastError = (e as Error).message;
          }
        }
        if (cancelled) return;
        if (!runs.length) throw new Error(lastError ?? 'Analysis failed.');

        // The run carrying the verdict metric is the base: its model_quality, yoyMatched and
        // before/after day counts are the ones the page's own verdict is written from. The other
        // groups contribute their metrics and nothing else, so a supporting metric read to a
        // later date cannot quietly restate the header.
        const base = (runs.find(([end]) => end === primaryEnd) ?? runs[0])![1];
        const merged: TimeSeriesResult = {
          ...base,
          results: { ...(base.results ?? {}) },
        };
        for (const [, r] of runs) {
          if (r === base || !r.results) continue;
          for (const [k, v] of Object.entries(r.results)) {
            if (!merged.results![k]) merged.results![k] = v;
          }
        }
        setResult(merged);
        setError(
          unreadable.length
            ? `Could not read ${unreadable.join(', ')} (${lastError ?? 'the forecast service did not answer'}). Everything else below ran normally.`
            : null,
        );
      })()
        .catch((e: Error) => {
          if (cancelled) return;
          // A re-run that fails leaves the previous result on screen, so saying "run-timeseries
          // failed" over a complete report claims the numbers below are broken when they are
          // simply from the previous run. Name what failed and what the reader is looking at.
          setError(
            resultRef.current?.success
              ? `Could not refresh the report (${e.message}). Everything below is the previous run. Change a setting or re-open the report to try again.`
              : e.message,
          );
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    })();

    return () => {
      cancelled = true;
    };
    // Re-run when the opened test or its date window changes — not only projection horizon.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    projectionMonths,
    testDraft.dbTestId,
    testDraft.treatmentDate,
    testDraft.tsEndDate,
    // Settle / plan edits fill the map without always touching tsEndDate; include it so a change
    // to the dates the analyst set re-runs against those dates, not the previous window.
    JSON.stringify(testDraft.tsMetricEndDates ?? {}),
    testDraft.beforeLookbackMonths,
    testDraft.websiteId,
  ]);

  // A re-run on a shorter baseline can invalidate the selected horizon — clamp rather than silently
  // rendering a projection the model cannot support.
  useEffect(() => {
    if (projectionMonths > maxProjectionMonths) setProjectionMonths(maxProjectionMonths);
  }, [maxProjectionMonths, projectionMonths]);

  // The table and the per-metric charts show the chosen metric first, then its parts. Intersected
  // with what actually came back, so the metric the verdict is called on can never be missing from
  // the evidence below it, and a metric nobody asked for can never appear.
  const returnedMetrics = result?.results ? Object.keys(result.results) : [];
  const metrics = reportMetrics.filter((m) => returnedMetrics.includes(m));

  /**
   * One growth figure for the whole report, taken from the count metrics actually on the page.
   * The forecast carries no growth trend, so on a growing account every count reads high against
   * expectation — a placebo window on this account where nothing was changed still read +19% on
   * impressions. Stated once, above the supporting metrics.
   */
  const countGrowthPct = (() => {
    if (!result?.results) return null;
    const counts = metrics.filter((m) => !isRatioMetric(m) && result.results![m]);
    const values = counts
      .map((m) => yoyGrowthPct(result.results![m]!))
      .filter((v): v is number => v != null);
    if (!values.length) return null;
    return values.reduce((a, b) => a + b, 0) / values.length;
  })();

  /**
   * Metrics that could actually produce a planning total, asked before the control is offered.
   *
   * The horizon buttons used to be shown whenever a forecast existed, and the five conditions were
   * only applied further down the page -- so on most reports the control ran the analysis again,
   * drew a line, and produced no totals, with nothing on screen saying why. A control that cannot
   * deliver what it offers should not be on the page.
   *
   * Trust is the one condition that cannot be known in advance: the band widens with the horizon,
   * so a metric can qualify here and fall below the floor once projected. The control therefore
   * stays visible while a horizon is selected, both so it can be switched off and so the run can
   * say what happened.
   */
  const projectableMetrics =
    result?.results && !loading
      ? metrics.filter(
          (m) =>
            !isRatioMetric(m) &&
            result.results![m] &&
            projectableEffect(
              m,
              result.results![m]!,
              reportReliabilityTier,
              result.yoyMatched,
              countGrowthPct,
              metricTargetLift(m),
            ),
        )
      : [];
  const canProject = projectableMetrics.length > 0;

  /**
   * Every metric on the report, reduced to what the summary line needs. Built from the same
   * metricVerdict() the boxes below use, so the line and the boxes cannot disagree.
   */
  const metricOutcomes: MetricOutcome[] =
    result?.results && !loading
      ? metrics
          .filter((m) => result.results![m])
          .map((m) => {
            const d = result.results![m]!;
            const growthConfounded =
              !isRatioMetric(m) && countGrowthPct != null && countGrowthPct >= 15;
            const read = metricVerdict(
              d,
              reportReliabilityTier,
              methodComparison(m, d, reportReliabilityTier, result.yoyMatched),
              growthConfounded,
              effectIsConfounded(d, d.significance?.effect_pct ?? 0),
              metricTargetLift(m),
            );
            const end = metricEndDate(m);
            return {
              key: m,
              label: metricLabel(m, isGoogleAds),
              inlineLabel: metricLabelInline(m, isGoogleAds),
              decided: read.label.startsWith('Clear'),
              effectPct: d.significance?.effect_pct ?? null,
              running: !!end && end > new Date().toISOString().slice(0, 10),
              hasData: !!d.significance,
            };
          })
      : [];
  const summaryLine = reportSummaryLine(
    metricOutcomes,
    metricOutcomes
      .filter((o) => o.running)
      .map((o) => metricEndDate(o.key))
      .filter(Boolean)
      .sort()[0] ?? null,
  );

  return (
    <>
      <StepIndicator
        currentStep={3}
        steps={['Test Identity', 'Configuration', 'Report']}
        onStepClick={goStep}
      />
      <div style={{ background: tokens.pageBg, minHeight: '100%', padding: '32px' }}>
        <div style={{ maxWidth: '900px', margin: '0 auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '4px' }}>
            <Clock style={{ color: tokens.textSecondary }} size={20} strokeWidth={1.75} />
            <h1
              style={{
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.xl,
                fontWeight: tokens.fontWeight.semibold,
                color: tokens.textPrimary,
                letterSpacing: '-0.48px',
              }}
            >
              Time Series Report
            </h1>
            {isLaunched && (
              <EndTestBtn
                busy={ending}
                onClick={() => {
                  setEndError('');
                  setShowEndModal(true);
                }}
              />
            )}
          </div>
          {showEndModal && (
            <Modal
              title="End Test?"
              onClose={() => setShowEndModal(false)}
              actionsStyle={{ justifyContent: 'flex-end' }}
              actions={
                <>
                  <ModalBtn onClick={() => setShowEndModal(false)}>Cancel</ModalBtn>
                  <ModalBtn variant="danger" onClick={handleEndTest}>
                    {ending ? 'Ending…' : 'End Test'}
                  </ModalBtn>
                </>
              }
            >
              <p
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.base,
                  color: tokens.textSecondary,
                  lineHeight: 1.6,
                }}
              >
                Marking this test as ended will stop Slack alerts and keep the results as they
                stand. This action cannot be undone.
              </p>
              {endError && (
                <p
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.sm,
                    color: tokens.dangerRed,
                    marginTop: '8px',
                  }}
                >
                  {endError}
                </p>
              )}
            </Modal>
          )}
          <p
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.base,
              color: tokens.textSecondary,
              marginBottom: '8px',
            }}
          >
            {/* Many sites are the only site their client has, so client and website carry the
                same name and the header read "Dungarees — Dungarees — ...". Drop the repeat. */}
            {[testDraft.client, testDraft.website, testDraft.testName]
              .filter((part, i, all) => part && all.indexOf(part) === i)
              .join(' — ')}
          </p>
          <p
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.sm,
              color: tokens.textSecondary,
              marginBottom: '28px',
            }}
          >
            Treatment date:{' '}
            <strong style={{ color: tokens.textPrimary }}>{testDraft.treatmentDate}</strong>
            {' · '}Segment: <strong style={{ color: tokens.textPrimary }}>{segmentLabel}</strong>
            {' · '}Lookback:{' '}
            <strong style={{ color: tokens.textPrimary }}>
              {testDraft.beforeLookbackMonths ?? 12} months
            </strong>
            {/* Gap exclusion / period selection can make the baseline much shorter than the
                configured lookback — say so here rather than only in the stat block below. */}
            {result?.before_days != null &&
              Math.abs(result.before_days - (testDraft.beforeLookbackMonths ?? 12) * 30.44) >
                45 && (
                <span>
                  {' '}
                  (effective baseline{' '}
                  <strong style={{ color: tokens.textPrimary }}>{result.before_days} days</strong>)
                </span>
              )}
            {' · '}Measured through:{' '}
            {resolvedEndDate || configuredTsEndDate(testDraft) ? (
              <strong style={{ color: tokens.textPrimary }}>
                {resolvedEndDate || configuredTsEndDate(testDraft)}
              </strong>
            ) : (
              <strong style={{ color: tokens.textSecondary }}>latest data (no end date set)</strong>
            )}
            {testDraft.forecastEnabled && (
              <span>
                {' '}
                · <strong style={{ color: '#4338ca' }}>Forecast on</strong>
              </span>
            )}
            {/* With a date per metric, one header date is a claim about one metric dressed up as a
                claim about the test. A test whose slowest metric runs to 2029 is not "open" in any
                useful sense when five of its seven metrics finished months ago. */}
            {(() => {
              const shown = reportMetrics.filter((m) => result?.results?.[m]);
              const ends = shown.map((m) => ({ m, end: metricEndDate(m) })).filter((x) => x.end);
              if (ends.length < 2) return null;
              const distinct = new Set(ends.map((x) => x.end));
              if (distinct.size < 2) return null;
              const today = new Date().toISOString().slice(0, 10);
              const done = ends.filter((x) => x.end <= today);
              const next = ends
                .filter((x) => x.end > today)
                .map((x) => x.end)
                .sort()[0];
              return (
                <span>
                  {' · '}
                  <strong style={{ color: tokens.textPrimary }}>
                    {done.length} of {ends.length} metrics finished
                  </strong>
                  {next ? `, next ${next}` : ''}
                </span>
              );
            })()}
          </p>

          {loading && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '32px 0' }}>
              <Loader2
                size={18}
                strokeWidth={2}
                style={{ animation: 'spin 1s linear infinite', color: tokens.textSecondary }}
              />
              <span
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.base,
                  color: tokens.textSecondary,
                }}
              >
                Fetching data and computing before/after analysis…
              </span>
              <style>{`@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}`}</style>
            </div>
          )}

          {!loading && error && (
            <div
              style={{
                display: 'flex',
                gap: '10px',
                alignItems: 'flex-start',
                padding: '16px',
                background: 'rgb(var(--ds-brand-error) / 0.07)',
                border: '1px solid rgb(var(--ds-brand-error) / 0.25)',
                borderRadius: tokens.radius.lg,
              }}
            >
              <AlertCircle
                size={16}
                strokeWidth={2}
                style={{ flexShrink: 0, marginTop: '1px', color: tokens.dangerRed }}
              />
              <span
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.sm,
                  color: tokens.dangerRed,
                }}
              >
                {error}
              </span>
            </div>
          )}

          {!loading && result?.success && result.results && (
            <>
              {/* What happened, in one line, before any of the evidence. */}
              {summaryLine && (
                <p
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.base,
                    fontWeight: tokens.fontWeight.medium,
                    color: tokens.textPrimary,
                    lineHeight: 1.6,
                    margin: '0 0 20px',
                  }}
                >
                  {summaryLine}
                </p>
              )}
              <div style={{ display: 'flex', gap: '12px', marginBottom: '24px' }}>
                {[
                  { label: 'Before period', value: `${result.before_days} days` },
                  {
                    label: 'After period',
                    /**
                     * Per-metric end dates mean there is no single after period. `after_days`
                     * describes whichever window the request carried, which is the primary
                     * metric's -- so printing it alone labelled one metric's window as the whole
                     * report's. Dungarees' 2026-04-01 run read "92 days" at the top while cost per
                     * click had run 183 days and ROAS 127, and the configuration screen two clicks
                     * earlier said 183.
                     */
                    value: (() => {
                      const t = testDraft.treatmentDate;
                      const fallback = result.after_days
                        ? `${result.after_days} days`
                        : 'No data yet';
                      if (!t) return fallback;
                      const spans = reportMetrics
                        .map((m) => metricEndDate(m))
                        .filter((e): e is string => !!e)
                        .map((e) => daysInclusive(t, e))
                        .filter((nDays) => nDays > 0);
                      if (!spans.length) return fallback;
                      const lo = Math.min(...spans);
                      const hi = Math.max(...spans);
                      return lo === hi ? `${hi} days` : `${lo}–${hi} days, per metric`;
                    })(),
                  },
                ].map(({ label, value }) => (
                  <div
                    key={label}
                    style={{
                      background: tokens.surfaceBg,
                      border: `1px solid ${tokens.border}`,
                      borderRadius: tokens.radius.lg,
                      padding: '12px 20px',
                    }}
                  >
                    <p
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.hint,
                        color: tokens.textSecondary,
                        marginBottom: '2px',
                      }}
                    >
                      {label}
                    </p>
                    <p
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.base,
                        fontWeight: tokens.fontWeight.semibold,
                        color: tokens.textPrimary,
                      }}
                    >
                      {value}
                    </p>
                  </div>
                ))}
              </div>

              {/* Traffic quality. Placed ABOVE the numbers rather than in a footnote: when the
                  session count is not people, every rate built on it is wrong while every total
                  stays right, and a reader who meets the conversion figure first has already
                  drawn the wrong conclusion. */}
              {result.trafficQuality?.plain && (
                <div
                  style={{
                    marginTop: '12px',
                    padding: '12px 14px',
                    borderRadius: tokens.radius.md,
                    border: '1px solid rgb(var(--ds-brand-warning) / 0.25)',
                    background: 'rgb(var(--ds-brand-warning) / 0.08)',
                  }}
                >
                  <p
                    style={{
                      margin: 0,
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.sm,
                      fontWeight: tokens.fontWeight.medium,
                      color: tokens.warningAmber,
                    }}
                  >
                    Traffic quality: conversion figures affected
                  </p>
                  <p
                    style={{
                      margin: '6px 0 0',
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.hint,
                      color: tokens.textSecondary,
                      lineHeight: 1.55,
                    }}
                  >
                    {result.trafficQuality.plain}
                  </p>
                  {(result.trafficQuality.anomalies ?? []).length > 1 && (
                    <p
                      style={{
                        margin: '6px 0 0',
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.hint,
                        color: tokens.textSecondary,
                      }}
                    >
                      {result.trafficQuality.anomalies.length} separate stretches:{' '}
                      {result.trafficQuality.anomalies
                        .map((a) => `${a.from} to ${a.to} (${a.days}d)`)
                        .join(', ')}
                      .
                    </p>
                  )}
                </div>
              )}

              {/* Forward projection control — projects the seasonal guess past the observed
                  after-period. Off by default; changing it re-runs the analysis. Offered only
                  where a metric on this report can carry a total (see projectableMetrics). */}
              {testDraft.forecastEnabled && (canProject || projectionMonths > 0) && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    marginBottom: '16px',
                    flexWrap: 'wrap',
                  }}
                >
                  <span
                    style={{
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.sm,
                      fontWeight: tokens.fontWeight.semibold,
                      color: tokens.textSecondary,
                    }}
                  >
                    Project forward
                  </span>
                  <div
                    style={{
                      display: 'inline-flex',
                      border: `1px solid ${tokens.border}`,
                      borderRadius: tokens.radius.lg,
                      overflow: 'hidden',
                    }}
                  >
                    {[
                      { v: 0, l: 'Off' },
                      ...PROJECTION_HORIZON_OPTIONS.map((v) => ({ v, l: `${v} mo` })),
                    ]
                      .filter((o) => o.v <= maxProjectionMonths)
                      .map((o, i, arr) => {
                        const sel = projectionMonths === o.v;
                        return (
                          <button
                            key={o.v}
                            onClick={() => setProjectionMonths(o.v)}
                            disabled={loading}
                            style={{
                              padding: '6px 14px',
                              border: 'none',
                              borderRight:
                                i < arr.length - 1 ? `1px solid ${tokens.border}` : 'none',
                              background: sel ? tokens.accentBlue : tokens.surfaceBg,
                              color: sel ? '#fff' : tokens.textSecondary,
                              fontFamily: tokens.fontUI,
                              fontSize: tokens.fontSize.sm,
                              fontWeight: sel
                                ? tokens.fontWeight.semibold
                                : tokens.fontWeight.regular,
                              cursor: loading ? 'wait' : 'pointer',
                            }}
                          >
                            {o.l}
                          </button>
                        );
                      })}
                  </div>
                  {projectionMonths > 0 && !loading && canProject && (
                    <span
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.hint,
                        color: tokens.textSecondary,
                      }}
                    >
                      {projectionCapped
                        ? `Up to ${maxProjectionMonths} month${maxProjectionMonths === 1 ? '' : 's'} ahead on a ${result.before_days}-day baseline (under a full year, so some months have less history).`
                        : `Up to ${maxProjectionMonths} months ahead on a ${result.before_days}-day baseline. No growth trend assumed.`}
                    </span>
                  )}
                  {projectionMonths > 0 && loading && (
                    <span
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.hint,
                        color: tokens.textSecondary,
                      }}
                    >
                      Updating projection…
                    </span>
                  )}
                  {/* Reached by a metric that qualified before the run and lost trust once the
                      band was projected. Silence here read as a broken control. */}
                  {projectionMonths > 0 && !loading && !canProject && (
                    <span
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.hint,
                        color: tokens.textSecondary,
                      }}
                    >
                      Nothing on this report can carry a total this far ahead. The chart shows the
                      business-as-usual line only.
                    </span>
                  )}
                </div>
              )}

              {/* One chart per metric below the summary table (the cards that used to carry these
                  were replaced by the table). */}
              {metrics
                .filter((m) => result.results![m])
                .map((m) => {
                  const d = result.results![m]!;
                  const label =
                    (isGoogleAds && GOOGLE_ADS_METRIC_LABELS[m]) || METRIC_LABELS[m] || m;
                  // First metric that is not the one the verdict was called on.
                  // An unreliable forecast means the bias correction behind the adjusted effect is
                  // itself broken (a metric can read "+1.8%" while raw sessions halved). Drop the
                  // effect entirely for that metric: no with-effect line, no with-effect totals.
                  // Only carry an effect into the projection when the bias-adjusted estimate is
                  // actually reportable. If the correction dominates it (or the forecast is
                  // unreliable) the figure would be turned into confident-looking money.
                  const effInfo = effectDisplay(d, reportReliabilityTier);
                  const growthConfounded =
                    !isRatioMetric(m) && countGrowthPct != null && countGrowthPct >= 15;
                  const metricRead = metricVerdict(
                    d,
                    reportReliabilityTier,
                    methodComparison(m, d, reportReliabilityTier, result?.yoyMatched),
                    growthConfounded,
                    effectIsConfounded(d, d.significance?.effect_pct ?? 0),
                    metricTargetLift(m),
                  );
                  // Same test the control above applied before offering the horizon at all.
                  const effReliable = projectableEffect(
                    m,
                    d,
                    reportReliabilityTier,
                    result?.yoyMatched,
                    countGrowthPct,
                    metricTargetLift(m),
                  );
                  const eff = effReliable ? effInfo.value : null;
                  const proj = d.projection ?? null;
                  const projSummary = (() => {
                    // A ratio has no total. Summing a month of click-through rate the way revenue
                    // is summed produces a number with no meaning -- thirty days of a percentage
                    // added together -- so there is nothing here to project.
                    if (isRatioMetric(m)) return null;
                    if (!proj || !proj.point.length) return null;
                    // No settled effect means there is nothing to project. What used to be shown
                    // instead was the business-as-usual total on its own: a six-figure number to
                    // three significant figures, under a trust score of 48/100, over a paragraph
                    // explaining that the number cannot be attributed to the change. That is a
                    // forecast of the account, not a result of the test, and it is the kind of
                    // number that ends up in a deck. Show nothing.
                    if (!effReliable) return null;
                    const baseTotal = proj.point.reduce((a, b) => a + b, 0);
                    const withEff = eff != null ? baseTotal * (1 + eff / 100) : null;
                    const inc = withEff != null ? withEff - baseTotal : null;
                    // Use the SAME guarded interval as the results table. Previously this read
                    // significance.ci_* directly while the point estimate came from the effect, so
                    // the range was not centred on it — and an implausibly wide band got
                    // dollarised into millions on an account earning far less.
                    const band = effectInterval(d, reportReliabilityTier);
                    const incLo = band != null ? (baseTotal * band.lo) / 100 : null;
                    const incHi = band != null ? (baseTotal * band.hi) / 100 : null;
                    // Plain-language read of the range so a non-statistician isn't handed a
                    // "+X (range −A to +B)" line that looks self-contradictory.
                    let confidence = '';
                    if (incLo == null || incHi == null) {
                      confidence =
                        'Treat the extra as a rough midpoint. The range is too wide to pin down.';
                    } else if (incLo != null && incHi != null) {
                      const lo = Math.min(incLo, incHi);
                      const hi = Math.max(incLo, incHi);
                      if (lo < 0 && hi > 0) {
                        confidence = `Could land anywhere from about a ${fmt(m, Math.abs(lo))} shortfall to a ${fmt(m, hi)} gain. It is too early to be sure.`;
                      } else if (lo >= 0) {
                        confidence = `Likely extra somewhere between ${fmt(m, lo)} and ${fmt(m, hi)}.`;
                      } else {
                        confidence = `Likely shortfall of roughly ${fmt(m, Math.abs(hi))} to ${fmt(m, Math.abs(lo))}.`;
                      }
                    }
                    return { baseTotal, withEff, inc, incLo, incHi, confidence };
                  })();
                  const isPrimary = m === primaryMetricKey;
                  // The verdict banner is built from `significance`, so the line under the chart
                  // has to be too, or the primary metric contradicts its own headline: the page
                  // read "+5.3%" at the top and "+4.6%" directly beneath it.
                  const lineEffect = d.significance?.effect_pct ?? effInfo.value;
                  const lineBand = d.significance
                    ? { lo: d.significance.ci_low, hi: d.significance.ci_high }
                    : effectInterval(d, reportReliabilityTier);
                  const perDay = `${fmt(m, d.before_daily_avg)} → ${fmt(m, d.after_daily_avg)}${perDaySuffix(m)}`;
                  // The plain before/after and the seasonally-adjusted figure can point opposite
                  // ways -- impressions fell from 503,685 to 356,944 a day and still came in 19.7%
                  // ABOVE expectation, because the after-period covers quieter months. Shown side
                  // by side with no explanation that reads as a mistake, so say it out loud.
                  const rawPct = d.pct_change ?? null;
                  const directionsDiffer =
                    rawPct != null &&
                    lineEffect != null &&
                    Math.sign(rawPct) !== Math.sign(lineEffect) &&
                    Math.abs(rawPct) > 1;
                  const seasonNote = directionsDiffer
                    ? rawPct! < 0
                      ? ' (down on the raw numbers, up against the season)'
                      : ' (up on the raw numbers, down against the season)'
                    : '';
                  return (
                    <div key={m} style={{ marginBottom: '24px' }}>
                      {/* Said once, here, rather than repeated as a warning on every line below.
                          Four caveats on four charts drown the single verdict at the top, which is
                          the failure this whole report was rebuilt to fix. */}
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'baseline',
                          flexWrap: 'wrap',
                          gap: '10px',
                          marginBottom: '8px',
                        }}
                      >
                        <p
                          style={{
                            fontFamily: tokens.fontUI,
                            fontSize: tokens.fontSize.sm,
                            fontWeight: tokens.fontWeight.semibold,
                            color: tokens.textSecondary,
                            textTransform: 'uppercase',
                            letterSpacing: '0.5px',
                            margin: 0,
                          }}
                        >
                          {label}
                        </p>
                        {isPrimary && (
                          <span
                            style={{
                              fontFamily: tokens.fontUI,
                              fontSize: tokens.fontSize.hint,
                              fontWeight: tokens.fontWeight.semibold,
                              color: tokens.accentBlue,
                              border: `1px solid ${tokens.accentBlue}`,
                              borderRadius: tokens.radius.sm,
                              padding: '1px 6px',
                            }}
                          >
                            THE VERDICT METRIC
                          </span>
                        )}
                        <span
                          style={{
                            fontFamily: tokens.fontUI,
                            fontSize: tokens.fontSize.sm,
                            fontWeight: tokens.fontWeight.semibold,
                            color: metricRead.color,
                          }}
                        >
                          {metricRead.label}
                        </span>
                      </div>
                      {/* The numbers that used to be reachable only by opening "How we checked
                          this". A chart shows a shape; this says what the shape came to. */}
                      <p
                        style={{
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.sm,
                          color: tokens.textSecondary,
                          margin: '0 0 10px',
                          lineHeight: 1.5,
                        }}
                      >
                        {perDay}
                        {lineEffect != null && (
                          <>
                            {' · '}
                            <strong style={{ color: tokens.textPrimary }}>
                              {lineEffect > 0 ? '+' : ''}
                              {lineEffect.toFixed(1)}%
                            </strong>{' '}
                            vs what we expected without the change
                            {lineBand
                              ? ` (could be anywhere from ${lineBand.lo > 0 ? '+' : ''}${lineBand.lo.toFixed(1)}% to ${lineBand.hi > 0 ? '+' : ''}${lineBand.hi.toFixed(1)}%)`
                              : ''}
                          </>
                        )}
                        {seasonNote}
                        {lineEffect == null && ` · ${effInfo.tip}`}
                      </p>
                      {/* Its own end date, when the test gave it one that differs from the rest.
                          A metric that finished in June should not sit under a header implying the
                          whole test is still collecting. */}
                      {(() => {
                        const end = metricEndDate(m);
                        // Every metric shows its own date. This used to skip the one whose date
                        // matched the test-wide end date, to avoid repeating what the header said
                        // -- but the header no longer prints it, and the test-wide date is now
                        // derived as the LATEST metric date, so the slowest metric always matched
                        // and was always the one left without a chip.
                        if (!end) return null;
                        const today = new Date().toISOString().slice(0, 10);
                        return (
                          <p
                            style={{
                              fontFamily: tokens.fontUI,
                              fontSize: tokens.fontSize.hint,
                              color: tokens.textSecondary,
                              margin: '0 0 8px',
                            }}
                          >
                            {end <= today ? `Window closed ${end}` : `Runs to ${end}`}
                          </p>
                        );
                      })()}
                      {(() => {
                        const effectPct = d.significance?.effect_pct ?? 0;
                        const confounded = effectIsConfounded(d, effectPct);
                        const v = pageVerdict(
                          d,
                          label,
                          metricTier(d, reportReliabilityTier),
                          metricTargetLift(m),
                          metricEndDate(m) ||
                            resolvedEndDate ||
                            new Date().toISOString().slice(0, 10),
                          growthConfounded,
                          metricEndDate(m) || resolvedEndDate || null,
                          rateFallbackMetric,
                          isGoogleAds,
                          (() => {
                            const c = methodComparison(
                              m,
                              d,
                              reportReliabilityTier,
                              result.yoyMatched,
                            );
                            return (
                              c.gap != null &&
                              c.gap >= VERDICT_DISAGREE_PP &&
                              c.sameDirection === false
                            );
                          })(),
                          confounded,
                          m,
                        );
                        if (!v) return null;
                        // Numbers / cross-check only behind the arrow — never a second block under
                        // the closed banner. Skip the cross-check when confoundDetail already used
                        // the year-ago figure, or the two lines contradict each other.
                        const detail = confoundDetail(d, effectPct);
                        const cross =
                          isPrimary && !detail
                            ? crossCheckLine(
                                d,
                                reportReliabilityTier,
                                growthConfounded,
                                confounded,
                                result.yoyMatched,
                                m,
                              )
                            : null;
                        const extras = [detail, cross].filter((x): x is string => !!x);
                        return (
                          <MetricVerdictDisclosure
                            verdict={extras.length ? { ...v, why: [...v.why, ...extras] } : v}
                          />
                        );
                      })()}
                      <TimeSeriesChart
                        metric={m}
                        beforeSeries={d.before_series}
                        afterSeries={d.after_series}
                        forecast={d.forecast}
                        treatmentDate={testDraft.treatmentDate ?? ''}
                        projection={proj}
                        effectPct={eff}
                      />
                      {projectionMonths > 0 && !loading && isRatioMetric(m) && (
                        <p
                          style={{
                            fontFamily: tokens.fontUI,
                            fontSize: tokens.fontSize.sm,
                            color: tokens.textSecondary,
                            margin: '12px 0 0',
                          }}
                        >
                          No monthly total for a rate.{' '}
                          {(isGoogleAds && GOOGLE_ADS_METRIC_LABELS[m]) || METRIC_LABELS[m] || m} is
                          a ratio, so there is nothing to add up into a monthly figure.{' '}
                          {/* "the effect above still applies" is a claim about the effect, and on a
                              metric the page has just refused to call it is the wrong claim. */}
                          {effReliable
                            ? 'The projected line on the chart and the effect above both still apply.'
                            : 'The projected line on the chart is the business-as-usual baseline only.'}
                        </p>
                      )}
                      {projectionMonths > 0 &&
                        !loading &&
                        !projSummary &&
                        effReliable &&
                        !isRatioMetric(m) && (
                          <div
                            style={{
                              marginTop: '10px',
                              background: tokens.surfaceBg,
                              border: `1px solid ${tokens.border}`,
                              borderRadius: tokens.radius.lg,
                              padding: '14px 16px',
                              fontFamily: tokens.fontUI,
                            }}
                          >
                            <p
                              style={{
                                fontSize: tokens.fontSize.sm,
                                fontWeight: tokens.fontWeight.semibold,
                                color: tokens.textPrimary,
                                margin: 0,
                                marginBottom: '10px',
                              }}
                            >
                              What the next {projectionMonths} month
                              {projectionMonths === 1 ? '' : 's'} could look like
                            </p>
                            {(() => {
                              const rel = forecastHoldoutReliability(
                                d.model_quality ?? result.model_quality,
                                forecastReliability(d.model_quality ?? result.model_quality, {
                                  beforeDays: result.before_days,
                                }).tier,
                              );
                              if (!rel) {
                                return (
                                  <p
                                    style={{
                                      fontSize: tokens.fontSize.sm,
                                      color: tokens.textSecondary,
                                      margin: 0,
                                      lineHeight: 1.5,
                                    }}
                                  >
                                    Forward projection series was not returned for this run. There
                                    is no planning totals to show.
                                  </p>
                                );
                              }
                              const colour =
                                rel.label === 'Good'
                                  ? tokens.successGreen
                                  : rel.label === 'Moderate'
                                    ? tokens.warningAmber
                                    : tokens.dangerRed;
                              return (
                                <>
                                  <div
                                    style={{
                                      display: 'flex',
                                      alignItems: 'baseline',
                                      flexWrap: 'wrap',
                                      gap: '8px',
                                      marginBottom: '10px',
                                    }}
                                  >
                                    <span
                                      style={{
                                        fontSize: tokens.fontSize.sm,
                                        fontWeight: tokens.fontWeight.semibold,
                                        color: colour,
                                        border: `1px solid ${colour}`,
                                        borderRadius: tokens.radius.sm,
                                        padding: '1px 8px',
                                        whiteSpace: 'nowrap',
                                      }}
                                      title="How trustworthy the seasonal guess is for this metric (higher is better)."
                                    >
                                      Trust score {rel.score}/100 · {rel.label}
                                    </span>
                                  </div>
                                  <p
                                    style={{
                                      fontSize: tokens.fontSize.sm,
                                      color: tokens.textSecondary,
                                      margin: 0,
                                      lineHeight: 1.5,
                                    }}
                                  >
                                    Forward projection series was not returned for this run, so
                                    planning totals are unavailable.
                                  </p>
                                </>
                              );
                            })()}
                          </div>
                        )}
                      {projSummary && (
                        <div
                          style={{
                            marginTop: '10px',
                            background: tokens.surfaceBg,
                            border: `1px solid ${tokens.border}`,
                            borderRadius: tokens.radius.lg,
                            padding: '14px 16px',
                            fontFamily: tokens.fontUI,
                          }}
                        >
                          <p
                            style={{
                              fontSize: tokens.fontSize.sm,
                              fontWeight: tokens.fontWeight.semibold,
                              color: tokens.textPrimary,
                              margin: 0,
                              marginBottom: '10px',
                            }}
                          >
                            What the next {projectionMonths} month
                            {projectionMonths === 1 ? '' : 's'} could look like
                          </p>

                          {/* Reliability of THIS projection, with both drivers shown so the score
                              can be checked rather than taken on trust. */}
                          {(() => {
                            const rel = projectionReliability(d);
                            if (!rel) return null;
                            const colour =
                              rel.label === 'Good'
                                ? tokens.successGreen
                                : rel.label === 'Moderate'
                                  ? tokens.warningAmber
                                  : tokens.dangerRed;
                            return (
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'baseline',
                                  flexWrap: 'wrap',
                                  gap: '8px',
                                  marginBottom: '10px',
                                }}
                              >
                                <span
                                  style={{
                                    fontSize: tokens.fontSize.sm,
                                    fontWeight: tokens.fontWeight.semibold,
                                    color: colour,
                                    border: `1px solid ${colour}`,
                                    borderRadius: tokens.radius.sm,
                                    padding: '1px 8px',
                                    whiteSpace: 'nowrap',
                                  }}
                                  title={
                                    rel.monthsCovered < rel.monthsTotal
                                      ? `Trust score ${rel.score}/100. Only ${rel.monthsCovered} of ${rel.monthsTotal} projected months appear in the baseline.`
                                      : `Trust score ${rel.score}/100. This is how far you can lean on it.`
                                  }
                                >
                                  Trust score {rel.score}/100 · {rel.label}
                                </span>
                              </div>
                            );
                          })()}

                          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                            <div
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'baseline',
                                gap: '12px',
                              }}
                            >
                              <span
                                style={{
                                  fontSize: tokens.fontSize.sm,
                                  color: tokens.textSecondary,
                                }}
                              >
                                If nothing else changes
                              </span>
                              <span
                                style={{
                                  fontSize: tokens.fontSize.sm,
                                  color: tokens.textPrimary,
                                  fontWeight: tokens.fontWeight.medium,
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {fmt(m, projSummary.baseTotal)}
                              </span>
                            </div>

                            {projSummary.withEff != null && (
                              <div
                                style={{
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'baseline',
                                  gap: '12px',
                                }}
                              >
                                <span
                                  style={{
                                    fontSize: tokens.fontSize.sm,
                                    color: tokens.textSecondary,
                                  }}
                                >
                                  If the change keeps working
                                </span>
                                <span
                                  style={{
                                    fontSize: tokens.fontSize.sm,
                                    color: tokens.textPrimary,
                                    fontWeight: tokens.fontWeight.semibold,
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {fmt(m, projSummary.withEff)}
                                </span>
                              </div>
                            )}

                            {projSummary.inc != null && (
                              <div
                                style={{
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'baseline',
                                  gap: '12px',
                                  borderTop: `1px solid ${tokens.border}`,
                                  paddingTop: '8px',
                                  marginTop: '2px',
                                }}
                              >
                                <span
                                  style={{
                                    fontSize: tokens.fontSize.sm,
                                    color: tokens.textPrimary,
                                    fontWeight: tokens.fontWeight.medium,
                                  }}
                                >
                                  Extra from the change
                                </span>
                                <span
                                  style={{
                                    fontSize: tokens.fontSize.md,
                                    fontWeight: tokens.fontWeight.semibold,
                                    whiteSpace: 'nowrap',
                                    color:
                                      projSummary.inc >= 0 ? tokens.successGreen : tokens.dangerRed,
                                  }}
                                >
                                  {projSummary.inc >= 0 ? '+' : '−'}
                                  {fmt(m, Math.abs(projSummary.inc))}
                                </span>
                              </div>
                            )}
                          </div>

                          <p
                            style={{
                              fontSize: tokens.fontSize.hint,
                              color: tokens.textSecondary,
                              margin: 0,
                              marginTop: '10px',
                              lineHeight: 1.5,
                            }}
                          >
                            {projSummary.confidence && `${projSummary.confidence} `}
                            {effReliable
                              ? 'Rough planning only. It assumes seasonality continues and the measured change keeps holding.'
                              : 'Rough planning only. It assumes the usual seasonality continues.'}
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })}

              <p
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.hint,
                  color: tokens.textSecondary,
                  marginBottom: '24px',
                }}
              >
                Percentages use daily averages (not totals) so unequal period lengths stay fair.
                Gray = before, blue = after, dashed = seasonal guess.
              </p>
            </>
          )}

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              flexWrap: 'wrap',
              marginTop: '8px',
            }}
          >
            <div style={{ display: 'flex', gap: '8px' }}>
              <Button variant="ghost" onClick={() => setCurrentScreen('testList')}>
                ← Back to tests
              </Button>
              {!isLaunched && (
                <Button variant="outlined" onClick={() => goStep(2)}>
                  ← Back to configuration
                </Button>
              )}
            </div>
            {!isLaunched && (
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <Button variant="outlined" onClick={handleSaveAsDraft}>
                  Save as Draft
                </Button>
                <Button variant="primary" onClick={handleLaunch} disabled={!canLaunch || launching}>
                  {launching ? 'Launching…' : 'Launch as Live →'}
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
      {showDraftToast && (
        <div
          style={{
            position: 'fixed',
            bottom: '24px',
            left: '50%',
            transform: 'translateX(-50%)',
            background: tokens.textPrimary,
            color: tokens.surfaceBg,
            padding: '10px 20px',
            borderRadius: tokens.radius.md,
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.sm,
            fontWeight: tokens.fontWeight.medium,
            boxShadow: '0 4px 16px rgba(0,0,0,0.2)',
            zIndex: 1000,
          }}
        >
          Saved as draft
        </div>
      )}
      {showLaunchToast && (
        <div
          style={{
            position: 'fixed',
            bottom: '24px',
            left: '50%',
            transform: 'translateX(-50%)',
            background: tokens.successGreen,
            color: '#fff',
            padding: '10px 20px',
            borderRadius: tokens.radius.md,
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.sm,
            fontWeight: tokens.fontWeight.medium,
            boxShadow: '0 4px 16px rgba(0,0,0,0.2)',
            zIndex: 1000,
          }}
        >
          Launched as live
        </div>
      )}
      {launchWarning && (
        <div
          style={{
            position: 'fixed',
            bottom: '24px',
            left: '50%',
            transform: 'translateX(-50%)',
            maxWidth: '560px',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '10px',
            background: tokens.surfaceBg,
            border: `1px solid ${tokens.warningAmber}`,
            color: tokens.textPrimary,
            padding: '14px 18px',
            borderRadius: tokens.radius.lg,
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.sm,
            lineHeight: 1.5,
            boxShadow: '0 4px 16px rgba(0,0,0,0.2)',
            zIndex: 1000,
          }}
        >
          <AlertCircle
            size={16}
            strokeWidth={2}
            style={{ flexShrink: 0, marginTop: '2px', color: tokens.warningAmber }}
          />
          <span>{launchWarning}</span>
          <button
            type="button"
            onClick={() => {
              setLaunchWarning(null);
              setCurrentScreen('testList');
            }}
            style={{
              marginLeft: 'auto',
              background: 'none',
              border: 'none',
              color: tokens.accentBlue,
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.sm,
              fontWeight: tokens.fontWeight.semibold,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            Got it
          </button>
        </div>
      )}
    </>
  );
}
