// apps/client/src/modules/time/profiles/RateHistory.tsx
import { useEffect, useState, type FormEvent } from 'react';
import type { TimeProfileRate } from '@argos/types';
import { AlertCircle, Plus, Trash2 } from 'lucide-react';
import { getJson, sendJson } from '../apiClient';
import {
  dangerButtonClass, inputClass, labelClass, primaryButtonClass,
} from '../shared/timeStyles';

/**
 * A profile's rate history: newest first, an add form, and a delete button
 * per row. There is no edit control — rates are supersede-only (a correction
 * is a new row with a later `effectiveFrom`), and the pre-entry deletion here
 * is the one narrow exception, guarded server-side by `canDeleteRate`.
 */
export default function RateHistory({
  profileId, onChanged,
}: {
  profileId: number;
  onChanged?: () => void;
}) {
  const [rates, setRates] = useState<TimeProfileRate[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [roleName, setRoleName] = useState('');
  const [expectedWeeklyHours, setExpectedWeeklyHours] = useState('40');
  const [costRate, setCostRate] = useState('');
  const [billableRate, setBillableRate] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  function load() {
    setLoading(true);
    setLoadError(null);
    getJson<TimeProfileRate[]>(`/admin/profiles/${profileId}/rates`)
      .then((data) => setRates(data))
      .catch((err) => setLoadError(err instanceof Error ? err.message : 'Failed to load rates'))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    load();
    // profileId only: `load` is recreated every render but only depends on it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileId]);

  async function remove(rate: TimeProfileRate) {
    setRowErrors((current) => {
      const { [rate.id]: _removed, ...rest } = current;
      return rest;
    });
    setDeletingId(rate.id);
    try {
      await sendJson(`/admin/profiles/${profileId}/rates/${rate.id}`, 'DELETE');
      load();
      onChanged?.();
    } catch (err) {
      // The 409 here carries the actionable half of the response — "N time
      // entries already fall on or after this date. Add a later rate
      // instead." — so it is shown verbatim, not flattened to "delete failed".
      setRowErrors((current) => ({
        ...current,
        [rate.id]: err instanceof Error ? err.message : 'Delete failed',
      }));
    } finally {
      // Cleared on both outcomes: a failed delete must not leave the row
      // permanently disabled.
      setDeletingId(null);
    }
  }

  async function addRate(e: FormEvent) {
    e.preventDefault();
    setAddError(null);

    if (effectiveFrom.trim() === '') {
      setAddError('Effective date is required');
      return;
    }
    if (roleName.trim() === '') {
      setAddError('Role is required');
      return;
    }
    const hours = Number(expectedWeeklyHours);
    const cost = Number(costRate);
    const billable = Number(billableRate);
    if (!Number.isFinite(hours) || !Number.isFinite(cost) || !Number.isFinite(billable)) {
      setAddError('Expected weekly hours, cost rate and billable rate must all be numbers');
      return;
    }

    setAdding(true);
    try {
      await sendJson<TimeProfileRate>(`/admin/profiles/${profileId}/rates`, 'POST', {
        effectiveFrom,
        roleName: roleName.trim(),
        expectedWeeklyHours: hours,
        costRate: cost,
        billableRate: billable,
      });
      setEffectiveFrom('');
      setRoleName('');
      setCostRate('');
      setBillableRate('');
      load();
      onChanged?.();
    } catch (err) {
      // A 409 here means a rate already starts on that date — the message
      // says to pick a different effective date. Shown as-is.
      setAddError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-800/50">
      <h3 className="mb-3 text-sm font-semibold text-gray-700 dark:text-gray-200">Rate history</h3>

      {loading && <p className="text-sm text-gray-500 dark:text-gray-400">Loading rates…</p>}

      {loadError && (
        <div className="mb-3 flex items-start gap-2 rounded border border-red-300 bg-red-50 p-2 text-sm
                        dark:border-red-800 dark:bg-red-950">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
          <span className="text-red-700 dark:text-red-300">{loadError}</span>
        </div>
      )}

      {!loading && !loadError && (
        rates.length === 0 ? (
          <p className="mb-3 text-sm text-gray-500 dark:text-gray-400">No rates yet.</p>
        ) : (
          <div className="mb-3 overflow-x-auto rounded border border-gray-200 dark:border-gray-700">
            <table className="min-w-full text-sm">
              <thead className="bg-gray-100 dark:bg-gray-800">
                <tr>
                  <th className="px-3 py-1.5 text-left font-medium text-gray-700 dark:text-gray-200">
                    Effective from
                  </th>
                  <th className="px-3 py-1.5 text-left font-medium text-gray-700 dark:text-gray-200">Role</th>
                  <th className="px-3 py-1.5 text-left font-medium text-gray-700 dark:text-gray-200">
                    Expected hrs/wk
                  </th>
                  <th className="px-3 py-1.5 text-left font-medium text-gray-700 dark:text-gray-200">
                    Cost rate
                  </th>
                  <th className="px-3 py-1.5 text-left font-medium text-gray-700 dark:text-gray-200">
                    Billable rate
                  </th>
                  <th className="px-3 py-1.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 bg-white dark:divide-gray-700 dark:bg-gray-900">
                {rates.map((rate) => (
                  <tr key={rate.id}>
                    <td className="px-3 py-1.5 text-gray-900 dark:text-gray-100">{rate.effectiveFrom}</td>
                    <td className="px-3 py-1.5 text-gray-700 dark:text-gray-300">{rate.roleName}</td>
                    <td className="px-3 py-1.5 text-gray-700 dark:text-gray-300">{rate.expectedWeeklyHours}</td>
                    <td className="px-3 py-1.5 text-gray-700 dark:text-gray-300">
                      ${rate.costRate.toFixed(2)}
                    </td>
                    <td className="px-3 py-1.5 text-gray-700 dark:text-gray-300">
                      ${rate.billableRate.toFixed(2)}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      <button
                        type="button"
                        disabled={deletingId === rate.id}
                        onClick={() => { void remove(rate); }}
                        className={dangerButtonClass}
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete
                      </button>
                      {rowErrors[rate.id] && (
                        <div className="mt-1 max-w-xs text-xs text-red-700 dark:text-red-300">
                          {rowErrors[rate.id]}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      <form
        onSubmit={(e) => { void addRate(e); }}
        className="space-y-2 rounded border border-dashed border-gray-300 p-3 dark:border-gray-600"
      >
        <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
          Add a rate
        </p>
        {/* One field per row below sm: two columns of ~155px cannot hold labels
            like "Cost rate (what they cost us, per hour)" without wrapping to
            three or four lines each. */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className={labelClass}>Effective from</label>
            <input
              type="date"
              className={inputClass}
              value={effectiveFrom}
              onChange={(e) => setEffectiveFrom(e.target.value)}
            />
            <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">
              Rates apply from this date forward. Entries before it have no cost.
            </p>
          </div>
          <div>
            <label className={labelClass}>Role</label>
            <input className={inputClass} value={roleName} onChange={(e) => setRoleName(e.target.value)} />
          </div>
          <div>
            <label className={labelClass}>Expected hrs/wk</label>
            <input
              type="number"
              min="0"
              max="168"
              className={inputClass}
              value={expectedWeeklyHours}
              onChange={(e) => setExpectedWeeklyHours(e.target.value)}
            />
          </div>
          <div>
            <label className={labelClass}>Cost rate (what they cost us, per hour)</label>
            <input
              type="number"
              min="0"
              step="0.01"
              className={inputClass}
              value={costRate}
              onChange={(e) => setCostRate(e.target.value)}
            />
          </div>
          <div>
            <label className={labelClass}>Billable rate (what we bill, per hour)</label>
            <input
              type="number"
              min="0"
              step="0.01"
              className={inputClass}
              value={billableRate}
              onChange={(e) => setBillableRate(e.target.value)}
            />
          </div>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={adding}
            className={primaryButtonClass}
          >
            <Plus className="h-3.5 w-3.5" /> Add rate
          </button>
          {addError && <span className="text-xs text-red-700 dark:text-red-300">{addError}</span>}
        </div>
      </form>
    </div>
  );
}
