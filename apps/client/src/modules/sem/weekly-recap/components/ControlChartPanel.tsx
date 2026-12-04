// apps/client/src/modules/sem/weekly-recap/components/ControlChartPanel.tsx
import React, { useState } from 'react';
import { ControlChartMetric, ControlChartResult, SpcSignal, WeeklySnapshotPoint } from '@argos/types';
import { runBackfill } from '../lib/api';
import { metricValue } from '../lib/format';

interface Props {
  result: ControlChartResult | null;
  websiteId: string;
  clientId?: string;
  weekStart: string;
  onBackfilled: () => void;
}

/** Every percent value on the payload is a 0..1 fraction — metricValue multiplies by 100 exactly once. */
const formatMetricValue = (v: number | null, format: ControlChartMetric['format']): string =>
  metricValue(v, format);

/**
 * Same value, abbreviated for the axis gutter. A tick reading '$32,571' needs more width
 * than the gutter can give at the small size without eating into the plot; '$32.6K' says
 * the same thing at a glance. Exact figures live in the header line and the tooltip.
 */
function formatAxisValue(v: number | null, format: ControlChartMetric['format']): string {
  if (v === null || !Number.isFinite(v)) return '—';
  if (format === 'currency' && Math.abs(v) >= 10_000) {
    return `$${(v / 1000).toFixed(1)}K`;
  }
  return formatMetricValue(v, format);
}

interface PlotPoint {
  index: number;
  weekStart: string;
  value: number | null;
  signals: SpcSignal[];
}

/** Splits points into runs of consecutive non-null values so a gap never draws a connecting line. */
function buildSegments(points: PlotPoint[]): PlotPoint[][] {
  const segments: PlotPoint[][] = [];
  let current: PlotPoint[] = [];
  for (const p of points) {
    if (p.value === null) {
      if (current.length > 0) segments.push(current);
      current = [];
    } else {
      current.push(p);
    }
  }
  if (current.length > 0) segments.push(current);
  return segments;
}

/**
 * Chart geometry per size variant.
 *
 * The SVG is drawn with preserveAspectRatio="none", so it stretches to whatever box it
 * lands in — circles become ellipses and labels smear once the viewBox aspect ratio
 * drifts from the rendered one. Each variant therefore carries a viewBox roughly matching
 * the box it renders into: 'small' at ~300x112 in a grid cell, 'large' at ~1100x320 across
 * the full block. Marker radii stay at or above 4 (8px diameter) at both scales.
 */
type PanelSize = 'small' | 'large';

interface Geometry {
  W: number;
  H: number;
  PAD_L: number;
  PAD_R: number;
  PAD_T: number;
  PAD_B: number;
  svgHeight: string;
  axisLabelClass: string;
  markerR: number;
  markerHalo: number;
  diamondHalf: number;
  diamondHaloHalf: number;
  strokeWidth: number;
  titleClass: string;
}

const GEOMETRY: Record<PanelSize, Geometry> = {
  small: {
    W: 300, H: 110, PAD_L: 44, PAD_R: 8, PAD_T: 10, PAD_B: 10,
    svgHeight: 'h-28', axisLabelClass: 'text-body-xs',
    markerR: 4, markerHalo: 6, diamondHalf: 4, diamondHaloHalf: 5,
    strokeWidth: 2, titleClass: 'text-body-sm',
  },
  large: {
    W: 1100, H: 330, PAD_L: 100, PAD_R: 20, PAD_T: 24, PAD_B: 24,
    svgHeight: 'h-80', axisLabelClass: 'text-body-sm',
    markerR: 5, markerHalo: 8, diamondHalf: 6, diamondHaloHalf: 8,
    strokeWidth: 2.5, titleClass: 'text-body-md font-medium',
  },
};

const CAUSE_CHIP: Record<ControlChartMetric['cause'], { text: string; classes: string }> = {
  special: {
    text: 'Special Cause',
    classes: 'bg-container-error-muted dark:bg-container-error-muted-dark text-brand-error dark:text-brand-error-dark',
  },
  common: {
    text: 'Common Cause',
    classes: 'bg-container-success-muted dark:bg-container-success-muted-dark text-brand-success dark:text-brand-success-dark',
  },
  'insufficient-history': {
    text: 'Insufficient history',
    classes: 'bg-container-grey dark:bg-ui-sidebar-dark text-text-subtitle dark:text-text-subtitle-dark',
  },
};

