// apps/client/src/modules/time/profitability/MonthView.tsx
import type { ProfitabilityReport, ProfitabilityRow } from '@argos/types';
import { Badge, DataTable, Section, StatTile } from '@/components/ui';
import { FLAG_LABELS, ROLE_COLUMNS, forecastTotal, hrs, money, pct } from './profitabilityFormat';

function Flags({ row }: { row: ProfitabilityRow }) {
  return (
    <span className="flex flex-wrap gap-1">
      {row.flags.map((f) => <Badge key={f} variant={FLAG_LABELS[f].variant} size="sm">{FLAG_LABELS[f].label}</Badge>)}
    </span>
  );
}

/** "actual / forecast" for one role, with the forecast left out for Unassigned. */
function RoleCell({ row, role }: { row: ProfitabilityRow; role: (typeof ROLE_COLUMNS)[number]['role'] }) {
  const r = row.roles[role];
  if (r.actualHours === 0 && (r.forecastHours ?? 0) === 0) return <span className="text-text-caption">—</span>;
  return (
    <span className={r.varianceHours !== null && r.varianceHours > 0 ? 'text-text-warning-strong' : undefined}>
      {hrs(r.actualHours)}{r.forecastHours !== null && <span className="text-text-caption">{` / ${hrs(r.forecastHours)}`}</span>}
    </span>
  );
}

function WebsiteTable({ websites }: { websites: ProfitabilityRow[] }) {
  return (
    <DataTable<ProfitabilityRow>
      keyField="websiteId"
      data={websites}
      columns={[
        { header: 'Website', accessor: (w) => w.websiteName },
        { header: 'Invoice', accessor: (w) => money(w.totalInvoice), align: 'right' },
        { header: 'Labor cost', accessor: (w) => money(w.laborCost), align: 'right' },
        { header: 'Margin', accessor: (w) => pct(w.grossMarginPct), align: 'right' },
        ...ROLE_COLUMNS.map(({ role, label }) => ({
          header: label, accessor: (w: ProfitabilityRow) => <RoleCell row={w} role={role} />, align: 'right' as const,
        })),
        {
          header: 'By module',
          accessor: (w) => Object.entries(w.hoursByCategory).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k.replace(/_/g, ' ')} ${hrs(v)}`).join(' · '),
          className: 'text-text-caption',
        },
        { header: 'Flags', accessor: (w) => <Flags row={w} /> },
      ]}
    />
  );
}

export default function MonthView({ report, loading }: { report: ProfitabilityReport | null; loading: boolean }) {
  const p = report?.portfolio;
  const clientRows = (report?.clients ?? []).map((c) => ({ ...c.client, websites: c.websites }));

  return (
    <div className="space-y-4">
      {report && !report.forecastSnapshotted && (
        <p className="text-sm text-text-warning-strong">
          This month has no forecast snapshot yet, so every forecast is missing. Snapshot it on the Monthly forecast tab.
        </p>
      )}
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-5">
        <StatTile label="Forecast invoice" value={p ? money(p.totalInvoice) : '—'} />
        <StatTile label="Labor cost" value={p ? money(p.laborCost) : '—'} />
        <StatTile label="Gross margin" value={p ? pct(p.grossMarginPct) : '—'} />
        <StatTile label="Hours vs forecast" value={p ? `${hrs(p.totalHours)} / ${hrs(forecastTotal(p))}` : '—'} />
        <StatTile label="Unassigned hours" value={p ? hrs(p.roles.UNASSIGNED.actualHours) : '—'} />
      </div>
      <Section title="Clients" description="Open a client for its websites and each role's hours (actual / forecast)." padded={false}>
        <DataTable<ProfitabilityRow & { websites: ProfitabilityRow[] }>
          keyField="clientRecordId"
          data={clientRows}
          loading={loading}
          emptyMessage="No client invoice, forecast or hours this month."
          expandableContent={(c) => <div className="p-3"><WebsiteTable websites={c.websites} /></div>}
          columns={[
            { header: 'Client', accessor: 'clientName', sortable: true },
            { header: 'Invoice', accessor: (c) => money(c.totalInvoice), sortValue: (c) => c.totalInvoice, sortable: true, align: 'right' },
            { header: 'Labor cost', accessor: (c) => money(c.laborCost), sortValue: (c) => c.laborCost, sortable: true, align: 'right' },
            { header: 'Margin $', accessor: (c) => money(c.grossMargin), sortValue: (c) => c.grossMargin, sortable: true, align: 'right' },
            { header: 'Margin %', accessor: (c) => pct(c.grossMarginPct), sortValue: (c) => c.grossMarginPct ?? -Infinity, sortable: true, align: 'right' },
            { header: 'Cost / invoice', accessor: (c) => pct(c.costToInvoicePct), sortValue: (c) => c.costToInvoicePct ?? Infinity, sortable: true, align: 'right' },
            { header: 'Avg rate', accessor: (c) => (c.avgCostRate === null ? '—' : money(c.avgCostRate)), align: 'right' },
            { header: 'Hours', accessor: (c) => hrs(c.totalHours), sortValue: (c) => c.totalHours, sortable: true, align: 'right' },
            { header: 'Forecast hrs', accessor: (c) => hrs(forecastTotal(c)), sortValue: (c) => forecastTotal(c), sortable: true, align: 'right' },
            { header: 'Unassigned', accessor: (c) => hrs(c.roles.UNASSIGNED.actualHours), sortValue: (c) => c.roles.UNASSIGNED.actualHours, sortable: true, align: 'right' },
            { header: 'Flags', accessor: (c) => <Flags row={c} /> },
          ]}
        />
      </Section>
    </div>
  );
}
