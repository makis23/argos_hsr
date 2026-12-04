// apps/client/src/modules/dev-tools/ab-testing/screens/TestList.tsx
import React, { useState, useRef, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { tokens } from '../tokens';
import { useHover } from '../hooks';
import { Search, Plus, ChevronUp, Pencil, Trash2 } from '../icons';
import {
  MoreHorizontal,
  ChevronRight,
  TrendingUp,
  TrendingDown,
  Minus,
  Clock,
  CheckCircle2,
} from 'lucide-react';
import { TypeBadge, StatusBadge } from '../components/Badge';

import { DeleteModal, Modal, ModalBtn } from '../components/Modal';
import { fetchTests, fetchTestReport, deleteTest, updateTest } from '../abApi';
import type { TestRow, AbTestListItem, AbTestReport } from '@argos/types/src/ab-testing';
import { Button } from '../components/Button';
import { draftFromTimeSeriesRow } from '../saveDraft';
import { isAutoOriginTestName } from '../deepLink';
import { liftVsCounterfactual, formatIncremental, formatIncrementalPct } from '../incrementality';

const STATUS_MAP: Record<string, string> = { launched: 'Live', ended: 'Completed', draft: 'Draft' };

function fmtApiDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const parts = iso.split('-');
  const y = parts[0] ?? '';
  const m = parts[1] ?? '01';
  const d = parts[2] ?? '01';
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  return `${months[parseInt(m, 10) - 1] ?? '?'} ${parseInt(d, 10)}, ${y}`;
}

function apiTestToRow(t: AbTestListItem): TestRow {
  return {
    id: t.id,
    name: t.name,
    client: t.clientName ?? '',
    website: t.websiteName,
    type: t.testType === 'geo' ? 'Geo' : t.testType === 'time_series' ? 'Time Series' : 'Product',
    status: STATUS_MAP[t.status] ?? t.status,
    startDate: fmtApiDate(t.startDate),
    // The test's own end date (ab_tests.end_date), not analysisEndDate — that one is the end of
    // the twelve-month baseline the split was built from, which always predates the launch and
    // rendered as an end date earlier than the start date.
    endDate: t.status === 'ended' ? fmtApiDate(t.tsEndDate) : '—',
    groups: t.numGroups,
    powerEstDays: t.powerEstDays ?? undefined,
    _apiId: t.id,
    dataSource: t.dataSource, // carry so launched-test reports relabel for Google Ads (#779 3b)
    websiteId: t.websiteId,
    treatmentDate: t.treatmentDate ?? null,
    lookbackMonths: t.lookbackMonths ?? null,
    forecastEnabled: t.forecastEnabled ?? undefined,
    channelValue: t.channelValue ?? null,
    tsEndDate: t.tsEndDate ?? null,
    beforePeriods: t.beforePeriods ?? null,
    // Launched time-series tests carry their config so the report can re-run them.
    draft: t.testType === 'time_series' ? draftFromTimeSeriesRow(t) : undefined,
  };
}

interface StatusConfigItem {
  color: string;
  bg: string;
  border: string;

  Icon: React.ComponentType<any>;
}

const STATUS_CONFIG: Record<string, StatusConfigItem> = {
  'Trending Positive': {
    color: tokens.successGreen,
    bg: 'rgb(var(--ds-brand-success) / 0.08)',
    border: 'rgb(var(--ds-brand-success) / 0.3)',
    Icon: TrendingUp,
  },
  'Trending Negative': {
    color: tokens.dangerRed,
    bg: 'rgb(var(--ds-brand-error) / 0.08)',
    border: 'rgb(var(--ds-brand-error) / 0.3)',
    Icon: TrendingDown,
  },
  'Within Margin of Error': {
    color: tokens.warningAmber,
    bg: 'rgb(var(--ds-brand-warning) / 0.08)',
    border: 'rgb(var(--ds-brand-warning) / 0.3)',
    Icon: Minus,
  },
  'Insufficient Data': {
    color: tokens.textSecondary,
    bg: tokens.activeSurface,
    border: tokens.border,
    Icon: Clock,
  },
  'Statistically Significant': {
    color: tokens.accentBlue,
    bg: 'rgb(var(--ds-brand-primary) / 0.08)',
    border: 'rgb(var(--ds-brand-primary) / 0.3)',
    Icon: CheckCircle2,
  },
};

interface LiveData {
  currentStatus: string;
  daysInTest: string;
  /** Incremental totals, not lift percentages — see incrementality.ts for why. */
  revenueAdded: string;
  /** The same amount as a share of the counterfactual, shown beside the total. */
  revenueAddedPct: string;
  transactionsAdded: string;
  transactionsAddedPct: string;
  revenueCI: string;
  transactionsCI: string;
  sessionsCI: string;
  unitsReporting: string;
}

interface CompletedData {
  outcome: string;
  duration: string;
  /** Incremental totals, not lift percentages — see incrementality.ts for why. */
  revenueAdded: string;
  revenueAddedPct: string;
  transactionsAdded: string;
  transactionsAddedPct: string;
  sessionsLift: string;
  period: string;
}

interface ExpandData {
  liveData: LiveData | null;
  completedData: CompletedData | null;
}