const MetricPanel: React.FC<{
  metric: ControlChartMetric;
  series: WeeklySnapshotPoint[];
  windowTo: string;
  size?: PanelSize;
}> = ({ metric, series, windowTo, size = 'small' }) => {
  const [hovered, setHovered] = useState<number | null>(null);
  const {
    W, H, PAD_L, PAD_R, PAD_T, PAD_B,
    svgHeight, axisLabelClass, markerR, markerHalo, diamondHalf, diamondHaloHalf,
    strokeWidth, titleClass,
  } = GEOMETRY[size];
  const PLOT_W = W - PAD_L - PAD_R;
  const PLOT_H = H - PAD_T - PAD_B;

  // Withhold the value for any week with no stored snapshot, regardless of what the raw
  // (zero-filled) field says — otherwise a gap week would plot as a drop to zero.
  const points: PlotPoint[] = series.map((s, i) => {
    const raw = s.hasData ? (s[metric.key] as number | null) : null;
    const value = raw !== null && Number.isFinite(raw) ? raw : null;
    return {
      index: i,
      weekStart: s.weekStart,
      value,
      signals: metric.signals.filter((sig) => sig.weekStart === s.weekStart),
    };
  });

  const insufficient = metric.cause === 'insufficient-history';
  const numericValues = points.map((p) => p.value).filter((v): v is number => v !== null);
  const thresholds = insufficient ? [] : [metric.mean, metric.ucl, metric.lcl];
  const domainValues = [...numericValues, ...thresholds].filter(
    (v): v is number => v !== null && v !== undefined && Number.isFinite(v)
  );

  let yMin = domainValues.length > 0 ? Math.min(...domainValues) : 0;
  let yMax = domainValues.length > 0 ? Math.max(...domainValues) : 1;
  if (yMax === yMin) {
    const pad = yMax === 0 ? 1 : Math.abs(yMax) * 0.1;
    yMin -= pad;
    yMax += pad;
  } else {
    const pad = (yMax - yMin) * 0.08;
    yMin -= pad;
    yMax += pad;
  }

  const n = points.length;
  const xScale = (i: number) => PAD_L + (n > 1 ? (i / (n - 1)) * PLOT_W : PLOT_W / 2);
  const yScale = (v: number) => PAD_T + (1 - (v - yMin) / (yMax - yMin)) * PLOT_H;

  const segments = buildSegments(points);
  const bandWidth = n > 0 ? PLOT_W / n : PLOT_W;

  // Only the reported week's rules belong in the summary chip — metric.signals spans the
  // whole chart window and is used as-is elsewhere (per-point markers/tooltips above), but
  // here it must be scoped or the chip claims every rule that ever fired as this week's verdict.
  // Guard: cause is derived from a signal on the reported week, so this should never come back
  // empty when cause === 'special'; fall back rather than show an empty chip.
  const currentWeekLabels = Array.from(
    new Set(metric.signals.filter((s) => s.weekStart === windowTo).map((s) => s.label))
  );
  const ruleLabels = currentWeekLabels.length > 0 ? currentWeekLabels : ['(rule detail unavailable)'];
  const chip = CAUSE_CHIP[metric.cause];
  const hoveredPoint = hovered !== null ? points[hovered] : null;

  return (
    <div className="rounded-md border border-border dark:border-border-dark p-md-2">
      <div className="flex items-start justify-between gap-2 mb-1">
        <h3 className={`${titleClass} font-medium text-text-primary dark:text-text-primary-dark font-inter`}>
          {metric.label}
        </h3>
        <span className={`px-2 py-0.5 rounded text-body-xs font-inter whitespace-nowrap ${chip.classes}`}>
          {chip.text}
        </span>
      </div>

      <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter mb-1">
        Current {formatMetricValue(metric.current, metric.format)}
        {' · '}
        Mean {insufficient ? '—' : formatMetricValue(metric.mean, metric.format)}
      </p>

      {metric.cause === 'special' && ruleLabels.length > 0 && (
        <p className="text-body-xs text-brand-error dark:text-brand-error-dark font-inter mb-1">
          {ruleLabels.join(', ')}
        </p>
      )}

      {/*
        Marked for the PDF export, which rasterizes exactly this node: the plot and the
        HTML axis labels sitting over it, and nothing else. Everything around it — title,
        chip, figures, rule labels — is redrawn from the payload as real text.
      */}
      <div className="relative" data-pdf-plot={metric.key}>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className={`w-full ${svgHeight}`}
          role="img"
          aria-label={`${metric.label} control chart, current value ${formatMetricValue(metric.current, metric.format)}`}
        >
          {/* Plot-bound hairlines — recessive, solid */}
          <line
            x1={PAD_L} x2={W - PAD_R} y1={PAD_T} y2={PAD_T}
            className="text-border dark:text-border-dark" stroke="currentColor" strokeWidth={1}
          />
          <line
            x1={PAD_L} x2={W - PAD_R} y1={H - PAD_B} y2={H - PAD_B}
            className="text-border dark:text-border-dark" stroke="currentColor" strokeWidth={1}
          />

          {/* Genuine thresholds — the only legitimate use of dashed strokes here */}
          {!insufficient && metric.mean !== null && (
            <line
              x1={PAD_L} x2={W - PAD_R} y1={yScale(metric.mean)} y2={yScale(metric.mean)}
              className="text-text-subtitle dark:text-text-subtitle-dark" stroke="currentColor"
              strokeWidth={1} strokeDasharray="3 3"
            />
          )}
          {!insufficient && metric.ucl !== null && (
            <line
              x1={PAD_L} x2={W - PAD_R} y1={yScale(metric.ucl)} y2={yScale(metric.ucl)}
              className="text-text-subtitle dark:text-text-subtitle-dark" stroke="currentColor"
              strokeWidth={1} strokeDasharray="3 3"
            />
          )}
          {!insufficient && metric.lcl !== null && (
            <line
              x1={PAD_L} x2={W - PAD_R} y1={yScale(metric.lcl)} y2={yScale(metric.lcl)}
              className="text-text-subtitle dark:text-text-subtitle-dark" stroke="currentColor"
              strokeWidth={1} strokeDasharray="3 3"
            />
          )}

          {/* y-axis labels are HTML, below — SVG <text> would stretch with the viewBox */}

          {/* Series — one path per contiguous run so a gap breaks the line, never a drop to zero */}
          <g className="text-brand-primary dark:text-brand-primary-dark">
            {segments.map((seg, si) => (
              seg.length > 1 && (
                <path
                  key={`seg-${si}`}
                  d={seg.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xScale(p.index).toFixed(2)} ${yScale(p.value as number).toFixed(2)}`).join(' ')}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={strokeWidth}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              )
            ))}
          </g>

          {/* Markers — no marker at a gap; a signalled week gets shape + color + (text, above) */}
          {points.filter((p) => p.value !== null).map((p) => {
            const x = xScale(p.index);
            const y = yScale(p.value as number);
            if (p.signals.length > 0) {
              return (
                <g key={`m-${p.index}`}>
                  <rect
                    x={x - diamondHaloHalf} y={y - diamondHaloHalf}
                    width={diamondHaloHalf * 2} height={diamondHaloHalf * 2}
                    transform={`rotate(45 ${x} ${y})`}
                    className="text-ui-background dark:text-ui-background-dark" fill="currentColor"
                  />
                  <rect
                    x={x - diamondHalf} y={y - diamondHalf}
                    width={diamondHalf * 2} height={diamondHalf * 2}
                    transform={`rotate(45 ${x} ${y})`}
                    className="text-brand-error dark:text-brand-error-dark" fill="currentColor"
                  />
                </g>
              );
            }
            return (
              <g key={`m-${p.index}`}>
                <circle cx={x} cy={y} r={markerHalo} className="text-ui-background dark:text-ui-background-dark" fill="currentColor" />
                <circle cx={x} cy={y} r={markerR} className="text-brand-primary dark:text-brand-primary-dark" fill="currentColor" />
              </g>
            );
          })}

          {/* Hover layer: crosshair + generous per-week hit targets */}
          {hovered !== null && (
            <line
              x1={xScale(hovered)} x2={xScale(hovered)} y1={PAD_T} y2={H - PAD_B}
              className="text-text-subtitle dark:text-text-subtitle-dark" stroke="currentColor"
              strokeWidth={1} opacity={0.5}
            />
          )}
          {points.map((p) => (
            <rect
              key={`hit-${p.index}`}
              x={xScale(p.index) - bandWidth / 2}
              y={PAD_T}
              width={bandWidth}
              height={PLOT_H}
              fill="transparent"
              onMouseEnter={() => setHovered(p.index)}
              onMouseLeave={() => setHovered((h) => (h === p.index ? null : h))}
            />
          ))}
        </svg>

        {/*
          Two y ticks — the top and bottom of the plotted domain — as HTML rather than SVG
          <text>. The chart is drawn with preserveAspectRatio="none" so it fills its box,
          which scales glyphs horizontally along with everything else and left the axis
          numbers visibly stretched. HTML text sits outside that transform, so it renders at
          its true aspect at both panel sizes. Positioned as a percentage of the viewBox so
          the labels track the plot's padding rather than being hand-nudged.
        */}
        <div className="pointer-events-none absolute inset-0">
          {[
            { value: yMax, top: (PAD_T / H) * 100 },
            { value: yMin, top: ((H - PAD_B) / H) * 100 },
          ].map(({ value, top }) => (
            <span
              key={top}
              className={`absolute -translate-y-1/2 pr-1 text-right whitespace-nowrap ${axisLabelClass} text-text-subtitle dark:text-text-subtitle-dark font-inter`}
              style={{ left: 0, top: `${top}%`, width: `${(PAD_L / W) * 100}%` }}
            >
              {formatAxisValue(value, metric.format)}
            </span>
          ))}
        </div>

        {hoveredPoint && (
          <div
            className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-md border border-border dark:border-border-dark bg-ui-background dark:bg-ui-background-dark px-2 py-1 shadow-sm whitespace-nowrap"
            style={{ left: `${(xScale(hoveredPoint.index) / W) * 100}%`, top: `${(PAD_T / H) * 100}%` }}
          >
            <p className="text-body-xs text-text-primary dark:text-text-primary-dark font-inter font-medium">
              {hoveredPoint.weekStart}
            </p>
            <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
              {formatMetricValue(hoveredPoint.value, metric.format)}
            </p>
            {hoveredPoint.signals.map((sig) => (
              <p key={sig.rule} className="text-body-xs text-brand-error dark:text-brand-error-dark font-inter">
                {sig.label}
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

type BackfillState = 'idle' | 'armed' | 'running' | 'done' | 'error' | 'forbidden';

const BackfillControl: React.FC<{
  websiteId: string; clientId?: string; weekStart: string; onBackfilled: () => void;
}> = ({ websiteId, clientId, weekStart, onBackfilled }) => {
  const [state, setState] = useState<BackfillState>('idle');
  const [message, setMessage] = useState<string | null>(null);

  const handleClick = async () => {
    if (state !== 'armed') {
      setState('armed');
      setMessage(null);
      return;
    }
    setState('running');
    setMessage(null);
    try {
      const result = await runBackfill({ websiteId, clientId, weekStart });
      setState('done');
      setMessage(`Backfilled ${result.weeksWritten} weeks (${result.from} to ${result.to}).`);
      onBackfilled();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed to run backfill';
      if (/\b403\b/.test(msg)) {
        setState('forbidden');
        setMessage('You need SEM admin permission to backfill history.');
      } else {
        setState('error');
        setMessage(msg);
      }
    }
  };

  const label = state === 'armed'
    ? 'Confirm backfill — pulls 82 weeks, may take several minutes'
    : state === 'running'
      ? 'Backfilling…'
      : 'Backfill history';

  return (
    <div className="mt-md-2 pt-2 border-t border-border dark:border-border-dark">
      <button
        type="button"
        onClick={handleClick}
        disabled={state === 'running'}
        className="px-3 py-1.5 rounded-md text-white font-inter text-body-sm disabled:opacity-50 bg-brand-primary dark:bg-brand-primary-dark"
      >
        {label}
      </button>
      {message && (
        <p className="mt-2 text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">{message}</p>
      )}
    </div>
  );
};

const ControlChartPanel: React.FC<Props> = ({ result, websiteId, clientId, weekStart, onBackfilled }) => {
  if (!result) {
    return (
      <div>
        <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter mb-md-2">
          Unavailable — snapshot history is not yet provisioned for this website. Running a backfill
          will pull the trailing weeks needed to build the control chart.
        </p>
        <BackfillControl
          websiteId={websiteId} clientId={clientId} weekStart={weekStart} onBackfilled={onBackfilled}
        />
      </div>
    );
  }

  const lead = result.metrics.find((m) => m.key === 'cvYoy') ?? null;
  const rest = result.metrics.filter((m) => m !== lead);

  return (
    <div>
      {result.provisionalWeek && (
        <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter mb-md-2">
          The latest point is a lag-based estimate and may still move.
        </p>
      )}
      {/*
        Conversion Value YOY is the headline metric, so it gets the full width of the block
        and the rest sit below it in rows of three. Found rather than assumed to be first:
        if the metric is ever dropped from SPC_METRIC_DEFS, everything still renders in the
        grid instead of leaving an empty lead slot.
      */}
      <div className="space-y-md-2">
        {lead && (
          <MetricPanel
            metric={lead}
            series={result.series}
            windowTo={result.window.to}
            size="large"
          />
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-md-2">
          {rest.map((metric) => (
            <MetricPanel key={metric.key} metric={metric} series={result.series} windowTo={result.window.to} />
          ))}
        </div>
      </div>
      <BackfillControl
        websiteId={websiteId} clientId={clientId} weekStart={weekStart} onBackfilled={onBackfilled}
      />
    </div>
  );
};

export default ControlChartPanel;
