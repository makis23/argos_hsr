// apps/client/src/modules/dev-tools/ui/pages/ChartsPage.tsx
import React, { useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ChartContainer,
  chartGradients,
  ChartTooltip,
  ChartTooltipContent,
  ChartLegend,
  ChartLegendContent,
  CHART_MARKS,
  CHART_SERIES,
  type ChartConfig,
} from '@/components/ui/chart';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import InlineCode from '../InlineCode';
import ExampleTabs from '../ExampleTabs';

const DATA = [
  { week: 'Wk 1', sessions: 420, conversions: 180, forecast: 400 },
  { week: 'Wk 2', sessions: 512, conversions: 240, forecast: 470 },
  { week: 'Wk 3', sessions: 389, conversions: 150, forecast: 500 },
  { week: 'Wk 4', sessions: 601, conversions: 310, forecast: 540 },
  { week: 'Wk 5', sessions: 578, conversions: 270, forecast: 580 },
  { week: 'Wk 6', sessions: 690, conversions: 350, forecast: 620 },
];

const SPARK = DATA.map((d) => ({ week: d.week, sessions: d.sessions }));

const ONE: ChartConfig = { sessions: { label: 'Sessions' } };
const TWO: ChartConfig = { sessions: { label: 'Sessions' }, conversions: { label: 'Conversions' } };
const WITH_FORECAST: ChartConfig = {
  sessions: { label: 'Sessions' },
  forecast: { label: 'Forecast' },
};

const AXES = (
  <>
    <CartesianGrid vertical={false} />
    <XAxis dataKey="week" tickLine={false} axisLine={false} tickMargin={8} />
    <YAxis tickLine={false} axisLine={false} width={40} />
  </>
);

const LINE_CODE = `// CHART_MARKS.line carries type="monotone" — curved, but never overshooting
<ChartContainer config={{ sessions: { label: 'Sessions' } }} className="h-[240px]">
  <LineChart data={data}>
    <CartesianGrid vertical={false} />
    <XAxis dataKey="week" tickLine={false} axisLine={false} />
    <YAxis tickLine={false} axisLine={false} width={40} />
    <ChartTooltip cursor content={<ChartTooltipContent />} />
    <Line dataKey="sessions" stroke="var(--color-sessions)" {...CHART_MARKS.line} />
  </LineChart>
</ChartContainer>`;

const GRADIENT_CODE = `// the gradient is an area fill under the line — it reads as volume,
// so use it for one series. Two overlapping gradients muddy each other.
<ChartContainer config={config} className="h-[240px]">
  <AreaChart data={data}>
    {chartGradients('area', ['sessions'])}
    <ChartTooltip cursor content={<ChartTooltipContent />} />
    <Area dataKey="sessions" stroke="var(--color-sessions)"
      fill="url(#area-sessions)" {...CHART_MARKS.line} />
  </AreaChart>
</ChartContainer>`;

const SPARK_CODE = `// no axes, no grid, no legend — a sparkline is a shape, not a reading surface.
// the gradient earns its place here: it gives the shape weight at small size.
<ChartContainer config={config} className="h-[48px]">
  <AreaChart data={data} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
    {chartGradients('spark', ['sessions'])}
    <Area dataKey="sessions" stroke="var(--color-sessions)"
      fill="url(#spark-sessions)" {...CHART_MARKS.spark} />
  </AreaChart>
</ChartContainer>`;

const BAR_CODE = `// 4px rounded data-end anchored to the baseline, capped width so
// a four-point series doesn't render as slabs
<Bar dataKey="sessions" fill="var(--color-sessions)" {...CHART_MARKS.bar} />`;

const MULTI_CODE = `// a legend is always present from two series up
<ChartTooltip cursor content={<ChartTooltipContent />} />
<ChartLegend content={<ChartLegendContent />} />
<Line dataKey="sessions" stroke="var(--color-sessions)" {...CHART_MARKS.line} />
<Line dataKey="conversions" stroke="var(--color-conversions)" {...CHART_MARKS.line} />`;

const DASHED_CODE = `// dashed = not actual: forecast, target, or a comparison period
<Line dataKey="sessions" stroke="var(--color-sessions)" {...CHART_MARKS.line} />
<Line dataKey="forecast" stroke="var(--color-forecast)"
  {...CHART_MARKS.line} {...CHART_MARKS.dashed} />

// a threshold reads better as a reference line than as a series
<ReferenceLine y={500} strokeDasharray="4 4" label="Target" />`;