function buildExpandData(
  rd: AbTestReport,
  powerEstDays: number | undefined,
  /**
   * The test's own start and end, already display-formatted, so "Test Period" states when the
   * test ran rather than which days GA4 returned. The two are not the same: monitoring is
   * recomputed on demand and GA4 lags two to three days, so the last snapshot always falls short
   * of the day the test was stopped.
   */
  testDates?: { start: string | null; end: string | null },
): ExpandData | null {
  if (!rd || !rd.snapshots) return null;
  const { results, snapshots, groups } = rd;
  const est = powerEstDays ?? rd.powerEstDays ?? 90;

  type StatResult = (typeof results)[number] | undefined;
  const getResult = (metric: string): StatResult => results.find((r) => r.metric === metric);
  const revRes = getResult('revenue');
  const txnRes = getResult('transactions');
  const sesRes = getResult('sessions');

  const fmtCI = (r: StatResult): string => {
    if (!r) return '—';
    const fmt = (n: number) => (n >= 0 ? `+${n.toFixed(1)}%` : `${n.toFixed(1)}%`);
    return `${fmt(r.ciLowerPct)} to ${fmt(r.ciUpperPct)}`;
  };
  const fmtLift = (r: StatResult): string => {
    if (!r) return '—';
    const n = r.liftPct;
    return n >= 0 ? `+${n.toFixed(2)}%` : `${n.toFixed(2)}%`;
  };
  const normalizeStatus = (s: string | undefined): string => {
    if (!s) return 'Insufficient Data';
    const map: Record<string, string> = {
      'statistically significant': 'Statistically Significant',
      'statistically significant (negative)': 'Statistically Significant',
      'trending positive': 'Trending Positive',
      'trending negative': 'Trending Negative',
      'within margin of error': 'Within Margin of Error',
      'insufficient data': 'Insufficient Data',
    };
    return map[s.toLowerCase()] ?? s;
  };

  const groupIds = groups.filter((g) => g.groupRole !== 'holdout').map((g) => g.id);
  const dates = [...new Set(snapshots.map((s) => s.date))].sort();
  const lastDate = dates[dates.length - 1] ?? null;
  const lastSnaps = snapshots.filter((s) => s.date === lastDate && groupIds.includes(s.groupId));
  const totalReporting = lastSnaps.reduce((sum, s) => sum + s.unitsReporting, 0);
  const totalUnits = lastSnaps.reduce((sum, s) => sum + s.unitsTotal, 0);
  const daysInTest = revRes?.daysInTest ?? dates.length;
  // What the ads added, rather than the growth-rate gap the CI columns describe. The list used to
  // print lift_pct under "Revenue Lift", which reads as a comparison between the groups and is not
  // one.
  const incRev = liftVsCounterfactual(rd, 'revenue');
  const incTxn = liftVsCounterfactual(rd, 'transactions');
  const primaryStatus = normalizeStatus(revRes?.statusLabel);

  if (snapshots.length === 0) return null;

  const fmtDate = (iso: string | null): string => {
    if (!iso) return '—';
    const dt = new Date(iso + 'T00:00:00');
    const months = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ];
    return `${months[dt.getMonth()] ?? '?'} ${dt.getDate()}, ${dt.getFullYear()}`;
  };

  return {
    liveData: {
      currentStatus: primaryStatus,
      daysInTest: `Day ${daysInTest} of estimated ${est}`,
      revenueAdded: incRev ? formatIncremental(incRev.incremental, 'revenue') : '—',
      revenueAddedPct: incRev ? formatIncrementalPct(incRev.pct) : '',
      // Orders carried on the live row as well as the completed one. A running test is read for
      // whether the revenue is real, and revenue alone cannot say whether it came from more orders
      // or larger ones.
      transactionsAdded: incTxn ? formatIncremental(incTxn.incremental, 'transactions') : '—',
      transactionsAddedPct: incTxn ? formatIncrementalPct(incTxn.pct) : '',
      revenueCI: fmtCI(revRes),
      transactionsCI: fmtCI(txnRes),
      sessionsCI: sesRes ? fmtCI(sesRes) : '—',
      unitsReporting: totalUnits > 0 ? `${totalReporting} / ${totalUnits}` : '—',
    },
    completedData: {
      outcome: primaryStatus,
      duration: `${daysInTest} days measured`,
      revenueAdded: incRev ? formatIncremental(incRev.incremental, 'revenue') : '—',
      revenueAddedPct: incRev ? formatIncrementalPct(incRev.pct) : '',
      transactionsAdded: incTxn ? formatIncremental(incTxn.incremental, 'transactions') : '—',
      transactionsAddedPct: incTxn ? formatIncrementalPct(incTxn.pct) : '',
      sessionsLift: sesRes ? fmtLift(sesRes) : '—',
      // The test's own dates when it has them; otherwise the measured range, which is what every
      // test stopped before end_date was recorded will fall back to.
      period:
        testDates?.start && testDates.end && testDates.end !== '—'
          ? `${testDates.start} – ${testDates.end}`
          : dates.length > 0
            ? `${fmtDate(dates[0] ?? null)} – ${fmtDate(lastDate)}`
            : '—',
    },
  };
}

/**
 * An incremental total with its relative share beside it, laid out as the report lays it out.
 *
 * Two numbers rather than one because they answer different questions and neither substitutes for
 * the other: the total is what the ads were worth, the percentage is how big that was against what
 * the group would have done anyway. The percentage is set smaller and in secondary text so the row
 * still reads as a money column at a glance.
 */
function AddedCell({ amount, pct }: { amount: string; pct: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px' }}>
      <span
        style={{
          fontFamily: tokens.fontUI,
          fontSize: tokens.fontSize.sm,
          fontWeight: tokens.fontWeight.semibold,
          color: liftColor(amount),
          whiteSpace: 'nowrap',
        }}
      >
        {amount}
      </span>
      {pct && (
        <span
          style={{
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.hint,
            color: tokens.textSecondary,
            whiteSpace: 'nowrap',
          }}
        >
          {pct}
        </span>
      )}
    </div>
  );
}

