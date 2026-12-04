// apps/client/src/modules/dev-tools/ui/pages/ButtonsPage.tsx
import React, { useState } from 'react';
import { Plus, Download, Pencil, Trash2, ArrowUpRight, X } from 'lucide-react';
import { Button, ButtonGroup, CopyButton, IconButton } from '@/components/ui';
import type { ButtonVariant } from '@/components/ui';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import InlineCode from '../InlineCode';

const VARIANTS: { variant: ButtonVariant; label: string; name: string }[] = [
  { variant: 'primary', label: 'Primary', name: 'Primary — the default variant' },
  { variant: 'secondary', label: 'Secondary', name: 'Secondary' },
  { variant: 'success', label: 'Success', name: 'Success' },
  { variant: 'warning', label: 'Warning', name: 'Warning' },
  { variant: 'error', label: 'Error', name: 'Error' },
  { variant: 'ghost', label: 'Ghost', name: 'Ghost' },
];

const LINK_CODE = `// no horizontal padding, so it lines up with surrounding copy
<Button variant="link">Learn more</Button>

// pair it with ArrowUpRight when it leads somewhere else
<Button variant="link" rightIcon={<ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />}>
  Read the docs
</Button>`;

const USAGE_CODE = `import { Button } from '@/components/ui';

<Button variant="primary" leftIcon={<Plus className="w-3.5 h-3.5" />} onClick={handleSave}>
  Add client
</Button>`;

const PREVIEW_CODE = `<Button>Add client</Button>`;

const SIZES_CODE = `// md is the default — you only pass size to deviate from it
<Button size="sm">Small</Button>
<Button>Medium</Button>
<Button size="lg">Large</Button>`;

const ICONS_CODE = `<Button leftIcon={<Plus className="w-3.5 h-3.5" />}>Add client</Button>
<Button variant="secondary" rightIcon={<Download className="w-3.5 h-3.5" />}>Export</Button>`;

const COPY_CODE = `// confirmation lives on the button — a toast for this is too much
<CopyButton value={apiKey}>Copy key</CopyButton>
<CopyButton value={row.id} label="Copy campaign ID" />`;

const DISABLED_CODE = `<Button disabled>Disabled</Button>
<Button variant="secondary" disabled>Disabled</Button>`;

const ICON_SIZE_CODE = `// square, centred glyph — always give it an accessible name
<Button size="icon" aria-label="Edit client"
  leftIcon={<Pencil className="w-3.5 h-3.5" />} />
<Button size="icon" variant="secondary" aria-label="Download"
  leftIcon={<Download className="w-3.5 h-3.5" />} />`;

// The arrow is the affordance that says "this navigates away" rather than
// "this performs an action" — it's what separates these two from every other
// button on the page, so both forms carry it.
const AS_CHILD_CODE = `// renders the Link itself, styled as a button — keeps real link semantics
<Button asChild>
  <Link to="/clients">
    View clients
    <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
  </Link>
</Button>

// same thing with no button chrome — just text and icon, underlined on hover
<Button asChild variant="link">
  <Link to="/docs">
    Read the docs
    <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
  </Link>
</Button>`;

const SOFT_CODE = `// a tinted fill: lighter than the solid variants, louder than ghost
<Button variant="primary-soft">Primary soft</Button>
<Button variant="success-soft">Success soft</Button>
<Button variant="error-soft">Error soft</Button>`;

const ERROR_GHOST_CODE = `// error text, no fill until hover — "Discard" in a confirm dialog
// destructive is the same style under another name
<Button variant="error-ghost">Discard</Button>
<Button variant="error-ghost" leftIcon={<Trash2 className="w-3.5 h-3.5" />}>Delete</Button>`;

const SELECTED_CODE = `// filter buttons: secondary, with selected marking the active ones
<Button variant="secondary" selected={filters.has('google')}
  onClick={() => toggle('google')}>Google</Button>
<Button variant="secondary" selected={filters.has('microsoft')}
  onClick={() => toggle('microsoft')}>Microsoft</Button>
<Button variant="secondary" selected={filters.has('shopping')}
  onClick={() => toggle('shopping')}>Shopping</Button>`;

const ICON_BUTTON_CODE = `// label is required: it's the accessible name and the hover title
<IconButton icon={<Pencil className="w-4 h-4" />} label="Edit client" />
<IconButton icon={<Trash2 className="w-4 h-4" />} label="Delete client" size="sm" />
<IconButton icon={<Download className="w-4 h-4" />} label="Download" variant="secondary" />
<IconButton icon={<X className="w-4 h-4" />} label="Close" variant="primary" />`;

