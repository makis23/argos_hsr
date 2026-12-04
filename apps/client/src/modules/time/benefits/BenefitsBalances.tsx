// apps/client/src/modules/time/benefits/BenefitsBalances.tsx
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Download, RefreshCw, X } from 'lucide-react';
import type { BenefitBalanceRow, BenefitCode, BenefitLedgerRow } from '@argos/types';
import { downloadCsv, getJson } from './benefitsApiClient';
import { cardClass, secondaryButtonClass, selectClass } from '../shared/timeStyles';

/**
 * Every team member's balance in every benefit (LG-05, EL-17, CP-07).
 *
 * THE MODULE'S VERIFICATION SURFACE. A balance is a sum over the ledger rather
 * than a stored figure, so before this screen the only way to check one was to
 * query the database. That is the position the legacy workbook left everyone
 * in, and it is what the MSCO findings were largely about.
 *
 * Two things are called out visually because they are what an admin is
 * actually hunting for: a balance below zero, and a confirmed figure that
 * disagrees with the projected one. The second is where the pending
 * negative-balance approvals are (MV-02, NB-08) — a usage row awaiting an
 * NB-04 decision moves projected but not confirmed.
 *
 * Read-only. A balance changes by posting a transaction, never by editing the
 * number, so there is nothing here to save.
 */

const cell = 'px-3 py-2 text-sm text-gray-700 dark:text-gray-300';
const numCell = `${cell} text-right tabular-nums whitespace-nowrap`;
const headCell = 'px-3 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400';
const numHead = `${headCell} text-right`;

const BENEFIT_LABELS: Record<BenefitCode, string> = {
  pto: 'PTO',
  safe_sick: 'S&S',
  mhd: 'MHD',
  vpto: 'VPTO',
};

const TXN_LABELS: Record<string, string> = {
  opening_balance: 'Opening balance',
  usage: 'Usage',
  substituted_usage: 'Substituted usage',
  system_adjustment: 'System adjustment',
  manual_adjustment: 'Manual adjustment',
  accrual: 'Accrual',
  rehire: 'Rehire',
  termination_settlement: 'Termination settlement',
  reversal: 'Reversal',
};

/** Two decimals, per AC-09: a displayed value is never an input. */
const hours = (value: number): string => value.toFixed(2);

/** Rates are stored to four places and a fourth place changes a rate band. */
const rate = (value: number | null): string => (value === null ? '—' : value.toFixed(4));

function Figure({ value, emphasiseNegative = false }: { value: number; emphasiseNegative?: boolean }) {
  const negative = value < 0;

  return (
    <span
      className={
        negative && emphasiseNegative
          ? 'font-medium text-red-600 dark:text-red-400'
          : value === 0
            ? 'text-gray-400 dark:text-gray-600'
            : ''
      }
    >
      {hours(value)}
    </span>
  );
}

