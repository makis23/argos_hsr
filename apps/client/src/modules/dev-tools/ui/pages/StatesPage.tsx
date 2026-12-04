// apps/client/src/modules/dev-tools/ui/pages/StatesPage.tsx
import React, { useState } from 'react';
import { BarChart3, PackageOpen } from 'lucide-react';
import {
  StateMessage,
  EmptyState,
  NoResults,
  ErrorState,
  Button,
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableEmpty,
} from '@/components/ui';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import InlineCode from '../InlineCode';
import ExampleTabs from '../ExampleTabs';

const EMPTY = `<StateMessage
  icon={<PackageOpen strokeWidth={1.5} />}
  title="No clients yet"
  description="Add your first client to start tracking performance."
  action={<Button>Add client</Button>}
/>`;

const BEFORE_DATA = `// a module panel before the first run: StateMessage with the tone fixed to "empty"
<EmptyState
  icon={<BarChart3 strokeWidth={1.5} />}
  title="No report yet"
  description="Select a client, then click Run Analysis."
/>`;

const NO_RESULTS = `// filters are on but nothing matched — offer the way out
<NoResults query={query} onClear={() => setQuery('')} />`;

const ERROR = `// always offer the retry; that is the entire point
<ErrorState onRetry={refetch} />`;

const IN_TABLE = `<TableBody>
  {rows.length === 0 && (
    <TableEmpty colSpan={2} className="py-0">
      <NoResults onClear={clearFilters} />
    </TableEmpty>
  )}
</TableBody>`;

type Tab = 'empty' | 'noresults' | 'error';

const StatesPage: React.FC = () => {
  const [tab, setTab] = useState<Tab>('empty');

  return (
    <div className="w-full space-y-xl">
      <ComponentPageHeader
        name="Empty & Error States"
        description="The centred block that fills a region when there's nothing to show, or when loading it failed."
      />

      <ShowcaseSection title="Live preview" tone="plain">
        <div className="space-y-sm">
          <div className="flex items-center justify-between gap-md-2">
            <p className="text-body-xs text-text-caption">Three states, one component — they occupy the same slot.</p>
            <ExampleTabs
              aria-label="State"
              options={[
                { value: 'empty', label: 'Empty' },
                { value: 'noresults', label: 'No results' },
                { value: 'error', label: 'Error' },
              ]}
              value={tab}
              onChange={setTab}
            />
          </div>
          <PreviewSurface fill>
            {tab === 'empty' && (
              <StateMessage
                icon={<PackageOpen strokeWidth={1.5} />}
                title="No clients yet"
                description="Add your first client to start tracking performance."
                action={<Button>Add client</Button>}
              />
            )}
            {tab === 'noresults' && <NoResults query="jerkey" onClear={() => {}} />}
            {tab === 'error' && <ErrorState onRetry={() => {}} />}
          </PreviewSurface>
          <CodeBlock code={tab === 'empty' ? EMPTY : tab === 'noresults' ? NO_RESULTS : ERROR} />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Variants" tone="plain">
        <div className="space-y-xxxl">
          <VariantExample name="Nothing exists yet" code={EMPTY} fill>
            <StateMessage
              icon={<PackageOpen strokeWidth={1.5} />}
              title="No clients yet"
              description="Add your first client to start tracking performance."
              action={<Button>Add client</Button>}
            />
          </VariantExample>

          <VariantExample name="Nothing to show until it runs — EmptyState" code={BEFORE_DATA} fill>
            <EmptyState
              icon={<BarChart3 strokeWidth={1.5} />}
              title="No report yet"
              description="Select a client, then click Run Analysis."
            />
          </VariantExample>

          <VariantExample name="Nothing matched" code={NO_RESULTS} fill>
            <NoResults query="jerkey" onClear={() => {}} />
          </VariantExample>

          <VariantExample name="It failed" code={ERROR} fill>
            <ErrorState onRetry={() => {}} />
          </VariantExample>

          <VariantExample name="Inside a table, use TableEmpty" code={IN_TABLE} fill>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead align="right">Impressions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableEmpty colSpan={2} className="py-0">
                  <NoResults onClear={() => {}} />
                </TableEmpty>
              </TableBody>
            </Table>
          </VariantExample>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Code snippet">
        <CodeBlock code={ERROR} />
      </ShowcaseSection>

      <ShowcaseSection title="When to use it" tone="muted">
        <div className="space-y-md-2 text-body-sm leading-relaxed text-text-subtitle">
          <p>
            <span className="font-medium text-text-primary">
              &ldquo;Nothing yet&rdquo; and &ldquo;nothing matched&rdquo; are different messages.
            </span>{' '}
            An empty account needs onboarding — tell them how to create the first one. A filtered list that came back
            empty needs an escape — offer to clear the filter. Showing &ldquo;Add your first client&rdquo; to someone
            who just typed a bad search is nonsense.
          </p>
          <p>
            <span className="font-medium text-text-primary">An error state without a retry is a dead end.</span> Most
            failures here are transient. Say so plainly and give the button — &ldquo;Something went wrong&rdquo; with
            no way forward just makes people reload the page.
          </p>
          <p>
            <span className="font-medium text-text-primary">EmptyState or StateMessage?</span> In a module, reach for{' '}
            <InlineCode>EmptyState</InlineCode>: it&apos;s <InlineCode>StateMessage</InlineCode> with the tone fixed to
            empty, and it takes the same <InlineCode>title</InlineCode>, <InlineCode>description</InlineCode>,{' '}
            <InlineCode>icon</InlineCode> and <InlineCode>action</InlineCode> — the panel before the first run, the list
            with nothing in it yet. Use <InlineCode>NoResults</InlineCode> and <InlineCode>ErrorState</InlineCode> for
            those two cases, since they carry the right wording and button. Drop to <InlineCode>StateMessage</InlineCode>{' '}
            only when you need <InlineCode>tone=&quot;error&quot;</InlineCode> with your own icon or action, which
            ErrorState doesn&apos;t take.
          </p>
          <p>
            <span className="font-medium text-text-primary">Empty and error are one component on purpose.</span> They
            fill the same slot and differ only in icon, tone and whether there&apos;s a retry. Keeping them apart is how
            this codebase ended up with roughly 92 hand-rolled empty blocks and 188 hand-rolled error blocks (approximate
            counts) that look nothing like each other.
          </p>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Accessibility" tone="muted">
        <ul className="list-disc space-y-md pl-md-2 text-body-sm leading-relaxed text-text-subtitle">
          <li>
            An error state is <InlineCode>role=&quot;alert&quot;</InlineCode> so it&apos;s announced immediately; empty
            states are <InlineCode>role=&quot;status&quot;</InlineCode> and announced politely.
          </li>
          <li>
            The icon is decorative and <InlineCode>aria-hidden</InlineCode> — the title carries the meaning.
          </li>
          <li>
            The description is capped at ~42 characters per line, which is the readable measure for a centred block.
          </li>
          <li>
            Inside a table, use <InlineCode>TableEmpty</InlineCode> instead so the message sits in a real{' '}
            <InlineCode>&lt;td colSpan&gt;</InlineCode> and doesn&apos;t break row semantics.
          </li>
        </ul>
      </ShowcaseSection>
    </div>
  );
};

export default StatesPage;
