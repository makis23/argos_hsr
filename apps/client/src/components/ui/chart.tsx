// apps/client/src/components/ui/chart.tsx
// Recharts wrapper: ChartContainer publishes each series' colour as --color-<key>, and
// the tooltip, legend and mark defaults make every chart draw to the same spec.
import * as React from 'react';
import * as RechartsPrimitive from 'recharts';

import { cn } from '@/lib/utils';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell, TableCaption } from './table';

/**
 * The chart-series-1..6 tokens: blue, amber, pink, lime, teal, violet. Kept apart from the
 * status colors so a series never reads as "good" or "bad". Slots are assigned in fixed
 * order; past the last one, fold the tail into "Other" or use small multiples rather than
 * inventing another hue.
 */
const SERIES_SLOTS = [1, 2, 3, 4, 5, 6].map((n) => `rgb(var(--ds-chart-series-${n}))`);

/**
 * The series palette. Each slot is a CSS variable that already switches with the theme,
 * so `light` and `dark` hold the same values; both are kept for callers that read one.
 */
export const CHART_SERIES = { light: SERIES_SLOTS, dark: SERIES_SLOTS } as const;

export const MAX_SERIES = SERIES_SLOTS.length;

/** Per-series label, with optional colour overrides (any CSS colour, e.g. a token var). */
export type ChartConfig = Record<string, { label: string; color?: string; dark?: string }>;

type ChartContextValue = { config: ChartConfig; ids: string[] };
const ChartContext = React.createContext<ChartContextValue | null>(null);

function useChart() {
  const ctx = React.useContext(ChartContext);
  if (!ctx) throw new Error('Chart parts must be used inside <ChartContainer />');
  return ctx;
}

/** Resolve a series to its slot colour, honouring any explicit override. */
export function seriesColor(config: ChartConfig, key: string, index: number) {
  const entry = config[key];
  const slot = index % MAX_SERIES;
  return {
    light: entry?.color ?? CHART_SERIES.light[slot],
    dark: entry?.dark ?? entry?.color ?? CHART_SERIES.dark[slot],
  };
}

type Row = Record<string, string | number>;

interface ChartDataTableProps {
  data: Row[];
  config: ChartConfig;
  /** The field holding each row's category — the x-axis key. */
  labelKey: string;
  /** Header for that first column. */
  labelHeader?: string;
  caption?: string;
  className?: string;
}

/**
 * The chart's numbers as a real table. Recharts' SVG has no accessible summary, so
 * this is the screen-reader equivalent — and exact values are what a chart is worst at.
 */
