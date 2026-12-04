// apps/client/src/modules/clients/shared/RoleHoldersEditor.tsx
import { useState } from 'react';
import { X } from 'lucide-react';
import type { EditableRoleHolder } from '@argos/types';
import { Button, Combobox, DatePicker, FormField, IconButton, Input, Modal, Toggle } from '@/components/ui';

/** Local calendar date as 'YYYY-MM-DD' (not toISOString, which would shift it by the UTC offset). */
function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** 'YYYY-MM-DD' as a local Date, the inverse of toIsoDate. */
function fromIsoDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y!, (m ?? 1) - 1, d ?? 1);
}

/**
 * Edit every holder of one role on a website (multi-holder plan): add or remove people, keep the
 * default near-even split or type percentages. Used by Team Directory and the Client Management
 * Account Team step, so both behave the same. The server owns the rules; this only checks enough to
 * explain a disabled Save.
 */
export default function RoleHoldersEditor({ title, holders, users, initialEffectiveFrom, onClose, onSave }: {
  title: string;
  holders: EditableRoleHolder[];
  users: Array<{ slackId: string; name: string }>;
  /** 'YYYY-MM-DD' to start the date field on; today when absent. */
  initialEffectiveFrom?: string;
  onClose: () => void;
  /** effectiveFrom is 'YYYY-MM-DD': the day the change takes effect, never in the future. */
  onSave: (holders: EditableRoleHolder[], effectiveFrom: string) => Promise<void>;
}) {
  // History attributes hours by this date, so a change made late can be dated when it really happened.
  const [effectiveDate, setEffectiveDate] = useState<Date>(() =>
    (initialEffectiveFrom ? fromIsoDate(initialEffectiveFrom) : new Date()));
  const [rows, setRows] = useState(() => holders.map((h) => ({ slackId: h.slackId, name: h.name, pct: h.splitPct === undefined ? '' : String(h.splitPct) })));
  // A role that is not already split, or has no percentages yet, starts on the default split.
  const [even, setEven] = useState(holders.length <= 1 || holders.some((h) => h.splitPct === undefined));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const available = users.filter((u) => !rows.some((r) => r.slackId === u.slackId));
  const pcts = rows.map((r) => Number(r.pct));
  const total = pcts.reduce((a, b) => a + b, 0);
  const top = Math.max(...pcts);
  const explicitProblem = rows.length === 0 ? null
    : pcts.some((p) => !Number.isInteger(p) || p < 1 || p > 100) ? 'Percentages must be whole numbers from 1 to 100.'
      : total !== 100 ? `Percentages add up to ${total}, not 100.`
        : pcts.filter((p) => p === top).length > 1 ? 'One person must have the highest percentage: they are the primary that alerts tag.'
          : null;

  // One person is always 100%; percentages only mean something with two or more.
  const useEven = even || rows.length <= 1;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSave(rows.map((r) => (useEven
        ? { slackId: r.slackId, name: r.name }
        : { slackId: r.slackId, name: r.name, splitPct: Number(r.pct) })), toIsoDate(effectiveDate));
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
      title={title}
      description="The person with the highest percentage is the primary: alerts tag them."
      footer={<Button onClick={save} disabled={busy || (!useEven && explicitProblem !== null)}>Save</Button>}
    >
      <div className="space-y-3">
        {rows.length === 0 && <p className="text-sm text-text-subtitle">Nobody holds this role. Saving clears it.</p>}
        {rows.map((r, i) => (
          <div key={r.slackId} className="flex items-center gap-2">
            <span className="flex-1 text-sm text-text-primary">{r.name}</span>
            {!useEven && (
              <Input
                aria-label={`${r.name} percentage`}
                type="number"
                min={1}
                max={100}
                step={1}
                className="w-20 text-right"
                value={r.pct}
                onChange={(e) => setRows((prev) => prev.map((x, j) => (j === i ? { ...x, pct: e.target.value } : x)))}
              />
            )}
            <IconButton
              icon={<X className="h-4 w-4" />}
              label={`Remove ${r.name}`}
              onClick={() => setRows((prev) => prev.filter((_, j) => j !== i))}
            />
          </div>
        ))}
        <Combobox
          aria-label="Add a person"
          placeholder="Add a person"
          value=""
          options={available.map((u) => ({ value: u.slackId, label: u.name }))}
          onChange={(slackId) => {
            const user = users.find((u) => u.slackId === slackId);
            if (user) setRows((prev) => [...prev, { slackId: user.slackId, name: user.name, pct: '' }]);
          }}
        />
        {rows.length > 1 && (
          <Toggle
            enabled={even}
            onChange={setEven}
            label="Split evenly"
            description="As even as possible, with the extra points to whoever has held the role longest (51/49, 34/33/33)."
          />
        )}
        <FormField label="Takes effect" hint="Hours from this day on count toward the new holders. Can be in the past, not the future.">
          {({ id }) => (
            <DatePicker id={id} value={effectiveDate} onChange={(d) => d && setEffectiveDate(d)} maxDate={new Date()} />
          )}
        </FormField>
        {!useEven && explicitProblem && <p className="text-sm text-text-warning-strong">{explicitProblem}</p>}
        {error && <p className="text-sm text-text-error">{error}</p>}
      </div>
    </Modal>
  );
}
