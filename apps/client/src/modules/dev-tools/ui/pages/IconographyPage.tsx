// apps/client/src/modules/dev-tools/ui/pages/IconographyPage.tsx
import React from 'react';
import { Pencil, Save, Trash2, Search, ChevronDown, Plus, ArrowUpRight } from 'lucide-react';
import { Button, Badge, IconButton, Input } from '@/components/ui';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import InlineCode from '../InlineCode';

/**
 * The four sizes found in the app. Module code uses 16px or 14px; 12px and 20px are drawn by
 * the kit or the app shell. Usage counts are approximate, from a one-off count across the app.
 */
const SIZES = [
  { cls: 'w-3 h-3', px: '12px', uses: 71, where: 'Only inside Badge, which draws its own. Not for module code.' },
  { cls: 'w-3.5 h-3.5', px: '14px', uses: 100, where: 'Inside a field (Input draws it at 14px), and beside 12px text.' },
  {
    cls: 'w-4 h-4',
    px: '16px',
    uses: 497,
    where: 'The default. Buttons, icon buttons, menus, table cells, beside 14px body text.',
  },
  { cls: 'w-5 h-5', px: '20px', uses: 139, where: 'App navigation only, where the icon is the whole target.' },
];

const USAGE_CODE = `import { Pencil } from 'lucide-react';

// 16px, stroke 1.3, text-icon-control — the default everywhere
<Pencil className="w-4 h-4 text-icon-control" strokeWidth={1.3} aria-hidden="true" />`;

const PAIR_CODE = `// beside a label: the text is the accessible name, so hide the icon
<span className="flex items-center gap-1.5">
  <Save className="w-4 h-4 text-icon-control" strokeWidth={1.3} aria-hidden="true" />
  <span className="text-body-sm">Save changes</span>
</span>
<Button leftIcon={<Plus className="w-4 h-4" strokeWidth={1.3} />}>Add client</Button>
<Badge variant="success" appearance="soft">Verified fixed</Badge>   // icon="auto" is the default`;

const ALONE_CODE = `// alone: the icon IS the control, so it needs the name — IconButton requires label
<IconButton label="Delete client" icon={<Trash2 className="w-4 h-4" strokeWidth={1.3} />} />`;

const MATCH_CODE = `// match the icon to the text it sits beside, not to a fixed number
<Badge>…</Badge>                                   // Badge draws a 12px icon (icon="auto" by default)
<Input leftIcon={<Search />} />                    // the field draws it at 14px
<Button leftIcon={<Plus className="w-4 h-4" strokeWidth={1.3} />}>Add</Button>   // 16px
<span className="text-body-sm">…</span>            // 16px icon beside 14px body text`;

