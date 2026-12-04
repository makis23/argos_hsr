// apps/client/src/modules/dev-tools/ui/pages/TooltipPage.tsx
import React from 'react';
import { Info, Pencil, Trash2 } from 'lucide-react';
import { WithTooltip, TooltipProvider, Button, Badge } from '@/components/ui';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import ComparisonTable from '../ComparisonTable';
import InlineCode from '../InlineCode';

const PREVIEW_CODE = `// optional: wrap a group so every WithTooltip below shares the timing
<TooltipProvider>
  <WithTooltip content="Ad spend divided by attributed revenue.">
    <Button variant="ghost" size="icon" className="h-5 w-5 min-h-0" aria-label="What is cost of sale?"
      leftIcon={<Info className="w-3.5 h-3.5" strokeWidth={1.5} />} />
  </WithTooltip>
</TooltipProvider>`;

const SIDES_CODE = `<WithTooltip content="Opens on top" side="top">…</WithTooltip>
<WithTooltip content="Opens on right" side="right">…</WithTooltip>`;

const ICON_CODE = `// an icon-only control says what it does on hover, and names
// itself with aria-label for everyone else
<WithTooltip content="Delete client">
  <Button size="icon" variant="ghost" aria-label="Delete client"
    leftIcon={<Trash2 className="w-3.5 h-3.5" />} />
</WithTooltip>`;

const DELAY_CODE = `// a row of icon buttons: no delay after the first, so scanning
// across them doesn't stutter
<WithTooltip content="Edit" delayDuration={0}>…</WithTooltip>`;

