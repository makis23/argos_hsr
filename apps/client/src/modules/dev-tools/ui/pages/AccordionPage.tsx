// apps/client/src/modules/dev-tools/ui/pages/AccordionPage.tsx
import React from 'react';
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent, Badge } from '@/components/ui';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import InlineCode from '../InlineCode';

const PREVIEW_CODE = `<Accordion type="single" collapsible>
  <AccordionItem value="cos">
    <AccordionTrigger>How is cost of sale calculated?</AccordionTrigger>
    <AccordionContent>
      Ad spend divided by attributed revenue, over the selected date range.
    </AccordionContent>
  </AccordionItem>
</Accordion>`;

const MULTI_CODE = `// several open at once — for settings groups, where people
// compare two sections side by side
<Accordion type="multiple" defaultValue={['budget']}>…</Accordion>`;

const OPEN_CODE = `// the first section open on arrival
<Accordion type="single" collapsible defaultValue="budget">…</Accordion>`;

const RICH_CODE = `<AccordionTrigger>
  <span className="flex items-center gap-md-2">
    Feed errors
    <Badge variant="error" appearance="soft" icon={null}>3</Badge>
  </span>
</AccordionTrigger>`;

const FAQ = [
  {
    value: 'cos',
    q: 'How is cost of sale calculated?',
    a: 'Ad spend divided by attributed revenue, over the selected date range. It does not include agency fees.',
  },
  {
    value: 'drift',
    q: 'Why do figures change during the day?',
    a: "Conversions are attributed back to the click that caused them, so today's numbers keep filling in for up to 30 days afterwards.",
  },
  {
    value: 'errors',
    q: 'What counts as a feed error?',
    a: 'Any product Merchant Center rejected or flagged, including warnings that suppress the listing without disapproving it outright.',
  },
];

const AccordionPage: React.FC = () => (
  <div className="w-full space-y-xl">
    <ComponentPageHeader
      name="Accordion"
      description="Collapsible sections for detail most people won't need — FAQs, advanced settings, the long explanation behind a short answer."
    />

    <ShowcaseSection title="Live preview" tone="plain">
      <div className="space-y-sm">
        <PreviewSurface>
          <div className="w-full max-w-[520px]">
            <Accordion type="single" collapsible>
              {FAQ.map((f) => (
                <AccordionItem key={f.value} value={f.value}>
                  <AccordionTrigger>{f.q}</AccordionTrigger>
                  <AccordionContent>{f.a}</AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </div>
        </PreviewSurface>
        <CodeBlock code={PREVIEW_CODE} />
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Variants" tone="plain">
      <div className="space-y-xxxl">
        <VariantExample name="One at a time — type=&quot;single&quot;" code={PREVIEW_CODE} fill>
          <div className="w-full max-w-[520px]">
            <Accordion type="single" collapsible>
              {FAQ.slice(0, 2).map((f) => (
                <AccordionItem key={f.value} value={f.value}>
                  <AccordionTrigger>{f.q}</AccordionTrigger>
                  <AccordionContent>{f.a}</AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </div>
        </VariantExample>

        <VariantExample name="Several at once — type=&quot;multiple&quot;" code={MULTI_CODE} fill>
          <div className="w-full max-w-[520px]">
            <Accordion type="multiple" defaultValue={['budget']}>
              <AccordionItem value="budget">
                <AccordionTrigger>Budget pacing</AccordionTrigger>
                <AccordionContent>
                  Alerts fire when a campaign is on track to overspend by more than 15%.
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="attribution">
                <AccordionTrigger>Attribution window</AccordionTrigger>
                <AccordionContent>
                  30 days for clicks, 1 day for engaged views. Changing this restates history.
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </div>
        </VariantExample>

        <VariantExample name="Open on arrival" code={OPEN_CODE} fill>
          <div className="w-full max-w-[520px]">
            <Accordion type="single" collapsible defaultValue="errors">
              {FAQ.map((f) => (
                <AccordionItem key={f.value} value={f.value}>
                  <AccordionTrigger>{f.q}</AccordionTrigger>
                  <AccordionContent>{f.a}</AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </div>
        </VariantExample>

        <VariantExample name="A count in the header" code={RICH_CODE} fill>
          <div className="w-full max-w-[520px]">
            <Accordion type="single" collapsible>
              <AccordionItem value="errors">
                <AccordionTrigger>
                  <span className="flex items-center gap-md-2">
                    Feed errors
                    <Badge variant="error" appearance="soft" icon={null}>
                      3
                    </Badge>
                  </span>
                </AccordionTrigger>
                <AccordionContent>
                  Three products were rejected for a missing GTIN.
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="warnings">
                <AccordionTrigger>
                  <span className="flex items-center gap-md-2">
                    Warnings
                    <Badge variant="warning" appearance="soft" icon={null}>
                      12
                    </Badge>
                  </span>
                </AccordionTrigger>
                <AccordionContent>
                  Twelve products are listed but missing a recommended attribute.
                </AccordionContent>
              </AccordionItem>
            </Accordion>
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
            Only for detail most people won&apos;t need.
          </span>{' '}
          An accordion trades a shorter page for a click and the risk that the content is never
          found. That&apos;s a good trade for an FAQ or an advanced setting, and a bad one for anything
          primary. If most visits open the section, it shouldn&apos;t have been collapsed.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            The header has to say what&apos;s inside.
          </span>{' '}
          People decide whether to open from the header alone, so it carries the weight — &quot;How is
          cost of sale calculated?&quot; not &quot;More information&quot;. A count or a status badge in the header
          lets them skip the ones that don&apos;t matter.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            <InlineCode>single</InlineCode> for reading, <InlineCode>multiple</InlineCode> for
            comparing.
          </span>{' '}
          An FAQ reads one answer at a time, so closing the last one keeps the page short. A
          settings screen where two sections get compared needs them both open at once.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            Not a substitute for a tab, and not a menu.
          </span>{' '}
          Tabs switch between views of equal standing; an accordion hides secondary detail within
          one view. And navigation that goes somewhere belongs in the sidebar — an accordion
          expands in place, it doesn&apos;t take you anywhere.
        </p>
        <p>
          <span className="font-medium text-text-primary">
            Never hide an error inside one.
          </span>{' '}
          A validation failure or a warning in a collapsed section is a failure nobody sees. If a
          section contains a problem, open it — or surface the problem in its header.
        </p>
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Accessibility" tone="muted">
      <ul className="list-disc space-y-md pl-md-2 text-body-sm leading-relaxed text-text-subtitle">
        <li>
          Each trigger is a real button carrying <InlineCode>aria-expanded</InlineCode> and{' '}
          <InlineCode>aria-controls</InlineCode>, so its state is announced rather than implied by
          a chevron.
        </li>
        <li>
          The whole header is the hit target, not just the chevron — a 16px chevron is below the
          minimum comfortable target size.
        </li>
        <li>
          The chevron rotates <em>and</em> the panel appears; state is never carried by the icon
          alone.
        </li>
        <li>
          Collapsed content is genuinely hidden from the accessibility tree, so a screen reader
          isn&apos;t read the contents of every closed section on arrival.
        </li>
        <li>
          Open and close animate from a measured height over 200ms. The animation is not yet
          skipped under <InlineCode>prefers-reduced-motion</InlineCode>.
        </li>
      </ul>
    </ShowcaseSection>
  </div>
);

export default AccordionPage;
