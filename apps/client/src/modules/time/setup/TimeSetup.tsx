// apps/client/src/modules/time/setup/TimeSetup.tsx
import { useEffect, useState } from 'react';
import type { EntityConfigEntry, TimeCategory, TimeSetupPayload } from '@argos/types';
import { Clock, AlertCircle, Info } from 'lucide-react';
import { getJson, sendJson } from '../apiClient';
import CategoryRow from './CategoryRow';
import AddCategoryForm from './AddCategoryForm';

const ENTITY_LABEL: Record<string, string> = {
  external: 'Client',
  internal: 'StatBid',
  lab: 'Lab',
};

export default function TimeSetup() {
  const [categories, setCategories] = useState<TimeCategory[]>([]);
  const [entities, setEntities] = useState<EntityConfigEntry[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [entityErrors, setEntityErrors] = useState<Record<number, string>>({});
  const [savingEntityIds, setSavingEntityIds] = useState<Set<number>>(new Set());

  useEffect(() => {
    let cancelled = false;
    getJson<TimeSetupPayload>('/setup')
      .then((payload) => {
        if (cancelled) return;
        setCategories(payload.categories);
        setEntities(payload.entities);
        setCanManage(payload.canManage);
      })
      .catch((err) => { if (!cancelled) setError(err.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  async function toggleBillable(entry: EntityConfigEntry) {
    // Guards against a double-click firing two writes (and two audit events)
    // for the same row. Mirrors RateHistory.tsx's delete guard: set before
    // the request, cleared in `finally` so a failure never leaves the row
    // permanently disabled.
    if (savingEntityIds.has(entry.clientRecordId)) return;

    const next = !entry.defaultBillable;
    setEntityErrors((current) => {
      const { [entry.clientRecordId]: _removed, ...rest } = current;
      return rest;
    });
    setSavingEntityIds((current) => new Set(current).add(entry.clientRecordId));
    try {
      await sendJson(`/admin/entity-config/${entry.clientRecordId}`, 'PUT', { defaultBillable: next });
      setEntities((current) => current.map((e) =>
        e.clientRecordId === entry.clientRecordId
          ? { ...e, defaultBillable: next, configured: true }
          : e));
    } catch (err) {
      // Leave the entity's previous value in place — the checkbox reflects
      // entities state, which was never touched on failure.
      setEntityErrors((current) => ({
        ...current,
        [entry.clientRecordId]: err instanceof Error ? err.message : 'Save failed',
      }));
    } finally {
      setSavingEntityIds((current) => {
        const next2 = new Set(current);
        next2.delete(entry.clientRecordId);
        return next2;
      });
    }
  }

  if (loading) {
    return <div className="p-6 text-gray-600 dark:text-gray-300">Loading…</div>;
  }

  if (error) {
    return (
      <div className="p-6">
        <div className="flex items-start gap-3 rounded-lg border border-red-300 bg-red-50 p-4
                        dark:border-red-800 dark:bg-red-950">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
          <div>
            <p className="font-medium text-red-800 dark:text-red-200">Could not load setup</p>
            <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
          </div>
        </div>
      </div>
    );
  }

  const nonbillable = entities.filter((e) => !e.defaultBillable);
  const unconfigured = entities.filter((e) => !e.configured);

  return (
    <div className="p-4 space-y-8">
      <header className="flex items-center gap-3">
        <Clock className="h-6 w-6 text-[#346ED9] dark:text-[#4A88FB]" />
        <div>
          <h1 className="text-xl font-semibold text-gray-900 dark:text-gray-50">
            Time Tracking Setup
          </h1>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Reference data the entry and reporting screens depend on.
          </p>
        </div>
      </header>

      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide
                         text-gray-500 dark:text-gray-400">
            Categories ({categories.length})
          </h2>
          {canManage && (
            <AddCategoryForm
              existingCodes={categories.map((c) => c.code)}
              nextDisplayOrder={
                categories.reduce((max, c) => Math.max(max, c.displayOrder), 0) + 10
              }
              onCreated={(created) => setCategories((cur) =>
                [...cur, created].sort((a, b) => a.displayOrder - b.displayOrder
                  || a.displayName.localeCompare(b.displayName)))}
            />
          )}
        </div>
        <p className="mb-3 text-sm text-gray-600 dark:text-gray-400">
          Removing a category does not affect historical time entries — it only
          clears &quot;Selectable&quot; below so it can no longer be chosen for new time.
        </p>
        <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
          <table className="min-w-max text-sm">
            <thead className="bg-gray-50 dark:bg-gray-800">
              <tr>
                <th className="px-3 py-2 text-left font-medium text-gray-700 dark:text-gray-200">Code</th>
                <th className="px-3 py-2 text-left font-medium text-gray-700 dark:text-gray-200">Category</th>
                <th className="px-3 py-2 text-left font-medium text-gray-700 dark:text-gray-200">Type</th>
                <th className="px-3 py-2 text-left font-medium text-gray-700 dark:text-gray-200">Area</th>
                <th className="px-3 py-2 text-left font-medium text-gray-700 dark:text-gray-200">Selectable</th>
                {canManage && (
                  <th className="px-3 py-2 text-left font-medium text-gray-700 dark:text-gray-200">Actions</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-700 bg-white dark:bg-gray-900">
              {categories.map((c) => (
                <CategoryRow
                  key={c.id}
                  category={c}
                  canManage={canManage}
                  onSaved={(updated) => setCategories((cur) => cur.map((x) => (x.id === updated.id ? updated : x)))}
                />
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide
                       text-gray-500 dark:text-gray-400">
          Entities ({entities.length})
        </h2>
        <p className="mb-3 text-sm text-gray-600 dark:text-gray-400">
          {nonbillable.length} nonbillable
          {nonbillable.length > 0 && `: ${nonbillable.map((e) => e.clientName ?? '—').join(', ')}`}
          {unconfigured.length > 0 && ` · ${unconfigured.length} not yet configured`}
        </p>
        <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
          <table className="min-w-max text-sm">
            <thead className="bg-gray-50 dark:bg-gray-800">
              <tr>
                <th className="px-4 py-2 text-left font-medium text-gray-700 dark:text-gray-200">Entity</th>
                <th className="px-4 py-2 text-left font-medium text-gray-700 dark:text-gray-200">Kind</th>
                <th className="px-4 py-2 text-left font-medium text-gray-700 dark:text-gray-200">Status</th>
                <th className="px-4 py-2 text-left font-medium text-gray-700 dark:text-gray-200">Default billable</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
              {entities.map((e) => (
                <tr key={e.clientRecordId} className="bg-white dark:bg-gray-900">
                  <td className="px-4 py-2 text-gray-900 dark:text-gray-100">
                    {e.clientName ?? '—'}
                    {e.autoCreated && (
                      <span
                        className="ml-1 inline-flex items-center rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800 dark:bg-amber-900 dark:text-amber-200"
                        title="This default was created automatically when someone logged time against this entity. Confirm it is right."
                      >
                        <Info className="mr-1 h-3 w-3" />
                        Set automatically
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2 text-gray-600 dark:text-gray-400">
                    {ENTITY_LABEL[e.entityType] ?? e.entityType}
                  </td>
                  <td className="px-4 py-2 text-gray-600 dark:text-gray-400">{e.clientStatus ?? '—'}</td>
                  <td className="px-4 py-2 text-gray-600 dark:text-gray-400">
                    {canManage ? (
                      <label className="inline-flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={e.defaultBillable}
                          disabled={savingEntityIds.has(e.clientRecordId)}
                          onChange={() => { void toggleBillable(e); }}
                          className="focus:outline-none focus:ring-2 focus:ring-[#346ED9] disabled:opacity-50
                                     dark:focus:ring-[#4A88FB]"
                        />
                        <span>{e.defaultBillable ? 'Billable' : 'Nonbillable'}</span>
                      </label>
                    ) : (
                      <span>{e.defaultBillable ? 'Billable' : 'Nonbillable'}</span>
                    )}
                    {!e.configured && (
                      <span className="ml-2 text-xs text-amber-700 dark:text-amber-400">(default)</span>
                    )}
                    {entityErrors[e.clientRecordId] && (
                      <div className="mt-1 text-xs text-red-700 dark:text-red-300">
                        {entityErrors[e.clientRecordId]}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
