// apps/client/src/modules/time/benefits/BenefitsMemberContext.tsx
import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Check, Pencil, X } from 'lucide-react';
import {
  BENEFIT_PAYMENT_RAILS,
  BENEFIT_PAYMENT_RAIL_LABELS,
  COUNTRIES_REQUIRING_REGION,
  COUNTRY_SUBDIVISIONS,
  ISO_COUNTRIES,
} from '@argos/types';
import type {
  BenefitCoachOption,
  BenefitMemberContext,
  BenefitMemberContextRow,
  BenefitPaymentRail,
} from '@argos/types';
import { getJson, sendJson, BenefitsValidationError } from './benefitsApiClient';
import {
  cardClass, inputClass, labelClass, primaryButtonClass, secondaryButtonClass, selectClass,
} from '../shared/timeStyles';

/**
 * Benefits master data (MD-02, MD-04, MD-05, MD-08).
 *
 * NOTHING HERE IS FREE TEXT. Every control is a select over a controlled
 * vocabulary, or a native date input. The same lists come from `@argos/types`
 * that the server validates against, so the two cannot drift — and the server
 * checks anyway, because PM-03 requires it and an API caller never sees a
 * dropdown.
 *
 * The stakes are concrete for the jurisdiction: PC-09 matches accrual floors
 * on country and region EXACTLY, so 'USA' where the floor table says 'US'
 * would silently fail to match and quietly deny someone a statutory minimum
 * rate.
 */

const cell = 'px-3 py-2 text-sm text-gray-700 dark:text-gray-300';
const headCell = 'px-3 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400';

const NOT_SET = '';

/** Countries sorted by name, since nobody scans a list by ISO code. */
const COUNTRY_OPTIONS = Object.entries(ISO_COUNTRIES).sort((a, b) => a[1].localeCompare(b[1]));

const FIELD_LABELS: Record<string, string> = {
  originalStartDate: 'Start date',
  workCountry: 'Country',
  workRegion: 'State / province',
  paymentRail: 'Payment rail',
  coachProfileId: 'Coach',
};

function subdivisionsFor(country: string | null): [string, string][] {
  if (country === null) return [];
  const map = COUNTRY_SUBDIVISIONS[country];
  return map === undefined ? [] : Object.entries(map).sort((a, b) => a[1].localeCompare(b[1]));
}

function requiresRegion(country: string | null): boolean {
  return country !== null && (COUNTRIES_REQUIRING_REGION as readonly string[]).includes(country);
}

/** What is still absent before this person can accrue (EQ-02). */
function MissingBadge({ missing }: { missing: string[] }) {
  if (missing.length === 0) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-green-700 dark:text-green-400">
        <Check className="h-3.5 w-3.5" aria-hidden="true" />
        Complete
      </span>
    );
  }

  return (
    <span className="inline-flex items-start gap-1 text-xs text-amber-700 dark:text-amber-400">
      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{missing.map((field) => FIELD_LABELS[field] ?? field).join(', ')}</span>
    </span>
  );
}

