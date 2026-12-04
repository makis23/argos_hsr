// apps/client/src/modules/dev-tools/ui/pages/DataTablePage.tsx
import React, { useState } from 'react';
import { Badge, DataTable, Pagination } from '@/components/ui';
import type { DataTableColumn } from '@/components/ui';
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
  status: 'Active' | 'Paused' | 'Limited';
  cost: number;
  clicks: number;
}

// Placeholder rows: twelve, so pagination has a second page.
const ROWS: Row[] = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'].map((letter, i) => ({
  id: letter,
  campaign: `Campaign ${letter}`,
  status: (['Active', 'Paused', 'Limited'] as const)[i % 3] ?? 'Active',
  cost: 150 + ((i * 370) % 1900),
  clicks: 40 + ((i * 53) % 420),
}));

const STATUS_VARIANT: Record<Row['status'], 'success' | 'neutral' | 'warning'> = {
  Active: 'success',
  Paused: 'neutral',
  Limited: 'warning',
};

const COLUMNS: DataTableColumn<Row>[] = [
  { header: 'Campaign', accessor: 'campaign', sortable: true, className: 'font-medium' },
  {
    header: 'Status',
    accessor: (r) => (
      <Badge variant={STATUS_VARIANT[r.status]} appearance="soft">
        {r.status}
      </Badge>
    ),
  },
  { header: 'Cost', accessor: (r) => `$${r.cost.toLocaleString()}`, sortValue: (r) => r.cost, sortable: true, align: 'right' },
  { header: 'Clicks', accessor: 'clicks', sortable: true, align: 'right' },
];

const BASIC_CODE = `const columns: DataTableColumn<Row>[] = [
  { header: 'Campaign', accessor: 'campaign', sortable: true },
  { header: 'Status', accessor: (r) => <Badge variant="success" appearance="soft">{r.status}</Badge> },
  { header: 'Cost', accessor: (r) => formatCurrency(r.cost), sortValue: (r) => r.cost, sortable: true, align: 'right' },
  { header: 'Clicks', accessor: 'clicks', sortable: true, align: 'right' },
];

<DataTable keyField="id" data={rows} columns={columns} pageSize={5} itemLabel="campaigns" />`;

const SORT_CODE = `// a field accessor sorts by that field. A render function has
// nothing to sort by, so give it sortValue with the raw number.
{ header: 'Cost', accessor: (r) => formatCurrency(r.cost),
  sortValue: (r) => r.cost, sortable: true, align: 'right' }`;

const PAGED_CODE = `// pagination appears once there's more than one page
<DataTable keyField="id" data={rows} columns={columns} pageSize={5} itemLabel="campaigns" />`;

const LOADING_CODE = `<DataTable keyField="id" data={[]} columns={columns} loading />`;

const EMPTY_CODE = `<DataTable keyField="id" data={[]} columns={columns}
  emptyMessage="No campaigns match these filters." />`;

const EXPAND_CODE = `// a chevron column is added; clicking a row opens the content under it
<DataTable
  keyField="id"
  data={rows}
  columns={columns}
  expandableContent={(r) => <span>{r.clicks} clicks at {formatCurrency(r.cost / r.clicks)} each</span>}
/>`;

const ROW_CLICK_CODE = `<DataTable keyField="id" data={rows} columns={columns}
  onRowClick={(r) => navigate(\`/campaigns/\${r.id}\`)} />`;

const PAGINATION_CODE = `// on its own, for lists paged by the server
<Pagination
  page={page}
  pageCount={Math.ceil(total / pageSize)}
  onPageChange={setPage}
  totalItems={total}
  pageSize={pageSize}
  onPageSizeChange={(n) => { setPageSize(n); setPage(1); }}
  itemLabel="products"
/>`;

const ClickDemo: React.FC = () => {
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <div className="flex w-full flex-col gap-sm">
      <DataTable keyField="id" data={ROWS.slice(0, 3)} columns={COLUMNS} onRowClick={(r) => setPicked(r.campaign)} />
      <p className="text-body-xs text-text-caption">{picked ? `Opened ${picked}` : 'Click a row.'}</p>
    </div>
  );
};

