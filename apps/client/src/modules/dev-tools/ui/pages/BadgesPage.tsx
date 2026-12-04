// apps/client/src/modules/dev-tools/ui/pages/BadgesPage.tsx
import React from 'react';
import { Zap, ArrowUpRight } from 'lucide-react';
import { Badge } from '@/components/ui';
import type { BadgeVariant, BadgeAppearance } from '@/components/ui';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import InlineCode from '../InlineCode';

const VARIANTS: { variant: BadgeVariant; name: string; label: string }[] = [
  { variant: 'error', name: 'Error', label: 'Needs update' },
  { variant: 'warning', name: 'Warning', label: 'Low stock' },
  { variant: 'info', name: 'Info', label: 'Awaiting crawl' },
  { variant: 'success', name: 'Success', label: 'Verified fixed' },
  { variant: 'neutral', name: 'Neutral', label: 'Draft' },
];

/** The three that carry a real status. info is metadata, not a status. */
const STATUS_VARIANTS = VARIANTS.filter((v) => ['error', 'warning', 'success'].includes(v.variant));

const APPEARANCES: { appearance: BadgeAppearance; name: string; note: string }[] = [
  { appearance: 'outline', name: 'Outline — the default', note: 'neutral label, only the icon or dot carries the colour' },
  { appearance: 'soft', name: 'Soft', note: 'tinted background, the variant colour as the label' },
  { appearance: 'solid', name: 'Solid', note: 'filled with the variant colour, white label' },
];

const USAGE_CODE = `import { Badge } from '@/components/ui';

<Badge variant="success">Verified fixed</Badge>`;

const AUTO_ICON_CODE = `// icon defaults to 'auto' — the variant's own semantic icon; neutral has none
<Badge variant="error">Needs update</Badge>
<Badge variant="success">Verified fixed</Badge>`;

const CUSTOM_ICON_CODE = `<Badge variant="info" icon={Zap}>Boosted</Badge>`;

const DOT_CODE = `// a dot reads as status without the weight of a glyph
<Badge variant="success" dot>Verified fixed</Badge>
<Badge variant="error" appearance="soft" dot>Needs update</Badge>`;

const PILL_CODE = `// shape is a separate axis — the default is the rounded rectangle
<Badge variant="neutral" appearance="soft">Draft</Badge>
<Badge variant="neutral" appearance="soft" shape="pill">Draft</Badge>`;

const SIZE_CODE = `<Badge size="sm" variant="info" appearance="soft" icon={null}>Small</Badge>
<Badge variant="info" appearance="soft" icon={null}>Medium</Badge>
<Badge size="sm" variant="success" dot>Small with dot</Badge>`;

// The slotted child owns its content, so the arrow goes inside the link —
// same contract as Button's asChild, and the same "this navigates away" cue.
const AS_CHILD_CODE = `// a tag or chip that links somewhere — gets hover and focus states
<Badge asChild appearance="soft" variant="neutral">
  <Link to="/clients?status=draft">
    Draft
    <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
  </Link>
</Badge>`;

const STATUS_CODE = `// the default presentation for a status: soft tint, default shape
<Badge variant="error" appearance="soft" icon={null}>Needs update</Badge>
<Badge variant="warning" appearance="soft" icon={null}>Low stock</Badge>
<Badge variant="success" appearance="soft" icon={null}>Verified fixed</Badge>`;

const CHIP_CODE = `// neutral + soft is the chip
<Badge variant="neutral" appearance="soft">Draft</Badge>`;

