// apps/client/src/modules/dev-tools/ui/pages/TablesPage.tsx
import React, { useMemo, useState } from 'react';
import { MoreVertical, ArrowUp, ArrowDown, Pencil, Copy, Trash2, ChevronRight, SlidersHorizontal, Maximize2, Minimize2 } from 'lucide-react';
import {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableEmpty,
  TableSkeleton,
  TableContainer,
  TableBulkActions,
  TableToolbar,
  TablePagination,
  Badge,
  Button,
  Checkbox,
} from '@/components/ui';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuCheckboxItem,
} from '@/components/ui/dropdown-menu';
import type { SortDirection } from '@/components/ui';
import { stickyColumn } from '@/components/ui/table';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import InlineCode from '../InlineCode';

interface Row {
  id: string;
  product: string;
  status: 'Needs update' | 'Awaiting crawl' | 'Verified fixed';
  impressions: number;
  clicks: number;
  delta: number;
}

// Four rows everywhere — a showcase table should demonstrate the component,
// not scroll.
const META: Record<string, { sku: string; updated: string }> = {
  '1': { sku: 'SKU-4471', updated: 'Updated 2 days ago' },
  '2': { sku: 'SKU-1180', updated: 'Updated yesterday' },
  '3': { sku: 'SKU-9032', updated: 'Updated 4 hours ago' },
  '4': { sku: 'SKU-2276', updated: 'Updated 2 days ago' },
};

const ROWS: Row[] = [
  { id: '1', product: 'Mini Sticks — Extra Hot', status: 'Needs update', impressions: 831, clicks: 16, delta: 12 },
  { id: '2', product: 'Original Beef Jerky', status: 'Awaiting crawl', impressions: 609, clicks: 59, delta: -4 },
  { id: '3', product: 'Old Fashioned Hickory', status: 'Verified fixed', impressions: 797, clicks: 100, delta: 8 },
  { id: '4', product: 'Hot & Spicy Big Slab', status: 'Verified fixed', impressions: 492, clicks: 30, delta: -2 },
];

const METRIC_COLUMNS = ['Impressions', 'Clicks', 'CTR', 'Conversions', 'Revenue', 'COS'] as const;
type Metric = (typeof METRIC_COLUMNS)[number];

const METRIC_VALUE: Record<Metric, (r: Row) => string> = {
  Impressions: (r) => r.impressions.toLocaleString(),
  Clicks: (r) => String(r.clicks),
  CTR: (r) => `${((r.clicks / r.impressions) * 100).toFixed(1)}%`,
  Conversions: (r) => String(Math.round(r.clicks * 0.4)),
  Revenue: (r) => `$${(r.clicks * 37).toLocaleString()}`,
  COS: (r) => `${(12 + r.delta).toFixed(1)}%`,
};

const STATUS_VARIANT: Record<Row['status'], 'error' | 'info' | 'success'> = {
  'Needs update': 'error',
  'Awaiting crawl': 'info',
  'Verified fixed': 'success',
};

const STACKED_CODE = `// the identifier column carries its own supporting content:
// a caption and a chip under the primary label. Keep the primary line
// medium weight and everything under it text-body-xs and muted, or the
// column stops reading as one thing.
// align-top so the other columns meet the first line, not the middle
<TableCell className="align-top">
  <div className="flex flex-col gap-[3px] min-w-0">
    <span className="font-medium truncate">{row.product}</span>
    <span className="flex items-center gap-1.5">
      <Badge variant="neutral" appearance="soft" size="sm" icon={null}>{meta.sku}</Badge>
      <span className="text-body-xs text-text-caption">{meta.updated}</span>
    </span>
  </div>
</TableCell>`;

const BASIC_CODE = `<Table>
  <TableHeader>
    <TableRow>
      <TableHead>Product</TableHead>
      <TableHead align="right">Impressions</TableHead>
    </TableRow>
  </TableHeader>
  <TableBody>
    {rows.map((row) => (
      <TableRow key={row.id}>
        <TableCell>{row.product}</TableCell>
        <TableCell align="right">{row.impressions.toLocaleString()}</TableCell>
      </TableRow>
    ))}
  </TableBody>
</Table>`;

const SORT_CODE = `// aria-sort is set for you; you own the comparison
const [sort, setSort] = useState<{ key: string; dir: SortDirection }>();

<TableHead
  sortable
  sortDirection={sort?.key === 'impressions' ? sort.dir : false}
  onSort={() => toggle('impressions')}
  align="right"
>
  Impressions
</TableHead>`;