function liftColor(val: string): string {
  if (!val) return tokens.textSecondary;
  if (val.startsWith('-') || val.startsWith('−')) return tokens.dangerRed;
  const n = parseFloat(val.replace('+', ''));
  if (n >= 1) return tokens.successGreen;
  return tokens.textSecondary;
}

function OutcomeBadge({ outcome }: { outcome: string }) {
  const cfg = STATUS_CONFIG[outcome];
  if (!cfg)
    return (
      <span
        style={{
          color: tokens.textSecondary,
          fontFamily: tokens.fontUI,
          fontSize: tokens.fontSize.hint,
        }}
      >
        {outcome}
      </span>
    );
  const { color, bg, border, Icon } = cfg;
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '5px',
        borderRadius: '99px',
        padding: '3px 10px',
        background: bg,
        border: `1px solid ${border}`,
        color,
        fontFamily: tokens.fontUI,
        fontSize: tokens.fontSize.hint,
        fontWeight: tokens.fontWeight.medium,
        whiteSpace: 'nowrap',
      }}
    >
      <Icon style={{ color: color }} size={12} strokeWidth={2} />
      {outcome}
    </span>
  );
}

function CiValue({ value }: { value: string }) {
  const parts = value.split(' to ');
  if (parts.length !== 2) {
    return (
      <span
        style={{
          fontFamily: tokens.fontUI,
          fontSize: tokens.fontSize.sm,
          fontWeight: tokens.fontWeight.regular,
          color: tokens.textPrimary,
        }}
      >
        {value}
      </span>
    );
  }
  const part0 = parts[0] ?? value;
  const part1 = parts[1] ?? '';
  // Color each bound by its actual sign (green positive, red negative, neutral at zero) —
  // not a fixed lower=red / upper=green, which mislabeled all-positive or all-negative ranges.
  const colorOf = (s: string) => {
    const n = parseFloat(s.replace(/[^0-9.+-]/g, ''));
    return n > 0 ? tokens.successGreen : n < 0 ? tokens.dangerRed : tokens.textSecondary;
  };
  return (
    <span
      style={{
        fontFamily: tokens.fontUI,
        fontSize: tokens.fontSize.sm,
        fontWeight: tokens.fontWeight.regular,
        whiteSpace: 'nowrap',
      }}
    >
      <span style={{ color: colorOf(part0) }}>{part0}</span>
      <span style={{ color: tokens.textSecondary }}> to </span>
      <span style={{ color: colorOf(part1) }}>{part1}</span>
    </span>
  );
}

function OutcomesToggle({ checked, onChange }: { checked: boolean; onChange: () => void }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
      <span
        style={{
          fontFamily: tokens.fontUI,
          fontSize: tokens.fontSize.sm,
          fontWeight: tokens.fontWeight.medium,
          color: tokens.textSecondary,
          userSelect: 'none',
        }}
      >
        Show outcomes
      </span>
      <div
        onClick={onChange}
        style={{
          position: 'relative',
          width: '36px',
          height: '20px',
          borderRadius: '99px',
          background: checked ? tokens.accentBlue : tokens.border,
          cursor: 'pointer',
          transition: 'background 200ms',
          flexShrink: 0,
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: '2px',
            left: checked ? '18px' : '2px',
            width: '16px',
            height: '16px',
            borderRadius: '99px',
            background: tokens.surfaceBg,
            transition: 'left 200ms',
            boxShadow: '0 1px 2px rgba(0,0,0,0.18)',
          }}
        />
      </div>
    </div>
  );
}

interface RowMenuProps {
  canEdit: boolean;
  canRename: boolean;
  onEdit: () => void;
  onRename: () => void;
  onDelete: () => void;
}

type IconComponent = React.ComponentType<{ size?: number; color?: string; strokeWidth?: number; style?: React.CSSProperties }>;

