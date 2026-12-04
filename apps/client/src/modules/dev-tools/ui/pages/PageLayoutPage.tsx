// apps/client/src/modules/dev-tools/ui/pages/PageLayoutPage.tsx
import React, { useState } from 'react';
import { Download, Play } from 'lucide-react';
import {
  Alert,
  Button,
  DataTable,
  Divider,
  Page,
  PageHeader,
  PageToolbar,
  SearchInput,
  Section,
  Toggle,
} from '@/components/ui';
import type { DataTableColumn } from '@/components/ui';
import FilterPanel from '@/modules/shared/FilterPanel';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import ComparisonTable from '../ComparisonTable';
import InlineCode from '../InlineCode';

interface Row {
  id: string;
  campaign: string;
  cost: number;
  revenue: number;
}

// Placeholder rows: the layout is the subject here, not the numbers.
const ROWS: Row[] = [
  { id: 'a', campaign: 'Campaign A', cost: 1200, revenue: 9800 },
  { id: 'b', campaign: 'Campaign B', cost: 840, revenue: 4100 },
  { id: 'c', campaign: 'Campaign C', cost: 310, revenue: 2650 },
];

const COLUMNS: DataTableColumn<Row>[] = [
  { header: 'Campaign', accessor: 'campaign', sortable: true },
  { header: 'Cost', accessor: (r) => `$${r.cost.toLocaleString()}`, sortValue: (r) => r.cost, sortable: true, align: 'right' },
  { header: 'Revenue', accessor: (r) => `$${r.revenue.toLocaleString()}`, sortValue: (r) => r.revenue, sortable: true, align: 'right' },
];

const SCREEN_CODE = `<Page>
  <PageHeader title="SEM Summary" description="Google and Microsoft Ads performance by label">
    <FilterPanel bare />
    <PageToolbar>
      <Button leftIcon={<Play className="w-4 h-4" />} onClick={run} isLoading={loading}>Run Analysis</Button>
      <Toggle enabled={showComparison} onChange={setShowComparison} label="Show comparison" />
    </PageToolbar>
  </PageHeader>
  {error && <Alert variant="error">{error}</Alert>}
  <Section title="Performance by label">
    <DataTable keyField="id" data={rows} columns={columns} pageSize={20} />
  </Section>
</Page>`;

const HEADER_CODE = `// actions sit top right, next to the title
<PageHeader
  title="Clients"
  description="Every client and its connected accounts"
  actions={<Button>Add client</Button>}
/>`;

const TOOLBAR_CODE = `// under the filters: the run action left, options right
<PageHeader title="Feed audit">
  <SearchInput placeholder="Search products…" />
  <PageToolbar>
    <Button leftIcon={<Play className="w-4 h-4" />}>Run audit</Button>
    <Toggle enabled={onlyErrors} onChange={setOnlyErrors} label="Only errors" />
  </PageToolbar>
</PageHeader>`;

const SECTION_CODE = `<Section
  title="Performance by label"
  description="Last 30 days"
  actions={<Button variant="secondary" leftIcon={<Download className="w-4 h-4" />}>Export</Button>}
>
  <DataTable keyField="id" data={rows} columns={columns} />
</Section>`;

const UNPADDED_CODE = `// padded={false}: content runs to the card edges. The table's own frame
// would double the Section's, so drop its sides and bottom.
<Section title="Campaigns" padded={false}>
  <DataTable keyField="id" data={rows} columns={columns}
    className="rounded-t-none border-x-0 border-b-0" />
</Section>`;

const DIVIDER_CODE = `<Divider />

<div className="flex items-center gap-md-2">
  <span>Cost</span>
  <Divider vertical />
  <span>Revenue</span>
</div>`;

/** The app canvas behind a module, so the white cards read as cards. */
const Canvas: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="w-full rounded-lg bg-container-grey p-md-2">{children}</div>
);

