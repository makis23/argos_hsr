// apps/client/src/modules/dev-tools/ui/pages/StatTilePage.tsx
import React from 'react';
import { DollarSign, MousePointerClick, ShoppingCart, TrendingUp } from 'lucide-react';
import { StatTile } from '@/components/ui';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import InlineCode from '../InlineCode';

const PREVIEW_CODE = `<StatTile
  label="Revenue"
  value="$248,310"
  change={12.4}
  changeLabel="vs. previous 30 days"
/>`;

const POLARITY_CODE = `// a rise in revenue is good news
<StatTile label="Revenue" value="$248,310" change={12.4} polarity="up-good" />

// a rise in cost of sale is not
<StatTile label="Cost of sale" value="14.2%" change={3.1} polarity="up-bad" />

// a rise in impressions is neither
<StatTile label="Impressions" value="1.2M" change={8.0} polarity="neutral" />`;

const ROW_CODE = `<div className="grid gap-md-2 sm:grid-cols-2 lg:grid-cols-4">
  {metrics.map((m) => <StatTile key={m.label} {...m} />)}
</div>`;

const TREND = [
  { label: 'Mar', value: 182400 },
  { label: 'Apr', value: 191200 },
  { label: 'May', value: 176800 },
  { label: 'Jun', value: 205600 },
  { label: 'Jul', value: 214300 },
  { label: 'Aug', value: 221000 },
  { label: 'Sep', value: 248310 },
];

const SPEND_TREND = [
  { label: 'Mar', value: 38200 },
  { label: 'Apr', value: 37400 },
  { label: 'May', value: 39100 },
  { label: 'Jun', value: 36800 },
  { label: 'Jul', value: 36100 },
  { label: 'Aug', value: 36700 },
  { label: 'Sep', value: 35204 },
];

const TREND_CODE = `// the shape says whether it arrived steadily or in one jump —
// which the percentage on its own can't. Hover for the value.
<StatTile
  label="Revenue"
  value="$248,310"
  change={12.4}
  changeLabel="vs. previous 30 days"
  trend={monthlyRevenue}                      // [{ label: 'Mar', value: 182400 }, …]
  formatTrend={(v) => \`$\${v.toLocaleString()}\`}
/>`;

const LOADING_CODE = `<StatTile label="Revenue" value="—" loading />`;

const HINT_CODE = `<StatTile
  label="Cost of sale"
  value="14.2%"
  hint="Ad spend divided by attributed revenue, over the selected range."
/>`;