function LedgerPanel({ profileId, displayName, onClose }: {
  profileId: number;
  displayName: string;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<BenefitLedgerRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    getJson<BenefitLedgerRow[]>(`/admin/balances/${profileId}/ledger`)
      .then((data) => {
        if (!cancelled) setRows(data);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Failed to load ledger');
      });

    return () => {
      cancelled = true;
    };
  }, [profileId]);

  return (
    <tr className="border-t border-gray-100 dark:border-gray-800">
      <td colSpan={13} className="bg-gray-50 p-0 dark:bg-gray-800/50">
        <div className="p-4">
          <div className="mb-2 flex items-center justify-between">
            <div className="text-sm font-medium text-gray-900 dark:text-gray-100">
              {displayName} — full ledger, newest first
            </div>
            <button type="button" className={secondaryButtonClass} onClick={onClose}>
              <X className="h-3 w-3" aria-hidden="true" />
              Close
            </button>
          </div>

          {error !== null && (
            <div className="text-sm text-red-600 dark:text-red-400">{error}</div>
          )}
          {error === null && rows === null && (
            <div className="text-sm text-gray-500 dark:text-gray-400">Loading…</div>
          )}
          {rows !== null && rows.length === 0 && (
            <div className="text-sm text-gray-500 dark:text-gray-400">
              No transactions. Nothing has ever posted for this team member.
            </div>
          )}

          {rows !== null && rows.length > 0 && (
            <div className={`${cardClass} max-h-96 overflow-auto`}>
              <table className="min-w-full">
                <thead className="sticky top-0 bg-gray-50 dark:bg-gray-800">
                  <tr>
                    <th className={headCell}>Week</th>
                    <th className={headCell}>Effective</th>
                    <th className={headCell}>Seq</th>
                    <th className={headCell}>Benefit</th>
                    <th className={headCell}>Transaction</th>
                    <th className={numHead}>Hours</th>
                    <th className={numHead}>Gross</th>
                    <th className={numHead}>Forfeited</th>
                    <th className={numHead}>Rate</th>
                    <th className={headCell}>State</th>
                    <th className={headCell}>Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} className="border-t border-gray-100 dark:border-gray-800">
                      <td className={`${cell} whitespace-nowrap`}>{row.weekStartDate}</td>
                      <td className={`${cell} whitespace-nowrap`}>{row.effectiveDate}</td>
                      <td className={numCell}>{row.intraWeekSequence}</td>
                      <td className={cell}>{BENEFIT_LABELS[row.benefitCode] ?? row.benefitCode}</td>
                      <td className={cell}>{TXN_LABELS[row.txnType] ?? row.txnType}</td>
                      <td className={numCell}>
                        <Figure value={row.hours} emphasiseNegative />
                      </td>
                      <td className={numCell}>
                        {row.grossAccrualHours === null ? '—' : hours(row.grossAccrualHours)}
                      </td>
                      <td className={numCell}>
                        {row.capForfeitedHours === null || row.capForfeitedHours === 0
                          ? '—'
                          : hours(row.capForfeitedHours)}
                      </td>
                      <td className={numCell}>{rate(row.appliedRate)}</td>
                      <td className={cell}>
                        {row.approvalState === 'pending' ? (
                          <span className="inline-flex items-center rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">
                            Pending approval
                          </span>
                        ) : (
                          <span className="text-xs text-gray-400 dark:text-gray-500">
                            {row.approvalState.replace('_', ' ')}
                          </span>
                        )}
                      </td>
                      <td className={`${cell} text-xs text-gray-500 dark:text-gray-400`}>
                        {row.adjustmentReason ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </td>
    </tr>
  );
}

export default function BenefitsBalances() {
  const [rows, setRows] = useState<BenefitBalanceRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<'all' | 'attention'>('all');
  const [openProfileId, setOpenProfileId] = useState<number | null>(null);

  // Which export is in flight, so only the button pressed shows the spinner.
  const [exporting, setExporting] = useState<'balances' | 'ledger' | null>(null);
  // Kept apart from `error`, which blanks the whole screen. A failed export
  // has not invalidated the table the admin is reading.
  const [exportError, setExportError] = useState<string | null>(null);
  // Off by default, so the file matches the table above it. On, it widens to
  // departed team members — the roster a final-pay question is about.
  const [includeInactive, setIncludeInactive] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);

    getJson<BenefitBalanceRow[]>('/admin/balances')
      .then(setRows)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Failed to load balances'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(load, [load]);

  /**
   * Pull one of the two roster exports.
   *
   * The scope is sent as a query parameter and the server re-reads, rather
   * than the file being built from `rows` in memory: the table holds only
   * active members, and an export that could not include anyone else would
   * make the checkbox a lie. It also keeps the figures a single query's
   * output, so the file cannot be a stale copy of a screen left open.
   */
  const runExport = useCallback(
    (kind: 'balances' | 'ledger') => {
      setExporting(kind);
      setExportError(null);

      const path = kind === 'balances' ? '/admin/balances/export.csv' : '/admin/ledger/export.csv';
      const scope = includeInactive ? 'all' : 'active';

      downloadCsv(`${path}?includeInactive=${includeInactive}`, `benefits-${kind}-${scope}.csv`)
        .catch((e: unknown) =>
          setExportError(e instanceof Error ? e.message : 'Export failed'),
        )
        .finally(() => setExporting(null));
    },
    [includeInactive],
  );

  /** A row worth looking at: negative, or holding an undecided usage row. */
  const needsAttention = useCallback(
    (row: BenefitBalanceRow) => row.confirmed < 0 || row.projected < 0 || row.projected !== row.confirmed,
    [],
  );

  const visible = useMemo(() => {
    if (rows === null) return [];
    return filter === 'attention' ? rows.filter(needsAttention) : rows;
  }, [rows, filter, needsAttention]);

  const counts = useMemo(() => {
    if (rows === null) return { negative: 0, pending: 0, people: 0 };

    return {
      negative: rows.filter((r) => r.projected < 0).length,
      pending: rows.filter((r) => r.projected !== r.confirmed).length,
      people: new Set(rows.map((r) => r.profileId)).size,
    };
  }, [rows]);

  if (error !== null) {
    return (
      <div className={`${cardClass} p-6 text-sm text-red-600 dark:text-red-400`}>{error}</div>
    );
  }

  if (rows === null) {
    return (
      <div className={`${cardClass} p-6 text-sm text-gray-500 dark:text-gray-400`}>
        Loading balances…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Balances</h2>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Summed from the ledger for {counts.people} active team members. Click a row for the
            transactions behind it.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Reads as a qualifier on the two buttons beside it, which is what
              it is — it changes the file, never the table. */}
          <label className="inline-flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-400">
            <input
              type="checkbox"
              className="rounded border-gray-300 text-[#346ED9] focus:ring-[#346ED9] dark:border-gray-600 dark:bg-gray-800"
              checked={includeInactive}
              onChange={(e) => setIncludeInactive(e.target.checked)}
            />
            Include inactive team members
          </label>

          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => runExport('balances')}
            disabled={exporting !== null}
          >
            <Download className="h-3 w-3" aria-hidden="true" />
            {exporting === 'balances' ? 'Exporting…' : 'Export balances'}
          </button>

          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => runExport('ledger')}
            disabled={exporting !== null}
          >
            <Download className="h-3 w-3" aria-hidden="true" />
            {exporting === 'ledger' ? 'Exporting…' : 'Export ledger'}
          </button>

          <button type="button" className={secondaryButtonClass} onClick={load} disabled={loading}>
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>

      {exportError !== null && (
        <div className={`${cardClass} p-3 text-sm text-red-600 dark:text-red-400`}>
          {exportError}
        </div>
      )}

      {(counts.negative > 0 || counts.pending > 0) && (
        <div className={`${cardClass} flex flex-wrap items-center gap-4 p-4`}>
          <AlertTriangle
            className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
            aria-hidden="true"
          />
          <span className="text-sm text-gray-700 dark:text-gray-300">
            <span className="font-medium">{counts.negative}</span> negative
            {' · '}
            <span className="font-medium">{counts.pending}</span> awaiting a negative-balance
            decision
          </span>
        </div>
      )}

      <div className="flex items-center gap-2">
        <label className="text-xs text-gray-600 dark:text-gray-400" htmlFor="balance-filter">
          Show
        </label>
        <select
          id="balance-filter"
          className={selectClass}
          value={filter}
          onChange={(e) => setFilter(e.target.value === 'attention' ? 'attention' : 'all')}
        >
          <option value="all">All balances</option>
          <option value="attention">Negative or pending only</option>
        </select>
      </div>

      <div className={`${cardClass} overflow-x-auto`}>
        <table className="min-w-full">
          <thead className="bg-gray-50 dark:bg-gray-800">
            <tr>
              <th className={headCell}>Team member</th>
              <th className={headCell}>Benefit</th>
              <th className={numHead}>Opening</th>
              <th className={numHead}>Accrued</th>
              <th className={numHead}>Used</th>
              <th className={numHead}>Adjust</th>
              <th className={numHead}>Confirmed</th>
              <th className={numHead}>Projected</th>
              <th className={numHead}>Forfeited</th>
              <th className={numHead}>Applied rate</th>
              <th className={numHead}>Std rate</th>
              <th className={numHead}>Tenure</th>
              <th className={headCell}>Band</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => {
              const open = openProfileId === row.profileId;
              const divergent = row.projected !== row.confirmed;

              return [
                <tr
                  key={`${row.profileId}-${row.benefitCode}`}
                  className="cursor-pointer border-t border-gray-100 hover:bg-gray-50 dark:border-gray-800 dark:hover:bg-gray-800/50"
                  onClick={() => setOpenProfileId(open ? null : row.profileId)}
                >
                  <td className={`${cell} whitespace-nowrap`}>
                    <span className="inline-flex items-center gap-1">
                      {open ? (
                        <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="h-3 w-3 shrink-0 text-gray-400" aria-hidden="true" />
                      )}
                      {row.displayName}
                    </span>
                  </td>
                  <td className={cell}>{BENEFIT_LABELS[row.benefitCode] ?? row.benefitCode}</td>
                  <td className={numCell}><Figure value={row.opening} emphasiseNegative /></td>
                  <td className={numCell}><Figure value={row.accrued} /></td>
                  <td className={numCell}><Figure value={row.used} /></td>
                  <td className={numCell}><Figure value={row.adjustments} /></td>
                  <td className={numCell}><Figure value={row.confirmed} emphasiseNegative /></td>
                  <td className={numCell}>
                    <span className={divergent ? 'rounded bg-amber-50 px-1 dark:bg-amber-900/30' : ''}>
                      <Figure value={row.projected} emphasiseNegative />
                    </span>
                  </td>
                  <td className={numCell}>
                    {row.forfeited === 0 ? (
                      <span className="text-gray-400 dark:text-gray-600">0.00</span>
                    ) : (
                      <span className="text-amber-700 dark:text-amber-400">{hours(row.forfeited)}</span>
                    )}
                  </td>
                  <td className={numCell}>{rate(row.appliedRate)}</td>
                  <td className={numCell}>{rate(row.standardRate)}</td>
                  <td className={numCell}>
                    {row.tenureMonths === null ? '—' : `${row.tenureMonths}mo`}
                  </td>
                  <td className={`${cell} whitespace-nowrap text-xs text-gray-500 dark:text-gray-400`}>
                    {row.hoursBand === null
                      ? '—'
                      : row.hoursBand === 'at_or_above_boundary'
                        ? `≥ boundary (${row.trailingAverage?.toFixed(2) ?? '—'})`
                        : `< boundary (${row.trailingAverage?.toFixed(2) ?? '—'})`}
                  </td>
                </tr>,
                open ? (
                  <LedgerPanel
                    key={`${row.profileId}-panel`}
                    profileId={row.profileId}
                    displayName={row.displayName}
                    onClose={() => setOpenProfileId(null)}
                  />
                ) : null,
              ];
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
