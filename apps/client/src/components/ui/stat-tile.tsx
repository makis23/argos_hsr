// apps/client/src/components/ui/stat-tile.tsx
import * as React from 'react';

import { Area, AreaChart } from 'recharts';

import { cn } from '@/lib/utils';
import { Skeleton } from './skeleton';
import { WithTooltip } from './tooltip';
import { ChartContainer, ChartTooltip, CHART_MARKS, chartGradients } from './chart';

/**
 * Whether a rise is good news. Spend going up is not the same event as revenue going
 * up, so direction is a decision the caller makes, never inferred from the sign.
 */
export type StatPolarity = 'up-good' | 'up-bad' | 'neutral';

interface StatTileProps {
  label: string;
  /** Pre-formatted — the tile does no number formatting of its own. */
  value: React.ReactNode;
  /** Percentage change against the comparison period. Signed. */
  change?: number;
  polarity?: StatPolarity;
  /** Names what the change is measured against, e.g. "vs. previous 30 days". */
  changeLabel?: string;
  /**
   * Renders the change. Defaults to a signed percentage; pass this when the
   * figure is a count ("+3") rather than a rate.
   */
  formatChange?: (change: number) => string;
  /**
   * A short phrase beside the value, on its baseline — for a figure that needs
   * qualifying rather than comparing ("closed in the last 7 days"). Use instead
   * of `change`, not alongside it.
   */
  valueCaption?: React.ReactNode;
  /** A definition for the metric, shown on the label. */
  hint?: string;
  icon?: React.ReactNode;
  /**
   * A short series drawn as a gradient sparkline under the change: it says whether the
   * number arrived steadily or in one jump, which the percentage alone can't.
   */
  trend?: { label: string; value: number }[];
  /** Formats a trend point for the hover readout. Defaults to a thousands separator. */
  formatTrend?: (value: number) => string;
  /** The sparkline's colour, as a CSS value. Defaults to the first chart series. */
  trendColor?: string;
  /** Makes the sparkline a click target — for drilling into what it plots. */
  onTrendClick?: () => void;
  /**
   * Hovering one day on any tile sharing an `id` highlights that day on all of
   * them. The active index is lifted so the readouts move together too, which
   * recharts' own `syncId` does not do on its own.
   */
  trendSync?: {
    id: string;
    activeIndex: number | null;
    onActiveChange: (index: number | null) => void;
  };
  loading?: boolean;
  className?: string;
}

/**
 * The sparkline, plus a hover readout pinned to the top right. A floating tooltip
 * would cover the chart it describes at this size; the active dot marks the point.
 */
const StatSparkline: React.FC<{
  data: { label: string; value: number }[];
  format: (value: number) => string;
  title: string;
  color?: string;
  onClick?: () => void;
  sync?: StatTileProps['trendSync'];
}> = ({ data, format, title, color, onClick, sync }) => {
  const [ownActive, setOwnActive] = React.useState<number | null>(null);
  // Controlled when a sync group is given, so every tile reads the same day.
  const active = sync ? sync.activeIndex : ownActive;
  const setActive = sync ? sync.onActiveChange : setOwnActive;
  const point = active === null ? null : data[active];
  const gradientId = React.useId().replace(/:/g, '');

  return (
    // mt-auto: grid items stretch to the tallest tile in the row, so the sparkline
    // stays on the same line as its neighbours even without a change row.
    <div className="relative mt-auto">
      {/* Absolutely positioned so the tile doesn't change height on hover. 10px on
          purpose: a scrubbing readout, quieter than the tile's own value. */}
      <div
        className={cn(
          'pointer-events-none absolute right-0 top-0 z-10 text-[10px] leading-[14px] transition-opacity',
          point ? 'opacity-100' : 'opacity-0',
        )}
      >
        <span className="text-[10px] font-medium tabular-nums text-text-primary">{point ? format(point.value) : ''}</span>
        {point && <span className="ml-1 text-[10px] text-text-caption">{point.label}</span>}
      </div>

      <ChartContainer
        config={{ value: { label: title, ...(color ? { color } : {}) } }}
        className={cn('h-[48px]', onClick && 'cursor-pointer')}
        data={data}
        labelKey="label"
        title={title}
      >
        <AreaChart
          data={data}
          syncId={sync?.id}
          onClick={onClick}
          // The top margin is the readout's lane, so the plot never reaches up under it
          // (it would exactly when the last point is the highest).
          margin={{ top: 17, right: 0, bottom: 0, left: 0 }}
          onMouseMove={(state: { isTooltipActive?: boolean; activeTooltipIndex?: number }) =>
            setActive(
              state?.isTooltipActive && typeof state.activeTooltipIndex === 'number' ? state.activeTooltipIndex : null,
            )
          }
          onMouseLeave={() => setActive(null)}
        >
          {chartGradients(gradientId, ['value'])}
          {/* Recharts only tracks the active point (and draws activeDot) with a Tooltip
              mounted. This one renders nothing — the readout above is the tooltip. */}
          <ChartTooltip cursor={false} content={() => null} />
          <Area dataKey="value" stroke="var(--color-value)" fill={`url(#${gradientId}-value)`} {...CHART_MARKS.spark} />
        </AreaChart>
      </ChartContainer>
    </div>
  );
};

