// apps/client/src/modules/time/forecasting/HourlyContractsTab.tsx
import { useCallback, useEffect, useState } from 'react';
import type { ForecastRefreshSummary, HourlyContract } from '@argos/types';
import { Badge, Button, DataTable, DatePicker, Dropdown, FormField, Input, Modal, Section } from '@/components/ui';
import { ALL_CLIENTS, ClientWebsiteSelector } from '../../shared/ClientWebsiteSelector';
import { getJson, sendJson } from '../apiClient';
import RefreshNote from './RefreshNote';
import { formatHours } from './forecastingFormat';

/** Local calendar date as 'YYYY-MM-DD' (not toISOString, which would shift it by the UTC offset). */
function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export default function HourlyContractsTab() {
  const [contracts, setContracts] = useState<HourlyContract[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [ending, setEnding] = useState<HourlyContract | null>(null);
  const [refresh, setRefresh] = useState<ForecastRefreshSummary | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setContracts(await getJson<HourlyContract[]>('/admin/forecasting/hourly-contracts'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <Section
      title="Hourly contracts"
      description="Contracted monthly hours for an hourly client. A contract replaces that website line's invoice calculation and splits its hours across CSM, Analyst and Specialist by the line's rates."
      actions={<Button onClick={() => setAdding(true)}>New contract</Button>}
    >
      {error && <p className="mb-3 text-sm text-text-error">{error}</p>}
      {refresh && <RefreshNote refresh={refresh} />}
      <DataTable<HourlyContract>
        keyField="id"
        data={contracts}
        loading={loading}
        emptyMessage="No hourly contracts."
        columns={[
          { header: 'Client', accessor: 'clientName', sortable: true },
          { header: 'Website', accessor: 'websiteName', sortable: true },
          { header: 'Line', accessor: 'serviceLine' },
          { header: 'Hours / month', accessor: (c) => formatHours(c.contractedHours), align: 'right' },
          { header: 'From', accessor: 'effectiveFrom' },
          {
            header: 'Until',
            accessor: (c) => (c.effectiveTo === null ? <Badge variant="success" size="sm">Current</Badge> : c.effectiveTo),
          },
          {
            header: '',
            accessor: (c) => (c.effectiveTo === null
              ? <Button variant="ghost" size="sm" onClick={() => setEnding(c)}>End</Button>
              : null),
            align: 'right',
          },
        ]}
      />
      {adding && <NewContractModal onClose={() => setAdding(false)} onSaved={async (summary) => { setAdding(false); setRefresh(summary); await load(); }} />}
      {ending && <EndContractModal contract={ending} onClose={() => setEnding(null)} onSaved={async (summary) => { setEnding(null); setRefresh(summary); await load(); }} />}
    </Section>
  );
}

function NewContractModal({ onClose, onSaved }: { onClose: () => void; onSaved: (refresh: ForecastRefreshSummary) => Promise<void> }) {
  const [pair, setPair] = useState(ALL_CLIENTS);
  const [line, setLine] = useState<'SEM' | 'SEO'>('SEM');
  const [hours, setHours] = useState('');
  const [from, setFrom] = useState<Date>(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const websiteId = pair === ALL_CLIENTS ? null : Number(pair.split(':')[1]);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const saved = await sendJson<{ forecastRefresh: ForecastRefreshSummary }>('/admin/forecasting/hourly-contracts', 'POST', {
        websiteId, serviceLine: line, contractedHours: Number(hours), effectiveFrom: toIsoDate(from),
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
      title="New hourly contract"
      description="Any current contract on the same website and line ends when this one starts."
      footer={<Button onClick={save} disabled={busy || websiteId === null || !(Number(hours) > 0)}>Save contract</Button>}
    >
      <div className="space-y-3">
        <FormField label="Client and website" required>
          <ClientWebsiteSelector
            value={pair}
            onChange={(next) => setPair(next.all ? ALL_CLIENTS : `${next.pair.clientId}:${next.pair.websiteId}`)}
          />
        </FormField>
        <div className="grid grid-cols-3 gap-3">
          <FormField label="Line" required>
            {({ id }) => (
              <Dropdown id={id} value={line} onChange={(v) => setLine(v as 'SEM' | 'SEO')}
                options={[{ value: 'SEM', label: 'SEM' }, { value: 'SEO', label: 'SEO' }]} />
            )}
          </FormField>
          <FormField label="Hours / month" required>
            {({ id }) => <Input id={id} type="number" min={0} step="0.5" value={hours} onChange={(e) => setHours(e.target.value)} />}
          </FormField>
          <FormField label="Starts" required>
            {({ id }) => <DatePicker id={id} value={from} onChange={(d) => d && setFrom(d)} />}
          </FormField>
        </div>
        {error && <p className="text-sm text-text-error">{error}</p>}
      </div>
    </Modal>
  );
}

function EndContractModal({ contract, onClose, onSaved }: { contract: HourlyContract; onClose: () => void; onSaved: (refresh: ForecastRefreshSummary) => Promise<void> }) {
  const [to, setTo] = useState<Date>(() => new Date());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const saved = await sendJson<{ forecastRefresh: ForecastRefreshSummary }>(
        `/admin/forecasting/hourly-contracts/${contract.id}/end`, 'POST', { effectiveTo: toIsoDate(to) },
      );
      await onSaved(saved.forecastRefresh);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      busy={busy}
      title="End hourly contract"
      description={`${contract.clientName} · ${contract.websiteName} · ${contract.serviceLine}`}
      footer={<Button onClick={save} disabled={busy}>End contract</Button>}
    >
      <FormField label="First day it no longer applies" required>
        {({ id }) => <DatePicker id={id} value={to} onChange={(d) => d && setTo(d)} />}
      </FormField>
      {error && <p className="mt-2 text-sm text-text-error">{error}</p>}
    </Modal>
  );
}
