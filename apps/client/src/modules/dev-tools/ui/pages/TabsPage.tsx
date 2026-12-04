// apps/client/src/modules/dev-tools/ui/pages/TabsPage.tsx
import React from 'react';
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  Badge,
  StatTile,
} from '@/components/ui';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import ComparisonTable from '../ComparisonTable';
import InlineCode from '../InlineCode';

const PREVIEW_CODE = `<Tabs defaultValue="overview">
  <TabsList>
    <TabsTrigger value="overview">Overview</TabsTrigger>
    <TabsTrigger value="products">Products</TabsTrigger>
    <TabsTrigger value="history">History</TabsTrigger>
  </TabsList>
  <TabsContent value="overview">…</TabsContent>
</Tabs>`;

const COUNT_CODE = `<TabsTrigger value="errors">
  Errors
  <Badge variant="error" appearance="soft" icon={null}>3</Badge>
</TabsTrigger>`;

const DISABLED_CODE = `// a tab with nothing behind it yet
<TabsTrigger value="settings" disabled>Settings</TabsTrigger>`;

const CONTROLLED_CODE = `const [params, setParams] = useSearchParams();
const tab = params.get('tab') ?? 'overview';

<Tabs value={tab} onValueChange={(next) => setParams({ tab: next })}>…</Tabs>
// ?tab=history now survives a refresh and can be pasted to someone else`;

