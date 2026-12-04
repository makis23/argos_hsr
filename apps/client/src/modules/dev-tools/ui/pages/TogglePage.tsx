// apps/client/src/modules/dev-tools/ui/pages/TogglePage.tsx
import React, { useState } from 'react';
import { Toggle } from '@/components/ui';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import InlineCode from '../InlineCode';

const BASIC_CODE = `<Toggle enabled={enabled} onChange={setEnabled} label="Conversion lag adjustment" />`;

const DESC_CODE = `<Toggle
  enabled={enabled}
  onChange={setEnabled}
  label="Conversion lag adjustment"
  description="Backfills conversions that land after the click, up to 30 days."
/>`;

const SIZE_CODE = `<Toggle size="sm" enabled={on} onChange={setOn} label="Small" />   // 28x16, for dense rows
<Toggle enabled={on} onChange={setOn} label="Medium" />            // md, 34x19, the default`;

const SETTINGS_CODE = `// toggles take effect immediately — no Save button in sight
<div className="flex flex-col gap-lg-2">
  {settings.map((s) => (
    <Toggle key={s.id} enabled={s.on} onChange={() => flip(s.id)}
      label={s.label} description={s.description} />
  ))}
</div>`;

const SETTINGS = [
  {
    id: 'lag',
    label: 'Conversion lag adjustment',
    description: 'Backfills conversions that land after the click, up to 30 days.',
  },
  {
    id: 'alerts',
    label: 'Budget alerts',
    description: 'Posts to Slack when a campaign passes 90% of its daily budget.',
  },
  { id: 'weekly', label: 'Weekly summary email', description: 'Sent every Monday at 08:00.' },
];

const TogglePage: React.FC = () => {
  const [basic, setBasic] = useState(true);
  const [desc, setDesc] = useState(true);
  const [small, setSmall] = useState(true);
  const [on, setOn] = useState<string[]>(['lag', 'weekly']);

  return (
    <div className="w-full space-y-xl">
      <ComponentPageHeader
        name="Toggle"
        description="An on/off switch for settings that take effect immediately."
      />

      <ShowcaseSection title="Live preview" tone="plain">
        <div className="space-y-sm">
          <PreviewSurface>
            <Toggle enabled={basic} onChange={setBasic} label="Conversion lag adjustment" />
          </PreviewSurface>
          <CodeBlock code={BASIC_CODE} />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Variants" tone="plain">
        <div className="space-y-xxxl">
          <VariantExample name="States" code={BASIC_CODE}>
            <div className="flex flex-col gap-md-2">
              <Toggle enabled={basic} onChange={setBasic} label="On" />
              <Toggle enabled={false} onChange={() => {}} label="Off" />
              <Toggle enabled disabled label="Locked on" />
              <Toggle enabled={false} disabled label="Locked off" />
            </div>
          </VariantExample>

          <VariantExample name="With a description" code={DESC_CODE}>
            <Toggle
              enabled={desc}
              onChange={setDesc}
              label="Conversion lag adjustment"
              description="Backfills conversions that land after the click, up to 30 days."
            />
          </VariantExample>

          <VariantExample name="Sizes" code={SIZE_CODE}>
            <Toggle size="sm" enabled={small} onChange={setSmall} label="Small" />
            <Toggle enabled={small} onChange={setSmall} label="Medium" />
          </VariantExample>

          <VariantExample name="A settings list" code={SETTINGS_CODE} fill>
            <div className="flex flex-col gap-lg-2 w-full max-w-[420px]">
              {SETTINGS.map((s) => (
                <Toggle
                  key={s.id}
                  enabled={on.includes(s.id)}
                  onChange={() =>
                    setOn((v) => (v.includes(s.id) ? v.filter((x) => x !== s.id) : [...v, s.id]))
                  }
                  label={s.label}
                  description={s.description}
                />
              ))}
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
              A toggle applies immediately.
            </span>{' '}
            That&apos;s the whole distinction from a checkbox. If the change only takes effect after a
            Save button, it&apos;s a checkbox — a toggle that needs saving lies about what it just did.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Label the setting, not the state.
            </span>{' '}
            &quot;Budget alerts&quot;, not &quot;Enable budget alerts&quot; or &quot;Budget alerts: on&quot; — the switch itself
            already shows the state, and the label shouldn&apos;t contradict it when it flips.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              There is only one switch now.
            </span>{' '}
            A second, off-brand <InlineCode>switch.tsx</InlineCode> used to sit alongside this one
            in stock neutral colours, with a different prop API and no adoption. It&apos;s been deleted
            — this component has both the brand look and the semantics that one had.
          </p>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Accessibility" tone="muted">
        <ul className="list-disc pl-md-2 space-y-md text-body-sm text-text-subtitle leading-relaxed">
          <li>
            Built on Radix Switch, so it reports <InlineCode>role=&quot;switch&quot;</InlineCode> with{' '}
            <InlineCode>aria-checked</InlineCode> and toggles with Space. The previous version was
            a <InlineCode>&lt;div onClick&gt;</InlineCode> — unreachable by keyboard and silent to
            a screen reader. The props didn&apos;t change, so existing call sites inherited the fix.
          </li>
          <li>
            The label is a real <InlineCode>&lt;label htmlFor&gt;</InlineCode>, so the switch
            announces with its name and the text is part of the hit target.
          </li>
          <li>
            State is never carried by colour alone — the thumb moves as well as the track
            changing, so it survives greyscale and colourblindness.
          </li>
          <li>
            Focus shows a visible ring with an offset, so it&apos;s legible against both the on and off
            track colours.
          </li>
        </ul>
      </ShowcaseSection>
    </div>
  );
};

export default TogglePage;
