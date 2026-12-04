// apps/client/src/modules/dev-tools/ui/pages/SpacingPage.tsx
import React, { useState } from 'react';
import { Pencil, Search, Trash2 } from 'lucide-react';
import { Badge, Button, Dropdown, IconButton, Input, SearchInput } from '@/components/ui';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import CodeBlock from '../CodeBlock';
import ComparisonTable from '../ComparisonTable';
import ExampleTabs from '../ExampleTabs';
import InlineCode from '../InlineCode';

/**
 * Pixel values match the spacing scale in tailwind.config.cjs. Usage counts are
 * approximate: grepped once across apps/client/src (excluding matches where the
 * token is a prefix of a longer one, p-md vs p-md-2) and not kept in sync.
 */
const SCALE = [
  { token: 'xxs', px: 4, uses: 2 },
  { token: 'xs', px: 6, uses: 222 },
  { token: 'sm', px: 8, uses: 278 },
  { token: 'md', px: 10, uses: 506 },
  { token: 'md-2', px: 12, uses: 639 },
  { token: 'lg', px: 14, uses: 16 },
  { token: 'lg-2', px: 16, uses: 28 },
  { token: 'lg-3', px: 18, uses: 0 },
  { token: 'xl', px: 20, uses: 31 },
  { token: 'xxl', px: 22, uses: 0 },
  { token: 'xxxl', px: 24, uses: 22 },
  { token: 'xxxxl', px: 28, uses: 2 },
  { token: 'xxxxxl', px: 32, uses: 4 },
];

const tokenFor = (px: number) => SCALE.find((s) => s.px === px)?.token ?? `[${px}px]`;

/** Approximate, from the same one-off grep. */
const BY_AREA = [
  { area: 'modules/dev-tools/ui', named: 197, numeric: 23 },
  { area: 'modules/admin', named: 100, numeric: 43 },
  { area: 'components', named: 82, numeric: 200 },
  { area: 'modules/sem', named: 402, numeric: 819 },
  { area: 'modules/time', named: 0, numeric: 571 },
];

interface LabProps {
  /** What this specimen is demonstrating. */
  name: string;
  /** The property being driven, for the generated snippet. */
  prop: 'gap' | 'padding';
  /** Steps offered for this specimen — a relevant slice, not all thirteen. */
  steps: number[];
  /** The value this specimen should use. */
  ideal: number;
  /** What goes wrong below and above the ideal. */
  tooTight: string;
  tooLoose: string;
  /** Why the ideal is the ideal. */
  right: string;
  /** Renders the real thing at the chosen value. */
  children: (px: number) => React.ReactNode;
  /** Template for the generated snippet; {t} is replaced with the token. */
  snippet: (token: string) => string;
}

/**
 * One specimen: a real piece of UI, a picker driving its spacing, and a verdict
 * on the chosen value.
 *
 * The chosen value is applied as an inline style rather than a class. Tailwind's
 * JIT scans source text, so a class assembled at runtime (`gap-${token}`) never
 * generates any CSS — this is the one place in the showcase where an inline
 * style is the correct answer rather than a shortcut.
 */
const SpacingLab: React.FC<LabProps> = ({
  name,
  prop,
  steps,
  ideal,
  tooTight,
  tooLoose,
  right,
  children,
  snippet,
}) => {
  const [px, setPx] = useState(ideal);
  const verdict =
    px === ideal
      ? { tone: 'success' as const, label: 'Recommended', text: right }
      : px < ideal
        ? { tone: 'warning' as const, label: 'Too tight', text: tooTight }
        : { tone: 'warning' as const, label: 'Too loose', text: tooLoose };

  return (
    <div className="space-y-sm">
      <div className="flex flex-wrap items-center justify-between gap-md-2">
        <h3 className="text-body-sm font-medium text-text-primary">
          {name}
        </h3>
        {/* ExampleTabs, not a hand-rolled ButtonGroup — it is the showcase's one
            selector, so every page marks its active option the same way. */}
        <ExampleTabs
          aria-label={`${prop} for ${name}`}
          options={steps.map((v) => ({ value: String(v), label: String(v) }))}
          value={String(px)}
          onChange={(v) => setPx(Number(v))}
        />
      </div>

      <PreviewSurface fill>{children(px)}</PreviewSurface>

      <div className="flex items-start gap-md-2 rounded-lg bg-container-grey px-md-2 py-md">
        <Badge variant={verdict.tone} appearance="soft" icon={null}>
          {verdict.label}
        </Badge>
        <p className="text-body-xs leading-normal text-text-subtitle">
          <span className="font-medium text-text-primary">
            {px}px · {tokenFor(px)}
          </span>{' '}
          — {verdict.text}
        </p>
      </div>

      <CodeBlock code={snippet(tokenFor(px))} />
    </div>
  );
};