const IconographyPage: React.FC = () => (
  <div className="w-full space-y-xl">
    <ComponentPageHeader
      name="Iconography"
      description="lucide-react at 16px or 14px, one stroke weight and one colour — the conventions, not a gallery."
    />

    <ShowcaseSection title="Live preview" tone="plain">
      <div className="space-y-sm">
        <PreviewSurface>
          <span className="flex items-center gap-1.5">
            <Pencil className="h-4 w-4 text-icon-control" strokeWidth={1.3} aria-hidden="true" />
            <span className="text-body-sm text-text-primary">Edit client</span>
          </span>
        </PreviewSurface>
        <CodeBlock code={USAGE_CODE} />
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Variants" tone="plain">
      <div className="space-y-xxxl">
        <VariantExample name="Sizes — 16px or 14px in module code" code={MATCH_CODE} fill>
          <div className="flex w-full flex-col gap-lg-2">
            {SIZES.map((s) => (
              <div key={s.cls} className="flex items-center gap-md-2">
                <Pencil className={`${s.cls} shrink-0 text-icon-control`} strokeWidth={1.3} aria-hidden="true" />
                <div className="flex flex-wrap items-baseline gap-md-2 text-body-xs text-text-caption">
                  <code className="font-mono">{s.cls}</code>
                  <span>{s.px}</span>
                  <span>·</span>
                  <span>~{s.uses} uses (approx.)</span>
                  <span>·</span>
                  <span>{s.where}</span>
                </div>
              </div>
            ))}
          </div>
        </VariantExample>

        <VariantExample name="Stroke weight" code={`<Pencil strokeWidth={1.3} />`} fill>
          <div className="flex w-full flex-wrap items-center gap-xl">
            {[1.3, 1.5, 2].map((w) => (
              <div key={w} className="flex flex-col items-center gap-xs">
                <Pencil className="h-6 w-6 text-icon-control" strokeWidth={w} aria-hidden="true" />
                <span className="text-body-xs text-text-caption">
                  {w}
                  {w === 1.3 ? ' — the convention' : w === 2 ? ' — 12px badge icons only' : ''}
                </span>
              </div>
            ))}
          </div>
        </VariantExample>

        <VariantExample name="Beside a label" code={PAIR_CODE} fill>
          <div className="flex w-full flex-wrap items-center gap-xl">
            <span className="flex items-center gap-1.5">
              <Save className="h-4 w-4 text-icon-control" strokeWidth={1.3} aria-hidden="true" />
              <span className="text-body-sm text-text-primary">Save changes</span>
            </span>
            <Button leftIcon={<Plus className="h-4 w-4" strokeWidth={1.3} />}>Add client</Button>
            <Badge variant="success" appearance="soft">
              Verified fixed
            </Badge>
          </div>
        </VariantExample>

        <VariantExample name="Alone — needs a name" code={ALONE_CODE} fill>
          <div className="flex w-full flex-wrap items-center gap-md-2">
            <IconButton label="Edit client" icon={<Pencil className="h-4 w-4" strokeWidth={1.3} />} />
            <IconButton variant="secondary" label="Save" icon={<Save className="h-4 w-4" strokeWidth={1.3} />} />
            <IconButton label="Delete client" icon={<Trash2 className="h-4 w-4" strokeWidth={1.3} />} />
          </div>
        </VariantExample>

        <VariantExample
          name="Inside other components — already handled for you"
          code={`// these set their own icon size and aria; don't override them\n<Input leftIcon={<Search />} />\n<Dropdown />        // chevron\n<Badge />           // icon="auto"`}
          fill
        >
          <div className="flex w-full max-w-[320px] flex-col gap-md-2">
            <Input leftIcon={<Search className="h-3.5 w-3.5" />} placeholder="Search clients…" />
            <span className="flex items-center gap-1.5 text-body-sm text-text-subtitle">
              <ChevronDown className="h-4 w-4 text-icon-control" strokeWidth={1.3} aria-hidden="true" />
              Dropdowns, menus and fields ship their own icons
            </span>
            <a
              href="#icon-link"
              className="flex w-fit items-center gap-1.5 text-body-sm text-brand-primary underline-offset-4 hover:underline"
            >
              Browse the full set at lucide.dev
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </VariantExample>
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Code snippet">
      <CodeBlock code={USAGE_CODE} />
    </ShowcaseSection>

    <ShowcaseSection title="When to use it" tone="muted">
      <div className="space-y-md-2 text-body-sm leading-relaxed text-text-subtitle">
        <p>
          <span className="font-medium text-text-primary">
            Match the icon to the text beside it, not to a fixed number.
          </span>{' '}
          16px is the default because most text here is 14px, and buttons and icon buttons take a 16px icon. Inside a
          field or beside 12px text it&apos;s 14px. Badge draws its own 12px icon. An icon that outsizes its label is
          the most common way this goes wrong — it reads as louder than the words it&apos;s supporting.
        </p>
        <p>
          <span className="font-medium text-text-primary">Stroke 1.3, and 1.3 only.</span> It&apos;s used roughly
          457 times against 42 for everything else (approximate counts), so it is the convention whether or not it was
          ever written down. The exception is 12px, where 1.3 is too thin to hold — the badge icon uses stroke 2. A
          few kit components set their own stroke on purpose (Alert&apos;s status icon, the Dropdown chevron); in
          module code, other values like 1.6 or 1.8 are drift, not intent.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            One colour: <InlineCode>text-icon-control</InlineCode>.
          </span>{' '}
          Icons beside labels and in toolbars take <InlineCode>text-icon-control</InlineCode>, which switches with the
          theme on its own. Status colours belong to the components that carry status — Badge, Alert, Toast — not to
          loose icons.
        </p>
        <p>
          <span className="font-medium text-text-primary">There is no icon gallery here, deliberately.</span> The
          app imports roughly 151 distinct icons; a hand-maintained grid of them would be out of date within a week and
          is worse than <InlineCode>lucide.dev</InlineCode>, which is searchable and always current. What belongs here
          is what lucide.dev can&apos;t tell you: which size, which stroke, and how to label it.
        </p>
        <p>
          <span className="font-medium text-text-primary">Don&apos;t re-size icons inside components.</span> Badge,
          Input, Dropdown, Combobox and the menus set their own icon geometry and aria. Passing a differently-sized
          icon into them breaks the alignment they were built around.
        </p>
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Accessibility" tone="muted">
      <ul className="list-disc space-y-md pl-md-2 text-body-sm leading-relaxed text-text-subtitle">
        <li>
          lucide renders an inline <InlineCode>&lt;svg&gt;</InlineCode> with no accessible name and no{' '}
          <InlineCode>aria-hidden</InlineCode>. Both are yours to set, every time.
        </li>
        <li>
          <strong>Beside a label:</strong> mark the icon <InlineCode>aria-hidden=&quot;true&quot;</InlineCode>. The
          text already names the thing; without this a screen reader announces an unlabelled graphic next to it.
        </li>
        <li>
          <strong>Alone:</strong> the icon is the control, so the control takes a name —{' '}
          <InlineCode>IconButton</InlineCode>&apos;s required <InlineCode>label</InlineCode> becomes its{' '}
          <InlineCode>aria-label</InlineCode>. And name the object, not the glyph — &ldquo;Delete client&rdquo;, never
          &ldquo;Trash&rdquo;.
        </li>
        <li>
          Repeated row actions each need a distinct name: &ldquo;Actions&rdquo; three times over is ambiguous,
          &ldquo;Actions for Mini Sticks&rdquo; is not.
        </li>
        <li>
          An icon must never be the only carrier of meaning. Status pairs a glyph with a word; a colour-plus-icon with
          no text fails for anyone who can&apos;t distinguish either.
        </li>
      </ul>
    </ShowcaseSection>
  </div>
);

export default IconographyPage;