// Note: "View Report" is intentionally not in this menu — the row already has a dedicated
// inline View Report button (shown for Live/Completed tests). The menu carries Edit/Rename/Delete.
function RowMenu({ canEdit, canRename, onEdit, onRename, onDelete }: RowMenuProps) {
  const [open, setOpen] = useState(false);
  const [hovBtn, setHovBtn] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      if (
        btnRef.current &&
        !btnRef.current.contains(e.target as Node) &&
        menuRef.current &&
        !menuRef.current.contains(e.target as Node)
      )
        setOpen(false);
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  function handleOpen(e: React.MouseEvent) {
    e.stopPropagation();
    if (!open && btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect();
      setPos({ top: rect.bottom + 4, left: rect.right - 168 });
    }
    setOpen((o) => !o);
  }

  interface MenuItemProps {
    icon: IconComponent;
    label: string;
    onClick: () => void;
    danger?: boolean;
    disabled?: boolean;
  }

  function MenuItem({ icon: Icon, label, onClick, danger, disabled }: MenuItemProps) {
    const [hov, setHov] = useState(false);
    return (
      <button
        onClick={
          disabled
            ? undefined
            : (e: React.MouseEvent) => {
                e.stopPropagation();
                setOpen(false);
                onClick();
              }
        }
        onMouseEnter={() => setHov(true)}
        onMouseLeave={() => setHov(false)}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '7px 12px',
          border: 'none',
          borderRadius: tokens.radius.md,
          background:
            hov && !disabled
              ? danger
                ? 'rgb(var(--ds-brand-error) / 0.06)'
                : tokens.activeSurface
              : 'transparent',
          color: disabled ? tokens.border : danger ? tokens.dangerRed : tokens.textPrimary,
          fontFamily: tokens.fontUI,
          fontSize: tokens.fontSize.base,
          fontWeight: tokens.fontWeight.regular,
          cursor: disabled ? 'default' : 'pointer',
          textAlign: 'left',
          transition: 'background 120ms',
        }}
      >
        <Icon
          style={{
            color: disabled ? tokens.border : danger ? tokens.dangerRed : tokens.textSecondary,
          }}
          size={14}
          strokeWidth={2}
        />
        {label}
      </button>
    );
  }

  return (
    <>
      <button
        ref={btnRef}
        onClick={handleOpen}
        onMouseEnter={() => setHovBtn(true)}
        onMouseLeave={() => setHovBtn(false)}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: '28px',
          height: '28px',
          borderRadius: tokens.radius.sm,
          border: 'none',
          background: hovBtn ? tokens.activeSurface : 'transparent',
          cursor: 'pointer',
          transition: 'background 150ms',
        }}
      >
        <MoreHorizontal style={{ color: tokens.textSecondary }} size={16} strokeWidth={2} />
      </button>

      {open && (
        <div
          ref={menuRef}
          style={{
            position: 'fixed',
            top: pos.top,
            left: pos.left,
            zIndex: 50,
            background: tokens.surfaceBg,
            border: `1px solid ${tokens.border}`,
            borderRadius: tokens.radius.lg,
            boxShadow: '0 4px 16px rgba(0,0,0,0.10)',
            width: '168px',
            padding: '4px',
          }}
        >
          <MenuItem
            icon={Pencil as IconComponent}
            label="Edit"
            onClick={onEdit}
            disabled={!canEdit}
          />
          <MenuItem
            icon={Pencil as IconComponent}
            label="Rename"
            onClick={onRename}
            disabled={!canRename}
          />
          <div style={{ height: '1px', background: tokens.divider, margin: '4px 0' }} />
          <MenuItem icon={Trash2 as IconComponent} label="Delete" onClick={onDelete} danger />
        </div>
      )}
    </>
  );
}

interface TestTableRowProps {
  test: TestRow;
  expanded: boolean;
  onToggle: () => void;
  onDelete: (test: TestRow) => void;
  onViewReport: () => void;
  onEditDraft: () => void;
  onRename: (test: TestRow) => void;
}