function EditRow({
  row,
  coaches,
  onCancel,
  onSaved,
}: {
  row: BenefitMemberContextRow;
  coaches: BenefitCoachOption[];
  onCancel: () => void;
  onSaved: (updated: BenefitMemberContextRow) => void;
}) {
  const [draft, setDraft] = useState<BenefitMemberContext>({
    originalStartDate: row.originalStartDate,
    workCountry: row.workCountry,
    workRegion: row.workRegion,
    paymentRail: row.paymentRail,
    coachProfileId: row.coachProfileId,
  });
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);

  const subdivisions = subdivisionsFor(draft.workCountry);
  const regionDisabled = subdivisions.length === 0;

  async function save() {
    setSaving(true);
    setErrors({});
    setFailure(null);

    try {
      const updated = await sendJson<BenefitMemberContextRow>(
        `/admin/member-context/${row.profileId}`,
        'PATCH',
        draft,
      );
      onSaved(updated);
    } catch (error) {
      if (error instanceof BenefitsValidationError) {
        // The server is the authority even though every control here is
        // constrained — this is what a direct API call would have hit.
        setErrors(Object.fromEntries(error.errors.map((e) => [e.field, e.message])));
      } else {
        setFailure(error instanceof Error ? error.message : 'Failed to save');
      }
    } finally {
      setSaving(false);
    }
  }

  const fieldError = (field: string) =>
    errors[field] === undefined ? null : (
      <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors[field]}</p>
    );

  return (
    <tr className="bg-blue-50/40 dark:bg-blue-950/20">
      <td className={cell}>
        <span className="font-medium text-gray-900 dark:text-gray-100">{row.displayName}</span>
      </td>

      <td className={cell}>
        <label className={labelClass} htmlFor={`start-${row.profileId}`}>
          Start date
        </label>
        <input
          id={`start-${row.profileId}`}
          type="date"
          className={inputClass}
          value={draft.originalStartDate ?? ''}
          onChange={(e) =>
            setDraft({ ...draft, originalStartDate: e.target.value === '' ? null : e.target.value })
          }
        />
        {fieldError('originalStartDate')}
      </td>

      <td className={cell}>
        <label className={labelClass} htmlFor={`country-${row.profileId}`}>
          Country
        </label>
        <select
          id={`country-${row.profileId}`}
          className={`${selectClass} w-full`}
          value={draft.workCountry ?? NOT_SET}
          onChange={(e) => {
            const workCountry = e.target.value === NOT_SET ? null : e.target.value;
            // Clearing the region with the country is deliberate: a region
            // only means anything within its own country, and keeping a stale
            // one would be rejected by the server anyway.
            setDraft({ ...draft, workCountry, workRegion: null });
          }}
        >
          <option value={NOT_SET}>— not set —</option>
          {COUNTRY_OPTIONS.map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>
        {fieldError('workCountry')}
      </td>

      <td className={cell}>
        <label className={labelClass} htmlFor={`region-${row.profileId}`}>
          State / province{requiresRegion(draft.workCountry) ? ' *' : ''}
        </label>
        <select
          id={`region-${row.profileId}`}
          className={`${selectClass} w-full`}
          value={draft.workRegion ?? NOT_SET}
          disabled={regionDisabled}
          onChange={(e) =>
            setDraft({ ...draft, workRegion: e.target.value === NOT_SET ? null : e.target.value })
          }
        >
          <option value={NOT_SET}>
            {/* A country with no subdivision list takes a null region, which is
                exactly what a country-wide row in the floor table means. */}
            {regionDisabled ? '— not applicable —' : '— not set —'}
          </option>
          {subdivisions.map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>
        {fieldError('workRegion')}
      </td>

      <td className={cell}>
        <label className={labelClass} htmlFor={`rail-${row.profileId}`}>
          Payment rail
        </label>
        <select
          id={`rail-${row.profileId}`}
          className={`${selectClass} w-full`}
          value={draft.paymentRail ?? NOT_SET}
          onChange={(e) =>
            setDraft({
              ...draft,
              paymentRail: e.target.value === NOT_SET ? null : (e.target.value as BenefitPaymentRail),
            })
          }
        >
          <option value={NOT_SET}>— not set —</option>
          {BENEFIT_PAYMENT_RAILS.map((rail) => (
            <option key={rail} value={rail}>
              {BENEFIT_PAYMENT_RAIL_LABELS[rail]}
            </option>
          ))}
        </select>
        {fieldError('paymentRail')}
      </td>

      <td className={cell}>
        <label className={labelClass} htmlFor={`coach-${row.profileId}`}>
          Coach
        </label>
        <select
          id={`coach-${row.profileId}`}
          className={`${selectClass} w-full`}
          value={draft.coachProfileId === null ? NOT_SET : String(draft.coachProfileId)}
          onChange={(e) =>
            setDraft({
              ...draft,
              coachProfileId: e.target.value === NOT_SET ? null : Number(e.target.value),
            })
          }
        >
          <option value={NOT_SET}>— not set —</option>
          {/* Active profiles only, and never the person themselves — the
              database enforces the second with chk_tp_coach_not_self. */}
          {coaches
            .filter((coach) => coach.profileId !== row.profileId)
            .map((coach) => (
              <option key={coach.profileId} value={coach.profileId}>
                {coach.displayName}
              </option>
            ))}
        </select>
        {fieldError('coachProfileId')}
      </td>

      <td className={`${cell} align-bottom`}>
        <div className="flex flex-col gap-1">
          {failure !== null && (
            <p className="text-xs text-red-600 dark:text-red-400">{failure}</p>
          )}
          <div className="flex gap-1">
            <button type="button" className={primaryButtonClass} onClick={save} disabled={saving}>
              <Check className="h-4 w-4" aria-hidden="true" />
              {saving ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={onCancel}
              disabled={saving}
            >
              <X className="h-4 w-4" aria-hidden="true" />
              Cancel
            </button>
          </div>
        </div>
      </td>
    </tr>
  );
}

export default function BenefitsMemberContext() {
  const [rows, setRows] = useState<BenefitMemberContextRow[]>([]);
  const [coaches, setCoaches] = useState<BenefitCoachOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const [contexts, coachOptions] = await Promise.all([
          getJson<BenefitMemberContextRow[]>('/admin/member-context'),
          getJson<BenefitCoachOption[]>('/admin/coach-options'),
        ]);
        if (cancelled) return;
        setRows(contexts);
        setCoaches(coachOptions);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Failed to load');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const incomplete = useMemo(() => rows.filter((r) => r.isActive && r.missing.length > 0).length, [rows]);

  if (loading) {
    return <p className="p-4 text-sm text-gray-600 dark:text-gray-400">Loading team members…</p>;
  }

  if (error !== null) {
    return (
      <div className="p-4">
        <p className="inline-flex items-center gap-2 text-sm text-red-600 dark:text-red-400">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          {error}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3 p-4">
      <div>
        <h1 className="text-lg font-medium text-gray-900 dark:text-gray-100">Benefits — Team Data</h1>
        <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
          Employment start date, work jurisdiction, payment rail and coach of record. Accrual does
          not run for anyone whose start date is missing, so nothing is inferred here — an
          incomplete record simply waits.
        </p>
        {incomplete > 0 && (
          <p className="mt-2 inline-flex items-center gap-1 text-sm text-amber-700 dark:text-amber-400">
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
            {incomplete} active {incomplete === 1 ? 'person is' : 'people are'} not yet complete.
          </p>
        )}
      </div>

      <div className={`${cardClass} overflow-x-auto`}>
        <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
          <thead className="bg-gray-50 dark:bg-gray-800">
            <tr>
              <th className={headCell}>Team member</th>
              <th className={headCell}>Start date</th>
              <th className={headCell}>Country</th>
              <th className={headCell}>State / province</th>
              <th className={headCell}>Payment rail</th>
              <th className={headCell}>Coach</th>
              <th className={headCell}>Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
            {rows.map((row) =>
              editing === row.profileId ? (
                <EditRow
                  key={row.profileId}
                  row={row}
                  coaches={coaches}
                  onCancel={() => setEditing(null)}
                  onSaved={(updated) => {
                    setRows((current) =>
                      current.map((r) => (r.profileId === updated.profileId ? updated : r)),
                    );
                    setEditing(null);
                  }}
                />
              ) : (
                <tr key={row.profileId} className={row.isActive ? '' : 'opacity-60'}>
                  <td className={cell}>
                    <span className="font-medium text-gray-900 dark:text-gray-100">
                      {row.displayName}
                    </span>
                    {!row.isActive && (
                      <span className="ml-2 text-xs text-gray-500 dark:text-gray-400">inactive</span>
                    )}
                  </td>
                  <td className={cell}>{row.originalStartDate ?? '—'}</td>
                  <td className={cell}>
                    {row.workCountry === null ? '—' : (ISO_COUNTRIES[row.workCountry] ?? row.workCountry)}
                  </td>
                  <td className={cell}>
                    {row.workRegion === null
                      ? '—'
                      : (COUNTRY_SUBDIVISIONS[row.workCountry ?? '']?.[row.workRegion] ?? row.workRegion)}
                  </td>
                  <td className={cell}>
                    {row.paymentRail === null ? '—' : BENEFIT_PAYMENT_RAIL_LABELS[row.paymentRail]}
                  </td>
                  <td className={cell}>{row.coachDisplayName ?? '—'}</td>
                  <td className={cell}>
                    <div className="flex items-center justify-between gap-2">
                      <MissingBadge missing={row.missing} />
                      <button
                        type="button"
                        className={secondaryButtonClass}
                        onClick={() => setEditing(row.profileId)}
                        aria-label={`Edit ${row.displayName}`}
                      >
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
