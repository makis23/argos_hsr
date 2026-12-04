// apps/client/src/modules/time/forecasting/MonthForecastTab.tsx
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ForecastInputWarning, RoleForecastMonth, RoleForecastSnapshotRow, SnapshotMonthResult } from '@argos/types';
import {
  Badge, Button, ConfirmDialog, DataTable, Dropdown, FormField, Input, Modal, Section, Textarea,
} from '@/components/ui';
import { getJson, sendJson } from '../apiClient';
import { currentMonth, formatHours, formatMoney, formatMonth, monthOptions, ROLE_LABELS } from './forecastingFormat';

/** DataTable needs one unique field; a month's row is unique per website and role. */
type KeyedRow = RoleForecastSnapshotRow & { key: string };

/** Warnings name clients by id; the rows of the same month name them. */
function warningText(w: ForecastInputWarning, names: Map<number, string>): string {
  const who = names.get(w.clientRecordId) ?? `Client ${w.clientRecordId}`;
  return w.kind === 'no-website-split'
    ? `${who}: has a client-level forecast but several websites, so it was left out. Re-upload its forecast with Website IDs.`
    : `${who}: service "${w.detail}" maps to no service line, so that amount was left out.`;
}

export default function MonthForecastTab() {
  const [month, setMonth] = useState(currentMonth());
  const [data, setData] = useState<RoleForecastMonth | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [confirmRerun, setConfirmRerun] = useState(false);
  const [lastRun, setLastRun] = useState<SnapshotMonthResult | null>(null);
  const [editing, setEditing] = useState<RoleForecastSnapshotRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await getJson<RoleForecastMonth>(`/admin/forecasting/months/${month}`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => { setLastRun(null); void load(); }, [load]);

  const run = async (rerun: boolean) => {
    setRunning(true);
    setError(null);
    try {
      setLastRun(await sendJson<SnapshotMonthResult>(`/admin/forecasting/months/${month}/snapshot`, 'POST', { rerun }));
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
      setConfirmRerun(false);
    }
  };

  const clientNames = useMemo(() => new Map((data?.rows ?? []).map((r) => [r.clientRecordId, r.clientName])), [data]);
  const totalHours = useMemo(() => (data?.rows ?? []).reduce((t, r) => t + r.effectiveHours, 0), [data]);

  return (
    <div className="space-y-4">
      <Section
        title={formatMonth(month)}
        description={data?.snapshotted
          ? `Snapshotted ${data.snapshotAtUtc} UTC · ${data.rows.length} rows · ${formatHours(totalHours)} hours`
          : 'Not snapshotted yet. Running it calculates every client\'s hours from the newest forecast upload.'}
        actions={
          <div className="flex items-center gap-2">
            <Dropdown
              className="w-[140px]"
              aria-label="Month"
              value={month}
              onChange={setMonth}
              options={monthOptions().map((m) => ({ value: m, label: formatMonth(m) }))}
            />
            {data?.snapshotted
              ? <Button variant="secondary" onClick={() => setConfirmRerun(true)} disabled={running}>Re-run month</Button>
              : <Button onClick={() => run(false)} disabled={running || loading}>Snapshot month</Button>}
          </div>
        }
      >
        {error && <p className="mb-3 text-sm text-text-error">{error}</p>}
        {lastRun && (
          <div className="mb-3 space-y-1 text-sm text-text-subtitle">
            <p>{`Wrote ${lastRun.rowsWritten} rows${lastRun.rowsZeroed ? `, set ${lastRun.rowsZeroed} with no source to 0` : ''} using rate version ${lastRun.rateVersionId}.`}</p>
            {lastRun.warnings.map((w, i) => <p key={i} className="text-text-warning-strong">{warningText(w, clientNames)}</p>)}
          </div>
        )}
        <DataTable<KeyedRow>
          keyField="key"
          data={(data?.rows ?? []).map((r) => ({ ...r, key: `${r.websiteId}|${r.role}` }))}
          loading={loading}
          pageSize={50}
          itemLabel="rows"
          emptyMessage="No forecast for this month yet."
          columns={[
            { header: 'Client', accessor: 'clientName', sortable: true },
            { header: 'Website', accessor: 'websiteName', sortable: true },
            { header: 'Role', accessor: (r) => ROLE_LABELS[r.role], sortValue: (r) => r.role, sortable: true },
            { header: 'Basis', accessor: (r) => (r.basis === 'invoice' ? (r.invoiceBasis === null ? 'Invoice' : formatMoney(r.invoiceBasis)) : 'Hourly contract'), align: 'right' },
            { header: 'Calculated', accessor: (r) => formatHours(r.calculatedHours), sortValue: (r) => r.calculatedHours, sortable: true, align: 'right' },
            {
              header: 'Forecast hours',
              accessor: (r) => (
                <span className="inline-flex items-center gap-2">
                  {formatHours(r.effectiveHours)}
                  {r.overrideHours !== null && (
                    <Badge variant="info" size="sm" title={`${r.overrideReason ?? ''}${r.overrideByName ? ` (${r.overrideByName})` : ''}`}>Overridden</Badge>
                  )}
                </span>
              ),
              sortValue: (r) => r.effectiveHours,
              sortable: true,
              align: 'right',
            },
            { header: '', accessor: (r) => <Button variant="ghost" size="sm" onClick={() => setEditing(r)}>Override</Button>, align: 'right' },
          ]}
        />
      </Section>

      <ConfirmDialog
        open={confirmRerun}
        onCancel={() => setConfirmRerun(false)}
        onConfirm={() => run(true)}
        destructive={false}
        title={`Re-run ${formatMonth(month)}?`}
        description="Recalculates every row from the newest forecast upload and the rates in force. Overrides are kept."
        confirmLabel="Re-run month"
      />

      {editing && (
        <OverrideModal
          row={editing}
          month={month}
          onClose={() => setEditing(null)}
          onSaved={async () => { setEditing(null); await load(); }}
        />
      )}
    </div>
  );
}

function OverrideModal({ row, month, onClose, onSaved }: {
  row: RoleForecastSnapshotRow;
  month: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [hours, setHours] = useState(row.overrideHours === null ? '' : String(row.overrideHours));
  const [reason, setReason] = useState(row.overrideReason ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (clear: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await sendJson(`/admin/forecasting/months/${month}/overrides`, 'PUT', {
        websiteId: row.websiteId,
        role: row.role,
        hours: clear ? null : Number(hours),
        reason: clear ? null : reason,
      });
      await onSaved();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const canSave = hours.trim() !== '' && Number.isFinite(Number(hours)) && reason.trim() !== '';

  return (
    <Modal
      open
      onClose={onClose}
      busy={busy}
      closeOnOutsideClick={false}
      title={`Override ${ROLE_LABELS[row.role]} hours`}
      description={`${row.clientName} · ${row.websiteName} · calculated ${formatHours(row.calculatedHours)} hrs`}
      footer={
        <>
          {row.overrideHours !== null && <Button variant="secondary" onClick={() => save(true)} disabled={busy}>Clear override</Button>}
          <Button onClick={() => save(false)} disabled={busy || !canSave}>Save override</Button>
        </>
      }
    >
      <div className="space-y-3">
        <FormField label="Forecast hours" required>
          {({ id }) => <Input id={id} type="number" min={0} step="0.25" value={hours} onChange={(e) => setHours(e.target.value)} />}
        </FormField>
        <FormField label="Reason" required hint="Shown wherever this value appears as overridden.">
          {({ id }) => <Textarea id={id} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} />}
        </FormField>
        {error && <p className="text-sm text-text-error">{error}</p>}
      </div>
    </Modal>
  );
}