const StatTilePage: React.FC = () => (
  <div className="w-full space-y-xl">
    <ComponentPageHeader
      name="Stat Tile"
      description="One headline number, what it's called, and how it moved — the right form when a chart of it would be a chart of one point."
    />

    <ShowcaseSection title="Live preview" tone="plain">
      <div className="space-y-sm">
        <PreviewSurface>
          <div className="w-full max-w-[240px]">
            <StatTile
              label="Revenue"
              value="$248,310"
              change={12.4}
              changeLabel="vs. previous 30 days"
            />
          </div>
        </PreviewSurface>
        <CodeBlock code={PREVIEW_CODE} />
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Variants" tone="plain">
      <div className="space-y-xxxl">
        <VariantExample name="Direction is a decision, not a sign" code={POLARITY_CODE} fill>
          <div className="grid w-full gap-md-2 sm:grid-cols-3">
            <StatTile label="Revenue" value="$248,310" change={12.4} polarity="up-good" changeLabel="vs. prev. 30d" />
            <StatTile label="Cost of sale" value="14.2%" change={3.1} polarity="up-bad" changeLabel="vs. prev. 30d" />
            <StatTile label="Impressions" value="1.2M" change={8.0} polarity="neutral" changeLabel="vs. prev. 30d" />
          </div>
        </VariantExample>

        <VariantExample name="A row of them" code={ROW_CODE} fill>
          <div className="grid w-full gap-md-2 sm:grid-cols-2 lg:grid-cols-4">
            <StatTile
              label="Spend"
              value="$35,204"
              change={-4.2}
              polarity="up-bad"
              changeLabel="vs. prev. 30d"
              icon={<DollarSign className="h-3.5 w-3.5" strokeWidth={1.3} />}
            />
            <StatTile
              label="Clicks"
              value="84,912"
              change={6.8}
              changeLabel="vs. prev. 30d"
              icon={<MousePointerClick className="h-3.5 w-3.5" strokeWidth={1.3} />}
            />
            <StatTile
              label="Conversions"
              value="1,940"
              change={0}
              changeLabel="vs. prev. 30d"
              icon={<ShoppingCart className="h-3.5 w-3.5" strokeWidth={1.3} />}
            />
            <StatTile
              label="ROAS"
              value="7.05x"
              change={11.3}
              changeLabel="vs. prev. 30d"
              icon={<TrendingUp className="h-3.5 w-3.5" strokeWidth={1.3} />}
            />
          </div>
        </VariantExample>

        <VariantExample name="With a sparkline" code={TREND_CODE} fill>
          <div className="grid w-full gap-md-2 sm:grid-cols-2 lg:grid-cols-3">
            <StatTile
              label="Revenue"
              value="$248,310"
              change={12.4}
              changeLabel="vs. prev. 30d"
              trend={TREND}
              formatTrend={(v) => `$${v.toLocaleString()}`}
            />
            <StatTile
              label="Spend"
              value="$35,204"
              change={-4.2}
              polarity="up-bad"
              changeLabel="vs. prev. 30d"
              icon={<DollarSign className="h-3.5 w-3.5" strokeWidth={1.3} />}
              trend={SPEND_TREND}
              formatTrend={(v) => `$${v.toLocaleString()}`}
            />
            <StatTile
              label="Conversions"
              value="1,940"
              trend={TREND.map((t, i) => ({ label: t.label, value: 1400 + i * 90 }))}
            />
          </div>
        </VariantExample>

        <VariantExample name="With a definition" code={HINT_CODE} fill>
          <div className="w-full max-w-[240px]">
            <StatTile
              label="Cost of sale"
              value="14.2%"
              hint="Ad spend divided by attributed revenue, over the selected range."
              change={3.1}
              polarity="up-bad"
              changeLabel="vs. prev. 30d"
            />
          </div>
        </VariantExample>

        <VariantExample name="No comparison, and loading" code={LOADING_CODE} fill>
          <div className="grid w-full gap-md-2 sm:grid-cols-2 lg:grid-cols-3">
            <StatTile label="Active clients" value="42" />
            <StatTile label="Revenue" value="—" loading change={12.4} />
            <StatTile label="Feed errors" value="0" change={-100} polarity="up-bad" changeLabel="vs. prev. 30d" />
          </div>
        </VariantExample>
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Code snippet">
      <CodeBlock code={PREVIEW_CODE} />
    </ShowcaseSection>

    <ShowcaseSection title="When to use it" tone="muted">
      <div className="space-y-md-2 text-body-sm leading-relaxed text-text-subtitle">
        <p>
          <span className="font-medium text-text-primary">
            Sometimes the answer is not a chart.
          </span>{' '}
          If the question is &quot;what is revenue this month&quot;, the answer is a number. Plotting it
          gives a line with one point on it and makes the reader work to extract the figure that
          could simply have been written down.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            <InlineCode>polarity</InlineCode> is required thinking, not a default you can ignore.
          </span>{' '}
          Spend rising is not the same event as revenue rising, and a tile that paints both green
          because the number went up is actively misleading. Set{' '}
          <InlineCode>up-bad</InlineCode> for cost, cost-of-sale and error counts; set{' '}
          <InlineCode>neutral</InlineCode> for volume measures like impressions, where up is just
          bigger.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            A change needs something to change against.
          </span>{' '}
          &quot;+12.4%&quot; on its own is unreadable — against last month, last year, target? Always pass{' '}
          <InlineCode>changeLabel</InlineCode>. If there&apos;s no honest comparison period, leave{' '}
          <InlineCode>change</InlineCode> off entirely rather than inventing one.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            Format the value before you pass it.
          </span>{' '}
          The tile deliberately does no formatting: currency, precision and locale are decisions
          that belong to whoever knows what the number is. It only guarantees the figure won&apos;t
          shift width as it updates.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            A sparkline answers a different question from the percentage.
          </span>{' '}
          &quot;+12.4%&quot; tells you where it ended up; the shape tells you how it got there — steadily, or
          in one jump last week, or up and then back down. Add one when that difference would change
          what someone does. It needs at least six or seven points to say anything; three points
          drawn small is just a squiggle.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            The hover readout is pinned, not floating.
          </span>{' '}
          A normal tooltip at this size covers the very shape it&apos;s describing. The value appears in
          the top-right corner instead and the active dot marks which point it belongs to, so you
          can scrub the whole series without losing sight of it. It&apos;s absolutely positioned, so the
          tile never changes height as the pointer moves. The readout is 10px — it&apos;s for scrubbing,
          not for reading at rest, and the tile&apos;s own value has to stay the loudest thing on it.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            The sparkline is the tile&apos;s floor.
          </span>{' '}
          It&apos;s pinned to the bottom, so a tile without a change row still lands its sparkline on the
          same line as the ones beside it. A row of tiles reads as a row; a sparkline floating
          halfway up one of them breaks that immediately.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            The line stays brand blue whichever way the number went.
          </span>{' '}
          Red and green are already doing a job here — they&apos;re carrying the polarity of the change.
          Colouring the line by direction as well would mean the same signal twice, and would make a
          spend sparkline look like an error. The shape carries the trend; the delta carries the
          judgement.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            Four across, at most.
          </span>{' '}
          A row of tiles works because the eye can take it in at once. Past four it becomes a
          table with extra borders, and a table is the better form at that point.
        </p>
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Accessibility" tone="muted">
      <ul className="list-disc space-y-md pl-md-2 text-body-sm leading-relaxed text-text-subtitle">
        <li>
          The direction arrow and the <InlineCode>+</InlineCode>/<InlineCode>−</InlineCode> sign
          both state which way it moved, so red and green are never the only carriers of meaning.
        </li>
        <li>
          Zero change gets a dash and neutral ink rather than an arrow pointing nowhere — &quot;flat&quot; is
          its own state.
        </li>
        <li>
          The label reads before the value in the DOM, so a screen reader hears &quot;Revenue, $248,310&quot;
          rather than a bare number.
        </li>
        <li>
          The definition sits behind a real focusable button, not a hover-only glyph, so the
          explanation is reachable by keyboard and on touch.
        </li>
        <li>
          The value uses <InlineCode>tabular-nums</InlineCode>, which keeps a live figure from
          shuffling its own width — cosmetic for most, but it stops the layout twitching for anyone
          using magnification.
        </li>
      </ul>
    </ShowcaseSection>
  </div>
);

export default StatTilePage;
