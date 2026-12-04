// apps/client/src/modules/dev-tools/ui/pages/LoadingStatesPage.tsx
import React, { useState } from 'react';
import {
  Spinner,
  Skeleton,
  SkeletonText,
  LoadingRegion,
  Button,
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableSkeleton,
  Progress,
} from '@/components/ui';
import {
  Card,
  CardHeader,
  CardHeaderContent,
  CardTitle,
  CardContent,
} from '@/components/ui/card';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import InlineCode from '../InlineCode';

const PROGRESS_CODE = `// determinate — you know how much is left
<Progress value={68} label="Uploading feed" valueLabel="68%" />

// indeterminate — you don't, but it's still a long, named job
<Progress label="Rebuilding index" />`;

const SKELETON_CODE = `// holds the shape of what's coming, so nothing jumps when it lands
<SkeletonText lines={3} />
<Skeleton className="h-[120px] w-full" />
<Skeleton variant="circle" className="h-8 w-8" />`;

const SPINNER_CODE = `<Spinner size="sm" />
<Spinner size="md" label="Loading clients" />
<Spinner size="lg" />`;

const CARD_CODE = `// a skeleton that mirrors the real layout underneath it
<Card size="md">
  <CardHeader>
    <CardHeaderContent><CardTitle>Feed quality</CardTitle></CardHeaderContent>
  </CardHeader>
  <CardContent>
    <SkeletonText lines={3} />
  </CardContent>
</Card>`;

const TABLE_CODE = `<TableBody>
  {loading ? <TableSkeleton rows={4} columns={3} /> : rows.map(...)}
</TableBody>`;

const REGION_CODE = `// a skeleton is aria-hidden, so it announces nothing on its own.
// LoadingRegion adds role="status" + aria-busy so the swap is spoken.
<LoadingRegion loading={loading} label="Loading clients">
  {loading ? <SkeletonText lines={3} /> : <ClientList data={data} />}
</LoadingRegion>`;

const BUTTON_CODE = `// an action in flight stays on its own button — don't
// replace the whole region for one click
<Button isLoading>Saving</Button>`;

