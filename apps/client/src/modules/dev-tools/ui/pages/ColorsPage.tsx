// apps/client/src/modules/dev-tools/ui/pages/ColorsPage.tsx
import React from 'react';
import tokens from '@/design-system/tokens.json';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import ComparisonTable from '../ComparisonTable';
import InlineCode from '../InlineCode';

type ColorGroup = keyof typeof tokens.colors;

interface GroupInfo {
  group: ColorGroup;
  /** The utility the group is normally used with, for the class shown under each swatch. */
  prefix: 'bg' | 'text' | 'border';
  name: string;
  code: string;
}

// Same naming rule as tailwind.config.cjs: DEFAULT is the bare group name.
const varName = (group: string, key: string) => `--ds-${group}${key === 'DEFAULT' ? '' : `-${key}`}`;
const className = (prefix: string, group: string, key: string) =>
  `${prefix}-${group}${key === 'DEFAULT' ? '' : `-${key}`}`;
const swatch = (group: string, key: string) => `rgb(var(${varName(group, key)}))`;

const GROUPS: GroupInfo[] = [
  {
    group: 'brand',
    prefix: 'bg',
    name: 'Brand — the primary blue and the three status colors',
    code: `<span className="text-brand-primary">View report</span>
<span className="bg-brand-error" />`,
  },
  {
    group: 'text',
    prefix: 'text',
    name: 'Text — every color a line of copy can be',
    code: `<h2 className="text-text-primary">Campaigns</h2>
<p className="text-text-subtitle">Google and Microsoft Ads by label</p>
<span className="text-text-caption">Updated 4 minutes ago</span>`,
  },
  {
    group: 'ui',
    prefix: 'bg',
    name: 'UI — page, sidebar and hover surfaces',
    code: `<div className="bg-ui-background">…</div>
<div className="hover:bg-ui-hover">…</div>`,
  },
  {
    group: 'button',
    prefix: 'bg',
    name: 'Button — fills inside the Button component',
    code: `// Button owns these. Reach for a variant, not the class:
<Button variant="primary-soft">Add filter</Button>`,
  },
  {
    group: 'badge',
    prefix: 'bg',
    name: 'Badge — solid badge fills',
    code: `// Badge owns these too:
<Badge variant="success" appearance="solid">Live</Badge>`,
  },
  {
    group: 'border',
    prefix: 'border',
    name: 'Border — outlines and focus edges',
    code: `<div className="border border-border">…</div>
<div className="border border-border-error">…</div>`,
  },
  {
    group: 'divider',
    prefix: 'bg',
    name: 'Divider — lines between rows inside a surface',
    code: `<Divider />
<li className="border-b border-divider">…</li>`,
  },
  {
    group: 'container',
    prefix: 'bg',
    name: 'Container — cards, grey blocks and status tints',
    code: `<div className="bg-container-grey">…</div>
<div className="bg-container-warning-muted">…</div>`,
  },
  {
    group: 'icon',
    prefix: 'text',
    name: 'Icon — lucide icons take their color from text-*',
    code: `<Pencil className="w-4 h-4 text-icon-control" strokeWidth={1.3} />`,
  },
  {
    group: 'control',
    prefix: 'bg',
    name: 'Control — form field fill and the off state of a switch',
    code: `<div className="bg-control-field">…</div>
<div className="bg-control-off">…</div>`,
  },
  {
    group: 'chart',
    prefix: 'bg',
    name: 'Chart — series slots and the grid line',
    code: `// in a chart, take the value from CHART_SERIES or useThemeColors()
const colors = useThemeColors();
<Line stroke={colors.chart['series-1']} />
<CartesianGrid stroke={colors.chart.grid} />`,
  },
];

const GRADIENTS = Object.entries(tokens.gradients).filter(
  (entry): entry is [string, string[]] => !entry[0].startsWith('$') && Array.isArray(entry[1]),
);

const SHADOWS = Object.entries(tokens.shadows);

const PREVIEW_CODE = `// one class, both themes — the variable behind it switches with ThemeContext
<p className="text-text-primary">Cost of sale</p>
<p className="text-text-subtitle">Ad spend divided by attributed revenue</p>
<div className="bg-container-grey border border-border" />`;

