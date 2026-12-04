// apps/client/src/modules/time/profitability/TrendView.tsx
import { useEffect, useState } from 'react';
import type { ProfitabilityTrend, ProfitabilityTrendPoint } from '@argos/types';
import { DataTable, Section } from '@/components/ui';
import { getJson } from '../apiClient';
import { formatMonth } from '../forecasting/forecastingFormat';
import { hrs, money, pct } from './profitabilityFormat';

type TrendRow = { key: string; name: string; points: Array<ProfitabilityTrendPoint | null> };

/** Margin % over hours vs forecast, for one month's cell. */
function Cell({ point }: { point: ProfitabilityTrendPoint | null }) {
  if (!point) return <span className="text-text-caption">—</span>;
  return (
    <span className="flex flex-col items-end">
      <span>{pct(point.grossMarginPct)}</span>
      <span className="text-text-caption">{`${hrs(point.totalHours)} / ${hrs(point.forecastHours)} hrs · ${money(point.totalInvoice)}`}</span>
    </span>
  );
}

/** R3.6's rolling 3-month view: margin and hours vs forecast per client, portfolio first. */
export default function TrendView({ month }: { month: string }) {
  const [trend, setTrend] = useState<ProfitabilityTrend | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    getJson<ProfitabilityTrend>(`/admin/profitability/trend?month=${month}&months=3`)
      .then(setTrend)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, [month]);

  const months = trend?.months ?? [];
  const rows: TrendRow[] = trend
    ? [
      { key: 'portfolio', name: 'Portfolio', points: trend.portfolio },
      ...trend.clients.map((c) => ({
        key: String(c.clientRecordId),
        name: c.clientName,
        points: months.map((m) => c.points.find((p) => p.month === m) ?? null),
      })),
    ]
    : [];

  return (
    <Section title="3-month trend" description="Gross margin, then hours / forecast hours and invoice, per month." padded={false}>
      {error && <p className="p-3 text-sm text-text-error">{error}</p>}
      <DataTable<TrendRow>
        keyField="key"
        data={rows}
        loading={loading}
        columns={[
          { header: 'Client', accessor: (r) => (r.key === 'portfolio' ? <strong>{r.name}</strong> : r.name) },
          ...months.map((m, i) => ({ header: formatMonth(m), accessor: (r: TrendRow) => <Cell point={r.points[i] ?? null} />, align: 'right' as const })),
        ]}
      />
    </Section>
  );
}