function TestTableRow({
  test,
  expanded,
  onToggle,
  onDelete,
  onViewReport,
  onEditDraft,
  onRename,
}: TestTableRowProps) {
  const [hov, setHov] = useState(false);
  const [reportData, setReportData] = useState<AbTestReport | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState(false);

  const isTimeSeries = test.type === 'Time Series';
  // Time-series rows don't have the geo/product expandable split detail, but a launched
  // (Live) or completed one still opens its report via the View Report button.
  const isExpandable = !isTimeSeries && (test.status === 'Live' || test.status === 'Completed');
  // Time-series now supports viewing a launched report from the list (draft rebuilt in navigateTo),
  // so View Report shows for any Live/Completed test; only the inline split expand stays split-only.
  const canView = test.status === 'Live' || test.status === 'Completed';
  const canEdit = test.status === 'Draft';
  // Renaming updates the persisted row in place, so it's allowed for any test that exists in the
  // DB (draft, live or completed) — this is the path that was missing, which forced a re-launch
  // (and duplicated the test) whenever someone edited a name.
  const canRename = !!test._apiId;

  useEffect(() => {
    if (!expanded || !test._apiId || reportData || reportLoading) return;
    setReportLoading(true);
    (fetchTestReport(test._apiId) as Promise<{ success?: boolean; data?: AbTestReport }>)
      .then((res) => {
        if (res?.success && res.data) setReportData(res.data);
      })
      .catch(() => setReportError(true))
      .finally(() => setReportLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, test._apiId]);

  const expandData: ExpandData | null | undefined = test._apiId
    ? reportData
      ? buildExpandData(reportData, test.powerEstDays, {
          start: test.startDate,
          end: test.endDate,
        })
      : null
    : null;
  const isLive = test.status === 'Live';
  const isCompleted = test.status === 'Completed';

  return (
    <>
      <tr
        onClick={isExpandable ? onToggle : undefined}
        onMouseEnter={() => setHov(true)}
        onMouseLeave={() => setHov(false)}
        style={{
          height: tokens.rowHeight,
          background: hov ? tokens.pageBg : tokens.surfaceBg,
          transition: 'background 150ms',
          borderBottom: expanded ? 'none' : `1px solid ${tokens.divider}`,
          cursor: isExpandable ? 'pointer' : 'default',
        }}
      >
        <td style={{ width: '40px', padding: '0 0 0 12px' }}>
          {isExpandable && (
            <ChevronRight
              size={16}
              strokeWidth={2}
              style={{
                display: 'block',
                transform: expanded ? 'rotate(90deg)' : 'rotate(0deg)',
                transition: 'transform 200ms',
                color: tokens.textSecondary,
              }}
            />
          )}
        </td>
        <td style={{ padding: '0 16px', overflow: 'hidden' }}>
          <span
            title={test.name}
            style={{
              display: 'block',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.base,
              fontWeight: tokens.fontWeight.medium,
              color: tokens.textPrimary,
              letterSpacing: tokens.letterSpacing,
            }}
          >
            {test.name}
          </span>
        </td>
        <td style={{ padding: '0 16px', overflow: 'hidden' }}>
          <span
            style={{
              display: 'block',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.base,
              fontWeight: tokens.fontWeight.medium,
              color: tokens.textSecondary,
              letterSpacing: tokens.letterSpacing,
            }}
          >
            {test.client}
          </span>
        </td>
        <td style={{ padding: '0 16px', overflow: 'hidden' }}>
          <span
            style={{
              display: 'block',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.base,
              fontWeight: tokens.fontWeight.medium,
              color: tokens.textSecondary,
              letterSpacing: tokens.letterSpacing,
            }}
          >
            {test.website}
          </span>
        </td>
        <td style={{ padding: '0 16px' }}>
          <TypeBadge type={test.type} />
        </td>
        <td style={{ padding: '0 16px' }}>
          <StatusBadge status={test.status} />
        </td>
        <td style={{ padding: '0 16px' }}>
          <span
            style={{
              whiteSpace: 'nowrap',
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.base,
              fontWeight: tokens.fontWeight.medium,
              color: test.startDate ? tokens.textPrimary : tokens.textSecondary,
              letterSpacing: tokens.letterSpacing,
            }}
          >
            {test.startDate || '—'}
          </span>
        </td>
        <td style={{ padding: '0 16px' }}>
          <span
            style={{
              whiteSpace: 'nowrap',
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.base,
              fontWeight: tokens.fontWeight.medium,
              color: test.endDate ? tokens.textPrimary : tokens.textSecondary,
              letterSpacing: tokens.letterSpacing,
            }}
          >
            {test.endDate || '—'}
          </span>
        </td>
        <td style={{ padding: '0 16px' }}>
          <div
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}
          >
            {canView && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onViewReport();
                }}
                style={{
                  height: '30px',
                  padding: '0 12px',
                  border: `1px solid ${tokens.accentBlue}`,
                  borderRadius: tokens.radius.md,
                  background: 'transparent',
                  color: tokens.accentBlue,
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.sm,
                  fontWeight: tokens.fontWeight.semibold,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                View Report
              </button>
            )}
            <button
              onClick={(e) => {
                e.stopPropagation();
                onDelete(test);
              }}
              title="Delete test"
              style={{
                height: '30px',
                width: '30px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: `1px solid ${tokens.border}`,
                borderRadius: tokens.radius.md,
                background: 'transparent',
                color: tokens.textSecondary,
                cursor: 'pointer',
                flexShrink: 0,
              }}
            >
              <Trash2 size={14} strokeWidth={2} />
            </button>
            <RowMenu
              canEdit={canEdit}
              canRename={canRename}
              onEdit={onEditDraft}
              onRename={() => onRename(test)}
              onDelete={() => onDelete(test)}
            />
          </div>
        </td>
      </tr>

      {isExpandable && (expanded || expandData) && (
        <tr>
          <td colSpan={9} style={{ padding: 0 }}>
            <div
              style={{
                overflow: 'hidden',
                maxHeight: expanded ? '160px' : '0',
                transition: 'max-height 200ms ease',
              }}
            >
              <div
                style={{
                  padding: '12px 16px 12px 56px',
                  background: tokens.pageBg,
                  borderBottom: `1px solid ${tokens.border}`,
                }}
              >
                {reportLoading && (
                  <div
                    style={{
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.sm,
                      color: tokens.textSecondary,
                      padding: '8px 0',
                    }}
                  >
                    Loading metrics…
                  </div>
                )}

                {!reportLoading && !reportError && !expandData && test._apiId && (
                  <div
                    style={{
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.sm,
                      color: tokens.textSecondary,
                      padding: '8px 0',
                    }}
                  >
                    No monitoring data yet for this test.
                  </div>
                )}

                {reportError && (
                  <div
                    style={{
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.sm,
                      color: tokens.dangerRed,
                      padding: '8px 0',
                    }}
                  >
                    Failed to load report data — check server logs.
                  </div>
                )}

                {isLive &&
                  expandData?.liveData &&
                  (() => {
                    const d = expandData.liveData;
                    const cols = [
                      'Current Status',
                      'Days In Test',
                      'Revenue added',
                      'Orders added',
                      'Revenue CI',
                      'Transactions CI',
                      'Sessions CI',
                      'Units Reporting',
                    ];
                    return (
                      <div
                        style={{
                          border: `1px solid ${tokens.border}`,
                          borderRadius: tokens.radius.lg,
                          overflow: 'hidden',
                          background: tokens.surfaceBg,
                        }}
                      >
                        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                          <thead>
                            <tr
                              style={{
                                background: tokens.pageBg,
                                borderBottom: `1px solid ${tokens.border}`,
                                height: '36px',
                              }}
                            >
                              {cols.map((col) => (
                                <th
                                  key={col}
                                  style={{
                                    padding: '0 16px',
                                    textAlign: 'left',
                                    fontFamily: tokens.fontUI,
                                    fontSize: tokens.fontSize.xs,
                                    fontWeight: tokens.fontWeight.semibold,
                                    color: tokens.textSecondary,
                                    letterSpacing: '0.5px',
                                    textTransform: 'uppercase',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {col}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            <tr style={{ height: '44px' }}>
                              <td style={{ padding: '0 16px' }}>
                                <OutcomeBadge outcome={d.currentStatus} />
                              </td>
                              <td
                                style={{
                                  padding: '0 16px',
                                  fontFamily: tokens.fontUI,
                                  fontSize: tokens.fontSize.sm,
                                  fontWeight: tokens.fontWeight.regular,
                                  color: tokens.textPrimary,
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {d.daysInTest}
                              </td>
                              <td style={{ padding: '0 16px' }}>
                                <AddedCell amount={d.revenueAdded} pct={d.revenueAddedPct} />
                              </td>
                              <td style={{ padding: '0 16px' }}>
                                <AddedCell
                                  amount={d.transactionsAdded}
                                  pct={d.transactionsAddedPct}
                                />
                              </td>
                              <td style={{ padding: '0 16px' }}>
                                <CiValue value={d.revenueCI} />
                              </td>
                              <td style={{ padding: '0 16px' }}>
                                <CiValue value={d.transactionsCI} />
                              </td>
                              <td style={{ padding: '0 16px' }}>
                                <CiValue value={d.sessionsCI} />
                              </td>
                              <td
                                style={{
                                  padding: '0 16px',
                                  fontFamily: tokens.fontUI,
                                  fontSize: tokens.fontSize.sm,
                                  fontWeight: tokens.fontWeight.regular,
                                  color: tokens.textPrimary,
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {d.unitsReporting}
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    );
                  })()}

                {isCompleted &&
                  expandData?.completedData &&
                  (() => {
                    const d = expandData.completedData;
                    const cols = [
                      'Final Outcome',
                      'Duration',
                      'Revenue added',
                      'Orders added',
                      // Still a growth-rate gap, not a total. Named differently from the two
                      // "added" columns beside it so the three are not read as the same quantity.
                      'Sessions gap',
                      'Test Period',
                    ];
                    return (
                      <div
                        style={{
                          border: `1px solid ${tokens.border}`,
                          borderRadius: tokens.radius.lg,
                          overflow: 'hidden',
                          background: tokens.surfaceBg,
                        }}
                      >
                        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                          <thead>
                            <tr
                              style={{
                                background: tokens.pageBg,
                                borderBottom: `1px solid ${tokens.border}`,
                                height: '36px',
                              }}
                            >
                              {cols.map((col) => (
                                <th
                                  key={col}
                                  style={{
                                    padding: '0 16px',
                                    textAlign: 'left',
                                    fontFamily: tokens.fontUI,
                                    fontSize: tokens.fontSize.xs,
                                    fontWeight: tokens.fontWeight.semibold,
                                    color: tokens.textSecondary,
                                    letterSpacing: '0.5px',
                                    textTransform: 'uppercase',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {col}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            <tr style={{ height: '44px' }}>
                              <td style={{ padding: '0 16px' }}>
                                <OutcomeBadge outcome={d.outcome} />
                              </td>
                              <td
                                style={{
                                  padding: '0 16px',
                                  fontFamily: tokens.fontUI,
                                  fontSize: tokens.fontSize.sm,
                                  fontWeight: tokens.fontWeight.regular,
                                  color: tokens.textPrimary,
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {d.duration}
                              </td>
                              <td style={{ padding: '0 16px' }}>
                                <AddedCell amount={d.revenueAdded} pct={d.revenueAddedPct} />
                              </td>
                              <td style={{ padding: '0 16px' }}>
                                <AddedCell
                                  amount={d.transactionsAdded}
                                  pct={d.transactionsAddedPct}
                                />
                              </td>
                              <td
                                style={{
                                  padding: '0 16px',
                                  fontFamily: tokens.fontUI,
                                  fontSize: tokens.fontSize.sm,
                                  fontWeight: tokens.fontWeight.semibold,
                                  color: liftColor(d.sessionsLift),
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {d.sessionsLift}
                              </td>
                              <td
                                style={{
                                  padding: '0 16px',
                                  fontFamily: tokens.fontUI,
                                  fontSize: tokens.fontSize.sm,
                                  fontWeight: tokens.fontWeight.regular,
                                  color: tokens.textPrimary,
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {d.period}
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    );
                  })()}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

const PAGE_SIZE = 20;

function PaginationBtn({
  children,
  disabled,
  onClick,
}: {
  children: React.ReactNode;
  disabled?: boolean;
  onClick?: () => void;
}) {
  const [hov, hovProps] = useHover();
  return (
    <button
      {...hovProps}
      disabled={disabled}
      onClick={onClick}
      style={{
        height: '28px',
        padding: '0 10px',
        borderRadius: tokens.radius.md,
        border: `1px solid ${tokens.border}`,
        background: hov && !disabled ? tokens.activeSurface : tokens.surfaceBg,
        color: tokens.textSecondary,
        fontFamily: tokens.fontUI,
        fontSize: tokens.fontSize.sm,
        fontWeight: tokens.fontWeight.medium,
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.4 : 1,
        transition: 'background 150ms',
      }}
    >
      {children}
    </button>
  );
}

interface TestListScreenProps {
  setCurrentScreen: (screen: string, test?: TestRow, hasData?: boolean) => void;
  tests: TestRow[];
  setTests: React.Dispatch<React.SetStateAction<TestRow[]>>;
  onEditDraft: (test: TestRow) => void;
}

export function TestListScreen({
  setCurrentScreen,
  tests,
  setTests,
  onEditDraft,
}: TestListScreenProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const autoOnly = searchParams.get('origin') === 'auto';
  const [search, setSearch] = useState('');
  const [statusFilter, setStatus] = useState('All Status');
  const [deleteTarget, setDelete] = useState<TestRow | null>(null);
  const [renameTarget, setRenameTarget] = useState<TestRow | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameSaving, setRenameSaving] = useState(false);
  const [renameError, setRenameError] = useState(false);
  const [showOutcomes, setShowOutcomes] = useState(false);
  const [expandedRows, setExpandedRows] = useState<Record<number, boolean>>({});
  const [loadError, setLoadError] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);

  useEffect(() => {
    (fetchTests() as Promise<{ success: boolean; data: AbTestListItem[] }>)
      .then((res) => {
        if (!res.success || !Array.isArray(res.data)) return;
        const apiRows = res.data.map(apiTestToRow);
        setTests((prev) => {
          const drafts = prev.filter((t) => t.status === 'Draft' && !t._apiId);
          return [...apiRows, ...drafts];
        });
      })
      .catch(() => setLoadError(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = tests.filter((t) => {
    const q = search.toLowerCase();
    const matchesSearch =
      t.name.toLowerCase().includes(q) ||
      t.client.toLowerCase().includes(q) ||
      t.website.toLowerCase().includes(q);
    const matchesStatus = statusFilter === 'All Status' || t.status === statusFilter;
    const matchesOrigin = !autoOnly || isAutoOriginTestName(t.name);
    return matchesSearch && matchesStatus && matchesOrigin;
  });

  function setAutoOnly(next: boolean) {
    const q = new URLSearchParams(searchParams);
    if (next) q.set('origin', 'auto');
    else q.delete('origin');
    setSearchParams(q, { replace: true });
    setCurrentPage(1);
  }

  function handleToggleOutcomes() {
    const next = !showOutcomes;
    setShowOutcomes(next);
    if (next) {
      const expanded: Record<number, boolean> = {};
      tests.forEach((t) => {
        if (t.status === 'Live' || t.status === 'Completed') expanded[t.id] = true;
      });
      setExpandedRows(expanded);
    } else {
      setExpandedRows({});
    }
  }

  function toggleRow(id: number) {
    setExpandedRows((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function handleRenameConfirm() {
    const target = renameTarget;
    const newName = renameValue.trim();
    if (!target || !target._apiId || !newName || renameSaving) return;
    if (newName === target.name) {
      setRenameTarget(null);
      return;
    }
    setRenameSaving(true);
    setRenameError(false);
    updateTest(target._apiId, { name: newName })
      .then((res) => {
        if (!res.success) throw new Error('rename failed');
        // Update the row name AND its cached draft (time-series reports read the name from
        // draft.testName), so the new name shows everywhere in-session without a refresh.
        setTests((prev) =>
          prev.map((t) =>
            t.id === target.id
              ? {
                  ...t,
                  name: newName,
                  draft: t.draft ? { ...t.draft, testName: newName } : t.draft,
                }
              : t,
          ),
        );
        setRenameTarget(null);
      })
      .catch(() => setRenameError(true))
      .finally(() => setRenameSaving(false));
  }

  return (
    <div style={{ padding: '40px 40px 60px' }}>
      {loadError && (
        <div
          style={{
            background: 'rgb(var(--ds-brand-error) / 0.07)',
            border: '1px solid rgb(var(--ds-brand-error) / 0.25)',
            borderRadius: tokens.radius.lg,
            padding: '10px 16px',
            marginBottom: '16px',
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.sm,
            color: tokens.dangerRed,
          }}
        >
          Failed to load tests from the server. Check server logs and refresh the page.
        </div>
      )}

      <div style={{ marginBottom: '24px' }}>
        <h1
          style={{
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.xl,
            fontWeight: tokens.fontWeight.semibold,
            color: tokens.textPrimary,
            letterSpacing: '-0.48px',
            lineHeight: 1.2,
          }}
        >
          A/B Testing Tool
        </h1>
        <p
          style={{
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.base,
            fontWeight: tokens.fontWeight.regular,
            color: tokens.textSecondary,
            letterSpacing: tokens.letterSpacing,
            marginTop: '6px',
          }}
        >
          Design, launch, and monitor split tests for client websites
        </p>
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: '16px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <div style={{ position: 'relative', width: '280px' }}>
            <div
              style={{
                position: 'absolute',
                left: '11px',
                top: '50%',
                transform: 'translateY(-50%)',
                display: 'flex',
                alignItems: 'center',
                pointerEvents: 'none',
              }}
            >
              <Search style={{ color: tokens.textSecondary }} size={16} strokeWidth={2} />
            </div>
            <input
              type="text"
              placeholder="Search tests..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setCurrentPage(1);
              }}
              style={{
                width: '100%',
                height: tokens.inputHeight,
                border: `1px solid ${tokens.border}`,
                borderRadius: tokens.radius.lg,
                padding: '0 12px 0 36px',
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.base,
                color: tokens.textPrimary,
                background: tokens.surfaceBg,
                outline: 'none',
              }}
            />
          </div>
          <div style={{ position: 'relative', width: '140px' }}>
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatus(e.target.value);
                setCurrentPage(1);
              }}
              style={{
                width: '100%',
                height: tokens.inputHeight,
                border: `1px solid ${tokens.border}`,
                borderRadius: tokens.radius.lg,
                padding: '0 28px 0 12px',
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.base,
                color: tokens.textSecondary,
                background: tokens.surfaceBg,
                outline: 'none',
                cursor: 'pointer',
                appearance: 'none',
                WebkitAppearance: 'none',
              }}
            >
              <option>All Status</option>
              <option>Draft</option>
              <option>Live</option>
              <option>Completed</option>
            </select>
            <div
              style={{
                position: 'absolute',
                right: '10px',
                top: '50%',
                transform: 'translateY(-50%)',
                pointerEvents: 'none',
              }}
            >
              <ChevronUp
                size={12}
                style={{ transform: 'rotate(180deg)', color: tokens.textSecondary }}
              />
            </div>
          </div>
          <OutcomesToggle checked={showOutcomes} onChange={handleToggleOutcomes} />
          <button
            type="button"
            onClick={() => setAutoOnly(!autoOnly)}
            title="Show only tests named Auto · (from auto-TS candidates)"
            style={{
              height: tokens.inputHeight,
              padding: '0 12px',
              borderRadius: tokens.radius.md,
              border: `1px solid ${autoOnly ? tokens.accentBlue : tokens.border}`,
              background: autoOnly ? 'rgb(var(--ds-brand-primary) / 0.08)' : tokens.surfaceBg,
              color: autoOnly ? tokens.accentBlue : tokens.textSecondary,
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.sm,
              fontWeight: tokens.fontWeight.medium,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            Auto only
          </button>
        </div>

        <Button
          variant="primary"
          icon={<Plus size={15} color="#fff" strokeWidth={2.5} />}
          onClick={() => setCurrentScreen('testIdentity')}
        >
          New Test
        </Button>
      </div>

      <div
        style={{
          background: tokens.surfaceBg,
          border: `1px solid ${tokens.border}`,
          borderRadius: tokens.radius.lg,
          overflowX: 'auto',
          overflowY: 'hidden',
        }}
      >
        <table
          style={{
            width: '100%',
            minWidth: '1060px',
            borderCollapse: 'collapse',
            tableLayout: 'fixed',
          }}
        >
          <colgroup>
            <col style={{ width: '40px' }} />
            <col />
            <col style={{ width: '16%' }} />
            <col style={{ width: '12%' }} />
            <col style={{ width: '9%' }} />
            <col style={{ width: '9%' }} />
            <col style={{ width: '112px' }} />
            <col style={{ width: '112px' }} />
            <col style={{ width: '176px' }} />
          </colgroup>
          <thead>
            <tr
              style={{
                background: tokens.pageBg,
                borderBottom: `1px solid ${tokens.border}`,
                height: '40px',
              }}
            >
              <th style={{ padding: 0 }} />
              {[
                'Test Name',
                'Client',
                'Website',
                'Type',
                'Status',
                'Start Date',
                'End Date',
                'Actions',
              ].map((h) => (
                <th
                  key={h}
                  style={{
                    padding: '0 16px',
                    textAlign: 'left',
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.xs,
                    fontWeight: tokens.fontWeight.semibold,
                    color: tokens.textSecondary,
                    letterSpacing: '0.5px',
                    textTransform: 'uppercase',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td
                  colSpan={9}
                  style={{
                    padding: '48px 16px',
                    textAlign: 'center',
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.base,
                    color: tokens.textSecondary,
                  }}
                >
                  No tests match your search.
                </td>
              </tr>
            ) : (
              filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE).map((test) => (
                <TestTableRow
                  key={test.id}
                  test={test}
                  expanded={!!expandedRows[test.id]}
                  onToggle={() => toggleRow(test.id)}
                  onDelete={setDelete}
                  onViewReport={() =>
                    setCurrentScreen(
                      test.type === 'Time Series' ? 'timeSeriesReport' : 'testReport',
                      test,
                      true,
                    )
                  }
                  onEditDraft={() => onEditDraft(test)}
                  onRename={(t) => {
                    setRenameError(false);
                    setRenameValue(t.name);
                    setRenameTarget(t);
                  }}
                />
              ))
            )}
          </tbody>
        </table>
      </div>

      {(() => {
        const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
        const pageStart = filtered.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
        const pageEnd = Math.min(currentPage * PAGE_SIZE, filtered.length);
        return (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginTop: '12px',
            }}
          >
            <span
              style={{
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.sm,
                fontWeight: tokens.fontWeight.regular,
                color: tokens.textSecondary,
              }}
            >
              {filtered.length === 0
                ? 'No tests'
                : `Showing ${pageStart}–${pageEnd} of ${filtered.length} test${filtered.length !== 1 ? 's' : ''}`}
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <PaginationBtn
                disabled={currentPage === 1}
                onClick={() => setCurrentPage((p) => p - 1)}
              >
                Previous
              </PaginationBtn>
              <span
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.sm,
                  fontWeight: tokens.fontWeight.medium,
                  color: tokens.textSecondary,
                  padding: '0 4px',
                }}
              >
                Page {currentPage} of {totalPages}
              </span>
              <PaginationBtn
                disabled={currentPage === totalPages}
                onClick={() => setCurrentPage((p) => p + 1)}
              >
                Next
              </PaginationBtn>
            </div>
          </div>
        );
      })()}

      {deleteTarget && (
        <DeleteModal
          testName={deleteTarget.name}
          onCancel={() => setDelete(null)}
          onConfirm={() => {
            const target = deleteTarget;
            setTests((prev) => prev.filter((t) => t.id !== target?.id));
            setDelete(null);
            if (target?._apiId) {
              deleteTest(target._apiId).catch(() => {});
            }
          }}
        />
      )}

      {renameTarget && (
        <Modal
          title="Rename Test"
          onClose={() => setRenameTarget(null)}
          actionsStyle={{ justifyContent: 'flex-end' }}
          actions={
            <>
              <ModalBtn onClick={() => setRenameTarget(null)}>Cancel</ModalBtn>
              <ModalBtn variant="primary" onClick={handleRenameConfirm}>
                {renameSaving ? 'Saving…' : 'Save'}
              </ModalBtn>
            </>
          }
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <label
              style={{
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.sm,
                fontWeight: tokens.fontWeight.medium,
                color: tokens.textSecondary,
              }}
            >
              Test name
            </label>
            <input
              autoFocus
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleRenameConfirm();
              }}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '9px 12px',
                borderRadius: tokens.radius.lg,
                border: `1px solid ${tokens.border}`,
                background: tokens.pageBg,
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.base,
                color: tokens.textPrimary,
              }}
            />
            {renameError && (
              <p
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.sm,
                  color: tokens.dangerRed,
                }}
              >
                Couldn&apos;t rename the test. Check server logs and try again.
              </p>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
