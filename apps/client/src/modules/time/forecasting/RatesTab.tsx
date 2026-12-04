// apps/client/src/modules/time/forecasting/RatesTab.tsx
import { useCallback, useEffect, useState } from 'react';
import type { ForecastRateVersion, ForecastRefreshSummary } from '@argos/types';
import { Button, DataTable, Dropdown, FormField, Input, Modal, Section } from '@/components/ui';
import { getJson, sendJson } from '../apiClient';
import RefreshNote from './RefreshNote';
import { formatMonth, monthOptions } from './forecastingFormat';

/** Rates are stored as hours per dollar (0.0039) but read as a percentage of invoice (0.39%). */
const pct = (rate: number) => `${(rate * 100).toFixed(3).replace(/\.?0+$/, '')}%`;

const RATE_FIELDS = [
  ['csmRate', 'CSM'],
  ['semAnalystRate', 'SEM Analyst'],
  ['semSpecialistRate', 'SEM Specialist'],
  ['seoAnalystRate', 'SEO Analyst'],
  ['seoSpecialistRate', 'SEO Specialist'],
] as const;

export default function RatesTab() {
  const [versions, setVersions] = useState<ForecastRateVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [refresh, setRefresh] = useState<ForecastRefreshSummary | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setVersions(await getJson<ForecastRateVersion[]>('/admin/forecasting/rates'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <Section
      title="Rate versions"
      description="Hours budgeted per dollar of forecast invoice. A new version applies from its month; months already snapshotted keep their rates until re-run."
      actions={<Button onClick={() => setAdding(true)} disabled={loading}>New version</Button>}
    >
      {error && <p className="mb-3 text-sm text-text-error">{error}</p>}
      {refresh && <RefreshNote refresh={refresh} />}
      <DataTable<ForecastRateVersion>
        keyField="id"
        data={versions}
        loading={loading}
        emptyMessage="No rate versions."
        columns={[
          { header: 'From', accessor: (v) => formatMonth(v.effectiveFrom) },
          ...RATE_FIELDS.map(([key, label]) => ({ header: label, accessor: (v: ForecastRateVersion) => pct(v[key]), align: 'right' as const })),
          { header: 'CSM min / max', accessor: (v) => `${v.csmMinHours} / ${v.csmMaxHours} hrs`, align: 'right' },
          { header: 'Note', accessor: (v) => v.note ?? '' },
          { header: 'By', accessor: (v) => v.createdByName ?? '' },
        ]}
      />
      {adding && (
        <NewVersionModal
          base={versions[0] ?? null}
          onClose={() => setAdding(false)}
          onSaved={async (summary) => { setAdding(false); setRefresh(summary); await load(); }}
        />
      )}
    </Section>
  );
}

function NewVersionModal({ base, onClose, onSaved }: {
  base: ForecastRateVersion | null;
  onClose: () => void;
  onSaved: (refresh: ForecastRefreshSummary) => Promise<void>;
}) {
  // Percentages as typed text, starting from the newest version so a change is one edit.
  const [values, setValues] = useState<Record<string, string>>(() => ({
    ...Object.fromEntries(RATE_FIELDS.map(([key]) => [key, base ? String(+(base[key] * 100).toFixed(4)) : ''])),
    csmMinHours: base ? String(base.csmMinHours) : '',
    csmMaxHours: base ? String(base.csmMaxHours) : '',
  }));
  const [effectiveFrom, setEffectiveFrom] = useState(monthOptions(0, 3)[0]!);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = (key: string, value: string) => setValues((v) => ({ ...v, [key]: value }));
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const saved = await sendJson<{ forecastRefresh: ForecastRefreshSummary }>('/admin/forecasting/rates', 'POST', {
        effectiveFrom,
        ...Object.fromEntries(RATE_FIELDS.map(([key]) => [key, Number(values[key]) / 100])),
        csmMinHours: Number(values.csmMinHours),
        csmMaxHours: Number(values.csmMaxHours),
        note,
      });
      await onSaved(saved.forecastRefresh);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      busy={busy}
      closeOnOutsideClick={false}
      title="New rate version"
      footer={<Button onClick={save} disabled={busy}>Save version</Button>}
    >
      <div className="grid grid-cols-2 gap-3">
        <FormField label="Applies from" required className="col-span-2">
          {({ id }) => (
            <Dropdown id={id} value={effectiveFrom} onChange={setEffectiveFrom}
              options={monthOptions(12, 6).map((m) => ({ value: m, label: formatMonth(m) }))} />
          )}
        </FormField>
        {RATE_FIELDS.map(([key, label]) => (
          <FormField key={key} label={`${label} (% of invoice)`} required>
            {({ id }) => <Input id={id} type="number" step="0.001" min={0} value={values[key]} onChange={(e) => set(key, e.target.value)} />}
          </FormField>
        ))}
        <FormField label="CSM minimum (hrs/month)" required>
          {({ id }) => <Input id={id} type="number" min={0} value={values.csmMinHours} onChange={(e) => set('csmMinHours', e.target.value)} />}
        </FormField>
        <FormField label="CSM maximum (hrs/month)" required>
          {({ id }) => <Input id={id} type="number" min={0} value={values.csmMaxHours} onChange={(e) => set('csmMaxHours', e.target.value)} />}
        </FormField>
        <FormField label="Note" className="col-span-2">
          {({ id }) => <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={255} />}
        </FormField>
        {error && <p className="col-span-2 text-sm text-text-error">{error}</p>}
      </div>
    </Modal>
  );
}
