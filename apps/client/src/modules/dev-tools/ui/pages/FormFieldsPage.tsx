// apps/client/src/modules/dev-tools/ui/pages/FormFieldsPage.tsx
import React, { useState } from 'react';
import { Input, SearchInput, Textarea, Dropdown, Combobox, MultiSelect, FormField } from '@/components/ui';
import type { DropdownOption, DropdownOptionGroup } from '@/components/ui';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import InlineCode from '../InlineCode';
import ExampleTabs from '../ExampleTabs';

const STATUS: DropdownOption[] = [
  { value: 'active', label: 'Active' },
  { value: 'paused', label: 'Paused' },
  { value: 'onboarding', label: 'Onboarding' },
  { value: 'archived', label: 'Archived', disabled: true },
];

const GROUPED: DropdownOptionGroup[] = [
  {
    label: 'Search',
    options: [
      { value: 'cos', label: 'Cost of Sale' },
      { value: 'cpc', label: 'Cost per Click' },
      { value: 'roas', label: 'ROAS' },
    ],
  },
  {
    label: 'Shopping',
    options: [
      { value: 'impr-share', label: 'Impression Share' },
      { value: 'feed-health', label: 'Feed Health' },
    ],
  },
];

const CHANNELS: DropdownOption[] = [
  { value: 'shopping', label: 'Shopping' },
  { value: 'pmax', label: 'Performance Max' },
  { value: 'search', label: 'Search' },
  { value: 'display', label: 'Display' },
  { value: 'video', label: 'Video' },
  { value: 'demand-gen', label: 'Demand Gen', disabled: true },
];

const CLIENTS: DropdownOption[] = [
  'MonkeySports', 'Big Slab Jerky', 'Northline Outdoors', 'Cedar & Co',
  'Harbour Supply', 'Vantage Tools', 'Kestrel Athletics', 'Ridgeway Home',
].map((label) => ({ value: label.toLowerCase().replace(/\W+/g, '-'), label }));

type FieldTab = 'input' | 'dropdown' | 'combobox';
const FIELD_TABS: { value: FieldTab; label: string }[] = [
  { value: 'input', label: 'Input' },
  { value: 'dropdown', label: 'Dropdown' },
  { value: 'combobox', label: 'Combobox' },
];

const PREVIEW_CODE = `<FormField label="Client name" required hint="Shown across every report.">
  {(field) => (
    <Input id={field.id} invalid={field.invalid} required={field.required}
      aria-describedby={field.describedBy} value={name} onChange={(e) => setName(e.target.value)} />
  )}
</FormField>`;

const INPUT_CODE = `<Input placeholder="e.g., MonkeySports" />`;

const DROPDOWN_CODE = `// short list — no filter box to tab past
<Dropdown options={status} value={value} onChange={setValue} />`;

const COMBOBOX_CODE = `// long list — filter in the panel
<Combobox options={clients} value={client} onChange={setClient}
  searchPlaceholder="Search clients…" />`;

const GROUPED_CODE = `<Dropdown
  options={[
    { label: 'Search', options: [{ value: 'cos', label: 'Cost of Sale' }] },
    { label: 'Shopping', options: [{ value: 'feed-health', label: 'Feed Health' }] },
  ]}
  value={metric}
  onChange={setMetric}
/>`;

const ERROR_CODE = `// FormField wires the message to the control with aria-describedby
// and flips it to role="alert", so the failure is announced
<FormField label="Client name" required error="This client already exists.">
  {(field) => (
    <Input id={field.id} invalid={field.invalid} required={field.required}
      aria-describedby={field.describedBy} defaultValue="MonkeySports" />
  )}
</FormField>`;

const MULTI_CODE = `// the panel stays open between picks — that is the whole point
<FormField label="Channels" hint="Leave empty to include everything.">
  <MultiSelect
    aria-label="Channels"
    options={CHANNELS}
    value={channels}
    onChange={setChannels}
    selectAll
    placeholder="All channels"
  />
</FormField>

<MultiSelect aria-label="Status" options={status} value={[]} onChange={() => {}}
  searchable={false} placeholder="No status filter" />`;

const TEXT_CODE = `// several lines of free text — same skin as Input, 80px minimum height
<FormField label="Notes" hint="Visible to everyone on the account.">
  {(field) => (
    <Textarea id={field.id} aria-describedby={field.describedBy}
      placeholder="What changed and why…" />
  )}
</FormField>

// an Input with the search icon and "Search…" placeholder built in
<SearchInput placeholder="Search campaigns…" aria-label="Search campaigns" />`;