const TONE = {
  good: 'text-text-success-strong',
  bad: 'text-brand-error',
  flat: 'text-text-caption',
};

/**
 * A single headline number with its label and how it moved. The right form when a
 * chart of it would be a chart of one point.
 *
 *   <StatTile label="Spend" value="$35,204" change={-4.2} polarity="up-bad" changeLabel="vs. prev. 30d" />
 */
export const StatTile: React.FC<StatTileProps> = ({
  label,
  value,
  change,
  polarity = 'up-good',
  changeLabel,
  formatChange,
  valueCaption,
  hint,
  icon,
  trend,
  formatTrend = (v) => v.toLocaleString(),
  trendColor,
  onTrendClick,
  trendSync,
  loading = false,
  className,
}) => {
  const flat = change === undefined || Math.round(change * 10) / 10 === 0;
  const tone = flat
    ? TONE.flat
    : polarity === 'neutral'
      ? TONE.flat
      : (change! > 0) === (polarity === 'up-good')
        ? TONE.good
        : TONE.bad;


  return (
    <div className={cn('flex w-full flex-col gap-md rounded-[10px] border border-border bg-container-white p-lg-2', className)}>
      <div className="flex items-center gap-1.5">
        {icon && (
          <span className="shrink-0 text-icon-control" aria-hidden="true">
            {icon}
          </span>
        )}
        <span className="truncate text-body-xs text-text-caption">{label}</span>
        {hint && (
          <WithTooltip content={hint}>
            <button
              type="button"
              aria-label={`What is ${label}?`}
              className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full text-body-xs leading-none text-text-caption ring-1 ring-border focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
            >
              ?
            </button>
          </WithTooltip>
        )}
      </div>

      {loading ? (
        <Skeleton className="h-7 w-24" />
      ) : (
        <span className="flex min-w-0 items-baseline gap-sm">
          {/* tabular-nums so a value that ticks doesn't shuffle its own width */}
          <span className="text-heading-md font-medium tabular-nums text-text-primary">{value}</span>
          {valueCaption && (
            <span className="truncate text-body-xs text-text-caption">{valueCaption}</span>
          )}
        </span>
      )}

      {change !== undefined && !loading && (
        <div className="flex items-center gap-1.5">
          {/* The sign carries the direction, so colour is never alone in saying
              it — an arrow beside it would repeat the same thing twice. */}
          <span className={cn('flex items-center gap-0.5 text-body-xs font-medium', tone)}>
            {formatChange
              ? formatChange(change)
              : flat
                ? '0%'
                : `${change > 0 ? '+' : ''}${change}%`}
          </span>
          {changeLabel && <span className="truncate text-body-xs text-text-caption">{changeLabel}</span>}
        </div>
      )}

      {trend && trend.length > 1 && !loading && (
        <StatSparkline
          data={trend}
          format={formatTrend}
          title={label}
          color={trendColor}
          onClick={onTrendClick}
          sync={trendSync}
        />
      )}
    </div>
  );
};