const GRADIENT_CODE = `// filled Button surfaces; the stops are color tokens, so they switch too
<div className="bg-gradient-primary" />
<div className="hover:bg-gradient-primary-hover" />`;

const SHADOW_CODE = `<div className="shadow-card">…</div>
<div className="shadow-popover">…</div>`;

const VALUE_CODE = `import { useThemeColors } from '@/design-system/tokens';

const colors = useThemeColors();
<Line stroke={colors.brand.primary} />`;

/** One color token: a swatch that follows the panel's theme, its class, and both raw values. */
const Swatch: React.FC<{ group: string; prefix: string; tokenKey: string; values: string[] }> = ({
  group,
  prefix,
  tokenKey,
  values,
}) => (
  <div className="flex min-w-0 flex-col gap-xxs">
    <div className="h-10 w-full rounded-md border border-border" style={{ background: swatch(group, tokenKey) }} />
    <span className="truncate font-mono text-body-xs text-text-primary">{className(prefix, group, tokenKey)}</span>
    <span className="font-mono text-[11px] text-text-caption">
      {values[0]} · {values[1]}
    </span>
  </div>
);

const SwatchGrid: React.FC<{ info: GroupInfo }> = ({ info }) => (
  <div className="grid w-full grid-cols-2 gap-md-2 sm:grid-cols-3">
    {Object.entries(tokens.colors[info.group]).map(([key, values]) => (
      <Swatch key={key} group={info.group} prefix={info.prefix} tokenKey={key} values={values} />
    ))}
  </div>
);