const STATE_CODE = `<Input disabled value="Locked" readOnly />
<Dropdown options={status} loading placeholder="Loading…" />
<Combobox options={clients} disabled placeholder="Unavailable" />`;

const FormFieldsPage: React.FC = () => {
  const [name, setName] = useState('MonkeySports');
  const [status, setStatus] = useState('active');
  const [metric, setMetric] = useState('cos');
  const [client, setClient] = useState('');
  const [tab, setTab] = useState<FieldTab>('dropdown');
  const [channels, setChannels] = useState<string[]>(['shopping', 'pmax']);

  return (
    <div className="w-full space-y-xl">
      <ComponentPageHeader
        name="Form Fields"
        description="Controls that capture a value — text, multi-line text, search, single-select, searchable select and multi-select — plus the label, hint and error wiring around them."
      />

      <ShowcaseSection title="Live preview" tone="plain">
        <div className="space-y-sm">
          <PreviewSurface>
            <div className="w-full max-w-[320px]">
              <FormField label="Client name" required hint="Shown across every report.">
                {(field) => (
                  <Input
                    id={field.id}
                    invalid={field.invalid}
                    required={field.required}
                    aria-describedby={field.describedBy}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                )}
              </FormField>
            </div>
          </PreviewSurface>
          <CodeBlock code={PREVIEW_CODE} />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Variants" tone="plain">
        <div className="space-y-xxxl">
          <div className="space-y-sm">
            <div className="flex items-center justify-between gap-md-2">
              <h3 className="text-body-sm font-medium text-text-primary">
                The three field types
              </h3>
              <ExampleTabs
                aria-label="Field type"
                options={FIELD_TABS}
                value={tab}
                onChange={setTab}
              />
            </div>
            <PreviewSurface>
              <div className="w-full max-w-[320px]">
                {tab === 'input' && (
                  <Input
                    placeholder="e.g., MonkeySports"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                )}
                {tab === 'dropdown' && (
                  <Dropdown
                    aria-label="Status"
                    options={STATUS}
                    value={status}
                    onChange={setStatus}
                  />
                )}
                {tab === 'combobox' && (
                  <Combobox
                    aria-label="Client"
                    options={CLIENTS}
                    value={client}
                    onChange={setClient}
                    placeholder="Select a client"
                    searchPlaceholder="Search clients…"
                  />
                )}
              </div>
            </PreviewSurface>
            <CodeBlock
              code={
                tab === 'input' ? INPUT_CODE : tab === 'dropdown' ? DROPDOWN_CODE : COMBOBOX_CODE
              }
            />
          </div>

          <VariantExample name="Grouped options" code={GROUPED_CODE}>
            <div className="w-full max-w-[320px]">
              <Dropdown
                aria-label="Metric"
                options={GROUPED}
                value={metric}
                onChange={setMetric}
              />
            </div>
          </VariantExample>

          <VariantExample name="Error" code={ERROR_CODE}>
            <div className="w-full max-w-[320px]">
              <FormField label="Client name" required error="This client already exists.">
                {(field) => (
                  <Input
                    id={field.id}
                    invalid={field.invalid}
                    required={field.required}
                    aria-describedby={field.describedBy}
                    defaultValue="MonkeySports"
                  />
                )}
              </FormField>
            </div>
          </VariantExample>

          <VariantExample name="Several at once" code={MULTI_CODE}>
            <div className="w-full max-w-[320px] space-y-md-2">
              <FormField label="Channels" hint="Leave empty to include everything.">
                <MultiSelect
                  aria-label="Channels"
                  options={CHANNELS}
                  value={channels}
                  onChange={setChannels}
                  selectAll
                  placeholder="All channels"
                />
              </FormField>
              <MultiSelect
                aria-label="Status"
                options={STATUS}
                value={[]}
                onChange={() => {}}
                searchable={false}
                placeholder="No status filter"
              />
            </div>
          </VariantExample>

          <VariantExample name="Multi-line and search — Textarea, SearchInput" code={TEXT_CODE}>
            <div className="w-full max-w-[320px] space-y-md-2">
              <FormField label="Notes" hint="Visible to everyone on the account.">
                {(field) => (
                  <Textarea
                    id={field.id}
                    aria-describedby={field.describedBy}
                    placeholder="What changed and why…"
                  />
                )}
              </FormField>
              <SearchInput placeholder="Search campaigns…" aria-label="Search campaigns" />
            </div>
          </VariantExample>

          <VariantExample name="Disabled and loading" code={STATE_CODE}>
            <div className="w-full max-w-[320px] space-y-md-2">
              <Input disabled value="Locked" readOnly />
              <Dropdown aria-label="Loading" options={STATUS} loading placeholder="Loading…" />
              <Combobox aria-label="Disabled" options={CLIENTS} disabled placeholder="Unavailable" />
            </div>
          </VariantExample>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Code snippet">
        <CodeBlock code={PREVIEW_CODE} />
      </ShowcaseSection>

      <ShowcaseSection title="When to use it" tone="muted">
        <div className="space-y-md-2 text-body-sm text-text-subtitle leading-relaxed">
          <p>
            <span className="font-medium text-text-primary">
              A multi-select must not close after each pick.
            </span>{' '}
            Choosing four channels should cost four clicks, not four clicks and three reopens.{' '}
            <InlineCode>MultiSelect</InlineCode> keeps the panel open and summarises the choice on
            the trigger — naming up to two, counting beyond that — so the field stays the same
            height as everything else on the row instead of growing a stack of chips.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Dates have their own page.
            </span>{' '}
            <InlineCode>DatePicker</InlineCode> and <InlineCode>DateRangePicker</InlineCode> are
            form fields and share this skin and this 36px height, but they carry enough of their own
            decisions — presets, bounds, how many months to show — to be documented separately. Never
            use a plain <InlineCode>Input</InlineCode> for a date.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              One skin, every control.
            </span>{' '}
            Input, Textarea, SearchInput, Dropdown, Combobox and MultiSelect all render from the
            same <InlineCode>fieldClasses</InlineCode> — 36px tall, matching a{' '}
            <InlineCode>size=&quot;lg&quot;</InlineCode> Button exactly, outlined with an inset ring rather
            than a border so nothing sits a pixel taller than its neighbour. A text field and a
            picker side by side in a form have to be indistinguishable. Textarea only adds an 80px
            minimum height; reach for <InlineCode>SearchInput</InlineCode> rather than an Input with
            a hand-placed search icon.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Dropdown or Combobox?
            </span>{' '}
            <InlineCode>Dropdown</InlineCode> for a short, known list — status, a metric, a date
            range. <InlineCode>Combobox</InlineCode> once the list is long enough that scanning it
            is the slow part — accounts, campaigns, products. A filter box over five options is
            just another thing to tab past.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Always wrap in FormField.
            </span>{' '}
            It owns the label, the required marker and the hint or error line, and it connects the
            message to the control with <InlineCode>aria-describedby</InlineCode> — which is the
            part that gets skipped when this is hand-rolled.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              A menu is not a field.
            </span>{' '}
            <InlineCode>DropdownMenu</InlineCode> looks similar but fires actions and holds no
            value, so it never takes a label, a required marker or an error. It doesn&apos;t belong on
            this page.
          </p>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Accessibility" tone="muted">
        <ul className="list-disc pl-md-2 space-y-md text-body-sm text-text-subtitle leading-relaxed">
          <li>
            <InlineCode>Dropdown</InlineCode> is built on Radix DropdownMenu, with the options as a
            radio group. The old hand-rolled version had no <InlineCode>aria-expanded</InlineCode>,
            no arrow-key navigation inside the panel and no Escape-to-close — all of that now comes
            for free, and the props didn&apos;t change, so existing call sites inherited it.
          </li>
          <li>
            <InlineCode>Combobox</InlineCode> uses Popover + cmdk rather than Radix Select, because
            Select owns typing for its own typeahead and a filter box can&apos;t live inside it. Arrow
            keys move through filtered results, Enter selects, Escape closes.
          </li>
          <li>
            <InlineCode>FormField</InlineCode> ties the hint or error to the control with{' '}
            <InlineCode>aria-describedby</InlineCode> and sets{' '}
            <InlineCode>aria-invalid</InlineCode> on failure. The error line is{' '}
            <InlineCode>role=&quot;alert&quot;</InlineCode> so it&apos;s announced; a static hint isn&apos;t.
          </li>
          <li>
            The required asterisk is <InlineCode>aria-hidden</InlineCode> — the real signal is the{' '}
            <InlineCode>required</InlineCode> attribute on the control, since a screen reader
            shouldn&apos;t read &quot;asterisk&quot;.
          </li>
          <li>
            Error state is never colour alone: the ring turns red <em>and</em> a message appears,
            so it survives colourblindness and greyscale.
          </li>
        </ul>
      </ShowcaseSection>
    </div>
  );
};

export default FormFieldsPage;
