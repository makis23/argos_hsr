// apps/client/src/modules/dev-tools/ui/pages/TypographyPage.tsx
import React from 'react';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import InlineCode from '../InlineCode';

/** Usage counts are approximate — measured across the app once, not kept in sync. Line heights are from tailwind.config.cjs. */
const SIZES = [
  {
    cls: 'text-heading-md',
    px: '18px',
    lh: '1.4',
    weight: '500',
    uses: 94,
    role: 'Page and section titles inside a module. The largest token there is.',
  },
  {
    cls: 'text-body-md',
    px: '16px',
    lh: '1.5',
    weight: '400',
    uses: 152,
    role: 'Emphasis inside body copy, and the large button size.',
  },
  {
    cls: 'text-body-sm',
    px: '14px',
    lh: '1.5',
    weight: '400',
    uses: 1384,
    role: 'The workhorse. Body copy, form fields, table cells, buttons, labels.',
  },
  {
    cls: 'text-body-xs',
    px: '12px',
    lh: '1.5',
    weight: '400',
    uses: 726,
    role: 'Supporting text — captions, hints, table headers, badges, metadata.',
  },
];

const FAMILIES = [
  { cls: 'font-sans', role: 'Inter. Everything — it is the app default, so no class is needed.' },
  { cls: 'font-instrument', role: 'Display headings only — marketing surfaces, the cover.' },
];

const SCALE_CODE = `// four sizes, and that is the whole scale
<h1 className="text-heading-md font-medium">Page title</h1>
<p className="text-body-sm">Body copy</p>
<span className="text-body-xs text-text-caption">Caption</span>`;

const WEIGHT_CODE = `// weight carries emphasis; the scale is too short to spend a step on it
<span className="text-body-sm">Regular — body copy</span>
<span className="text-body-sm font-medium">Medium — labels, titles, buttons</span>`;

const COLOUR_CODE = `// hierarchy is colour as much as size
<span className="text-text-primary">Primary — the content itself</span>
<span className="text-text-subtitle">Subtitle — supporting copy</span>
<span className="text-text-caption">Caption — metadata, hints</span>
<span className="text-text-inactive">Inactive — placeholders</span>`;

const LEADING_CODE = `// the body tokens carry line-height 1.5, which is right for prose and wrong
// for anything whose height has to be exact. Pin it where it matters.
<div className="text-body-sm">Paragraph — keeps 1.5</div>
<div className="text-body-sm leading-4">Table cell, button, field — pinned to 16px</div>`;

// One class per ink: each token switches with the theme on its own.
const INK = [
  { name: 'text-text-primary', cls: 'text-text-primary', role: 'The content itself' },
  { name: 'text-text-subtitle', cls: 'text-text-subtitle', role: 'Supporting copy' },
  { name: 'text-text-caption', cls: 'text-text-caption', role: 'Metadata and hints' },
  { name: 'text-text-inactive', cls: 'text-text-inactive', role: 'Placeholders and empty states' },
];

