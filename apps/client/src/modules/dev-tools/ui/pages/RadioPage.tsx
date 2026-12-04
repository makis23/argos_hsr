// apps/client/src/modules/dev-tools/ui/pages/RadioPage.tsx
import React, { useState } from 'react';
import { RadioGroup, FormField, Checkbox } from '@/components/ui';
import type { RadioOption } from '@/components/ui';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import ComparisonTable from '../ComparisonTable';
import InlineCode from '../InlineCode';

const ATTRIBUTION: RadioOption[] = [
  { value: 'last-click', label: 'Last click' },
  { value: 'data-driven', label: 'Data-driven' },
  { value: 'first-click', label: 'First click' },
];

const ATTRIBUTION_DESCRIBED: RadioOption[] = [
  {
    value: 'last-click',
    label: 'Last click',
    description: 'All credit to the final click before the conversion.',
  },
  {
    value: 'data-driven',
    label: 'Data-driven',
    description: 'Google distributes credit across the path. Needs 300 conversions a month.',
  },
  {
    value: 'first-click',
    label: 'First click',
    description: 'All credit to the click that started the path.',
  },
];

const FREQUENCY: RadioOption[] = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'never', label: 'Never' },
];

const PLANS: RadioOption[] = [
  {
    value: 'standard',
    label: 'Standard sync',
    description: 'Once a day, overnight. Right for almost every account.',
  },
  {
    value: 'frequent',
    label: 'Frequent sync',
    description: 'Every four hours. Uses more of the daily API quota.',
  },
  {
    value: 'manual',
    label: 'Manual only',
    description: 'Nothing runs until someone presses sync.',
    disabled: true,
  },
];

const PREVIEW_CODE = `<RadioGroup
  aria-label="Attribution model"
  options={ATTRIBUTION}
  value={model}
  onChange={setModel}
/>`;

const DESC_CODE = `// the description is where the actual decision gets made
const ATTRIBUTION = [
  { value: 'last-click', label: 'Last click',
    description: 'All credit to the final click before the conversion.' },
  …
];

<RadioGroup options={ATTRIBUTION} value={model} onChange={setModel} />`;

const HORIZONTAL_CODE = `// only for two or three short labels that fit on one line
<RadioGroup orientation="horizontal" options={FREQUENCY} … />`;

const CARD_CODE = `// the whole card is the hit target, not just the 14px dot
<RadioGroup appearance="card" options={PLANS} value={plan} onChange={setPlan} />`;

const STATE_CODE = `// one option unavailable
{ value: 'manual', label: 'Manual only', disabled: true }

// the whole group locked
<RadioGroup disabled options={FREQUENCY} value="weekly" />`;

const FORM_CODE = `// FormField draws the label and error; describedBy ties the message to the group
<FormField label="Attribution model" required error="Pick a model to continue.">
  {(field) => (
    <RadioGroup
      aria-label="Attribution model"
      aria-describedby={field.describedBy}
      invalid={field.invalid}
      options={ATTRIBUTION}
      value={model}
      onChange={setModel}
    />
  )}
</FormField>`;