const ChartDataTable = ({ data, config, labelKey, labelHeader = 'Period', caption, className }: ChartDataTableProps) => {
  const keys = Object.keys(config);
  return (
    <Table className={className}>
      {caption && <TableCaption>{caption}</TableCaption>}
      <TableHeader>
        <TableRow>
          <TableHead>{labelHeader}</TableHead>
          {keys.map((k) => (
            <TableHead key={k} align="right">
              {config[k]?.label ?? k}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {data.map((row, i) => (
          <TableRow key={i}>
            <TableCell className="font-medium">{String(row[labelKey] ?? '')}</TableCell>
            {keys.map((k) => {
              const v = row[k];
              return (
                <TableCell key={k} align="right">
                  {typeof v === 'number' ? v.toLocaleString() : (v ?? '—')}
                </TableCell>
              );
            })}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
};
ChartDataTable.displayName = 'ChartDataTable';

interface ChartContainerProps extends React.ComponentProps<'div'> {
  config: ChartConfig;
  children: React.ComponentProps<typeof RechartsPrimitive.ResponsiveContainer>['children'];
  /**
   * The chart's rows and x-axis key: when given, the same numbers render as a
   * visually-hidden table for screen readers.
   */
  data?: Row[];
  labelKey?: string;
  /** Names the chart for assistive tech. Strongly recommended. */
  title?: string;
}

/**
 * Publishes each series' colour as a CSS variable (--color-<key>) so marks reference
 * `var(--color-sessions)` and the theme swaps underneath without a re-render.
 */
const ChartContainer = React.forwardRef<HTMLDivElement, ChartContainerProps>(
  ({ id, className, children, config, data, labelKey, title, ...props }, ref) => {
    const uid = React.useId();
    const chartId = `chart-${id || uid.replace(/:/g, '')}`;
    const ids = Object.keys(config);

    return (
      <ChartContext.Provider value={{ config, ids }}>
        <div
          data-chart={chartId}
          ref={ref}
          className={cn(
            'w-full [&_.recharts-surface]:outline-none [&_.recharts-layer]:outline-none',
            // recessive grid and axes — the data is the subject, not the frame
            '[&_.recharts-cartesian-grid_line]:stroke-chart-grid',
            '[&_.recharts-cartesian-axis-line]:stroke-border',
            '[&_.recharts-cartesian-axis-tick_text]:fill-text-caption',
            '[&_.recharts-cartesian-axis-tick_text]:text-body-xs',
            className,
          )}
          {...props}
        >
          <ChartStyle id={chartId} config={config} ids={ids} />
          {/* the SVG itself carries no meaning for assistive tech */}
          <div aria-hidden="true" className="h-full w-full">
            <RechartsPrimitive.ResponsiveContainer>{children}</RechartsPrimitive.ResponsiveContainer>
          </div>
          {data && labelKey && (
            <div className="sr-only">
              <ChartDataTable data={data} config={config} labelKey={labelKey} caption={title ?? 'Chart data'} />
            </div>
          )}
        </div>
      </ChartContext.Provider>
    );
  },
);
ChartContainer.displayName = 'ChartContainer';

/**
 * Writes the --color-<key> variables. Palette slots are theme-aware already; a dark rule
 * is only emitted when a series overrides its dark colour (and `.light` subtrees, like
 * the showcase's light panel, get the light value back).
 */
const ChartStyle = ({ id, config, ids }: { id: string; config: ChartConfig; ids: string[] }) => {
  const colors = ids.map((k, i) => ({ k, ...seriesColor(config, k, i) }));
  const block = (selector: string, mode: 'light' | 'dark') =>
    `${selector} {\n${colors.map((c) => `  --color-${c.k}: ${c[mode]};`).join('\n')}\n}`;
  const self = `[data-chart=${id}]`;
  const hasDark = colors.some((c) => c.dark !== c.light);
  const css = hasDark
    ? [block(self, 'light'), block(`.dark ${self}`, 'dark'), block(`.dark .light ${self}`, 'light')].join('\n')
    : block(self, 'light');
  return <style dangerouslySetInnerHTML={{ __html: css }} />;
};

/**
 * A vertical-fading gradient per series, for area fills and sparklines.
 *
 * Deliberately a FUNCTION, not a component: Recharts picks what to render by each
 * child's element type and doesn't see through a custom wrapper. Call it as
 * `{chartGradients('area', ['sessions'])}` and reference `url(#area-sessions)`.
 */
export function chartGradients(id: string, keys: string[]) {
  return (
    <defs>
      {keys.map((key) => (
        <linearGradient key={key} id={`${id}-${key}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={`var(--color-${key})`} stopOpacity={0.28} />
          <stop offset="100%" stopColor={`var(--color-${key})`} stopOpacity={0.02} />
        </linearGradient>
      ))}
    </defs>
  );
}

const ChartTooltip = RechartsPrimitive.Tooltip;

/**
 * The hover panel: the popover surface, text on text tokens. The swatch beside each
 * row carries series identity, never the label colour.
 */
const ChartTooltipContent = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<typeof RechartsPrimitive.Tooltip> & {
    labelFormatter?: (label: unknown) => React.ReactNode;
    valueFormatter?: (value: number, key: string) => React.ReactNode;
    hideLabel?: boolean;
  }
>(({ active, payload, label, labelFormatter, valueFormatter, hideLabel }, ref) => {
  const { config } = useChart();
  if (!active || !payload?.length) return null;

  return (
    <div
      ref={ref}
      className="min-w-[9rem] rounded-xl p-2 bg-ui-background ring-1 ring-inset ring-border shadow-popover text-body-xs"
    >
      {!hideLabel && (
        <div className="px-1 pb-1 font-medium text-text-primary">
          {labelFormatter ? labelFormatter(label) : String(label ?? '')}
        </div>
      )}
      <div className="flex flex-col gap-[2px]">
        {payload.map((item) => {
          const key = String(item.dataKey ?? item.name ?? '');
          const value = typeof item.value === 'number' ? item.value : Number(item.value ?? 0);
          return (
            <div key={key} className="flex items-center justify-between gap-md-2 px-1 py-[2px]">
              <span className="flex min-w-0 items-center gap-1.5">
                <span
                  className="h-2 w-2 shrink-0 rounded-[2px]"
                  style={{ backgroundColor: `var(--color-${key})` }}
                  aria-hidden="true"
                />
                <span className="truncate text-text-subtitle">{config[key]?.label ?? key}</span>
              </span>
              <span className="font-medium tabular-nums text-text-primary">
                {valueFormatter ? valueFormatter(value, key) : value.toLocaleString()}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
});
ChartTooltipContent.displayName = 'ChartTooltipContent';

const ChartLegend = RechartsPrimitive.Legend;

/** Always present for two or more series — identity is never colour alone. */
const ChartLegendContent = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<'div'> & Pick<RechartsPrimitive.LegendProps, 'payload'>
>(({ className, payload }, ref) => {
  const { config } = useChart();
  if (!payload?.length) return null;
  return (
    <div ref={ref} className={cn('flex flex-wrap items-center justify-center gap-md-2 pt-md-2', className)}>
      {payload.map((item) => {
        const key = String(item.dataKey ?? item.value ?? '');
        return (
          <span key={key} className="flex items-center gap-1.5">
            <span
              className="h-2 w-2 shrink-0 rounded-[2px]"
              style={{ backgroundColor: `var(--color-${key})` }}
              aria-hidden="true"
            />
            <span className="text-body-xs text-text-subtitle">{config[key]?.label ?? key}</span>
          </span>
        );
      })}
    </div>
  );
});
ChartLegendContent.displayName = 'ChartLegendContent';

/** Mark defaults, so every chart draws to the same spec. */
export const CHART_MARKS = {
  /**
   * 2px strokes, dots only on hover, monotone curves. Monotone never overshoots the
   * local data range, so it can't draw a peak the data never reached; `natural` and
   * `basis` do — never use them for real numbers.
   */
  line: {
    type: 'monotone' as const,
    strokeWidth: 2,
    dot: false,
    activeDot: { r: 4, strokeWidth: 2 },
  },
  /**
   * A sparkline's line, for the Area under it. Same monotone curve as a full chart; the
   * active dot is smaller and unstroked because at 40px a 4px ring covers the line.
   */
  spark: {
    type: 'monotone' as const,
    strokeWidth: 2,
    dot: false,
    activeDot: { r: 3, strokeWidth: 0 },
  },
  /** Rounded data-end anchored to the baseline, capped width. */
  bar: { radius: [4, 4, 0, 0] as [number, number, number, number], maxBarSize: 40 },
  /** Dashed, for forecasts, targets and comparison periods. */
  dashed: { strokeDasharray: '4 4' },
} as const;

export {
  ChartContainer,
  ChartDataTable,
  ChartStyle,
  ChartTooltip,
  ChartTooltipContent,
  ChartLegend,
  ChartLegendContent,
  useChart,
};