const STACK_CODE = `// stacked bars answer "what makes up the total", not "how do these compare"
<Bar dataKey="sessions" stackId="a" fill="var(--color-sessions)" />
<Bar dataKey="conversions" stackId="a" fill="var(--color-conversions)"
  radius={[4, 4, 0, 0]} />`;

// Each slot is a token (chart-series-1…6) that switches with the theme on its own,
// so CHART_SERIES.light and .dark hold the same CSS variables.
const PALETTE_CODE = `CHART_SERIES.light // ${CHART_SERIES.light.map((_, i) => `chart-series-${i + 1}`).join(', ')}
CHART_SERIES.light[0] // ${CHART_SERIES.light[0]}`;

type LineTab = 'plain' | 'gradient';

const ChartsPage: React.FC = () => {
  const [tab, setTab] = useState<LineTab>('plain');

  return (
    <div className="w-full space-y-xl">
      <ComponentPageHeader
        name="Chart"
        description="Line and bar charts on a colour-validated series palette, with a shared hover panel and legend."
      />

      <ShowcaseSection title="Live preview" tone="plain">
        <div className="space-y-sm">
          <PreviewSurface fill>
            <ChartContainer
              config={ONE}
              className="h-[240px]"
              data={DATA}
              labelKey="week"
              title="Sessions by week"
            >
              <LineChart data={DATA}>
                {AXES}
                <ChartTooltip cursor content={<ChartTooltipContent />} />
                <Line dataKey="sessions" stroke="var(--color-sessions)" {...CHART_MARKS.line} />
              </LineChart>
            </ChartContainer>
          </PreviewSurface>
          <CodeBlock code={LINE_CODE} />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Variants" tone="plain">
        <div className="space-y-xxxl">
          <div className="space-y-sm">
            <div className="flex items-center justify-between gap-md-2">
              <h3 className="text-body-sm font-medium text-text-primary">
                Line — plain or gradient
              </h3>
              <ExampleTabs
                aria-label="Line style"
                options={[
                  { value: 'plain', label: 'Plain' },
                  { value: 'gradient', label: 'Gradient' },
                ]}
                value={tab}
                onChange={setTab}
              />
            </div>
            <PreviewSurface fill>
              {tab === 'plain' ? (
                <ChartContainer config={ONE} className="h-[240px]" data={DATA} labelKey="week" title="Sessions by week">
                  <LineChart data={DATA}>
                    {AXES}
                    <ChartTooltip cursor content={<ChartTooltipContent />} />
                    <Line dataKey="sessions" stroke="var(--color-sessions)" {...CHART_MARKS.line} />
                  </LineChart>
                </ChartContainer>
              ) : (
                <ChartContainer config={ONE} className="h-[240px]" data={DATA} labelKey="week" title="Sessions by week">
                  <AreaChart data={DATA}>
                    {chartGradients('area', ['sessions'])}
                    {AXES}
                    <ChartTooltip cursor content={<ChartTooltipContent />} />
                    <Area
                      dataKey="sessions"
                      stroke="var(--color-sessions)"
                      fill="url(#area-sessions)"
                      {...CHART_MARKS.line}
                    />
                  </AreaChart>
                </ChartContainer>
              )}
            </PreviewSurface>
            <CodeBlock code={tab === 'plain' ? LINE_CODE : GRADIENT_CODE} />
          </div>

          <VariantExample name="Sparkline — gradient at small size" code={SPARK_CODE} fill>
            <div className="flex flex-wrap items-center gap-xl w-full">
              {(['Sessions', 'Conversions'] as const).map((label, i) => (
                <div key={label} className="flex-1 min-w-[180px]">
                  <div className="text-body-xs text-text-caption">
                    {label}
                  </div>
                  <div className="text-heading-md font-medium text-text-primary tabular-nums">
                    {i === 0 ? '3,190' : '1,500'}
                  </div>
                  <ChartContainer config={ONE} className="h-[48px]">
                    <AreaChart data={SPARK} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
                      {chartGradients(`spark${i}`, ['sessions'])}
                      <Area
                        dataKey="sessions"
                        stroke="var(--color-sessions)"
                        fill={`url(#spark${i}-sessions)`}
                        {...CHART_MARKS.spark}
                      />
                    </AreaChart>
                  </ChartContainer>
                </div>
              ))}
            </div>
          </VariantExample>

          <VariantExample name="Bar — rounded data-ends" code={BAR_CODE} fill>
            <ChartContainer config={ONE} className="h-[240px]" data={DATA} labelKey="week" title="Sessions by week">
              <BarChart data={DATA}>
                {AXES}
                <ChartTooltip cursor={{ fill: 'currentColor', fillOpacity: 0.04 }} content={<ChartTooltipContent />} />
                <Bar dataKey="sessions" fill="var(--color-sessions)" {...CHART_MARKS.bar} />
              </BarChart>
            </ChartContainer>
          </VariantExample>

          <VariantExample name="Multiple series with a legend" code={MULTI_CODE} fill>
            <ChartContainer config={TWO} className="h-[260px]" data={DATA} labelKey="week" title="Sessions and conversions by week">
              <LineChart data={DATA}>
                {AXES}
                <ChartTooltip cursor content={<ChartTooltipContent />} />
                <ChartLegend content={<ChartLegendContent />} />
                <Line dataKey="sessions" stroke="var(--color-sessions)" {...CHART_MARKS.line} />
                <Line dataKey="conversions" stroke="var(--color-conversions)" {...CHART_MARKS.line} />
              </LineChart>
            </ChartContainer>
          </VariantExample>

          <VariantExample name="Grouped bars" code={MULTI_CODE} fill>
            <ChartContainer config={TWO} className="h-[260px]" data={DATA} labelKey="week" title="Sessions and conversions by week">
              <BarChart data={DATA}>
                {AXES}
                <ChartTooltip cursor={{ fill: 'currentColor', fillOpacity: 0.04 }} content={<ChartTooltipContent />} />
                <ChartLegend content={<ChartLegendContent />} />
                <Bar dataKey="sessions" fill="var(--color-sessions)" {...CHART_MARKS.bar} />
                <Bar dataKey="conversions" fill="var(--color-conversions)" {...CHART_MARKS.bar} />
              </BarChart>
            </ChartContainer>
          </VariantExample>

          <VariantExample name="Stacked bars" code={STACK_CODE} fill>
            <ChartContainer config={TWO} className="h-[260px]" data={DATA} labelKey="week" title="Sessions and conversions by week">
              <BarChart data={DATA}>
                {AXES}
                <ChartTooltip cursor={{ fill: 'currentColor', fillOpacity: 0.04 }} content={<ChartTooltipContent />} />
                <ChartLegend content={<ChartLegendContent />} />
                <Bar dataKey="sessions" stackId="a" fill="var(--color-sessions)" maxBarSize={40} />
                <Bar
                  dataKey="conversions"
                  stackId="a"
                  fill="var(--color-conversions)"
                  {...CHART_MARKS.bar}
                />
              </BarChart>
            </ChartContainer>
          </VariantExample>

          <VariantExample name="Dashed series and a reference line" code={DASHED_CODE} fill>
            <ChartContainer config={WITH_FORECAST} className="h-[260px]" data={DATA} labelKey="week" title="Sessions against forecast">
              <LineChart data={DATA}>
                {AXES}
                <ChartTooltip cursor content={<ChartTooltipContent />} />
                <ChartLegend content={<ChartLegendContent />} />
                <ReferenceLine
                  y={500}
                  stroke="currentColor"
                  strokeOpacity={0.35}
                  strokeDasharray="4 4"
                />
                <Line dataKey="sessions" stroke="var(--color-sessions)" {...CHART_MARKS.line} />
                <Line
                  dataKey="forecast"
                  stroke="var(--color-forecast)"
                  {...CHART_MARKS.line}
                  {...CHART_MARKS.dashed}
                />
              </LineChart>
            </ChartContainer>
          </VariantExample>

          <VariantExample name="The series palette" code={PALETTE_CODE} fill>
            <div className="flex flex-wrap gap-md-2 w-full">
              {CHART_SERIES.light.map((color, i) => (
                <div key={color} className="flex items-center gap-1.5">
                  <span
                    className="h-4 w-4 rounded-[3px]"
                    style={{ backgroundColor: color }}
                    aria-hidden="true"
                  />
                  <span className="text-body-xs font-mono text-text-subtitle">
                    {i + 1}. chart-series-{i + 1}
                  </span>
                </div>
              ))}
            </div>
          </VariantExample>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Code snippet">
        <CodeBlock code={LINE_CODE} />
      </ShowcaseSection>

      <ShowcaseSection title="When to use it" tone="muted">
        <div className="space-y-md-2 text-body-sm text-text-subtitle leading-relaxed">
          <p>
            <span className="font-medium text-text-primary">
              Line for trend, bar for comparison.
            </span>{' '}
            A line says &quot;how did this move&quot;; a bar says &quot;how do these stack up against each other&quot;.
            If the x-axis isn&apos;t time, it&apos;s almost always a bar.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Gradient fills read as volume, so use one series.
            </span>{' '}
            Two overlapping gradients muddy each other and the overlap reads as a third colour. The
            gradient earns its place on a <strong>sparkline</strong>, where the shape has to carry
            at 48px and a hairline alone is too thin to register.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Curved, but only monotone.
            </span>{' '}
            Lines default to <InlineCode>type=&quot;monotone&quot;</InlineCode> — a curve reads as a
            continuous trend, which is what a time series is. The specific curve matters:
            monotone never overshoots the local data range, so it can&apos;t draw a peak between two
            points that the data never reached. <InlineCode>natural</InlineCode> and{' '}
            <InlineCode>basis</InlineCode> both do exactly that, and will invent values you never
            measured — don&apos;t use them. Switch to <InlineCode>type=&quot;linear&quot;</InlineCode> when the
            points are sparse or irregular and the straight segment is the honest reading.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Dashed means &quot;not actual&quot;.
            </span>{' '}
            Forecast, target, or a comparison period — never just a second real series. A fixed
            threshold is a <InlineCode>ReferenceLine</InlineCode>, not a series; it isn&apos;t data and
            shouldn&apos;t take a palette slot or a legend entry.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Never two y-axes.
            </span>{' '}
            Two measures on different scales invites a false correlation — the crossover point is
            an artefact of the scales you chose. Use two charts, small multiples, or index both to
            a common base.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Six series, assigned in order.
            </span>{' '}
            Slots are fixed and never cycled, and colour follows the entity — filtering a series
            out must not repaint the survivors. Past six, fold the tail into &quot;Other&quot; or use small
            multiples rather than inventing a seventh hue. Status colours are reserved for state
            and never become &quot;series 4&quot;.
          </p>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Accessibility" tone="muted">
        <ul className="list-disc pl-md-2 space-y-md text-body-sm text-text-subtitle leading-relaxed">
          <li>
            The palette was run through a categorical validator rather than chosen by eye — every
            slot passes the lightness band, chroma floor, colourblind separation, normal-vision
            floor, and contrast against its surface, in both modes.
          </li>
          <li>
            Dark mode is a <strong>selected</strong> set of steps, not a lightened flip. Dark&apos;s
            lightness band (L 0.48–0.67) is narrower and lower than light&apos;s, so simply brightening
            the light values fails it.
          </li>
          <li>
            A legend is always present from two series up, and the tooltip pairs every value with a
            swatch <em>and</em> a name — identity is never carried by colour alone.
          </li>
          <li>
            Labels, values and legend text stay on the text tokens, never the series colour, so
            they keep their contrast against the surface.
          </li>
          <li>
            Grid lines and axes are recessive by design — they&apos;re reference, not data.
          </li>
          <li>
            Recharts renders an SVG with no accessible summary, so the SVG is marked{' '}
            <InlineCode>aria-hidden</InlineCode> and <InlineCode>ChartContainer</InlineCode>{' '}
            renders the same numbers as a visually-hidden table whenever it&apos;s given{' '}
            <InlineCode>data</InlineCode> and <InlineCode>labelKey</InlineCode>. A screen reader
            reads real rows and columns rather than nothing.
          </li>
          <li>
            The table is worth exposing visibly too — exact values are the thing a chart is worst
            at. The live preview toggles between the two views.
          </li>
        </ul>
      </ShowcaseSection>
    </div>
  );
};

export default ChartsPage;