const TypographyPage: React.FC = () => (
  <div className="w-full space-y-xl">
    <ComponentPageHeader
      name="Typography"
      description="Four sizes, two families, and the ink colours that carry hierarchy alongside them."
    />

    <ShowcaseSection title="Live preview" tone="plain">
      <div className="space-y-sm">
        <PreviewSurface fill>
          <div className="flex flex-col gap-md-2">
            {SIZES.map((s) => (
              <div key={s.cls} className={`${s.cls} text-text-primary`}>
                The quick brown fox jumps over the lazy dog
              </div>
            ))}
          </div>
        </PreviewSurface>
        <CodeBlock code={SCALE_CODE} />
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Variants" tone="plain">
      <div className="space-y-xxxl">
        <VariantExample name="The scale — with how much each is actually used" code={SCALE_CODE} fill>
          <div className="flex flex-col gap-lg-2 w-full">
            {SIZES.map((s) => (
              <div key={s.cls} className="flex flex-col gap-[2px]">
                <div className={`${s.cls} text-text-primary`}>
                  The quick brown fox
                </div>
                <div className="flex flex-wrap items-baseline gap-md-2 text-body-xs text-text-caption">
                  <code className="font-mono">{s.cls}</code>
                  <span>{s.px} / {s.lh} / {s.weight}</span>
                  <span>·</span>
                  <span>~{s.uses.toLocaleString()} uses in the app (approx.)</span>
                  <span>·</span>
                  <span>{s.role}</span>
                </div>
              </div>
            ))}
          </div>
        </VariantExample>

        <VariantExample name="Weight" code={WEIGHT_CODE} fill>
          <div className="flex flex-col gap-md w-full">
            <span className="text-body-sm text-text-primary">
              Regular 400 — body copy, table cells, field values
            </span>
            <span className="text-body-sm font-medium text-text-primary">
              Medium 500 — labels, card titles, buttons, table headers
            </span>
          </div>
        </VariantExample>

        <VariantExample name="Ink colours" code={COLOUR_CODE} fill>
          <div className="flex flex-col gap-md w-full">
            {INK.map((i) => (
              <span key={i.name} className={`text-body-sm ${i.cls}`}>
                {i.name} — {i.role}
              </span>
            ))}
          </div>
        </VariantExample>

        <VariantExample name="Families" code={`<span>…</span>  // Inter, the default: no class needed\n<span className="font-instrument">…</span>`} fill>
          <div className="flex flex-col gap-md-2 w-full">
            {FAMILIES.map((f) => (
              <div key={f.cls} className="flex flex-col gap-[2px]">
                <span className={`text-body-md ${f.cls} text-text-primary`}>
                  The quick brown fox jumps over the lazy dog
                </span>
                <span className="text-body-xs text-text-caption">
                  <code className="font-mono">{f.cls}</code> — {f.role}
                </span>
              </div>
            ))}
          </div>
        </VariantExample>

        <VariantExample name="Line height — the trap" code={LEADING_CODE} fill>
          <div className="flex flex-col gap-md-2 w-full">
            <div className="rounded-lg bg-container-grey p-md-2">
              <div className="text-body-sm text-text-primary">
                Default — line-height 1.5, so this paragraph breathes the way prose should.
              </div>
            </div>
            <div className="rounded-lg bg-container-grey p-md-2">
              <div className="text-body-sm leading-4 text-text-primary">
                Pinned — leading-4 gives a 16px line box, which is what makes a 36px field and a
                36px dropdown row exactly the same height.
              </div>
            </div>
          </div>
        </VariantExample>
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Code snippet">
      <CodeBlock code={SCALE_CODE} />
    </ShowcaseSection>

    <ShowcaseSection title="When to use it" tone="muted">
      <div className="space-y-md-2 text-body-sm text-text-subtitle leading-relaxed">
        <p>
          <span className="font-medium text-text-primary">
            Four sizes is the whole scale.
          </span>{' '}
          12, 14, 16, 18 — there is no 13, no 20, no 24. If something needs to be bigger than{' '}
          <InlineCode>heading-md</InlineCode>, the answer is weight, colour or space, not a new
          size. Arbitrary values like <InlineCode>text-[15px]</InlineCode> are how a scale dies.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            Default to <InlineCode>body-sm</InlineCode>.
          </span>{' '}
          It&apos;s used more than every other size combined, and that&apos;s correct — it&apos;s
          the size of body copy, field values, table cells, buttons and labels. Reach for another
          size only when this one is actually wrong.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            Hierarchy is colour and weight, not just size.
          </span>{' '}
          With only four sizes, most separation comes from ink —{' '}
          <InlineCode>text-primary</InlineCode> for content,{' '}
          <InlineCode>text-subtitle</InlineCode> for support,{' '}
          <InlineCode>text-caption</InlineCode> for metadata — and from 400 vs 500. A card title
          and its body are both 14px; weight and colour are what separate them.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            Every body token carries line-height 1.5 (heading-md, 1.4).
          </span>{' '}
          That&apos;s right for prose and wrong for anything measured. A 14px token produces a 21px
          line box, so a control that should be 36px comes out 41px. Pin{' '}
          <InlineCode>leading-4</InlineCode> on fields, buttons, table headers and menu rows —
          this exact trap has caused real bugs here more than once.
        </p>
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Accessibility" tone="muted">
      <ul className="list-disc pl-md-2 space-y-md text-body-sm text-text-subtitle leading-relaxed">
        <li>
          These are size classes, not structure. <InlineCode>text-heading-md</InlineCode> on a{' '}
          <InlineCode>&lt;div&gt;</InlineCode> looks like a heading and is invisible to a screen
          reader&apos;s heading outline — pair it with a real{' '}
          <InlineCode>&lt;h1&gt;</InlineCode>–<InlineCode>&lt;h6&gt;</InlineCode> when it&apos;s
          genuinely a title.
        </li>
        <li>
          Sizes are in <strong>px</strong>, so they don&apos;t scale with the browser&apos;s font-size
          setting. Page zoom still works, but someone who has raised their default text size won&apos;t
          see a change — worth knowing as a real limitation of this scale.
        </li>
        <li>
          <InlineCode>text-caption</InlineCode> is about 4.2:1 on white in light mode (3.9:1 on{' '}
          <InlineCode>container-grey</InlineCode>), just under the 4.5:1 bar for body text. Keep it
          for captions and metadata, and don&apos;t go lighter or smaller than it for anything anyone
          has to read.
        </li>
        <li>
          Never use <InlineCode>text-inactive</InlineCode> for real content — it&apos;s placeholder ink
          and deliberately below body contrast.
        </li>
      </ul>
    </ShowcaseSection>
  </div>
);

export default TypographyPage;