const ColorsPage: React.FC = () => (
  <div className="w-full space-y-xl">
    <ComponentPageHeader
      name="Colors"
      description="Every color token, read live from tokens.json — each swatch shows the class, then its light · dark value."
    />

    <ShowcaseSection title="Live preview" tone="plain">
      <div className="space-y-sm">
        <PreviewSurface>
          <div className="w-full max-w-[360px] space-y-sm rounded-lg border border-border bg-container-grey p-md-2">
            <p className="text-body-sm font-medium text-text-primary">Cost of sale</p>
            <p className="text-body-sm text-text-subtitle">Ad spend divided by attributed revenue</p>
            <p className="text-body-xs text-text-caption">Updated 4 minutes ago</p>
            <p className="text-body-sm font-medium text-brand-primary">View report</p>
          </div>
        </PreviewSurface>
        <CodeBlock code={PREVIEW_CODE} />
      </div>
    </ShowcaseSection>

    <ShowcaseSection
      title="Variants"
      tone="plain"
      guidance="Each class is shown with the utility it's usually paired with. Any utility works with any token: bg-, text-, border-, ring-, fill-, stroke-."
    >
      <div className="space-y-xxxl">
        {GROUPS.map((info) => (
          <VariantExample key={info.group} name={info.name} code={info.code} fill>
            <SwatchGrid info={info} />
          </VariantExample>
        ))}

        <VariantExample name="Gradients — bg-gradient-*" code={GRADIENT_CODE} fill>
          <div className="grid w-full grid-cols-2 gap-md-2 sm:grid-cols-3">
            {GRADIENTS.map(([name, [from, to]]) => (
              <div key={name} className="flex min-w-0 flex-col gap-xxs">
                <div
                  className="h-10 w-full rounded-md border border-border"
                  style={{
                    backgroundImage: `linear-gradient(177.65deg, rgb(var(--ds-${from})) 21.84%, rgb(var(--ds-${to})) 125.45%)`,
                  }}
                />
                <span className="truncate font-mono text-body-xs text-text-primary">bg-gradient-{name}</span>
                <span className="truncate font-mono text-[11px] text-text-caption">
                  {from} → {to}
                </span>
              </div>
            ))}
          </div>
        </VariantExample>

        <VariantExample name="Shadows — shadow-*" code={SHADOW_CODE} fill>
          <div className="grid w-full grid-cols-2 gap-lg-2 sm:grid-cols-3">
            {SHADOWS.map(([name, value]) => (
              <div key={name} className="flex min-w-0 flex-col gap-sm">
                <div className="h-12 w-full rounded-lg bg-container-white" style={{ boxShadow: value }} />
                <span className="truncate font-mono text-body-xs text-text-primary">shadow-{name}</span>
              </div>
            ))}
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
          <span className="font-medium text-text-primary">One class covers both themes.</span>{' '}
          <InlineCode>text-text-primary</InlineCode> is a CSS variable,{' '}
          <InlineCode>--ds-text-primary</InlineCode>, that ThemeContext switches. Don&apos;t add a{' '}
          <InlineCode>dark:</InlineCode> pair. Older files still have{' '}
          <InlineCode>dark:text-text-primary-dark</InlineCode>; those <InlineCode>-dark</InlineCode> names
          are fixed values kept so old code renders as before. Don&apos;t copy them.
        </p>
        <p>
          <span className="font-medium text-text-primary">Never a hex value, never a Tailwind palette color.</span>{' '}
          <InlineCode>#346ED9</InlineCode>, <InlineCode>bg-gray-100</InlineCode> and{' '}
          <InlineCode>bg-[#F7F7F7]</InlineCode> are stuck in one theme. Lint warns about all three. The hex
          values on this page are for reading, not for pasting.
        </p>
        <p>
          <span className="font-medium text-text-primary">Code that needs a value uses the hook.</span>{' '}
          Charts and canvas can&apos;t take a class. Call <InlineCode>useThemeColors()</InlineCode> from{' '}
          <InlineCode>@/design-system/tokens</InlineCode>; it re-renders when the theme changes. For series
          colors, <InlineCode>CHART_SERIES</InlineCode> from the chart kit already does this.
        </p>
        <p>
          <span className="font-medium text-text-primary">The source is tokens.json.</span>{' '}
          Every token lives in <InlineCode>src/design-system/tokens.json</InlineCode> as{' '}
          <InlineCode>[light, dark]</InlineCode>. <InlineCode>tailwind.config.cjs</InlineCode> turns each
          one into <InlineCode>--ds-group-key</InlineCode> (<InlineCode>DEFAULT</InlineCode> is just{' '}
          <InlineCode>--ds-group</InlineCode>). Adding a color means adding it there, and this page picks it
          up.
        </p>
        <p>
          <span className="font-medium text-text-primary">Button and badge tokens belong to their components.</span>{' '}
          If you&apos;re writing <InlineCode>bg-button-primary</InlineCode> by hand, you want a{' '}
          <InlineCode>Button</InlineCode> variant instead.
        </p>
        <CodeBlock code={VALUE_CODE} />
        <ComparisonTable
          leftHeader="Token class"
          rightHeader="useThemeColors()"
          rows={[
            { left: 'Anything that takes a className', right: 'Props that need a color string: stroke, fill, a canvas' },
            { left: 'Switches with CSS, no re-render', right: 'Switches by re-rendering on theme change' },
            { left: 'Takes opacity: bg-brand-primary/40', right: 'Returns the plain hex for the current theme' },
          ]}
        />
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Accessibility" tone="muted">
      <ul className="list-disc space-y-md pl-md-2 text-body-sm leading-relaxed text-text-subtitle">
        <li>
          Text on a status tint uses the <InlineCode>-strong</InlineCode> step (
          <InlineCode>text-text-error-strong</InlineCode> on <InlineCode>bg-container-error-muted</InlineCode>
          ). The plain status colors are about 3:1 on their own tint, which is too low for text.
        </li>
        <li>
          <InlineCode>text-text-inactive</InlineCode> and <InlineCode>text-text-disabled</InlineCode> are
          for placeholders and dead controls. Anything a person has to read is{' '}
          <InlineCode>text-text-caption</InlineCode> or darker.
        </li>
        <li>
          Color never carries meaning alone. A red value also gets a label, an icon or a sign, so it
          survives greyscale and colour blindness.
        </li>
        <li>
          The chart series colors are kept apart from the status colors, so a line never reads as
          &quot;good&quot; or &quot;bad&quot; by accident.
        </li>
      </ul>
    </ShowcaseSection>
  </div>
);

export default ColorsPage;