const FILTERS = [
  { id: 'google', label: 'Google' },
  { id: 'microsoft', label: 'Microsoft' },
  { id: 'shopping', label: 'Shopping' },
];

const GROUP_CODE = `<ButtonGroup>
  <Button variant={view === 'sem' ? 'primary' : 'secondary'} aria-pressed={view === 'sem'}
    onClick={() => setView('sem')}>SEM View</Button>
  <Button variant={view === 'seo' ? 'primary' : 'secondary'} aria-pressed={view === 'seo'}
    onClick={() => setView('seo')}>SEO View</Button>
</ButtonGroup>`;

const ButtonsPage: React.FC = () => {
  const [view, setView] = useState<'sem' | 'seo'>('sem');
  const [filters, setFilters] = useState<Set<string>>(() => new Set(['google']));

  const toggleFilter = (id: string) =>
    setFilters((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
  <div className="w-full space-y-xl">
    <ComponentPageHeader
      name="Button"
      description="A clickable action element with its variants, four sizes, an icon-only form and a grouped form."
    />

    <ShowcaseSection title="Live preview" tone="plain">
      <div className="space-y-sm">
        <PreviewSurface>
          <Button>Add client</Button>
        </PreviewSurface>
        <CodeBlock code={PREVIEW_CODE} />
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Variants" tone="plain">
      <div className="space-y-xxxl">
        {VARIANTS.map(({ variant, label, name }) => (
          <VariantExample
            key={variant}
            name={name}
            code={`<Button variant="${variant}">${label}</Button>`}
          >
            <Button variant={variant}>{label}</Button>
          </VariantExample>
        ))}

        <VariantExample name="Soft — primary-soft, success-soft, error-soft" code={SOFT_CODE}>
          <Button variant="primary-soft">Primary soft</Button>
          <Button variant="success-soft">Success soft</Button>
          <Button variant="error-soft">Error soft</Button>
        </VariantExample>

        <VariantExample
          name="Error ghost — low-emphasis destructive, same as destructive"
          code={ERROR_GHOST_CODE}
        >
          <Button variant="error-ghost">Discard</Button>
          <Button variant="error-ghost" leftIcon={<Trash2 className="w-3.5 h-3.5" />}>
            Delete
          </Button>
        </VariantExample>

        <VariantExample
          name="Selected — secondary filter buttons, selected marks the active ones"
          code={SELECTED_CODE}
        >
          {FILTERS.map(({ id, label }) => (
            <Button
              key={id}
              variant="secondary"
              selected={filters.has(id)}
              onClick={() => toggleFilter(id)}
            >
              {label}
            </Button>
          ))}
        </VariantExample>

        <VariantExample
          name="Link — inline text, underlines on hover, no horizontal padding"
          code={LINK_CODE}
        >
          <Button variant="link">Learn more</Button>
          <Button
            variant="link"
            rightIcon={<ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            Read the docs
          </Button>
        </VariantExample>

        <VariantExample name="Sizes — 28 / 32 / 36, md is the default" code={SIZES_CODE}>
          <Button size="sm">Small</Button>
          <Button>Medium</Button>
          <Button size="lg">Large</Button>
        </VariantExample>

        <VariantExample name="With icons" code={ICONS_CODE}>
          <Button leftIcon={<Plus className="w-3.5 h-3.5" />}>Add client</Button>
          <Button variant="secondary" rightIcon={<Download className="w-3.5 h-3.5" />}>
            Export
          </Button>
        </VariantExample>

        <VariantExample
          name="Loading — the spinner takes the icon slot, the label stays"
          code={`<Button isLoading>Saving</Button>`}
        >
          <Button isLoading>Saving</Button>
          <Button variant="secondary" isLoading>
            Exporting
          </Button>
        </VariantExample>

        <VariantExample name="Icon only — size=&quot;icon&quot;" code={ICON_SIZE_CODE}>
          <Button size="icon" aria-label="Edit client" leftIcon={<Pencil className="w-3.5 h-3.5" />} />
          <Button
            size="icon"
            variant="secondary"
            aria-label="Download"
            leftIcon={<Download className="w-3.5 h-3.5" />}
          />
          <Button size="icon" variant="ghost" aria-label="Delete" leftIcon={<Trash2 className="w-3.5 h-3.5" />} />
        </VariantExample>

        <VariantExample
          name="IconButton — sizes sm / md, label is required"
          code={ICON_BUTTON_CODE}
        >
          <IconButton icon={<Pencil className="w-4 h-4" />} label="Edit client" />
          <IconButton icon={<Trash2 className="w-4 h-4" />} label="Delete client" size="sm" />
          <IconButton icon={<Download className="w-4 h-4" />} label="Download" variant="secondary" />
          <IconButton icon={<X className="w-4 h-4" />} label="Close" variant="primary" />
        </VariantExample>

        <VariantExample
          name="As a link — asChild, with and without button chrome"
          code={AS_CHILD_CODE}
        >
          <Button asChild>
            <a href="#showcase-aschild">
              View clients
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </a>
          </Button>
          <Button asChild variant="link">
            <a href="#showcase-aschild">
              Read the docs
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </a>
          </Button>
        </VariantExample>

        <VariantExample name="Grouped — ButtonGroup" code={GROUP_CODE}>
          <ButtonGroup>
            <Button
              variant={view === 'sem' ? 'primary' : 'secondary'}
              aria-pressed={view === 'sem'}
              onClick={() => setView('sem')}
            >
              SEM View
            </Button>
            <Button
              variant={view === 'seo' ? 'primary' : 'secondary'}
              aria-pressed={view === 'seo'}
              onClick={() => setView('seo')}
            >
              SEO View
            </Button>
          </ButtonGroup>
        </VariantExample>

        <VariantExample name="Copy to clipboard" code={COPY_CODE}>
          <CopyButton value="argos_live_7f21c9" variant="soft">
            Copy key
          </CopyButton>
          <CopyButton value="1234567890" label="Copy campaign ID" />
          <span className="flex items-center gap-1.5 font-mono text-body-xs text-text-subtitle">
            argos_live_7f21c9
            <CopyButton value="argos_live_7f21c9" label="Copy API key" />
          </span>
        </VariantExample>

        <VariantExample name="Disabled" code={DISABLED_CODE}>
          <Button disabled>Disabled</Button>
          <Button variant="secondary" disabled>
            Disabled
          </Button>
        </VariantExample>
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Code snippet">
      <CodeBlock code={USAGE_CODE} />
    </ShowcaseSection>

    <ShowcaseSection title="When to use it" tone="muted">
      <div className="space-y-md-2 text-body-sm text-text-subtitle leading-relaxed">
        <p>
          <span className="font-medium text-text-primary">
            Confirm a copy on the button, not in a toast.
          </span>{' '}
          <InlineCode>CopyButton</InlineCode> swaps its icon for a tick and its label for &quot;Copied&quot;
          for a moment. The person is already looking at the button they pressed, so that&apos;s where
          the answer belongs — a toast for an act this small is more interruption than it&apos;s worth.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            Reach for a plain <InlineCode>&lt;Button&gt;</InlineCode> first.
          </span>{' '}
          With no props it&apos;s already <InlineCode>variant=&quot;primary&quot;</InlineCode>{' '}
          <InlineCode>size=&quot;md&quot;</InlineCode> — the normal button, and what nearly every screen
          should use. Both props below are deviations from that, not choices you have to make each
          time.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            Variant.
          </span>{' '}
          Use <InlineCode>primary</InlineCode> for the one main action on a screen, and{' '}
          <InlineCode>secondary</InlineCode>/<InlineCode>ghost</InlineCode> for anything alongside
          it. Reach for <InlineCode>success</InlineCode>/<InlineCode>warning</InlineCode>/
          <InlineCode>error</InlineCode> only when the action itself carries that meaning (confirm,
          caution, destructive) — not as a general-purpose color choice. The soft tints (
          <InlineCode>primary-soft</InlineCode>, <InlineCode>success-soft</InlineCode>,{' '}
          <InlineCode>error-soft</InlineCode>) carry the same meanings with less weight, and{' '}
          <InlineCode>error-ghost</InlineCode> (alias <InlineCode>destructive</InlineCode>) is the
          quiet destructive action, such as &quot;Discard&quot; beside a primary &quot;Save&quot;.
        </p>
        <p>
          <span className="font-medium text-text-primary">Filter buttons.</span>{' '}
          A row of on/off filters is <InlineCode>secondary</InlineCode> buttons with{' '}
          <InlineCode>selected</InlineCode> on the active ones. It only styles the secondary
          variant, and it sets <InlineCode>aria-pressed</InlineCode> for you.
        </p>
        <p>
          <span className="font-medium text-text-primary">Size.</span>{' '}
          <InlineCode>md</InlineCode> is the default and should cover essentially everything.
          Passing <InlineCode>size</InlineCode> at all is rare: <InlineCode>sm</InlineCode> for a
          genuinely dense row of controls (a table toolbar), <InlineCode>lg</InlineCode> for a
          single prominent call to action with nothing competing next to it. If you&apos;re reaching for
          a size to make one button stand out among others, change the variant instead.{' '}
          <InlineCode>icon</InlineCode> is the exception to all of that — it&apos;s a square 32px
          button for a glyph with no label, and it&apos;s the right choice instead of hand-rolling a
          fixed-size <InlineCode>&lt;button&gt;</InlineCode>. For row actions, close buttons and
          pagination arrows, prefer <InlineCode>IconButton</InlineCode>: it takes the icon and a
          required <InlineCode>label</InlineCode>, defaults to <InlineCode>ghost</InlineCode>, and
          comes in <InlineCode>sm</InlineCode> (28px) and <InlineCode>md</InlineCode> (32px).
        </p>
        <p>
          <span className="font-medium text-text-primary">
            Sitting beside a form field.
          </span>{' '}
          The sizes run 28 / 32 / 36 on a 4px rhythm, and{' '}
          <InlineCode>lg</InlineCode> is 36px specifically so it matches a field — an{' '}
          <InlineCode>Input</InlineCode>, <InlineCode>Dropdown</InlineCode> or{' '}
          <InlineCode>Combobox</InlineCode> is 36px, 4px taller than a default button. In a filter
          bar or an inline form, use <InlineCode>size=&quot;lg&quot;</InlineCode> so the row lines up.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            Navigating rather than acting.
          </span>{' '}
          If the control takes someone to another page, use{' '}
          <InlineCode>asChild</InlineCode> and put a real{' '}
          <InlineCode>Link</InlineCode>/<InlineCode>&lt;a&gt;</InlineCode> inside it, rather than a
          button with an <InlineCode>onClick</InlineCode> that navigates. Use{' '}
          <InlineCode>link</InlineCode> when it should read as inline text rather than a control —
          it carries no horizontal padding so it lines up with surrounding copy.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            Groups.
          </span>{' '}
          <InlineCode>ButtonGroup</InlineCode> joins adjacent buttons into one segmented control,
          squaring the inner corners and collapsing the shared border. Use it for mutually
          exclusive views (SEM / SEO, list / grid) and mark the active one with{' '}
          <InlineCode>aria-pressed</InlineCode>.
        </p>
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Accessibility" tone="muted">
      <ul className="list-disc pl-md-2 space-y-md text-body-sm text-text-subtitle leading-relaxed">
        <li>
          Renders a real native <InlineCode>&lt;button&gt;</InlineCode>, so Tab reaches it and
          Enter/Space activate it without any extra handling.
        </li>
        <li>
          <InlineCode>isLoading</InlineCode> sets both the native{' '}
          <InlineCode>disabled</InlineCode> attribute and{' '}
          <InlineCode>aria-busy</InlineCode>, so the button can&apos;t be triggered while it runs and a
          screen reader is told work is in progress. The label stays put rather than being
          swapped for the spinner, so the button neither changes width nor loses its accessible
          name mid-action.
        </li>
        <li>
          <InlineCode>size=&quot;icon&quot;</InlineCode> renders no visible text, so it has no accessible
          name on its own — always pass <InlineCode>aria-label</InlineCode>. The same applies to
          any button given only <InlineCode>leftIcon</InlineCode>/
          <InlineCode>rightIcon</InlineCode> with no <InlineCode>children</InlineCode>.{' '}
          <InlineCode>IconButton</InlineCode> makes this impossible to forget: its required{' '}
          <InlineCode>label</InlineCode> becomes both the <InlineCode>aria-label</InlineCode> and
          the hover <InlineCode>title</InlineCode>.
        </li>
        <li>
          <InlineCode>asChild</InlineCode> renders your own element instead of a{' '}
          <InlineCode>&lt;button&gt;</InlineCode>. Use it for real navigation (a router{' '}
          <InlineCode>Link</InlineCode> or <InlineCode>&lt;a href&gt;</InlineCode>) so the element
          keeps link semantics — right-click, middle-click and &quot;open in new tab&quot; all work, which
          they don&apos;t on a button with an <InlineCode>onClick</InlineCode> handler.
        </li>
        <li>
          <InlineCode>ButtonGroup</InlineCode> sets <InlineCode>role=&quot;group&quot;</InlineCode> on the
          wrapper. For a segmented control where one option is selected, also mark the active
          button with <InlineCode>aria-pressed</InlineCode>.
        </li>
      </ul>
    </ShowcaseSection>
  </div>
  );
};

export default ButtonsPage;
