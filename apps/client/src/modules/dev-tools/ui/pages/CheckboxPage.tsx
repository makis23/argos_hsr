// apps/client/src/modules/dev-tools/ui/pages/CheckboxPage.tsx
import React, { useState } from 'react';
import { Checkbox, FormField } from '@/components/ui';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import InlineCode from '../InlineCode';

const CHILDREN = ['Search', 'Shopping', 'Performance Max'] as const;

const BASIC_CODE = `<Checkbox checked={checked} onChange={setChecked} label="Include paused campaigns" />`;

const DESC_CODE = `// the description sits under the label, in caption text
<Checkbox
  checked={checked}
  onChange={setChecked}
  label="Auto-pause on overspend"
  description="Pauses any campaign that exceeds its daily budget by 20%."
/>`;

const GROUP_CODE = `// the parent is indeterminate while some but not all children are on
<Checkbox
  checked={all}
  indeterminate={some && !all}
  onChange={toggleAll}
  label="All channels"
/>
{children.map((c) => (
  <Checkbox key={c} checked={on.includes(c)} onChange={() => toggle(c)} label={c} />
))}`;

const STATE_CODE = `<Checkbox checked={checked} onChange={setChecked} label="Checked" />
<Checkbox checked={false} onChange={() => {}} label="Unchecked" />
<Checkbox checked disabled label="Locked on" />
<Checkbox checked={false} disabled label="Locked off" />
<Checkbox invalid checked={false} onChange={() => {}} label="Required" />`;

const CheckboxPage: React.FC = () => {
  const [basic, setBasic] = useState(true);
  const [desc, setDesc] = useState(false);
  const [cardChecked, setCardChecked] = useState(true);
  const [on, setOn] = useState<string[]>(['Search']);

  const all = on.length === CHILDREN.length;
  const some = on.length > 0;

  return (
    <div className="w-full space-y-xl">
      <ComponentPageHeader
        name="Checkbox"
        description="A tri-state checkbox for independent options, with an optional description and a parent/child group."
      />

      <ShowcaseSection title="Live preview" tone="plain">
        <div className="space-y-sm">
          <PreviewSurface>
            <Checkbox checked={basic} onChange={setBasic} label="Include paused campaigns" />
          </PreviewSurface>
          <CodeBlock code={BASIC_CODE} />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Variants" tone="plain">
        <div className="space-y-xxxl">
          <VariantExample name="States" code={STATE_CODE}>
            <div className="flex flex-col gap-md-2">
              <Checkbox checked={basic} onChange={setBasic} label="Checked" />
              <Checkbox checked={false} onChange={() => {}} label="Unchecked" />
              <Checkbox checked disabled label="Locked on" />
              <Checkbox checked={false} disabled label="Locked off" />
              <Checkbox invalid checked={false} onChange={() => {}} label="Required" />
            </div>
          </VariantExample>

          <VariantExample name="With a description" code={DESC_CODE}>
            <Checkbox
              checked={desc}
              onChange={setDesc}
              label="Auto-pause on overspend"
              description="Pauses any campaign that exceeds its daily budget by 20%."
            />
          </VariantExample>

          <VariantExample name="Indeterminate parent" code={GROUP_CODE}>
            <div className="flex flex-col gap-md-2">
              <Checkbox
                checked={all}
                indeterminate={some && !all}
                onChange={() => setOn(all ? [] : [...CHILDREN])}
                label="All channels"
              />
              <div className="flex flex-col gap-md-2 pl-lg-2">
                {CHILDREN.map((c) => (
                  <Checkbox
                    key={c}
                    checked={on.includes(c)}
                    onChange={() =>
                      setOn((v) => (v.includes(c) ? v.filter((x) => x !== c) : [...v, c]))
                    }
                    label={c}
                  />
                ))}
              </div>
            </div>
          </VariantExample>

          <VariantExample
            name="As a card"
            code={`// the whole box is the hit target, and it turns blue when checked\n<Checkbox appearance="card" checked={seoOnly} onChange={setSeoOnly}\n  label="SEO Only Client" description="This client is not running paid ads." />`}
            fill
          >
            <div className="w-full max-w-[440px]">
              <Checkbox
                appearance="card"
                checked={cardChecked}
                onChange={setCardChecked}
                label="SEO Only Client"
                description="This client is not running paid ads."
              />
            </div>
          </VariantExample>

          <VariantExample
            name="In a form, with an error"
            code={`<FormField error="Pick at least one channel.">\n  {(field) => <Checkbox id={field.id} invalid={field.invalid} checked={false} label="Search" />}\n</FormField>`}
          >
            <div className="w-full max-w-[320px]">
              <FormField error="Pick at least one channel.">
                {(field) => (
                  <Checkbox id={field.id} invalid={field.invalid} checked={false} label="Search" />
                )}
              </FormField>
            </div>
          </VariantExample>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Code snippet">
        <CodeBlock code={BASIC_CODE} />
      </ShowcaseSection>

      <ShowcaseSection title="When to use it" tone="muted">
        <div className="space-y-md-2 text-body-sm text-text-subtitle leading-relaxed">
          <p>
            <span className="font-medium text-text-primary">
              Checkbox for independent options, Toggle for a setting.
            </span>{' '}
            A checkbox is something you tick and then submit — it&apos;s part of a form. A toggle takes
            effect the moment it moves. If there&apos;s a Save button involved, it&apos;s a checkbox.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Indeterminate is a parent&apos;s state, never a user choice.
            </span>{' '}
            It means &quot;some of the children below are on&quot; and is set by you, not reachable by
            clicking. Clicking the parent selects or clears all of them.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Put the explanation in <InlineCode>description</InlineCode>, not the label.
            </span>{' '}
            The label is the thing you&apos;re agreeing to; the description says what happens. Keeping
            them separate also keeps the accessible name short.
          </p>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Accessibility" tone="muted">
        <ul className="list-disc pl-md-2 space-y-md text-body-sm text-text-subtitle leading-relaxed">
          <li>
            Built on Radix Checkbox. The previous version was a{' '}
            <InlineCode>&lt;label&gt;</InlineCode> wrapping a{' '}
            <InlineCode>&lt;div onClick&gt;</InlineCode>: Tab never reached it, Space did nothing,
            and it exposed no <InlineCode>aria-checked</InlineCode> — a screen reader had no idea
            it was a checkbox or what state it held. All of that now comes from the primitive, and
            the props are unchanged, so existing call sites inherited the fix.
          </li>
          <li>
            The label is a real <InlineCode>&lt;label htmlFor&gt;</InlineCode>, so clicking the
            text toggles the box and the control announces with its name.
          </li>
          <li>
            Indeterminate reports as <InlineCode>aria-checked=&quot;mixed&quot;</InlineCode> rather than
            being a third look with no meaning attached.
          </li>
          <li>
            Focus is a visible ring on the box, and the hit target includes the label — a 14px box
            alone is a small target.
          </li>
        </ul>
      </ShowcaseSection>
    </div>
  );
};

export default CheckboxPage;