/** The canonical module screen, with its own state so each preview panel runs on its own. */
const ModuleScreen: React.FC = () => {
  const [compare, setCompare] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = () => {
    setLoading(true);
    setError(null);
    window.setTimeout(() => {
      setLoading(false);
      setError('Microsoft Ads did not respond. Google Ads results are shown.');
    }, 1200);
  };

  return (
    <Page>
      <PageHeader title="SEM Summary" description="Google and Microsoft Ads performance by label">
        <FilterPanel bare />
        <PageToolbar>
          <Button leftIcon={<Play className="h-4 w-4" />} onClick={run} isLoading={loading}>
            Run Analysis
          </Button>
          <Toggle enabled={compare} onChange={setCompare} label="Show comparison" />
        </PageToolbar>
      </PageHeader>
      {error && (
        <Alert variant="error" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}
      <Section title="Performance by label">
        <DataTable
          keyField="id"
          data={ROWS}
          columns={COLUMNS}
          loading={loading}
        />
      </Section>
    </Page>
  );
};

const ToolbarExample: React.FC = () => {
  const [onlyErrors, setOnlyErrors] = useState(true);
  return (
    <PageHeader title="Feed audit">
      <SearchInput aria-label="Search products" placeholder="Search products…" className="max-w-[280px]" />
      <PageToolbar>
        <Button leftIcon={<Play className="h-4 w-4" />}>Run audit</Button>
        <Toggle enabled={onlyErrors} onChange={setOnlyErrors} label="Only errors" />
      </PageToolbar>
    </PageHeader>
  );
};

const PageLayoutPage: React.FC = () => (
  <div className="w-full space-y-xl">
    <ComponentPageHeader
      name="Page layout"
      description="Page, PageHeader, PageToolbar and Section — the four pieces every module screen is built from, in the same order."
    />

    <ShowcaseSection title="Live preview" tone="plain">
      <div className="space-y-sm">
        <PreviewSurface fill>
          <Canvas>
            <ModuleScreen />
          </Canvas>
        </PreviewSurface>
        <CodeBlock code={SCREEN_CODE} />
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Variants" tone="plain">
      <div className="space-y-xxxl">
        <VariantExample name="PageHeader with actions" code={HEADER_CODE} fill>
          <Canvas>
            <PageHeader
              title="Clients"
              description="Every client and its connected accounts"
              actions={<Button>Add client</Button>}
            />
          </Canvas>
        </VariantExample>

        <VariantExample name="PageHeader with filters and a PageToolbar" code={TOOLBAR_CODE} fill>
          <Canvas>
            <ToolbarExample />
          </Canvas>
        </VariantExample>

        <VariantExample name="Section with a description and actions" code={SECTION_CODE} fill>
          <Canvas>
            <Section
              title="Performance by label"
              description="Last 30 days"
              actions={
                <Button variant="secondary" leftIcon={<Download className="h-4 w-4" />}>
                  Export
                </Button>
              }
            >
              <DataTable keyField="id" data={ROWS} columns={COLUMNS} />
            </Section>
          </Canvas>
        </VariantExample>

        <VariantExample name="Section without padding" code={UNPADDED_CODE} fill>
          <Canvas>
            <Section title="Campaigns" padded={false}>
              <DataTable keyField="id" data={ROWS} columns={COLUMNS} className="rounded-t-none border-x-0 border-b-0" />
            </Section>
          </Canvas>
        </VariantExample>

        <VariantExample name="Divider" code={DIVIDER_CODE}>
          <div className="flex w-full max-w-[320px] flex-col gap-md-2 text-body-sm text-text-subtitle">
            <span>Above the line</span>
            <Divider />
            <div className="flex items-center gap-md-2">
              <span>Cost</span>
              <Divider vertical />
              <span>Revenue</span>
            </div>
          </div>
        </VariantExample>
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Code snippet">
      <CodeBlock code={SCREEN_CODE} />
    </ShowcaseSection>

    <ShowcaseSection title="When to use it" tone="muted">
      <div className="space-y-md-2 text-body-sm leading-relaxed text-text-subtitle">
        <p>
          <span className="font-medium text-text-primary">Every module screen has this shape.</span>{' '}
          <InlineCode>Page</InlineCode>, then one <InlineCode>PageHeader</InlineCode> with the title,
          filters and toolbar, then an <InlineCode>Alert</InlineCode> if something failed, then one{' '}
          <InlineCode>Section</InlineCode> per block of content. Someone who knows one screen should know
          where everything is on the next.
        </p>
        <p>
          <span className="font-medium text-text-primary">Filters go in the header, actions go in the toolbar.</span>{' '}
          Pass filters as the header&apos;s children. The run or apply button sits on the left of{' '}
          <InlineCode>PageToolbar</InlineCode>, toggles and options on the right. Buttons that aren&apos;t about
          the filters (Add client) go in <InlineCode>actions</InlineCode>.
        </p>
        <p>
          <span className="font-medium text-text-primary">Errors sit between the header and the content.</span>{' '}
          Right where the person looks after pressing Run. Not in a toast, which is gone before it&apos;s read.
        </p>
        <p>
          <span className="font-medium text-text-primary">Don&apos;t add margins between blocks.</span>{' '}
          <InlineCode>Page</InlineCode> spaces its children. If two blocks look too close, they probably
          belong in one <InlineCode>Section</InlineCode>.
        </p>
        <p>
          <span className="font-medium text-text-primary">Divider splits content inside a surface.</span>{' '}
          Between two Sections, the gap already does that job.
        </p>
        <ComparisonTable
          leftHeader="Section"
          rightHeader="Card"
          rows={[
            { left: 'A titled block of a page: a table, a chart', right: 'A contained thing: a confirmation, a form, a summary' },
            { left: 'Full width, stacked down the page', right: 'Sized sm / md / lg, often several side by side' },
            { left: 'Title and actions in one line, no header bar', right: 'Grey header bar, body, right-aligned footer actions' },
          ]}
        />
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Accessibility" tone="muted">
      <ul className="list-disc space-y-md pl-md-2 text-body-sm leading-relaxed text-text-subtitle">
        <li>
          <InlineCode>PageHeader</InlineCode> renders a <InlineCode>&lt;header&gt;</InlineCode> with an{' '}
          <InlineCode>&lt;h1&gt;</InlineCode>, and each <InlineCode>Section</InlineCode> a{' '}
          <InlineCode>&lt;section&gt;</InlineCode> with an <InlineCode>&lt;h2&gt;</InlineCode>. Screen reader
          users jump between them by heading, so give every Section a title.
        </li>
        <li>One PageHeader per screen. Two h1s leave no single answer to &quot;what page is this?&quot;.</li>
        <li>
          <InlineCode>Divider</InlineCode> carries <InlineCode>role=&quot;separator&quot;</InlineCode> and its
          orientation, so it&apos;s announced as a break, not skipped.
        </li>
        <li>
          Filters need names. A <InlineCode>Dropdown</InlineCode> or search box without a visible label gets
          an <InlineCode>aria-label</InlineCode>.
        </li>
      </ul>
    </ShowcaseSection>
  </div>
);

export default PageLayoutPage;
