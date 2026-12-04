// apps/client/src/modules/dev-tools/ui/pages/AlertPage.tsx
import React, { useState } from 'react';
import { Alert, Button } from '@/components/ui';
import type { AlertVariant } from '@/components/ui';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import InlineCode from '../InlineCode';

const VARIANTS: { v: AlertVariant; title: string; body: string }[] = [
  { v: 'error', title: "Couldn't save changes", body: 'The client name is already in use. Pick a different one and try again.' },
  { v: 'warning', title: 'Budget nearly spent', body: 'This campaign has used 92% of its daily budget.' },
  { v: 'success', title: 'Feed re-crawled', body: '128 products updated, 3 errors resolved.' },
  { v: 'info', title: 'Data is delayed', body: "Today's figures update hourly. Last sync was 24 minutes ago." },
];

const BASIC = `<Alert variant="error" title="Couldn't save changes">
  The client name is already in use.
</Alert>`;

const ACTION = `<Alert
  variant="warning"
  title="Budget nearly spent"
  actions={<Button size="sm" variant="soft">Raise budget</Button>}
  onDismiss={() => setShown(false)}
>
  This campaign has used 92% of its daily budget.
</Alert>`;

const BARE = `// no title — a single line is often enough
<Alert variant="info">Today's figures update hourly.</Alert>`;

const AlertPage: React.FC = () => {
  const [shown, setShown] = useState(true);
  return (
    <div className="w-full space-y-xl">
      <ComponentPageHeader
        name="Alert"
        description="An inline message about the thing you're looking at — a failed save, a warning, a note about stale data."
      />

      <ShowcaseSection title="Live preview" tone="plain">
        <div className="space-y-sm">
          <PreviewSurface fill>
            <Alert variant="error" title="Couldn't save changes">
              The client name is already in use. Pick a different one and try again.
            </Alert>
          </PreviewSurface>
          <CodeBlock code={BASIC} />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Variants" tone="plain">
        <div className="space-y-xxxl">
          <VariantExample name="Four meanings" code={BASIC} fill>
            <div className="flex w-full flex-col gap-md-2">
              {VARIANTS.map((a) => (
                <Alert key={a.v} variant={a.v} title={a.title}>
                  {a.body}
                </Alert>
              ))}
            </div>
          </VariantExample>

          <VariantExample name="With an action and dismiss" code={ACTION} fill>
            {shown ? (
              <Alert
                variant="warning"
                title="Budget nearly spent"
                onDismiss={() => setShown(false)}
                actions={
                  <Button size="sm" variant="soft">
                    Raise budget
                  </Button>
                }
              >
                This campaign has used 92% of its daily budget.
              </Alert>
            ) : (
              <Button variant="soft" onClick={() => setShown(true)}>
                Bring it back
              </Button>
            )}
          </VariantExample>

          <VariantExample name="Message only" code={BARE} fill>
            <Alert variant="info">Today&apos;s figures update hourly. Last sync was 24 minutes ago.</Alert>
          </VariantExample>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Code snippet">
        <CodeBlock code={BASIC} />
      </ShowcaseSection>

      <ShowcaseSection title="When to use it" tone="muted">
        <div className="space-y-md-2 text-body-sm leading-relaxed text-text-subtitle">
          <p>
            <span className="font-medium text-text-primary">
              Alert is about the thing on screen. A toast is about what just happened.
            </span>{' '}
            A failed save that needs fixing stays on the form as an alert. &ldquo;Saved&rdquo; is transient and
            belongs in a toast. If the message needs an action, it&apos;s an alert.
          </p>
          <p>
            <span className="font-medium text-text-primary">Put the problem in the title and the fix in the body.</span>{' '}
            &ldquo;Couldn&apos;t save changes&rdquo; then what to do about it. A title alone leaves the reader stuck; a
            body alone makes them read to find out whether it matters.
          </p>
          <p>
            <span className="font-medium text-text-primary">Only dismissible if it&apos;s genuinely optional.</span>{' '}
            A validation error shouldn&apos;t have an X — it goes away by being fixed. Dismiss is for notices, not
            blockers.
          </p>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Accessibility" tone="muted">
        <ul className="list-disc space-y-md pl-md-2 text-body-sm leading-relaxed text-text-subtitle">
          <li>
            Error uses <InlineCode>role=&quot;alert&quot;</InlineCode>, which interrupts a screen reader — correct for
            something the reader has to act on. Warning, success and info use{' '}
            <InlineCode>role=&quot;status&quot;</InlineCode> and are announced politely.
          </li>
          <li>
            The icon is <InlineCode>aria-hidden</InlineCode>; meaning comes from the words, so the message survives
            greyscale and colourblindness.
          </li>
          <li>
            Tints come from <InlineCode>container-*-muted</InlineCode>, and the title and icon use the{' '}
            <InlineCode>text-*-strong</InlineCode> steps, so each variant clears 4.5:1 on its own background.
          </li>
          <li>
            The dismiss control is a real button with an <InlineCode>aria-label</InlineCode>.
          </li>
        </ul>
      </ShowcaseSection>
    </div>
  );
};

export default AlertPage;