const RadioPage: React.FC = () => {
  const [model, setModel] = useState('last-click');
  const [described, setDescribed] = useState('data-driven');
  const [frequency, setFrequency] = useState('weekly');
  const [plan, setPlan] = useState('standard');
  const [invalidValue, setInvalidValue] = useState<string | undefined>();

  return (
    <div className="w-full space-y-xl">
      <ComponentPageHeader
        name="Radio"
        description="Pick exactly one from a short list where every choice is worth seeing at once."
      />

      <ShowcaseSection title="Live preview" tone="plain">
        <div className="space-y-sm">
          <PreviewSurface>
            <RadioGroup
              aria-label="Attribution model"
              options={ATTRIBUTION}
              value={model}
              onChange={setModel}
            />
          </PreviewSurface>
          <CodeBlock code={PREVIEW_CODE} />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Variants" tone="plain">
        <div className="space-y-xxxl">
          <VariantExample name="With descriptions" code={DESC_CODE} fill>
            <div className="w-full max-w-[440px]">
              <RadioGroup
                aria-label="Attribution model, described"
                options={ATTRIBUTION_DESCRIBED}
                value={described}
                onChange={setDescribed}
              />
            </div>
          </VariantExample>

          <VariantExample name="Horizontal" code={HORIZONTAL_CODE} fill>
            <RadioGroup
              aria-label="Email frequency"
              orientation="horizontal"
              options={FREQUENCY}
              value={frequency}
              onChange={setFrequency}
            />
          </VariantExample>

          <VariantExample name="As cards" code={CARD_CODE} fill>
            <div className="w-full max-w-[440px]">
              <RadioGroup
                aria-label="Sync schedule"
                appearance="card"
                options={PLANS}
                value={plan}
                onChange={setPlan}
              />
            </div>
          </VariantExample>

          <VariantExample name="Disabled — one option, and the whole group" code={STATE_CODE} fill>
            <div className="flex w-full flex-col gap-xl">
              <RadioGroup
                aria-label="Sync schedule with one option unavailable"
                options={PLANS.map(({ description, ...o }) => o)}
                value="standard"
                onChange={() => {}}
              />
              <div className="border-t border-divider pt-lg-2">
                <RadioGroup
                  aria-label="Email frequency, locked"
                  orientation="horizontal"
                  options={FREQUENCY}
                  value="weekly"
                  disabled
                />
              </div>
            </div>
          </VariantExample>

          <VariantExample name="Inside a FormField, with an error" code={FORM_CODE} fill>
            <div className="w-full max-w-[440px]">
              <FormField
                label="Attribution model"
                required
                error={invalidValue ? undefined : 'Pick a model to continue.'}
              >
                {(field) => (
                  <RadioGroup
                    aria-label="Attribution model"
                    aria-describedby={field.describedBy}
                    invalid={field.invalid}
                    options={ATTRIBUTION}
                    value={invalidValue}
                    onChange={setInvalidValue}
                  />
                )}
              </FormField>
            </div>
          </VariantExample>

          <VariantExample
            name="Not a radio — use a Checkbox when more than one can be true"
            code={`// "one of these" → RadioGroup\n// "any of these" → Checkbox`}
            fill
          >
            <div className="flex w-full flex-col gap-md-2">
              <Checkbox label="Email me when an alert fires" checked onChange={() => {}} />
              <Checkbox label="Email me the weekly summary" onChange={() => {}} />
              <Checkbox label="Email me when a sync fails" checked onChange={() => {}} />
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
              Two to five options, all worth reading.
            </span>{' '}
            A radio group spends vertical space to make every choice visible at once. That&apos;s a good
            trade when the options need comparing — attribution models, sync schedules — and a bad
            one for a list of clients. Past about five, use a{' '}
            <InlineCode>Dropdown</InlineCode>; past a screenful, a{' '}
            <InlineCode>Combobox</InlineCode>.
          </p>
          <ComparisonTable
            leftHeader="RadioGroup"
            rightHeader="Dropdown"
            rows={[
              { left: 'Every option visible without acting', right: 'Options hidden until opened' },
              { left: '2–5 options', right: '6 and up' },
              { left: 'The choices need comparing', right: 'The choice is already known' },
              { left: 'Costs vertical space', right: 'Costs a click' },
              { left: 'Attribution model, sync schedule', right: 'Client, campaign, country' },
            ]}
          />
          <p>
            <span className="font-medium text-text-primary">
              Radio for &quot;one of these&quot;, checkbox for &quot;any of these&quot;.
            </span>{' '}
            The shape is the promise: a circle means the others turn off, a square means they don&apos;t.
            A column of checkboxes where only one may be true is the most common version of this
            mistake — and a radio group that the user can&apos;t clear is the other, so if &quot;none&quot; is a
            legitimate answer, it needs to be an option.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Always start with something selected.
            </span>{' '}
            A group with nothing chosen can&apos;t be returned to that state by the person, so an empty
            default is a trap unless &quot;none&quot; is spelled out as a real option. Pick the safe default
            and let them move off it.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              The description carries the decision.
            </span>{' '}
            &quot;Data-driven&quot; means nothing on its own. If the labels alone don&apos;t let someone choose
            correctly, they need descriptions — and if the descriptions are long enough to need
            room, use the card appearance.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Horizontal only for two or three short labels.
            </span>{' '}
            A horizontal group that wraps is unreadable, because it stops being obvious which label
            belongs to which dot. Vertical is the default for a reason.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Not a toggle, and not tabs.
            </span>{' '}
            Two mutually exclusive options that take effect immediately are a{' '}
            <InlineCode>Toggle</InlineCode>. Switching between views of one subject is{' '}
            <InlineCode>Tabs</InlineCode>. A radio group states an intent that gets saved.
          </p>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Accessibility" tone="muted">
        <ul className="list-disc space-y-md pl-md-2 text-body-sm leading-relaxed text-text-subtitle">
          <li>
            The group is <strong>one tab stop</strong>, and the arrow keys move between options.
            That&apos;s the behaviour that distinguishes a radio group from a column of checkboxes — and
            it&apos;s what hand-rolled versions almost always lose.
          </li>
          <li>
            Arrowing onto an option selects it. That&apos;s correct radio behaviour, not a bug, so never
            put a destructive action behind one.
          </li>
          <li>
            The group needs its own name — <InlineCode>aria-label</InlineCode>, or a{' '}
            <InlineCode>FormField</InlineCode> label. Without it a screen reader announces &quot;Last
            click, radio button, 1 of 3&quot; with no idea what&apos;s being chosen.
          </li>
          <li>
            Every label uses <InlineCode>htmlFor</InlineCode>, so the words are part of the hit
            target — a 14px dot on its own is well under a comfortable target size. In the card
            appearance the whole card is clickable.
          </li>
          <li>
            A selected card is marked by a border colour <em>and</em> a background tint{' '}
            <em>and</em> the filled dot, so selection never rests on colour alone.
          </li>
          <li>
            A disabled option stays in the reading order and is announced as disabled, rather than
            being removed — people need to know the choice exists and why they can&apos;t have it.
          </li>
        </ul>
      </ShowcaseSection>
    </div>
  );
};

export default RadioPage;