const TabsPage: React.FC = () => (
    <div className="w-full space-y-xl">
      <ComponentPageHeader
        name="Tabs"
        description="Switching between views of equal standing — the same subject, looked at a different way."
      />

      <ShowcaseSection title="Live preview" tone="plain">
        <div className="space-y-sm">
          <PreviewSurface>
            <div className="w-full max-w-[520px]">
              <Tabs defaultValue="overview">
                <TabsList>
                  <TabsTrigger value="overview">Overview</TabsTrigger>
                  <TabsTrigger value="products">Products</TabsTrigger>
                  <TabsTrigger value="history">History</TabsTrigger>
                </TabsList>
                <TabsContent value="overview">
                  <p className="text-body-sm text-text-subtitle">
                    Portfolio-level performance across every channel.
                  </p>
                </TabsContent>
                <TabsContent value="products">
                  <p className="text-body-sm text-text-subtitle">
                    128 products, 3 with feed errors.
                  </p>
                </TabsContent>
                <TabsContent value="history">
                  <p className="text-body-sm text-text-subtitle">
                    Every change made to this client, newest first.
                  </p>
                </TabsContent>
              </Tabs>
            </div>
          </PreviewSurface>
          <CodeBlock code={PREVIEW_CODE} />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Variants" tone="plain">
        <div className="space-y-xxxl">
          <VariantExample name="With real content behind each tab" code={PREVIEW_CODE} fill>
            <div className="w-full">
              <Tabs defaultValue="spend">
                <TabsList>
                  <TabsTrigger value="spend">Spend</TabsTrigger>
                  <TabsTrigger value="revenue">Revenue</TabsTrigger>
                </TabsList>
                <TabsContent value="spend">
                  <div className="grid gap-md-2 sm:grid-cols-3">
                    <StatTile label="Spend" value="$35,204" change={-4.2} polarity="up-bad" changeLabel="vs. prev. 30d" />
                    <StatTile label="CPC" value="$0.41" change={2.1} polarity="up-bad" changeLabel="vs. prev. 30d" />
                    <StatTile label="Clicks" value="84,912" change={6.8} changeLabel="vs. prev. 30d" />
                  </div>
                </TabsContent>
                <TabsContent value="revenue">
                  <div className="grid gap-md-2 sm:grid-cols-3">
                    <StatTile label="Revenue" value="$248,310" change={12.4} changeLabel="vs. prev. 30d" />
                    <StatTile label="ROAS" value="7.05x" change={11.3} changeLabel="vs. prev. 30d" />
                    <StatTile label="Conversions" value="1,940" change={0} changeLabel="vs. prev. 30d" />
                  </div>
                </TabsContent>
              </Tabs>
            </div>
          </VariantExample>

          <VariantExample name="With a count" code={COUNT_CODE} fill>
            <div className="w-full max-w-[520px]">
              <Tabs defaultValue="all">
                <TabsList>
                  <TabsTrigger value="all">All</TabsTrigger>
                  <TabsTrigger value="errors">
                    Errors
                    <Badge variant="error" appearance="soft" icon={null}>
                      3
                    </Badge>
                  </TabsTrigger>
                  <TabsTrigger value="warnings">
                    Warnings
                    <Badge variant="warning" appearance="soft" icon={null}>
                      12
                    </Badge>
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="all">
                  <p className="text-body-sm text-text-subtitle">
                    128 products.
                  </p>
                </TabsContent>
                <TabsContent value="errors">
                  <p className="text-body-sm text-text-subtitle">
                    3 products rejected for a missing GTIN.
                  </p>
                </TabsContent>
                <TabsContent value="warnings">
                  <p className="text-body-sm text-text-subtitle">
                    12 products listed but missing a recommended attribute.
                  </p>
                </TabsContent>
              </Tabs>
            </div>
          </VariantExample>

          <VariantExample name="Disabled tab" code={DISABLED_CODE} fill>
            <div className="w-full max-w-[520px]">
              <Tabs defaultValue="overview">
                <TabsList>
                  <TabsTrigger value="overview">Overview</TabsTrigger>
                  <TabsTrigger value="settings" disabled>
                    Settings
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="overview">
                  <p className="text-body-sm text-text-subtitle">
                    Settings unlock once the account is connected.
                  </p>
                </TabsContent>
              </Tabs>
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
              Peer views of one subject.
            </span>{' '}
            Overview, Products and History are three ways of looking at the same client, so they
            tab. Two different clients don&apos;t — that&apos;s navigation. If the tabs change{' '}
            <em>what</em> you&apos;re looking at rather than <em>how</em>, they should be routes.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Tabs are not a segmented control.
            </span>{' '}
            Tabs swap the panel below them and get the underline rail. A{' '}
            <InlineCode>ButtonGroup</InlineCode> with <InlineCode>aria-pressed</InlineCode> filters
            one view and stays pill-shaped. Different jobs, deliberately different shapes — so the
            shape tells you which one is about to happen.
          </p>
          <ComparisonTable
            leftHeader="Tabs"
            rightHeader="ButtonGroup filter"
            rows={[
              { left: 'Swaps the panel for a different view', right: 'Narrows the one view already shown' },
              { left: 'Underline rail, no fill', right: 'Joined pills' },
              { left: 'role="tab" + arrow-key navigation', right: 'Plain buttons with aria-pressed' },
              { left: 'Overview / Products / History', right: '7d / 30d / 90d' },
              { left: 'Worth putting in the URL', right: 'Usually part of a filter bar' },
            ]}
          />
          <p>
            <span className="font-medium text-text-primary">
              Four or five, not nine.
            </span>{' '}
            Tabs work because the whole set is visible at once. Past about five they start
            scrolling or wrapping, and a list that has to be scanned to be found is a sidebar, not
            a tab rail.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Put the active tab in the URL when the view is worth sharing.
            </span>{' '}
            By default the component remembers the tab itself, which means a refresh sends you back
            to the first one and a pasted link always opens on the first one. If someone would
            reasonably send a colleague &quot;look at this client&apos;s history&quot;, read the tab from the query
            string and write it back:
          </p>
          <CodeBlock code={CONTROLLED_CODE} />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Accessibility" tone="muted">
        <ul className="list-disc space-y-md pl-md-2 text-body-sm leading-relaxed text-text-subtitle">
          <li>
            Radix gives the rail roving focus: Tab reaches the tab list once, then arrow keys move
            between tabs. Nine tabs are not nine tab stops.
          </li>
          <li>
            Each trigger carries <InlineCode>aria-selected</InlineCode> and is wired to its panel
            with <InlineCode>aria-controls</InlineCode>, so the relationship is announced rather
            than inferred from position.
          </li>
          <li>
            The active tab is marked by an underline <em>and</em> a weight change — never colour
            alone.
          </li>
          <li>
            A disabled tab is skipped by the arrow keys rather than being focusable and inert.
          </li>
          <li>
            The tab list needs an <InlineCode>aria-label</InlineCode> when a page has more than one
            set of tabs, so they can be told apart.
          </li>
        </ul>
      </ShowcaseSection>
    </div>
);

export default TabsPage;