const DataTablePage: React.FC = () => {
  const [page, setPage] = useState(3);
  const [pageSize, setPageSize] = useState(25);
  const total = 312;

  return (
    <div className="w-full space-y-xl">
      <ComponentPageHeader
        name="DataTable"
        description="A table from rows and column definitions, with sorting, pagination and loading and empty states built in."
      />

      <ShowcaseSection title="Live preview" tone="plain">
        <div className="space-y-sm">
          <PreviewSurface fill>
            <DataTable keyField="id" data={ROWS} columns={COLUMNS} pageSize={5} itemLabel="campaigns" />
          </PreviewSurface>
          <CodeBlock code={BASIC_CODE} />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Variants" tone="plain">
        <div className="space-y-xxxl">
          <VariantExample name="Sortable columns" code={SORT_CODE} fill>
            <DataTable keyField="id" data={ROWS.slice(0, 4)} columns={COLUMNS} />
          </VariantExample>

          <VariantExample name="Paged" code={PAGED_CODE} fill>
            <DataTable keyField="id" data={ROWS} columns={COLUMNS} pageSize={5} itemLabel="campaigns" />
          </VariantExample>

          <VariantExample name="Loading" code={LOADING_CODE} fill>
            <DataTable keyField="id" data={[]} columns={COLUMNS} loading />
          </VariantExample>

          <VariantExample name="Empty" code={EMPTY_CODE} fill>
            <DataTable keyField="id" data={[]} columns={COLUMNS} emptyMessage="No campaigns match these filters." />
          </VariantExample>

          <VariantExample name="Expandable rows" code={EXPAND_CODE} fill>
            <DataTable
              keyField="id"
              data={ROWS.slice(0, 3)}
              columns={COLUMNS}
              expandableContent={(r) => (
                <span className="text-text-subtitle">
                  {r.clicks} clicks at ${(r.cost / r.clicks).toFixed(2)} each
                </span>
              )}
            />
          </VariantExample>

          <VariantExample name="Clickable rows" code={ROW_CLICK_CODE} fill>
            <ClickDemo />
          </VariantExample>

          <VariantExample name="Pagination on its own" code={PAGINATION_CODE} fill>
            <div className="w-full overflow-hidden rounded-[10px] border border-border">
              <Pagination
                page={page}
                pageCount={Math.ceil(total / pageSize)}
                onPageChange={setPage}
                totalItems={total}
                pageSize={pageSize}
                onPageSizeChange={(n) => {
                  setPageSize(n);
                  setPage(1);
                }}
                itemLabel="products"
              />
            </div>
          </VariantExample>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Code snippet">
        <CodeBlock code={BASIC_CODE} />
      </ShowcaseSection>

      <ShowcaseSection title="When to use it" tone="muted">
        <div className="space-y-md-2 text-body-sm leading-relaxed text-text-subtitle">
          <p>
            <span className="font-medium text-text-primary">Start with DataTable.</span>{' '}
            Most screens show rows, sort a few columns and page through them. DataTable does all of that,
            plus the skeleton while loading and a message when there&apos;s nothing, from one{' '}
            <InlineCode>columns</InlineCode> array.
          </p>
          <p>
            <span className="font-medium text-text-primary">Cells can hold anything.</span>{' '}
            A function <InlineCode>accessor</InlineCode> renders the cell: a{' '}
            <InlineCode>Badge</InlineCode>, a link, a formatted number. Pair it with{' '}
            <InlineCode>sortValue</InlineCode> if the column sorts.
          </p>
          <p>
            <span className="font-medium text-text-primary">Numbers align right.</span>{' '}
            Set <InlineCode>align=&quot;right&quot;</InlineCode> on every numeric column. Digits line up on their last
            place and the header follows the cells.
          </p>
          <p>
            <span className="font-medium text-text-primary">DataTable pages in the browser.</span>{' '}
            It needs every row in <InlineCode>data</InlineCode>. When the server pages the list, render the
            parts from the Tables page and put a <InlineCode>Pagination</InlineCode> under them.
          </p>
          <p>
            <span className="font-medium text-text-primary">Don&apos;t wrap a Button around a row.</span>{' '}
            Use <InlineCode>onRowClick</InlineCode> to open a detail, or{' '}
            <InlineCode>expandableContent</InlineCode> to show more under the row.
          </p>
          <ComparisonTable
            leftHeader="DataTable"
            rightHeader="Table parts (Tables page)"
            rows={[
              { left: 'Rows from one array, columns from a config', right: 'You write every row and cell yourself' },
              { left: 'Sorting, paging, loading and empty handled', right: 'You own sort state, paging and states' },
              { left: 'Paging in the browser', right: 'Paging, sorting or filtering on the server' },
              { left: 'Rows of the same shape', right: 'Selection, bulk actions, totals, pinned columns, grouped rows' },
            ]}
          />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Accessibility" tone="muted">
        <ul className="list-disc space-y-md pl-md-2 text-body-sm leading-relaxed text-text-subtitle">
          <li>
            A sortable header is a real button and sets <InlineCode>aria-sort</InlineCode>, so the sort
            order is announced, not just drawn.
          </li>
          <li>
            While <InlineCode>loading</InlineCode>, the table is marked{' '}
            <InlineCode>aria-busy</InlineCode> and the skeleton holds its height, so nothing jumps when rows
            arrive.
          </li>
          <li>
            Pagination sits in a <InlineCode>&lt;nav aria-label=&quot;Pagination&quot;&gt;</InlineCode>, every page
            button is named &quot;Page 3&quot;, and the current one carries <InlineCode>aria-current=&quot;page&quot;</InlineCode>.
          </li>
          <li>
            Expandable rows set <InlineCode>aria-expanded</InlineCode>. A clickable row has no keyboard
            focus of its own, so put a link or button in its first cell if the detail matters.
          </li>
          <li>Status is a Badge with a word in it, never color alone.</li>
        </ul>
      </ShowcaseSection>
    </div>
  );
};

export default DataTablePage;
