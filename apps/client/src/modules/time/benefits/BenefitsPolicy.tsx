// apps/client/src/modules/time/benefits/BenefitsPolicy.tsx
import { useCallback, useEffect, useState } from 'react';
import { Lock, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type {
  BenefitCode,
  BenefitPolicyFloorRow,
  BenefitPolicyVersionDetail,
  BenefitPolicyVersionSummary,
  BenefitPolicyWriteRequest,
} from '@argos/types';
import { BenefitsValidationError, getJson, sendJson } from './benefitsApiClient';
import {
  cardClass,
  inputClass,
  labelClass,
  primaryButtonClass,
  secondaryButtonClass,
  dangerButtonClass,
} from '../shared/timeStyles';

/**
 * The Benefits Policy Admin screen (PC-01 through PC-11).
 *
 * Before this, changing an accrual rate meant hand-written SQL against the
 * production database — the position most of the MSCO findings were about.
 *
 * TWO THINGS ARE DELIBERATELY NOT EDITABLE HERE.
 *
 * An applied version, ever. PC-07: once finalized accrual references a
 * version it must not be silently overwritten, so it renders read-only and
 * offers Supersede. Version 1 is referenced by over three thousand ledger
 * transactions, so in practice every change is a new version.
 *
 * The tenure band structure. PC-02 does make band boundaries a policy value,
 * but a dynamic band editor needs gap-and-overlap validation across half-open
 * ranges and is the likeliest way to corrupt a policy. Bands are copied from
 * the version being superseded, shown as labels, and the server rejects any
 * submission whose band tuples differ. Changing them stays a seed script.
 */

const BENEFIT_LABELS: Record<BenefitCode, string> = {
  pto: 'PTO',
  vpto: 'VPTO',
  mhd: 'Mental Health Days',
  safe_sick: 'Safe & Sick',
};

/**
 * The nine numeric header values both shapes carry.
 *
 * Named as a type rather than reached for with a cast: `draft ?? detail` is a
 * union of the write request and the detail, and indexing a union needs the
 * common shape spelled out — a `keyof` cast compiles to `any` and loses the
 * very thing that makes the form-as-a-map safe.
 */
type PolicyHeaderKey =
  | 'eligibilityWorkedHours'
  | 'eligibilityTenureMonths'
  | 'trailingWindowWeeks'
  | 'hoursBandBoundary'
  | 'approachingMaxProportion'
  | 'holidayEligibilityMinAvg'
  | 'floatingEntitlementCount'
  | 'floatingHoursAtOrAboveBoundary'
  | 'floatingHoursBelowBoundary';

type PolicyHeaderValues = Pick<BenefitPolicyWriteRequest, PolicyHeaderKey>;

/** The header values, as label and key pairs, so the form is one map. */
const HEADER_FIELDS: ReadonlyArray<{
  key: PolicyHeaderKey;
  label: string;
  step: string;
  hint?: string;
}> = [
  { key: 'eligibilityWorkedHours', label: 'Eligibility — worked hours', step: '1' },
  { key: 'eligibilityTenureMonths', label: 'Eligibility — months', step: '1' },
  { key: 'trailingWindowWeeks', label: 'Trailing window (weeks)', step: '1' },
  { key: 'hoursBandBoundary', label: 'Hours band boundary', step: '0.01' },
  {
    key: 'approachingMaxProportion',
    label: 'Approaching-maximum notice',
    step: '0.001',
    hint: 'A proportion of the maximum, above 0 and at most 1.',
  },
  { key: 'holidayEligibilityMinAvg', label: 'Paid-holiday minimum average', step: '0.01' },
  { key: 'floatingEntitlementCount', label: 'Floating holidays a year', step: '1' },
  { key: 'floatingHoursAtOrAboveBoundary', label: 'Floating hours — at or above', step: '0.01' },
  { key: 'floatingHoursBelowBoundary', label: 'Floating hours — below', step: '0.01' },
];

/** The band as a person reads it. Built from the row, never from a constant. */
function bandLabel(
  hoursBand: string,
  from: number,
  to: number | null,
  boundary: number,
): string {
  const hours =
    hoursBand === 'at_or_above_boundary' ? `${boundary.toFixed(2)}+ hrs` : `under ${boundary.toFixed(2)} hrs`;
  const tenure = to === null ? `${from}+ months` : `${from}–${to} months`;
  return `${hours} · ${tenure}`;
}

/** A write request built from a loaded version, for cloning or editing. */
function toWriteRequest(
  detail: BenefitPolicyVersionDetail,
  sourceVersionId: number,
  effectiveFrom: string,
): BenefitPolicyWriteRequest {
  return {
    sourceVersionId,
    effectiveFrom,
    note: detail.note,
    eligibilityWorkedHours: detail.eligibilityWorkedHours,
    eligibilityTenureMonths: detail.eligibilityTenureMonths,
    trailingWindowWeeks: detail.trailingWindowWeeks,
    hoursBandBoundary: detail.hoursBandBoundary,
    approachingMaxProportion: detail.approachingMaxProportion,
    holidayEligibilityMinAvg: detail.holidayEligibilityMinAvg,
    floatingEntitlementCount: detail.floatingEntitlementCount,
    floatingHoursAtOrAboveBoundary: detail.floatingHoursAtOrAboveBoundary,
    floatingHoursBelowBoundary: detail.floatingHoursBelowBoundary,
    benefits: detail.benefits.map((b) => ({ ...b })),
    rates: detail.rates.map((r) => ({ ...r })),
    floors: detail.floors.map((f) => ({ ...f })),
  };
}

export default function BenefitsPolicy() {
  const [versions, setVersions] = useState<BenefitPolicyVersionSummary[] | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<BenefitPolicyVersionDetail | null>(null);
  const [draft, setDraft] = useState<BenefitPolicyWriteRequest | null>(null);
  /** Null when viewing; 'create' or 'edit' when the draft is live. */
  const [mode, setMode] = useState<'create' | 'edit' | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadVersions = useCallback(() => {
    setError(null);
    getJson<BenefitPolicyVersionSummary[]>('/admin/policy')
      .then((rows) => {
        setVersions(rows);
        setSelectedId((current) => current ?? rows[0]?.id ?? null);
      })
      .catch((e: unknown) =>
        setError(e instanceof Error ? e.message : 'Failed to load policy versions'),
      );
  }, []);

  useEffect(loadVersions, [loadVersions]);

  useEffect(() => {
    if (selectedId === null) return;
    setDetail(null);
    setDraft(null);
    setMode(null);
    setFieldErrors({});
    setBanner(null);

    getJson<BenefitPolicyVersionDetail>(`/admin/policy/${selectedId}`)
      .then(setDetail)
      .catch((e: unknown) =>
        setError(e instanceof Error ? e.message : 'Failed to load the policy version'),
      );
  }, [selectedId]);

  function startSupersede(): void {
    if (detail === null) return;
    // Keep every value, clear the date: a new version needs its own Monday,
    // and prefilling the old one invites saving a duplicate effective date
    // that uq_bpv_effective_from would reject.
    setDraft(toWriteRequest(detail, detail.id, ''));
    setMode('create');
    setFieldErrors({});
    setBanner(null);
  }

  function startEdit(): void {
    if (detail === null) return;
    setDraft(toWriteRequest(detail, detail.id, detail.effectiveFrom));
    setMode('edit');
    setFieldErrors({});
  }

  function cancel(): void {
    setDraft(null);
    setMode(null);
    setFieldErrors({});
  }

  async function save(): Promise<void> {
    if (draft === null || mode === null) return;

    setSaving(true);
    setFieldErrors({});
    setBanner(null);
    try {
      if (mode === 'create') {
        await sendJson<{ id: number }>('/admin/policy', 'POST', draft);
      } else {
        await sendJson<{ id: number }>(`/admin/policy/${draft.sourceVersionId}`, 'PUT', draft);
      }
      setDraft(null);
      setMode(null);
      setSelectedId(null);
      loadVersions();
    } catch (e: unknown) {
      if (e instanceof BenefitsValidationError) {
        const next: Record<string, string> = {};
        for (const item of e.errors) next[item.field] = item.message;
        setFieldErrors(next);
        setBanner(e.message);
      } else {
        // A 409 lands here: the version was applied between loading and
        // saving, so the only route forward is a new version.
        setBanner(e instanceof Error ? e.message : 'Failed to save the policy version');
      }
    } finally {
      setSaving(false);
    }
  }

  if (error !== null) {
    return <div className={`${cardClass} m-6 p-6 text-sm text-red-600 dark:text-red-400`}>{error}</div>;
  }

  if (versions === null) {
    return (
      <div className={`${cardClass} m-6 p-6 text-sm text-gray-500 dark:text-gray-400`}>
        Loading policy versions…
      </div>
    );
  }

  const readOnly = mode === null;
  const applied = detail?.isApplied ?? false;
  // A typed view of whichever object the form is showing. Bound once so the
  // header map indexes a known shape rather than a union.
  const headerValues: PolicyHeaderValues | null = draft ?? detail;
  const boundary = draft?.hoursBandBoundary ?? detail?.hoursBandBoundary ?? 0;

  return (
    <div className="space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Benefits Policy</h2>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Every accrual rate and threshold in the module. Changes take effect from a Monday and
            apply forward only — historical weeks keep the version that calculated them.
          </p>
        </div>
        <button type="button" className={secondaryButtonClass} onClick={loadVersions}>
          <RefreshCw className="h-3 w-3" aria-hidden="true" />
          Refresh
        </button>
      </div>

      {/* The version list. */}
      <div className="flex flex-wrap gap-2">
        {versions.map((version) => (
          <button
            key={version.id}
            type="button"
            onClick={() => setSelectedId(version.id)}
            className={`${cardClass} px-4 py-3 text-left ${
              version.id === selectedId ? 'border-[#346ED9] ring-1 ring-[#346ED9]' : ''
            }`}
          >
            <div className="flex items-center gap-2 text-sm font-medium text-gray-900 dark:text-gray-100">
              {version.effectiveFrom}
              <span className="text-gray-400">→</span>
              {version.effectiveTo ?? 'open'}
              {version.isApplied ? (
                <span className="inline-flex items-center gap-1 rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600 dark:bg-gray-800 dark:text-gray-300">
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  Applied
                </span>
              ) : (
                <span className="rounded bg-green-100 px-1.5 py-0.5 text-xs text-green-800 dark:bg-green-900/40 dark:text-green-300">
                  Editable
                </span>
              )}
            </div>
            <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {version.rateRowCount} rates · {version.benefitRowCount} benefits ·{' '}
              {version.floorRowCount} floors
              {version.isApplied && (
                <> · {version.ledgerRefs} transactions, {version.tierRefs} weekly tiers</>
              )}
            </div>
          </button>
        ))}
      </div>

      {detail === null ? (
        <div className={`${cardClass} p-6 text-sm text-gray-500 dark:text-gray-400`}>
          Select a version.
        </div>
      ) : (
        <>
          {banner !== null && (
            <div className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-300">
              {banner}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {readOnly && applied && (
              <>
                <p className="text-sm text-gray-600 dark:text-gray-400">
                  This version has been used to calculate balances, so it cannot be changed. A
                  substantive change is a new version.
                </p>
                <button type="button" className={primaryButtonClass} onClick={startSupersede}>
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  Supersede
                </button>
              </>
            )}
            {readOnly && !applied && (
              <>
                <button type="button" className={primaryButtonClass} onClick={startEdit}>
                  Edit this version
                </button>
                <button type="button" className={secondaryButtonClass} onClick={startSupersede}>
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  Supersede
                </button>
              </>
            )}
            {!readOnly && (
              <>
                <button
                  type="button"
                  className={primaryButtonClass}
                  disabled={saving}
                  onClick={() => void save()}
                >
                  {saving ? 'Saving…' : mode === 'create' ? 'Create version' : 'Save changes'}
                </button>
                <button type="button" className={secondaryButtonClass} disabled={saving} onClick={cancel}>
                  Cancel
                </button>
                <span className="text-xs text-gray-500 dark:text-gray-400">
                  {mode === 'create'
                    ? 'A new version, cloned from the one above.'
                    : 'Editing in place. Only possible while nothing has applied it.'}
                </span>
              </>
            )}
          </div>

          {/* Header values. */}
          <div className={`${cardClass} p-4`}>
            <h3 className="mb-3 text-sm font-medium text-gray-900 dark:text-gray-100">
              Thresholds and windows
            </h3>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {mode === 'create' && (
                <div>
                  <label className={labelClass} htmlFor="effectiveFrom">
                    Effective from — a Monday
                  </label>
                  <input
                    id="effectiveFrom"
                    type="date"
                    className={inputClass}
                    value={draft?.effectiveFrom ?? ''}
                    onChange={(e) =>
                      setDraft((d) => (d === null ? d : { ...d, effectiveFrom: e.target.value }))
                    }
                  />
                  {fieldErrors.effectiveFrom !== undefined && (
                    <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                      {fieldErrors.effectiveFrom}
                    </p>
                  )}
                </div>
              )}

              {HEADER_FIELDS.map((field) => (
                <div key={field.key}>
                  <label className={labelClass} htmlFor={field.key}>
                    {field.label}
                  </label>
                  <input
                    id={field.key}
                    type="number"
                    step={field.step}
                    className={inputClass}
                    disabled={readOnly}
                    value={headerValues === null ? '' : String(headerValues[field.key])}
                    onChange={(e) =>
                      setDraft((d) =>
                        d === null ? d : { ...d, [field.key]: Number(e.target.value) },
                      )
                    }
                  />
                  {field.hint !== undefined && readOnly && (
                    <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">{field.hint}</p>
                  )}
                  {fieldErrors[field.key] !== undefined && (
                    <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                      {fieldErrors[field.key]}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Per-benefit settings. */}
          <div className={cardClass}>
            <h3 className="border-b border-gray-200 px-4 py-3 text-sm font-medium text-gray-900 dark:border-gray-700 dark:text-gray-100">
              Per benefit
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-gray-50 dark:bg-gray-800/50">
                  <tr>
                    {['Benefit', 'No cap', 'Maximum hours', 'Negative allowance', 'Exempt from eligibility', 'Paid at termination', 'Rehire months'].map(
                      (head) => (
                        <th
                          key={head}
                          className="px-3 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400"
                        >
                          {head}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                  {(draft ?? detail).benefits.map((benefit, index) => (
                    <tr key={benefit.benefitCode}>
                      <td className="px-3 py-2 text-sm text-gray-700 dark:text-gray-300">
                        {BENEFIT_LABELS[benefit.benefitCode] ?? benefit.benefitCode}
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          aria-label={`No cap for ${benefit.benefitCode}`}
                          disabled={readOnly}
                          checked={benefit.isNoCap}
                          onChange={(e) =>
                            setDraft((d) => {
                              if (d === null) return d;
                              const benefits = d.benefits.map((b, i) =>
                                i === index
                                  ? {
                                      ...b,
                                      isNoCap: e.target.checked,
                                      // chk_bpb_cap: the pair moves together,
                                      // so checking No Cap clears the figure
                                      // rather than leaving an invalid row.
                                      maxBalanceHours: e.target.checked ? null : (b.maxBalanceHours ?? 0),
                                    }
                                  : b,
                              );
                              return { ...d, benefits };
                            })
                          }
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="number"
                          step="0.01"
                          aria-label={`Maximum hours for ${benefit.benefitCode}`}
                          className={`${inputClass} max-w-28`}
                          disabled={readOnly || benefit.isNoCap}
                          value={benefit.maxBalanceHours ?? ''}
                          onChange={(e) =>
                            setDraft((d) =>
                              d === null
                                ? d
                                : {
                                    ...d,
                                    benefits: d.benefits.map((b, i) =>
                                      i === index
                                        ? { ...b, maxBalanceHours: Number(e.target.value) }
                                        : b,
                                    ),
                                  },
                            )
                          }
                        />
                      </td>
                      {/*
                        NB-03 headroom, entered as a positive number of hours.
                        Always editable, unlike the maximum beside it: No Cap
                        says nothing about how far a balance may fall, so the
                        two fields are independent.
                      */}
                      <td className="px-3 py-2">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          aria-label={`Negative allowance for ${benefit.benefitCode}`}
                          className={`${inputClass} max-w-28`}
                          disabled={readOnly}
                          value={benefit.negativeAllowanceHours}
                          onChange={(e) =>
                            setDraft((d) =>
                              d === null
                                ? d
                                : {
                                    ...d,
                                    benefits: d.benefits.map((b, i) =>
                                      i === index
                                        ? { ...b, negativeAllowanceHours: Number(e.target.value) }
                                        : b,
                                    ),
                                  },
                            )
                          }
                        />
                      </td>
                      <td className="px-3 py-2 text-sm text-gray-700 dark:text-gray-300">
                        {benefit.isExemptFromEligibility ? 'Yes' : 'No'}
                      </td>
                      <td className="px-3 py-2 text-sm text-gray-700 dark:text-gray-300">
                        {benefit.isPaidAtTermination ? 'Yes' : 'No'}
                      </td>
                      <td className="px-3 py-2 text-sm tabular-nums text-gray-700 dark:text-gray-300">
                        {benefit.rehireReinstateMonths}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {fieldErrors['benefits.pto.maxBalanceHours'] !== undefined && (
              <p className="px-4 py-2 text-xs text-red-600 dark:text-red-400">
                {fieldErrors['benefits.pto.maxBalanceHours']}
              </p>
            )}
            {/*
              Matched by suffix rather than by a fixed benefit code: the
              allowance is editable on every row, so the offending one is not
              known ahead of time the way the cap error above assumes.
            */}
            {Object.entries(fieldErrors)
              .filter(([field]) => field.endsWith('.negativeAllowanceHours'))
              .map(([field, message]) => (
                <p key={field} className="px-4 py-2 text-xs text-red-600 dark:text-red-400">
                  {message}
                </p>
              ))}
          </div>

          {/* The rate grid. Bands are labels, not inputs. */}
          <div className={cardClass}>
            <div className="border-b border-gray-200 px-4 py-3 dark:border-gray-700">
              <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100">Accrual rates</h3>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Hours earned per hour worked. The bands are fixed — changing them is not done from
                this screen.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-gray-50 dark:bg-gray-800/50">
                  <tr>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">
                      Benefit
                    </th>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">
                      Band
                    </th>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">
                      Rate
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                  {(draft ?? detail).rates.map((rate, index) => (
                    <tr key={`${rate.categoryId}-${rate.hoursBand}-${rate.tenureFromMonths}`}>
                      <td className="px-3 py-2 text-sm text-gray-700 dark:text-gray-300">
                        {BENEFIT_LABELS[rate.benefitCode] ?? rate.benefitCode}
                      </td>
                      <td className="px-3 py-2 text-sm text-gray-500 dark:text-gray-400">
                        {bandLabel(rate.hoursBand, rate.tenureFromMonths, rate.tenureToMonths, boundary)}
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="number"
                          step="0.0001"
                          aria-label={`Rate for ${rate.benefitCode}, ${rate.hoursBand}, from ${rate.tenureFromMonths} months`}
                          className={`${inputClass} max-w-28`}
                          disabled={readOnly}
                          value={rate.accrualRate}
                          onChange={(e) =>
                            setDraft((d) =>
                              d === null
                                ? d
                                : {
                                    ...d,
                                    rates: d.rates.map((r, i) =>
                                      i === index ? { ...r, accrualRate: Number(e.target.value) } : r,
                                    ),
                                  },
                            )
                          }
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {fieldErrors.rates !== undefined && (
              <p className="px-4 py-2 text-xs text-red-600 dark:text-red-400">{fieldErrors.rates}</p>
            )}
          </div>

          {/* Jurisdiction floors (PC-09). */}
          <div className={cardClass}>
            <div className="border-b border-gray-200 px-4 py-3 dark:border-gray-700">
              <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100">
                Jurisdiction floors
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                A minimum rate that applies where local law requires more than the table above. A
                floor only ever raises a rate, and the reason is stored on every transaction it
                changes.
              </p>
            </div>

            <div className="space-y-2 p-4">
              {(draft ?? detail).floors.length === 0 && (
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  No floors. Nothing overrides the rates above.
                </p>
              )}

              {(draft ?? detail).floors.map((floor, index) => (
                <FloorRow
                  key={`${floor.categoryId}-${floor.workCountry}-${floor.workRegion ?? '*'}`}
                  floor={floor}
                  readOnly={readOnly}
                  onChange={(next) =>
                    setDraft((d) =>
                      d === null
                        ? d
                        : { ...d, floors: d.floors.map((f, i) => (i === index ? next : f)) },
                    )
                  }
                  onRemove={() =>
                    setDraft((d) =>
                      d === null ? d : { ...d, floors: d.floors.filter((_, i) => i !== index) },
                    )
                  }
                />
              ))}

              {!readOnly && (
                <button
                  type="button"
                  className={secondaryButtonClass}
                  onClick={() =>
                    setDraft((d) =>
                      d === null
                        ? d
                        : {
                            ...d,
                            floors: [
                              ...d.floors,
                              {
                                categoryId: d.benefits[0]?.categoryId ?? 0,
                                benefitCode: d.benefits[0]?.benefitCode ?? 'pto',
                                workCountry: '',
                                workRegion: null,
                                minAccrualRate: 0,
                                floorReason: '',
                              },
                            ],
                          },
                    )
                  }
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  Add a floor
                </button>
              )}

              {fieldErrors.floors !== undefined && (
                <p className="text-xs text-red-600 dark:text-red-400">{fieldErrors.floors}</p>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** One jurisdiction floor. Its own component because it has five fields. */
function FloorRow({
  floor,
  readOnly,
  onChange,
  onRemove,
}: {
  floor: BenefitPolicyFloorRow;
  readOnly: boolean;
  onChange: (next: BenefitPolicyFloorRow) => void;
  onRemove: () => void;
}) {
  return (
    <div className="flex flex-wrap items-end gap-2 rounded border border-gray-200 p-2 dark:border-gray-700">
      <div>
        <label className={labelClass}>Country</label>
        <input
          className={`${inputClass} max-w-20`}
          maxLength={2}
          disabled={readOnly}
          value={floor.workCountry}
          // CHAR(2), and uppercased here so 'us' and 'US' cannot become two
          // rows that uq_bjf_jurisdiction treats as distinct.
          onChange={(e) => onChange({ ...floor, workCountry: e.target.value.toUpperCase() })}
        />
      </div>
      <div>
        <label className={labelClass}>Region (optional)</label>
        <input
          className={`${inputClass} max-w-32`}
          disabled={readOnly}
          value={floor.workRegion ?? ''}
          // Empty means country-wide, so it is stored as null rather than ''.
          onChange={(e) => onChange({ ...floor, workRegion: e.target.value === '' ? null : e.target.value })}
        />
      </div>
      <div>
        <label className={labelClass}>Benefit</label>
        <div className="px-2 py-2 text-sm text-gray-700 dark:text-gray-300">
          {BENEFIT_LABELS[floor.benefitCode] ?? floor.benefitCode}
        </div>
      </div>
      <div>
        <label className={labelClass}>Minimum rate</label>
        <input
          type="number"
          step="0.0001"
          className={`${inputClass} max-w-28`}
          disabled={readOnly}
          value={floor.minAccrualRate}
          onChange={(e) => onChange({ ...floor, minAccrualRate: Number(e.target.value) })}
        />
      </div>
      <div className="min-w-48 flex-1">
        <label className={labelClass}>Reason (required)</label>
        <input
          className={inputClass}
          disabled={readOnly}
          value={floor.floorReason}
          onChange={(e) => onChange({ ...floor, floorReason: e.target.value })}
        />
      </div>
      {!readOnly && (
        <button type="button" className={dangerButtonClass} onClick={onRemove}>
          <Trash2 className="h-3 w-3" aria-hidden="true" />
          Remove
        </button>
      )}
    </div>
  );
}