const BadgesPage: React.FC = () => (
  <div className="w-full space-y-xl">
    <ComponentPageHeader
      name="Badge"
      description="A compact status label — five meanings, three levels of emphasis."
    />

    <ShowcaseSection title="Live preview" tone="plain">
      <div className="space-y-sm">
        <PreviewSurface>
          <Badge variant="neutral" appearance="soft">
            Draft
          </Badge>
        </PreviewSurface>
        <CodeBlock code={`<Badge variant="neutral" appearance="soft">Draft</Badge>`} />
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Variants" tone="plain">
      <div className="space-y-xxxl">
        <VariantExample
          name="Status — the default presentation, used in tables and lists"
          code={STATUS_CODE}
        >
          {STATUS_VARIANTS.map(({ variant, label }) => (
            <Badge key={variant} variant={variant} appearance="soft" icon={null}>
              {label}
            </Badge>
          ))}
        </VariantExample>

        <VariantExample name="Chip — neutral, soft" code={CHIP_CODE}>
          <Badge variant="neutral" appearance="soft">
            Draft
          </Badge>
          <Badge variant="neutral" appearance="soft">
            Archived
          </Badge>
        </VariantExample>

        {APPEARANCES.map(({ appearance, name, note }) => (
          <VariantExample
            key={appearance}
            name={`${name} — ${note}`}
            code={VARIANTS.map(
              ({ variant, label }) =>
                `<Badge variant="${variant}" appearance="${appearance}"${
                  variant === 'neutral' ? '' : ' icon={null}'
                }>${label}</Badge>`,
            ).join('\n')}
          >
            {VARIANTS.map(({ variant, label }) => (
              <Badge key={variant} variant={variant} appearance={appearance} icon={null}>
                {label}
              </Badge>
            ))}
          </VariantExample>
        ))}

        <VariantExample name="With icon — on by default (icon=&quot;auto&quot;)" code={AUTO_ICON_CODE}>
          {VARIANTS.filter((v) => v.variant !== 'neutral').map(({ variant, label }) => (
            <Badge key={variant} variant={variant}>
              {label}
            </Badge>
          ))}
        </VariantExample>

        <VariantExample name="Custom icon" code={CUSTOM_ICON_CODE}>
          <Badge variant="info" icon={Zap}>
            Boosted
          </Badge>
        </VariantExample>

        <VariantExample name="Status dot" code={DOT_CODE}>
          {VARIANTS.map(({ variant, label }) => (
            <Badge key={variant} variant={variant} dot>
              {label}
            </Badge>
          ))}
          {VARIANTS.map(({ variant, label }) => (
            <Badge key={`soft-${variant}`} variant={variant} appearance="soft" dot>
              {label}
            </Badge>
          ))}
        </VariantExample>

        <VariantExample
          name="Shape — rounded is the default, pill is the option"
          code={PILL_CODE}
        >
          <Badge variant="neutral" appearance="soft">
            Draft
          </Badge>
          <Badge variant="neutral" appearance="soft" shape="pill">
            Draft
          </Badge>
        </VariantExample>

        <VariantExample name="Sizes — md is the default" code={SIZE_CODE}>
          <Badge size="sm" variant="info" appearance="soft" icon={null}>
            Small
          </Badge>
          <Badge variant="info" appearance="soft" icon={null}>
            Medium
          </Badge>
          <Badge size="sm" variant="success" dot>
            Small with dot
          </Badge>
        </VariantExample>

        <VariantExample name="As a link — asChild" code={AS_CHILD_CODE}>
          <Badge asChild appearance="soft" variant="neutral">
            <a href="#showcase-badge-link">
              Draft
              <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
            </a>
          </Badge>
          <Badge asChild appearance="soft" variant="success">
            <a href="#showcase-badge-link">
              Verified fixed
              <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
            </a>
          </Badge>
        </VariantExample>
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Code snippet">
      <CodeBlock code={USAGE_CODE} />
    </ShowcaseSection>

    <ShowcaseSection title="When to use it" tone="muted">
      <div className="space-y-md-2 text-body-sm text-text-subtitle leading-relaxed">
        <p>
          Use for a compact status label next to content — a table cell, a row. By default it
          renders a <InlineCode>&lt;span&gt;</InlineCode> and isn&apos;t interactive; reach for{' '}
          <InlineCode>asChild</InlineCode> when it genuinely needs to link or act as a filter chip.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            The variant icon is the default.
          </span>{' '}
          With no <InlineCode>icon</InlineCode> prop a badge shows its variant&apos;s own icon
          (<InlineCode>icon=&quot;auto&quot;</InlineCode>; <InlineCode>neutral</InlineCode> has none). Pass{' '}
          <InlineCode>icon={'{null}'}</InlineCode> for the plain label wherever the status doesn&apos;t
          need the extra emphasis — a row of badges that all carry icons reads as noise, and the
          colour already does most of the work. <InlineCode>dot</InlineCode> is the quieter middle
          ground, and replaces the icon when set.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            Soft — status inside data.
          </span>{' '}
          The default for <InlineCode>error</InlineCode>/<InlineCode>warning</InlineCode>/
          <InlineCode>success</InlineCode>. Tinted enough to scan down a table column, quiet enough
          not to fight the data around it. If a badge is sitting in a row or a list, this is the
          one.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            Solid — one point of emphasis, never a repeated column.
          </span>{' '}
          It carries the same weight as a filled button, so it works for a single marker that must
          not be missed — a count in a section header, a hard state like &quot;Blocked&quot; — or on a
          coloured or image background where a tint wouldn&apos;t separate. Repeated down a table it
          shouts; use soft there.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            Outline — quiet metadata.
          </span>{' '}
          For labels that aren&apos;t a status at all: a version number, a record type, an{' '}
          <InlineCode>info</InlineCode> tag. Only the icon or dot takes colour — the label stays{' '}
          <InlineCode>text-text-subtitle</InlineCode>, so don&apos;t expect red text on an error badge.
          Soft and solid colour the whole badge.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            Chips — neutral, soft.
          </span>{' '}
          Filters, tags and selected facets. Pair with <InlineCode>asChild</InlineCode> when the
          chip links or toggles, which also gives it a focus ring and hover state.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            Shape is a separate axis.
          </span>{' '}
          <InlineCode>rounded</InlineCode> is the default and what every example above uses —{' '}
          <InlineCode>shape=&quot;pill&quot;</InlineCode> is an option you reach for deliberately, not a
          signal of meaning. Don&apos;t let it stand in for a variant.
        </p>
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Accessibility" tone="muted">
      <ul className="list-disc pl-md-2 space-y-md text-body-sm text-text-subtitle leading-relaxed">
        <li>
          By default it renders a plain <InlineCode>&lt;span&gt;</InlineCode> — not focusable, and
          carrying no semantics beyond its visible text. That&apos;s correct for a status label.
        </li>
        <li>
          The icon and dot are both marked <InlineCode>aria-hidden=&quot;true&quot;</InlineCode>, so a screen
          reader announces only the label rather than an unlabelled graphic beside it.
        </li>
        <li>
          Colour is never the only signal — the label always carries the meaning in words, which is
          what keeps these readable for colourblind users.
        </li>
        <li>
          <InlineCode>asChild</InlineCode> makes it a real interactive element, so it picks up a
          focus-visible ring and hover state. The slotted child owns its content, so a dot or icon
          goes inside the child rather than through the props.
        </li>
        <li>
          Still no <InlineCode>role=&quot;status&quot;</InlineCode>/<InlineCode>aria-live</InlineCode> — a
          badge whose value changes after load (e.g. &quot;Awaiting crawl&quot; → &quot;Verified fixed&quot;) won&apos;t be
          announced. Wrap it in your own live region if that matters.
        </li>
      </ul>
    </ShowcaseSection>
  </div>
);

export default BadgesPage;