const CELLS_CODE = `// cells compose — a Badge for status, a trend for a delta,
// and a real menu behind the row's action button.
// icon={null}: a Badge shows its variant icon by default.
<TableCell><Badge variant="success" appearance="soft" icon={null}>Verified fixed</Badge></TableCell>

<TableCell align="right">
  <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button size="icon" variant="ghost" aria-label={\`Actions for \${row.product}\`}
        leftIcon={<MoreVertical className="w-3.5 h-3.5" />} />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      <DropdownMenuItem>Edit</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem className="text-brand-error">Delete</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</TableCell>`;

const SELECT_CODE = `// the whole row is a click target; the checkbox keeps it keyboard-reachable
<TableRow
  data-state={isOn ? 'selected' : undefined}
  onClick={toggle}
  className="cursor-pointer"
>
  {/* stop the click here, or the row's onClick toggles it straight back */}
  <TableCell className="w-10" onClick={(e) => e.stopPropagation()}>
    <Checkbox checked={isOn} onChange={toggle} aria-label={\`Select \${row.product}\`} />
  </TableCell>
  …
</TableRow>`;

const STATES_CODE = `// while loading — keeps the layout from jumping
<TableBody><TableSkeleton rows={4} columns={4} /></TableBody>

// when there's nothing
<TableBody><TableEmpty colSpan={4}>No products match.</TableEmpty></TableBody>`;

const STICKY_CODE = `// the header stays put while the body scrolls.
// needs a height on the container for there to be anything to scroll.
<Table stickyHeader containerClassName="max-h-[220px]">…</Table>`;

const EXPAND_CODE = `// composition, not a prop — a toggle cell plus a second row
{rows.map((row) => (
  <Fragment key={row.id}>
    <TableRow onClick={() => toggle(row.id)} className="cursor-pointer">
      <TableCell className="w-10">
        <ChevronRight className={open ? 'rotate-90' : ''} />
      </TableCell>
      …
    </TableRow>
    {open && (
      <TableRow>
        {/* empty cell under the toggle so the detail lines up
            with the first real column above it */}
        <TableCell className="w-10" />
        <TableCell colSpan={3}>{detail}</TableCell>
      </TableRow>
    )}
  </Fragment>
))}`;

const COLUMNS_CODE = `// hide columns you don't need — pairs with wide tables,
// and the identifier column is pinned so it survives the scroll
<DropdownMenu>
  <DropdownMenuTrigger asChild>
    <Button variant="outline" size="lg" leftIcon={<SlidersHorizontal className="w-3.5 h-3.5" />}>
      Columns
    </Button>
  </DropdownMenuTrigger>
  <DropdownMenuContent align="end">
    {ALL_COLUMNS.map((c) => (
      <DropdownMenuCheckboxItem key={c} checked={visible.includes(c)}
        onCheckedChange={() => toggleColumn(c)}>
        {c}
      </DropdownMenuCheckboxItem>
    ))}
  </DropdownMenuContent>
</DropdownMenu>

<TableHead className={stickyColumn(true)}>Product</TableHead>
<TableCell className={stickyColumn()}>{row.product}</TableCell>`;

const TOOLBAR_CODE = `<TableToolbar value={query} onSearch={setQuery} placeholder="Search products…">
  <Button variant="outline" size="lg">Filters</Button>
</TableToolbar>

<Table>…</Table>

<TablePagination page={page} pageSize={10} total={102} onPageChange={setPage} />`;

const FOOTER_CODE = `<TableFooter>
  <TableRow>
    <TableCell>Total</TableCell>
    <TableCell align="right">2,729</TableCell>
  </TableRow>
</TableFooter>`;

/** The plain four-column table used as the default example. */
const BasicTable: React.FC = () => (
  <Table>
    <TableHeader>
      <TableRow>
        <TableHead>Product</TableHead>
        <TableHead>Status</TableHead>
        <TableHead align="right">Impressions</TableHead>
        <TableHead align="right">Clicks</TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      {ROWS.map((row) => (
        <TableRow key={row.id}>
          <TableCell className="font-medium">{row.product}</TableCell>
          <TableCell>
            <Badge variant={STATUS_VARIANT[row.status]} appearance="soft" icon={null}>
              {row.status}
            </Badge>
          </TableCell>
          <TableCell align="right">{row.impressions.toLocaleString()}</TableCell>
          <TableCell align="right">{row.clicks}</TableCell>
        </TableRow>
      ))}
    </TableBody>
  </Table>
);