const TooltipPage: React.FC = () => (
  <TooltipProvider>
    <div className="w-full space-y-xl">
      <ComponentPageHeader
        name="Tooltip"
        description="A one-line hint on hover or focus — a definition or a name for something, never the only place information lives."
      />

      <ShowcaseSection title="Live preview" tone="plain">
        <div className="space-y-sm">
          <PreviewSurface>
            <span className="flex items-center gap-1.5 text-body-sm text-text-primary">
              Cost of sale
              <WithTooltip content="Ad spend divided by attributed revenue, over the selected date range.">
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-5 w-5 min-h-0"
                  aria-label="What is cost of sale?"
                  leftIcon={<Info className="h-3.5 w-3.5" strokeWidth={1.5} />}
                />
              </WithTooltip>
            </span>
          </PreviewSurface>
          <CodeBlock code={PREVIEW_CODE} />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Variants" tone="plain">
        <div className="space-y-xxxl">
          <VariantExample name="Sides" code={SIDES_CODE}>
            {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
              <WithTooltip key={side} content={`Opens on ${side}`} side={side}>
                <Button variant="soft" size="sm">
                  {side}
                </Button>
              </WithTooltip>
            ))}
          </VariantExample>

          <VariantExample name="On an icon-only control" code={ICON_CODE}>
            <WithTooltip content="Edit client">
              <Button size="icon" variant="ghost" aria-label="Edit client" leftIcon={<Pencil className="h-3.5 w-3.5" />} />
            </WithTooltip>
            <WithTooltip content="Delete client">
              <Button size="icon" variant="ghost" aria-label="Delete client" leftIcon={<Trash2 className="h-3.5 w-3.5" />} />
            </WithTooltip>
          </VariantExample>

          <VariantExample name="No delay, for a row of controls" code={DELAY_CODE}>
            <WithTooltip content="Edit client" delayDuration={0}>
              <Button size="icon" variant="soft" aria-label="Edit client" leftIcon={<Pencil className="h-3.5 w-3.5" />} />
            </WithTooltip>
            <WithTooltip content="Delete client" delayDuration={0}>
              <Button size="icon" variant="soft" aria-label="Delete client" leftIcon={<Trash2 className="h-3.5 w-3.5" />} />
            </WithTooltip>
          </VariantExample>

          <VariantExample
            name="On a truncated or abbreviated value"
            code={`<WithTooltip content="Verified fixed on 12 Aug by the feed repair job">\n  <span tabIndex={0}>\n    <Badge variant="success" appearance="soft" icon={null}>Verified</Badge>\n  </span>\n</WithTooltip>`}
          >
            <WithTooltip content="Verified fixed on 12 Aug by the feed repair job">
              <span tabIndex={0} className="rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary">
                <Badge variant="success" appearance="soft" icon={null}>
                  Verified
                </Badge>
              </span>
            </WithTooltip>
          </VariantExample>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Code snippet">
        <CodeBlock code={PREVIEW_CODE} />
      </ShowcaseSection>

      <ShowcaseSection title="When to use it" tone="muted">
        <div className="space-y-md-2 text-body-sm leading-relaxed text-text-subtitle">
          <p>
            <span className="font-medium text-text-primary">A tooltip is a hint, never the only source.</span> If
            something can only be learnt by hovering, it doesn&apos;t exist for touch users and is easy to miss for
            everyone else. Use it to define a metric or name an icon — not to hide a requirement, an error, or anything
            the person has to act on.
          </p>
          <p>
            <span className="font-medium text-text-primary">One line. If it needs two, it isn&apos;t a tooltip.</span>{' '}
            Longer explanation belongs in a hint under the field, an <InlineCode>Alert</InlineCode>, or a link to the
            real documentation. A paragraph that disappears when the pointer moves is a paragraph nobody finishes.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Use <InlineCode>WithTooltip</InlineCode>; <InlineCode>Tooltip</InlineCode> is the low-level part.
            </span>{' '}
            <InlineCode>WithTooltip content=…</InlineCode> wraps one element and brings its own provider when none is
            above it. <InlineCode>Tooltip</InlineCode>, <InlineCode>TooltipTrigger</InlineCode> and{' '}
            <InlineCode>TooltipContent</InlineCode> are the Radix parts it&apos;s built from — reach for them only when
            you need control WithTooltip doesn&apos;t give.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Stop using the <InlineCode>title</InlineCode> attribute.
            </span>{' '}
            It appears about 114 times across this codebase (approximate count). Native tooltips take about a second to
            show, can&apos;t be styled, never appear on touch, and are announced inconsistently by screen readers. This
            component replaces every one of them.
          </p>
          <ComparisonTable
            leftHeader="Tooltip"
            rightHeader="Popover"
            rows={[
              { left: 'Names or defines something already on screen', right: 'Holds content of its own' },
              { left: 'One short line', right: 'Several lines, a heading, a form' },
              { left: 'Opens on hover and on focus', right: 'Opens on click, stays until dismissed' },
              { left: 'Carries no actions and no links', right: 'Can contain buttons and links' },
              {
                left: 'Safe to miss — nothing is lost if it never opens',
                right: 'Meant to be read — the content lives nowhere else',
              },
            ]}
          />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Accessibility" tone="muted">
        <ul className="list-disc space-y-md pl-md-2 text-body-sm leading-relaxed text-text-subtitle">
          <li>
            It opens on <strong>focus</strong> as well as hover and closes on Escape, so it&apos;s reachable by keyboard
            — the native <InlineCode>title</InlineCode> is not.
          </li>
          <li>
            The trigger must be focusable. Wrapping a bare <InlineCode>&lt;svg&gt;</InlineCode> or a plain{' '}
            <InlineCode>&lt;span&gt;</InlineCode> gives a tooltip nobody can reach — wrap a button, as the preview does,
            or give the span <InlineCode>tabIndex=&#123;0&#125;</InlineCode> as the badge example does.
          </li>
          <li>
            An icon-only button still needs its own <InlineCode>aria-label</InlineCode>. The tooltip is a convenience
            for sighted mouse users; it is not the accessible name.
          </li>
          <li>
            Nothing interactive goes inside. A link in a tooltip can&apos;t be reached — the tooltip closes as soon as
            focus moves toward it.
          </li>
          <li>
            Wrap a group in one <InlineCode>TooltipProvider</InlineCode> rather than nesting them. Nested providers give
            different parts of the same screen different open delays, which reads as lag.
          </li>
        </ul>
      </ShowcaseSection>
    </div>
  </TooltipProvider>
);

export default TooltipPage;