const Row: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="rounded-lg border border-border bg-container-white px-md-2 py-md">
    {children}
  </div>
);

const SpacingPage: React.FC = () => (
  <div className="w-full space-y-xl">
    <ComponentPageHeader
      name="Spacing"
      description="Pick a value and watch what it does to a real piece of UI — spacing is only ever right or wrong relative to what it's separating."
    />

    <ShowcaseSection title="Live preview" tone="plain">
      <SpacingLab
        name="A title, its description, and a caption"
        prop="gap"
        steps={[2, 4, 8, 12, 20]}
        ideal={4}
        right="The three lines read as one block. A caption belongs to the thing above it, and 4px is what says so."
        tooTight="The lines collide — the descenders of one row touch the caps of the next."
        tooLoose="The caption has floated free; it now reads as a separate note rather than part of this block."
        snippet={(t) => `<div className="flex flex-col gap-${t}">
  <span className="text-body-sm font-medium">Cost of sale</span>
  <span className="text-body-sm text-text-subtitle">Ad spend ÷ attributed revenue.</span>
  <span className="text-body-xs text-text-caption">Updated 4 minutes ago</span>
</div>`}
      >
        {(px) => (
          <div className="flex w-full max-w-[420px] flex-col" style={{ gap: px }}>
            <span className="text-body-sm font-medium text-text-primary">
              Cost of sale
            </span>
            <span className="text-body-sm text-text-subtitle">
              Ad spend divided by attributed revenue, over the selected range.
            </span>
            <span className="text-body-xs text-text-caption">
              Updated 4 minutes ago
            </span>
          </div>
        )}
      </SpacingLab>
    </ShowcaseSection>

    <ShowcaseSection title="Variants" tone="plain">
      <div className="space-y-xxxl">
        <SpacingLab
          name="Fields in a form"
          prop="gap"
          steps={[4, 8, 12, 20, 32]}
          ideal={12}
          right="Each label stays visibly attached to its own field, and the fields still read as one form."
          tooTight="A label is now as close to the field above it as to its own — you have to think about which it belongs to."
          tooLoose="The fields have stopped being a group; this reads as three unrelated questions."
          snippet={(t) => `<form className="flex flex-col gap-${t}">
  <FormField label="Client name">…</FormField>
  <FormField label="Channel">…</FormField>
</form>`}
        >
          {(px) => (
            <div className="flex w-full max-w-[320px] flex-col" style={{ gap: px }}>
              {['Client name', 'Account ID'].map((label) => (
                <div key={label} className="flex flex-col gap-xxs">
                  <span className="text-body-xs text-text-subtitle">
                    {label}
                  </span>
                  <Input placeholder={label} aria-label={label} />
                </div>
              ))}
            </div>
          )}
        </SpacingLab>

        <SpacingLab
          name="Controls in a toolbar"
          prop="gap"
          steps={[2, 8, 12, 24, 32]}
          ideal={12}
          right="Each control is individually reachable, and the row still reads as one toolbar."
          tooTight="The controls have fused into one bar — on touch you can't tell where one target ends."
          tooLoose="The row has come apart; these no longer look like they act on the same thing."
          snippet={(t) => `<div className="flex flex-wrap items-center gap-${t}">
  <SearchInput placeholder="Search campaigns…" />
  <Dropdown options={CHANNELS} />
  <Button variant="soft" size="lg">Apply</Button>
</div>`}
        >
          {(px) => (
            <div className="flex w-full flex-wrap items-center" style={{ gap: px }}>
              <div className="w-[200px]">
                <SearchInput placeholder="Search campaigns…" aria-label="Search campaigns" />
              </div>
              <div className="w-[160px]">
                <Dropdown
                  aria-label="Channel"
                  options={[
                    { value: 'all', label: 'All channels' },
                    { value: 'pmax', label: 'Performance Max' },
                  ]}
                  value="all"
                  onChange={() => {}}
                />
              </div>
              <Button variant="soft" size="lg">
                Apply
              </Button>
            </div>
          )}
        </SpacingLab>

        <SpacingLab
          name="Icon buttons side by side"
          prop="gap"
          steps={[0, 2, 4, 8, 16]}
          ideal={4}
          right="The 32px targets stay separable without the row sprawling. Below this they merge on touch."
          tooTight="Two 32px targets with no space between them behave as one control under a fingertip."
          tooLoose="These have stopped reading as a set of actions on the same row."
          snippet={(t) => `<div className="flex items-center gap-${t}">
  <IconButton label="Edit client" icon={<Pencil className="w-4 h-4" strokeWidth={1.3} />} />
  <IconButton label="Delete client" icon={<Trash2 className="w-4 h-4" strokeWidth={1.3} />} />
</div>`}
        >
          {(px) => (
            <div className="flex w-full items-center" style={{ gap: px }}>
              <IconButton label="Edit client" icon={<Pencil className="h-4 w-4" strokeWidth={1.3} />} />
              <IconButton label="Search" icon={<Search className="h-4 w-4" strokeWidth={1.3} />} />
              <IconButton label="Delete client" icon={<Trash2 className="h-4 w-4" strokeWidth={1.3} />} />
            </div>
          )}
        </SpacingLab>

        <SpacingLab
          name="Padding inside a card"
          prop="padding"
          steps={[4, 8, 12, 16, 32]}
          ideal={16}
          right="The content has room to breathe without the card turning into mostly air."
          tooTight="The text is crowding the border — the card reads as clipped rather than contained."
          tooLoose="The padding is now louder than the content; a row of these wastes most of the screen."
          snippet={(t) => `<Card className="p-${t}">
  <CardTitle>MonkeySports</CardTitle>
  <CardContent>128 products · 3 feed errors</CardContent>
</Card>`}
        >
          {(px) => (
            <div
              className="w-full max-w-[280px] rounded-[10px] border border-border bg-container-white"
              style={{ padding: px }}
            >
              <div className="flex flex-col gap-xxs">
                <span className="text-body-sm font-medium text-text-primary">
                  MonkeySports
                </span>
                <span className="text-body-sm text-text-subtitle">
                  128 products, 3 with feed errors.
                </span>
              </div>
            </div>
          )}
        </SpacingLab>

        <SpacingLab
          name="Rows in a list"
          prop="gap"
          steps={[0, 4, 8, 16, 24]}
          ideal={8}
          right="Each row is its own object, and the list still scans top to bottom as one thing."
          tooTight="The rows have merged into a single block; you lose the boundary between records."
          tooLoose="This has become a stack of cards — fine if that's what you meant, wrong for a list."
          snippet={(t) => `<ul className="flex flex-col gap-${t}">
  {clients.map((c) => <li key={c.id}>…</li>)}
</ul>`}
        >
          {(px) => (
            <div className="flex w-full max-w-[420px] flex-col" style={{ gap: px }}>
              {[
                ['MonkeySports', '128 products'],
                ['Mini Sticks', '64 products'],
                ['Prime Time', '312 products'],
              ].map(([n, m]) => (
                <Row key={n}>
                  <div className="flex items-center justify-between gap-md-2">
                    <span className="text-body-sm text-text-primary">
                      {n}
                    </span>
                    <span className="text-body-xs text-text-caption">
                      {m}
                    </span>
                  </div>
                </Row>
              ))}
            </div>
          )}
        </SpacingLab>

        <SpacingLab
          name="Between unrelated sections"
          prop="gap"
          steps={[8, 16, 20, 24, 48]}
          ideal={20}
          right="A clear break between subjects without needing a rule or a heading to carry it."
          tooTight="These read as one section with an odd internal jump, not two subjects."
          tooLoose="The gap is doing more than separating — it reads as missing content."
          snippet={(t) => `<div className="flex flex-col gap-${t}">
  <section>…</section>
  <section>…</section>
</div>`}
        >
          {(px) => (
            <div className="flex w-full max-w-[420px] flex-col" style={{ gap: px }}>
              {[
                ['Performance', 'Spend, clicks and conversions for the period.'],
                ['Feed health', 'Products rejected or flagged by Merchant Center.'],
              ].map(([h, b]) => (
                <div key={h} className="flex flex-col gap-xxs">
                  <span className="text-body-md font-medium text-text-primary">
                    {h}
                  </span>
                  <span className="text-body-sm text-text-subtitle">
                    {b}
                  </span>
                </div>
              ))}
            </div>
          )}
        </SpacingLab>
      </div>
    </ShowcaseSection>

    <ShowcaseSection
      title="The scale, and what the app actually uses"
      guidance="Usage counts are approximate, from a one-off count across apps/client/src."
      tone="plain"
    >
      <div className="space-y-lg-2">
        <div className="flex w-full flex-col gap-sm">
          {SCALE.map((s) => (
            <div key={s.token} className="flex items-center gap-md-2">
              <code className="w-[72px] shrink-0 font-mono text-body-xs text-text-primary">
                {s.token}
              </code>
              <span className="w-[42px] shrink-0 text-right font-mono text-body-xs tabular-nums text-text-caption">
                {s.px}px
              </span>
              {/* Inline width: an interpolated w-[Npx] class would never compile. */}
              <span
                aria-hidden="true"
                className={
                  s.uses === 0
                    ? 'block h-4 rounded-sm bg-border'
                    : 'block h-4 rounded-sm bg-brand-primary'
                }
                style={{ width: s.px }}
              />
              <span className="ml-auto shrink-0 text-body-xs tabular-nums text-text-caption">
                {s.uses === 0 ? (
                  <Badge variant="warning" appearance="soft" icon={null}>
                    unused
                  </Badge>
                ) : (
                  `~${s.uses} uses`
                )}
              </span>
            </div>
          ))}
        </div>

        <div className="flex w-full flex-col gap-md-2 border-t border-divider pt-lg-2">
          {BY_AREA.map((a) => {
            const total = a.named + a.numeric;
            const pct = Math.round((a.named / total) * 100);
            return (
              <div key={a.area} className="flex items-center gap-md-2">
                <code className="w-[180px] shrink-0 font-mono text-body-xs text-text-primary">
                  {a.area}
                </code>
                <span className="flex h-4 flex-1 overflow-hidden rounded-sm bg-container-grey">
                  <span
                    className="h-full bg-brand-primary"
                    style={{ width: `${pct}%` }}
                    aria-hidden="true"
                  />
                </span>
                <span className="w-[150px] shrink-0 text-right text-body-xs tabular-nums text-text-caption">
                  {pct}% named · {total} total
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="When to use it" tone="muted">
      <div className="space-y-md-2 text-body-sm leading-relaxed text-text-subtitle">
        <p>
          <span className="font-medium text-text-primary">
            Gap says how related two things are.
          </span>{' '}
          That&apos;s the whole rule, and every specimen above is the same rule at a different scale.
          4px means &quot;these are one thing&quot;. 12px means &quot;these are siblings&quot;. 20px and up means
          &quot;these are different subjects&quot;. Getting the <em>relationships</em> wrong is what makes a
          dense screen unreadable — far more than any individual value.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            There are two names for every value, and the wrong one is winning.
          </span>{' '}
          <InlineCode>p-2</InlineCode> and <InlineCode>p-sm</InlineCode> both mean 8px;{' '}
          <InlineCode>p-3</InlineCode> and <InlineCode>p-md-2</InlineCode> both mean 12px. Across{' '}
          <InlineCode>apps/client/src</InlineCode> the numeric scale is used roughly{' '}
          <strong>5,580</strong> times against <strong>1,750</strong> for the named one (approximate counts). Both
          compile, so nothing breaks — it just means a search for a spacing value finds a quarter
          of its uses.
        </p>
        <ComparisonTable
          leftHeader="Named token (the design system)"
          rightHeader="Numeric (stock Tailwind)"
          rows={[
            { left: 'gap-xxs — 4px', right: 'gap-1 — 4px' },
            { left: 'gap-xs — 6px', right: 'gap-1.5 — 6px' },
            { left: 'gap-sm — 8px', right: 'gap-2 — 8px' },
            { left: 'gap-md — 10px', right: 'gap-2.5 — 10px' },
            { left: 'gap-md-2 — 12px', right: 'gap-3 — 12px' },
            { left: 'gap-lg-2 — 16px', right: 'gap-4 — 16px' },
            { left: 'gap-xxxl — 24px', right: 'gap-6 — 24px' },
          ]}
        />
        <p>
          <span className="font-medium text-text-primary">
            In practice the scale is five values, not thirteen.
          </span>{' '}
          <InlineCode>xs</InlineCode>, <InlineCode>sm</InlineCode>, <InlineCode>md</InlineCode>,{' '}
          <InlineCode>md-2</InlineCode> and <InlineCode>lg-2</InlineCode> are roughly 94% of all
          named usage, and <InlineCode>lg-3</InlineCode> (18px) and <InlineCode>xxl</InlineCode>{' '}
          (22px) had no uses at all when counted. If a layout seems to need 18px, the answer is almost
          always 16 or 20.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            Padding belongs to the component, not the caller.
          </span>{' '}
          Card, Button, Input and the rest set their own — the card specimen above is a bare div
          precisely so it can be driven. Passing padding in from outside is how two cards end up
          different heights on the same row. When a layout genuinely needs it, a caller&apos;s{' '}
          <InlineCode>className</InlineCode> does win: <InlineCode>cn()</InlineCode> knows the
          spacing scale, so <InlineCode>p-0</InlineCode> replaces a component&apos;s{' '}
          <InlineCode>p-md-2</InlineCode>.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            Arbitrary values are for optical work, not for spacing.
          </span>{' '}
          There are only about 65 in the whole app, which is the right order of magnitude. A{' '}
          <InlineCode>mt-[2.5px]</InlineCode> that centres an icon on a 21px line box is doing a
          real job. <InlineCode>p-[10px]</InlineCode> appears about 12 times and is just{' '}
          <InlineCode>p-md</InlineCode> spelled out the long way.
        </p>
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Accessibility" tone="muted">
      <ul className="list-disc space-y-md pl-md-2 text-body-sm leading-relaxed text-text-subtitle">
        <li>
          Spacing is what makes grouping visible without colour. Set the form specimen above to 4px
          and the labels stop belonging to their fields — that failure is identical in greyscale,
          in high contrast, and for anyone who can&apos;t pick out a tint.
        </li>
        <li>
          Gap is not a substitute for a heading or a <InlineCode>&lt;fieldset&gt;</InlineCode>. A
          screen reader hears no whitespace — if a group is real, it needs a real label as well as
          the spacing.
        </li>
        <li>
          Tightening spacing shrinks effective hit targets. Set the icon-button specimen to 0 and
          three 32px targets behave as one under a fingertip, which is why 4px is the floor there.
        </li>
        <li>
          Spacing is set in px, like the type scale, so neither grows with the browser&apos;s default
          font size. Page zoom scales both together, so text and the space around it stay in
          proportion rather than text colliding inside fixed boxes.
        </li>
      </ul>
    </ShowcaseSection>
  </div>
);

export default SpacingPage;