/** A period-over-period delta beside a metric. */
const Trend: React.FC<{ value: number }> = ({ value }) => {
  const up = value >= 0;
  const Icon = up ? ArrowUp : ArrowDown;
  return (
    <span
      className={`inline-flex items-center gap-[2px] text-body-xs font-medium ${
        up
          ? 'text-brand-success'
          : 'text-brand-error'
      }`}
    >
      <Icon className="h-3 w-3" aria-hidden="true" />
      {Math.abs(value)}%
    </span>
  );
};

const TablesPage: React.FC = () => {
  const [sort, setSort] = useState<{ key: keyof Row; dir: SortDirection }>({
    key: 'impressions',
    dir: 'desc',
  });
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [expanded, setExpanded] = useState<string[]>(['1']);
  const [visible, setVisible] = useState<Metric[]>([...METRIC_COLUMNS]);
  const [fullWidth, setFullWidth] = useState(false);
  const [selected, setSelected] = useState<string[]>(['2']);

  const sorted = useMemo(() => {
    if (!sort.dir) return ROWS;
    return [...ROWS].sort((a, b) => {
      const av = a[sort.key];
      const bv = b[sort.key];
      const cmp = typeof av === 'number' && typeof bv === 'number'
        ? av - bv
        : String(av).localeCompare(String(bv));
      return sort.dir === 'asc' ? cmp : -cmp;
    });
  }, [sort]);

  const toggleSort = (key: keyof Row) =>
    setSort((s) =>
      s.key === key
        ? { key, dir: s.dir === 'asc' ? 'desc' : s.dir === 'desc' ? false : 'asc' }
        : { key, dir: 'asc' },
    );

  const filtered = ROWS.filter((r) => r.product.toLowerCase().includes(query.toLowerCase()));

  return (
    <div className="w-full space-y-xl">
      <ComponentPageHeader
        name="Table"
        description="Composable table primitives — sortable headers, rich cells, and the toolbar and pagination that surround them."
      />

      <ShowcaseSection title="Live preview" tone="plain">
        <div className="space-y-sm">
          <div className="flex items-center justify-between gap-md-2">
            <p className="text-body-xs text-text-caption">
              Constrained here by this page&apos;s reading column — a real table fills its container.
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setFullWidth((f) => !f)}
              leftIcon={
                fullWidth ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )
              }
            >
              {fullWidth ? 'Exit full width' : 'View full width'}
            </Button>
          </div>
          {/* The page's reading column is half the content area, so 200% of it
              is exactly the full content area. Grows rightwards — no centering
              trick, which would resolve against the column rather than the
              viewport and throw the table off to the left. */}
          <div className={fullWidth ? 'lg:w-[200%]' : ''}>
            <PreviewSurface fill>
              <BasicTable />
            </PreviewSurface>
          </div>
          <CodeBlock code={BASIC_CODE} />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Variants" tone="plain">
        <div className="space-y-xxxl">
          <VariantExample name="Sortable columns" code={SORT_CODE} fill>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead
                    sortable
                    sortDirection={sort.key === 'product' ? sort.dir : false}
                    onSort={() => toggleSort('product')}
                  >
                    Product
                  </TableHead>
                  <TableHead
                    sortable
                    align="right"
                    sortDirection={sort.key === 'impressions' ? sort.dir : false}
                    onSort={() => toggleSort('impressions')}
                  >
                    Impressions
                  </TableHead>
                  <TableHead
                    sortable
                    align="right"
                    sortDirection={sort.key === 'clicks' ? sort.dir : false}
                    onSort={() => toggleSort('clicks')}
                  >
                    Clicks
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sorted.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-medium">{row.product}</TableCell>
                    <TableCell align="right">{row.impressions.toLocaleString()}</TableCell>
                    <TableCell align="right">{row.clicks}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </VariantExample>

          <VariantExample name="Rich cells — badges, trends, row action menu" code={CELLS_CODE} fill>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead align="right">Impressions</TableHead>
                  <TableHead align="right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ROWS.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-medium">{row.product}</TableCell>
                    <TableCell>
                      <Badge variant={STATUS_VARIANT[row.status]} appearance="soft" icon={null}>
                        {row.status}
                      </Badge>
                    </TableCell>
                    <TableCell align="right">
                      <span className="inline-flex items-center gap-md">
                        {row.impressions.toLocaleString()}
                        <Trend value={row.delta} />
                      </span>
                    </TableCell>
                    <TableCell align="right">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={`Actions for ${row.product}`}
                            leftIcon={<MoreVertical className="w-3.5 h-3.5" />}
                          />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem>
                            <Pencil className="w-4 h-4" /> Edit
                          </DropdownMenuItem>
                          <DropdownMenuItem>
                            <Copy className="w-4 h-4" /> Duplicate
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem className="text-brand-error">
                            <Trash2 className="w-4 h-4" /> Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </VariantExample>

          <VariantExample
            name="Stacked first column — caption and chips"
            code={STACKED_CODE}
            fill
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead align="right">Impressions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ROWS.map((row) => (
                  // every cell tops out, so the other columns line up with the
                  // first line of the stacked content rather than its middle
                  <TableRow key={row.id}>
                    <TableCell className="align-top">
                      <div className="flex flex-col gap-[3px] min-w-0">
                        <span className="font-medium truncate">{row.product}</span>
                        <span className="flex items-center gap-1.5">
                          <Badge variant="neutral" appearance="soft" size="sm" icon={null}>
                            {META[row.id]?.sku}
                          </Badge>
                          <span className="text-body-xs text-text-caption">
                            {META[row.id]?.updated}
                          </span>
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="align-top">
                      <Badge variant={STATUS_VARIANT[row.status]} appearance="soft" icon={null}>
                        {row.status}
                      </Badge>
                    </TableCell>
                    <TableCell align="right" className="align-top">
                      {row.impressions.toLocaleString()}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </VariantExample>

          <VariantExample name="Row selection and bulk actions" code={SELECT_CODE} fill>
            <div className="flex flex-col gap-md-2 w-full">
              <TableBulkActions count={selected.length} onClear={() => setSelected([])}>
                <Button size="sm" variant="soft">
                  Export
                </Button>
                <Button size="sm" variant="destructive">
                  Delete
                </Button>
              </TableBulkActions>
              <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10" />
                  <TableHead>Product</TableHead>
                  <TableHead align="right">Clicks</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ROWS.map((row) => {
                  const isOn = selected.includes(row.id);
                  const toggle = () =>
                    setSelected((s) =>
                      s.includes(row.id) ? s.filter((i) => i !== row.id) : [...s, row.id],
                    );
                  return (
                    <TableRow
                      key={row.id}
                      data-state={isOn ? 'selected' : undefined}
                      onClick={toggle}
                      className="cursor-pointer"
                    >
                      {/* the checkbox stays the keyboard-reachable control;
                          the row click is a convenience for pointer users. The cell
                          stops the click so the row doesn't toggle it straight back. */}
                      <TableCell className="w-10" onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          checked={isOn}
                          onChange={toggle}
                          aria-label={`Select ${row.product}`}
                        />
                      </TableCell>
                      <TableCell className="font-medium">{row.product}</TableCell>
                      <TableCell align="right">{row.clicks}</TableCell>
                    </TableRow>
                  );
                })}
                </TableBody>
              </Table>
            </div>
          </VariantExample>

          <VariantExample name="Totals row" code={FOOTER_CODE} fill>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead align="right">Impressions</TableHead>
                  <TableHead align="right">Clicks</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ROWS.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-medium">{row.product}</TableCell>
                    <TableCell align="right">{row.impressions.toLocaleString()}</TableCell>
                    <TableCell align="right">{row.clicks}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell>Total</TableCell>
                  <TableCell align="right">
                    {ROWS.reduce((n, r) => n + r.impressions, 0).toLocaleString()}
                  </TableCell>
                  <TableCell align="right">{ROWS.reduce((n, r) => n + r.clicks, 0)}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </VariantExample>

          <VariantExample name="Loading and empty" code={STATES_CODE} fill>
            <div className="flex flex-col gap-md-2 w-full">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Product</TableHead>
                    <TableHead align="right">Impressions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableSkeleton rows={3} columns={2} />
                </TableBody>
              </Table>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Product</TableHead>
                    <TableHead align="right">Impressions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableEmpty colSpan={2}>No products match this filter.</TableEmpty>
                </TableBody>
              </Table>
            </div>
          </VariantExample>

          <VariantExample
            name="Wide table — pinned first column, column visibility"
            code={COLUMNS_CODE}
            fill
          >
            <div className="flex flex-col gap-md-2 w-full">
              <div className="flex justify-end">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="outline"
                      size="lg"
                      leftIcon={<SlidersHorizontal className="w-3.5 h-3.5" />}
                    >
                      Columns
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {METRIC_COLUMNS.map((c) => (
                      <DropdownMenuCheckboxItem
                        key={c}
                        checked={visible.includes(c)}
                        onCheckedChange={() =>
                          setVisible((v) =>
                            v.includes(c) ? v.filter((x) => x !== c) : [...v, c],
                          )
                        }
                      >
                        {c}
                      </DropdownMenuCheckboxItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <Table className="min-w-[860px]">
                <TableHeader>
                  <TableRow>
                    <TableHead className={stickyColumn(true)}>Product</TableHead>
                    <TableHead>Status</TableHead>
                    {METRIC_COLUMNS.filter((c) => visible.includes(c)).map((c) => (
                      <TableHead key={c} align="right">
                        {c}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ROWS.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className={`font-medium whitespace-nowrap ${stickyColumn()}`}>
                        {row.product}
                      </TableCell>
                      <TableCell>
                        <Badge variant={STATUS_VARIANT[row.status]} appearance="soft" icon={null}>
                          {row.status}
                        </Badge>
                      </TableCell>
                      {METRIC_COLUMNS.filter((c) => visible.includes(c)).map((c) => (
                        <TableCell key={c} align="right">
                          {METRIC_VALUE[c](row)}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </VariantExample>

          <VariantExample name="Sticky header" code={STICKY_CODE} fill>
            <Table stickyHeader containerClassName="max-h-[200px]">
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead align="right">Impressions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...ROWS, ...ROWS, ...ROWS].map((row, i) => (
                  <TableRow key={i}>
                    <TableCell className="font-medium">{row.product}</TableCell>
                    <TableCell align="right">{row.impressions.toLocaleString()}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </VariantExample>

          <VariantExample name="Expandable rows" code={EXPAND_CODE} fill>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10" />
                  <TableHead>Product</TableHead>
                  <TableHead align="right">Impressions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ROWS.map((row) => {
                  const open = expanded.includes(row.id);
                  const toggle = () =>
                    setExpanded((e) =>
                      e.includes(row.id) ? e.filter((i) => i !== row.id) : [...e, row.id],
                    );
                  return (
                    <React.Fragment key={row.id}>
                      <TableRow onClick={toggle} className="cursor-pointer">
                        <TableCell className="w-10">
                          <ChevronRight
                            className={`h-4 w-4 text-text-caption transition-transform ${
                              open ? 'rotate-90' : ''
                            }`}
                            aria-hidden="true"
                          />
                        </TableCell>
                        <TableCell className="font-medium">{row.product}</TableCell>
                        <TableCell align="right">{row.impressions.toLocaleString()}</TableCell>
                      </TableRow>
                      {open && (
                        <TableRow className="hover:bg-transparent">
                          {/* empty cell under the chevron so the detail lines
                              up with the Product column above it */}
                          <TableCell className="w-10 bg-container-grey/50" />
                          <TableCell colSpan={2} className="bg-container-grey/50">
                            <span className="text-text-subtitle">
                              {row.clicks} clicks · {((row.clicks / row.impressions) * 100).toFixed(1)}% CTR ·
                              status {row.status.toLowerCase()}
                            </span>
                          </TableCell>
                        </TableRow>
                      )}
                    </React.Fragment>
                  );
                })}
              </TableBody>
            </Table>
          </VariantExample>

          <VariantExample name="Toolbar and pagination" code={TOOLBAR_CODE} fill>
            <div className="flex flex-col gap-md-2 w-full">
              <TableToolbar value={query} onSearch={setQuery} placeholder="Search products…">
                <Button variant="outline" size="lg">
                  Filters
                </Button>
              </TableToolbar>
              <TableContainer>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Product</TableHead>
                      <TableHead align="right">Impressions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.length > 0 ? (
                      filtered.map((row) => (
                        <TableRow key={row.id}>
                          <TableCell className="font-medium">{row.product}</TableCell>
                          <TableCell align="right">{row.impressions.toLocaleString()}</TableCell>
                        </TableRow>
                      ))
                    ) : (
                      <TableEmpty colSpan={2}>No products match &quot;{query}&quot;.</TableEmpty>
                    )}
                  </TableBody>
                </Table>
                <TablePagination
                  page={page}
                  pageSize={pageSize}
                  total={16}
                  onPageChange={setPage}
                  onPageSizeChange={setPageSize}
                />
              </TableContainer>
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
              Tables are full width by default.
            </span>{' '}
            <InlineCode>Table</InlineCode> is <InlineCode>w-full</InlineCode> and should fill
            whatever container it sits in — a table is a scanning surface, and narrowing it forces
            wrapping and horizontal scroll that wouldn&apos;t otherwise happen. Every example on this
            page is squeezed into this page&apos;s reading column, which is a property of the showcase,
            not of the component. Use the <strong>View full width</strong> toggle above to see one
            at a realistic size. Don&apos;t copy the widths you see here.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Compose, don&apos;t configure.
            </span>{' '}
            These are primitives, not a data grid — you keep your own data shape and write the
            cells. That&apos;s deliberate: a single rigid <InlineCode>columns</InlineCode> config is
            what made the previous table unusable for rows with badges, trends and actions in them.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              The identifier column can carry more than a label.
            </span>{' '}
            A SKU chip, a timestamp, an owner — stacking supporting content under the primary line
            keeps a wide table narrow, because those values don&apos;t each need a column. Keep the
            primary line medium weight and everything beneath it{' '}
            <InlineCode>text-body-xs</InlineCode> and muted; if the two lines carry equal weight
            the column stops reading as one thing and the row height is wasted.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Which columns align where.
            </span>{' '}
            Text goes <strong>left</strong> — the identifier column, names, status, categories,
            dates. Numbers go <strong>right</strong>, so digits of different lengths line up on
            their last place and are comparable down the column. A trailing actions column goes
            right too, since it&apos;s an edge affordance rather than content. Never centre a data
            column: it gives the eye no consistent edge to scan.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Headers follow their cells.
            </span>{' '}
            <InlineCode>align</InlineCode> is set on the <InlineCode>TableHead</InlineCode>, not
            just the cell — a right-aligned number under a left-aligned header reads as two
            different columns. <InlineCode>align=&quot;right&quot;</InlineCode> also switches the cell to{' '}
            <InlineCode>tabular-nums</InlineCode>, so digits don&apos;t wobble between rows.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Wide tables scroll, they don&apos;t squash.
            </span>{' '}
            The wrapper handles overflow already. Give the table a{' '}
            <InlineCode>min-w-[…]</InlineCode> and wide cells{' '}
            <InlineCode>whitespace-nowrap</InlineCode> so columns keep their width rather than
            wrapping into unreadable stacks.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Always render a state.
            </span>{' '}
            <InlineCode>TableSkeleton</InlineCode> while loading so the layout doesn&apos;t jump, and{' '}
            <InlineCode>TableEmpty</InlineCode> when there&apos;s nothing — an empty{' '}
            <InlineCode>&lt;tbody&gt;</InlineCode> reads as a broken page.
          </p>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Accessibility" tone="muted">
        <ul className="list-disc pl-md-2 space-y-md text-body-sm text-text-subtitle leading-relaxed">
          <li>
            Real <InlineCode>&lt;table&gt;</InlineCode> semantics throughout, and every{' '}
            <InlineCode>TableHead</InlineCode> carries <InlineCode>scope=&quot;col&quot;</InlineCode> so
            screen readers associate cells with their column.
          </li>
          <li>
            A sortable header renders a real <InlineCode>&lt;button&gt;</InlineCode> and sets{' '}
            <InlineCode>aria-sort</InlineCode> to ascending/descending/none — the part hand-rolled
            sortable tables almost always miss, leaving the sort state invisible to assistive tech.
          </li>
          <li>
            Row actions are icon-only buttons, so each one takes an{' '}
            <InlineCode>aria-label</InlineCode> naming its row — &quot;Actions&quot; alone is ambiguous when
            it repeats down a column.
          </li>
          <li>
            Status is a Badge with a text label, never colour alone, so the meaning survives
            greyscale and colourblindness.
          </li>
          <li>
            The skeleton uses <InlineCode>motion-safe:animate-pulse</InlineCode>, so it stops
            animating for anyone who&apos;s asked for reduced motion.
          </li>
        </ul>
      </ShowcaseSection>
    </div>
  );
};

export default TablesPage;