const LoadingStatesPage: React.FC = () => {
  const [loading, setLoading] = useState(false);

  return (
    <div className="w-full space-y-xl">
      <ComponentPageHeader
        name="Loading States"
        description="Skeletons that hold a layout, spinners for unknown shapes, and the region wrapper that makes either one audible."
      />

      <ShowcaseSection title="Live preview" tone="plain">
        <div className="space-y-sm">
          <PreviewSurface fill>
            <div className="w-full max-w-[420px] space-y-md-2">
              <div className="flex items-center gap-md-2">
                <Skeleton variant="circle" className="h-8 w-8" />
                <div className="flex-1 space-y-md">
                  <Skeleton variant="text" className="w-[40%]" />
                  <Skeleton variant="text" className="w-[65%]" />
                </div>
              </div>
              <SkeletonText lines={3} />
            </div>
          </PreviewSurface>
          <CodeBlock code={SKELETON_CODE} />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Variants" tone="plain">
        <div className="space-y-xxxl">
          <VariantExample name="Skeleton shapes" code={SKELETON_CODE} fill>
            <div className="flex flex-wrap items-start gap-xl w-full">
              <div className="flex-1 min-w-[200px]">
                <SkeletonText lines={3} />
              </div>
              <Skeleton className="h-[72px] w-[120px]" />
              <Skeleton variant="circle" className="h-10 w-10" />
            </div>
          </VariantExample>

          <VariantExample name="Spinner sizes" code={SPINNER_CODE}>
            <Spinner size="sm" />
            <Spinner size="md" />
            <Spinner size="lg" />
            <Spinner size="md" label="Loading clients" />
          </VariantExample>

          <VariantExample name="Skeleton shaped like its card" code={CARD_CODE} fill>
            <Card size="md">
              <CardHeader>
                <CardHeaderContent>
                  <CardTitle>Feed quality</CardTitle>
                </CardHeaderContent>
              </CardHeader>
              <CardContent>
                <SkeletonText lines={3} />
              </CardContent>
            </Card>
          </VariantExample>

          <VariantExample name="Table skeleton" code={TABLE_CODE} fill>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead align="right">Impressions</TableHead>
                  <TableHead align="right">Clicks</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableSkeleton rows={4} columns={3} />
              </TableBody>
            </Table>
          </VariantExample>

          <VariantExample name="Announced region — press to load" code={REGION_CODE} fill>
            <div className="w-full space-y-md-2">
              <Button
                variant="soft"
                onClick={() => {
                  setLoading(true);
                  window.setTimeout(() => setLoading(false), 2000);
                }}
              >
                Reload
              </Button>
              <LoadingRegion loading={loading} label="Loading clients">
                {loading ? (
                  <SkeletonText lines={3} />
                ) : (
                  <p className="text-body-sm text-text-subtitle">
                    4 clients · last synced 2 hours ago
                  </p>
                )}
              </LoadingRegion>
            </div>
          </VariantExample>

          <VariantExample name="Spinner inside a button" code={BUTTON_CODE} fill>
            <div className="flex flex-col gap-md-2 w-full">
              <div className="flex flex-wrap items-center gap-md-2">
                <Button isLoading>Saving</Button>
                <Button variant="soft" isLoading>
                  Exporting
                </Button>
                <Button variant="outline" isLoading>
                  Syncing
                </Button>
              </div>
              <p className="text-body-xs text-text-caption">
                Same Spinner geometry as the sm size above — it takes the button&apos;s icon slot, so
                the label stays put and the button doesn&apos;t resize mid-action.
              </p>
              <div className="flex items-center gap-md-2 pt-md-2 border-t border-divider">
                <Spinner size="sm" />
                <span className="text-body-xs text-text-caption">
                  the same spinner, standalone
                </span>
              </div>
            </div>
          </VariantExample>

          <VariantExample name="Progress — a job with a length" code={PROGRESS_CODE} fill>
            <div className="flex flex-col gap-lg-2 w-full max-w-[420px]">
              <Progress value={68} label="Uploading product feed" valueLabel="68%" />
              <Progress value={100} tone="success" label="Sync complete" valueLabel="12,480 products" />
              <Progress value={31} tone="warning" label="Budget used this month" valueLabel="31%" />
              <Progress label="Rebuilding search index" />
              <p className="text-body-xs text-text-caption">
                The last one is indeterminate — no <code className="font-mono">value</code>, so it
                loops. Use it only when the job is long and named; otherwise a spinner says the same
                thing with less furniture.
              </p>
            </div>
          </VariantExample>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Code snippet">
        <CodeBlock code={REGION_CODE} />
      </ShowcaseSection>

      <ShowcaseSection title="When to use it" tone="muted">
        <div className="space-y-md-2 text-body-sm text-text-subtitle leading-relaxed">
          <p>
            <span className="font-medium text-text-primary">
              Progress bars need a real percentage.
            </span>{' '}
            A determinate bar is a promise: it says how much is left. Only use one when you can
            actually count the work — files uploaded, rows imported, budget spent. A bar that sits
            at 90% for a minute is worse than no bar. If you can&apos;t count it, a spinner is the honest
            choice.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Skeleton when you know the shape, spinner when you don&apos;t.
            </span>{' '}
            A skeleton holds the layout so nothing jumps when data lands, and it avoids the spinner
            flash on a fast response. Reach for a spinner only when the result&apos;s size is genuinely
            unknown.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Shape the skeleton like the thing it replaces.
            </span>{' '}
            Three grey bars where a paragraph goes, a circle where an avatar goes, rows where a
            table goes. A generic grey block that snaps to a different layout is worse than no
            placeholder, because it moves the page twice.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Spinner vs. action-in-flight: it&apos;s about what you&apos;re waiting on.
            </span>{' '}
            A standalone <InlineCode>Spinner</InlineCode> means <em>a region is fetching</em> —
            you didn&apos;t necessarily cause it, and the thing you&apos;re waiting for is content. A
            spinner inside a button means <em>the thing you just clicked is running</em> — it&apos;s
            tied to your action, it stays on the control you pressed, and that control is disabled
            until it finishes. Same component, different question being answered.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              One action in flight stays on its button.
            </span>{' '}
            <InlineCode>&lt;Button isLoading&gt;</InlineCode> keeps its label and disables itself.
            Don&apos;t swap a whole panel for a spinner because one button was pressed — and for a form
            mid-submit, use the card&apos;s <InlineCode>busy</InlineCode> state instead.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Full-screen Loading is for app boot only.
            </span>{' '}
            It&apos;s built on <InlineCode>min-h-screen</InlineCode> and fills the viewport, so it can&apos;t
            sit inside a panel. Route and auth checks only. Pass{' '}
            <InlineCode>label</InlineCode> to say what&apos;s loading; it defaults to &quot;Loading&quot;.
          </p>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Accessibility" tone="muted">
        <ul className="list-disc pl-md-2 space-y-md text-body-sm text-text-subtitle leading-relaxed">
          <li>
            A skeleton is <InlineCode>aria-hidden</InlineCode> — it&apos;s decorative, and reading out
            a row of empty boxes helps nobody. That means it announces nothing on its own.
          </li>
          <li>
            <InlineCode>LoadingRegion</InlineCode> is what makes it audible: it wraps the swap in{' '}
            <InlineCode>role=&quot;status&quot;</InlineCode> with <InlineCode>aria-busy</InlineCode> and a
            polite live region, so a screen reader hears that content is loading and then that it
            arrived.
          </li>
          <li>
            <InlineCode>Spinner</InlineCode> carries its own <InlineCode>role=&quot;status&quot;</InlineCode>{' '}
            and falls back to an <InlineCode>sr-only</InlineCode> &quot;Loading&quot; when no visible label
            is given — an icon alone has no accessible name.
          </li>
          <li>
            The skeleton pulse is <InlineCode>motion-safe</InlineCode>, so it stops for anyone
            who has asked for reduced motion. The layout still holds.
          </li>
        </ul>
      </ShowcaseSection>
    </div>
  );
};

export default LoadingStatesPage;
