/* eslint-disable react-hooks/exhaustive-deps, react/prop-types, @typescript-eslint/ban-ts-comment */
// @ts-nocheck
import { useState, useEffect, useRef } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Building2,
  Globe,
  LayoutGrid,
  Calendar,
  TrendingUp,
  TrendingDown,
  Minus,
  Clock,
  CheckCircle2,
  StopCircle,
  AlertTriangle,
  Bell,
  Pencil,
  X,
  Check,
  Lock,
  BarChart2,
  FlaskConical,
  FileDown,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import html2canvas from 'html2canvas';
import jsPDF from 'jspdf';
import { tokens } from '../tokens';
import { Modal, ModalBtn } from '../components/Modal';
import { fetchTestReport, fetchTestYoy, runMonitoring, updateTest, endTest } from '../abApi';
import { liftVsCounterfactual } from '../incrementality';

const statusConfig = {
  'Trending Positive': {
    color: tokens.successGreen,
    bg: 'rgb(var(--ds-brand-success) / 0.08)',
    border: 'rgb(var(--ds-brand-success) / 0.3)',
    icon: 'TrendingUp',
  },
  'Trending Negative': {
    color: tokens.dangerRed,
    bg: 'rgb(var(--ds-brand-error) / 0.08)',
    border: 'rgb(var(--ds-brand-error) / 0.3)',
    icon: 'TrendingDown',
  },
  'Within Margin of Error': {
    color: tokens.warningAmber,
    bg: 'rgb(var(--ds-brand-warning) / 0.08)',
    border: 'rgb(var(--ds-brand-warning) / 0.3)',
    icon: 'Minus',
  },
  'Within margin of error': {
    color: tokens.warningAmber,
    bg: 'rgb(var(--ds-brand-warning) / 0.08)',
    border: 'rgb(var(--ds-brand-warning) / 0.3)',
    icon: 'Minus',
  },
  'Insufficient Data': {
    color: tokens.textSecondary,
    bg: tokens.activeSurface,
    border: tokens.border,
    icon: 'Clock',
  },
  'Statistically Significant': {
    color: tokens.accentBlue,
    bg: 'rgb(var(--ds-brand-primary) / 0.08)',
    border: 'rgb(var(--ds-brand-primary) / 0.3)',
    icon: 'CheckCircle2',
  },
  'Statistically significant': {
    color: tokens.accentBlue,
    bg: 'rgb(var(--ds-brand-primary) / 0.08)',
    border: 'rgb(var(--ds-brand-primary) / 0.3)',
    icon: 'CheckCircle2',
  },
};

const groupColors = {
  'Control Group': '#94a3b8',
  'Test Group 1': '#346ed9',
  'Test Group 2': '#7c3aed',
  'Test Group 3': '#d97706',
};

const ICON_MAP = { TrendingUp, TrendingDown, Minus, Clock, CheckCircle2 };

function buildInsights(
  numGroups: number,
  daysCurrent: number,
  nextAlertStr: string | null,
  daysEstimated = 42,
  apiMetrics: { name: string; rows: { liftPct?: number; status?: string }[] }[] | null = null,
  txnNoun = 'transactions',
) {
  const daysLine = `Test has run ${daysCurrent} of the estimated ${daysEstimated} days. Continue monitoring.`;
  const alertLine = nextAlertStr ? `Next Slack alert scheduled for ${nextAlertStr}.` : null;

  if (apiMetrics && apiMetrics.length > 0) {
    const revRow = apiMetrics.find((m) => m.name === 'Revenue')?.rows?.[0];
    const txnRow = apiMetrics.find((m) => m.name === 'Transactions')?.rows?.[0];
    const sesRow = apiMetrics.find((m) => m.name === 'Sessions')?.rows?.[0];
    const bullets = [];
    if (revRow?.liftPct != null && txnRow?.liftPct != null) {
      const revStr = `${revRow.liftPct >= 0 ? '+' : ''}${revRow.liftPct.toFixed(2)}%`;
      const txnStr = `${txnRow.liftPct >= 0 ? '+' : ''}${txnRow.liftPct.toFixed(2)}%`;
      bullets.push(
        `Test Group 1 is ${revRow.liftPct >= 0 ? 'outperforming' : 'underperforming'} control by ${revStr} on revenue and ${txnStr} on ${txnNoun}.`,
      );
    }
    if (revRow) {
      if (revRow.status?.toLowerCase().includes('statistically significant')) {
        bullets.push(
          'Revenue result is statistically significant — the confidence interval excludes zero.',
        );
      } else {
        bullets.push(
          `Revenue confidence interval has not yet excluded zero — results are directionally ${(revRow.liftPct ?? 0) >= 0 ? 'positive' : 'negative'} but not yet conclusive.`,
        );
      }
    }
    if (sesRow) {
      if (sesRow.status === 'Within Margin of Error' || sesRow.status === 'Insufficient Data') {
        bullets.push(
          'Sessions metric is within margin of error. More data needed before drawing conclusions.',
        );
      } else if (sesRow.liftPct != null) {
        bullets.push(
          `Sessions ${sesRow.liftPct >= 0 ? 'improved' : 'declined'} by ${sesRow.liftPct >= 0 ? '+' : ''}${sesRow.liftPct.toFixed(2)}%.`,
        );
      }
    }
    bullets.push(daysLine);
    if (alertLine) bullets.push(alertLine);
    return bullets;
  }

  if (numGroups <= 2) {
    const bullets = [
      'Results are still accumulating — no conclusive signal yet.',
      'Revenue confidence interval has not yet excluded zero — results are directionally positive but not yet conclusive.',
      'Sessions metric is within margin of error. More data needed before drawing conclusions.',
      daysLine,
    ];
    if (alertLine) bullets.push(alertLine);
    return bullets;
  }
  return [
    'Results are still accumulating across all test groups — no conclusive signal yet.',
    'Test Group 2 is within margin of error across all metrics.',
    'Revenue confidence intervals have not yet excluded zero — results are directionally positive but not yet conclusive.',
    'Sessions metric is within margin of error for both test groups. More data needed.',
    daysLine,
  ];
}

const CHART_DEFS = [
  {
    key: 'revenue',
    label: 'Revenue',
    yFmt: (v: number) => '$' + (v / 1000).toFixed(0) + 'k',
    tooltipFmt: (v: number) => '$' + Math.round(v).toLocaleString(),
  },
  {
    key: 'sessions',
    label: 'Sessions',
    yFmt: (v: number) => (v / 1000).toFixed(0) + 'k',
    tooltipFmt: (v: number) => Math.round(v).toLocaleString(),
  },
  {
    key: 'transactions',
    label: 'Transactions',
    yFmt: (v: number) => Math.round(v).toString(),
    tooltipFmt: (v: number) => Math.round(v).toLocaleString(),
  },
];

// #779 Tier-3: this monitoring report is written in GA4/revenue terms. For a Google Ads split the
// metric is Google Ads conversion value / conversions, so relabel both the metric labels and the
// prose wording for that source only (GA4 path untouched).
function gaMetricLabel(label: string, isGoogleAds: boolean, isGa4Product = false): string {
  if (isGoogleAds) {
    if (label === 'Revenue') return 'Conversion value';
    // Callers may pass either wording: geo reads "Transactions", product reads "Items"
    // (txnLabel). Both are Google Ads conversions.
    if (label === 'Transactions' || label === 'Items') return 'Conversions';
    return label;
  }
  // GA4 product split: the "Transactions" metric is GA4 itemsPurchased (units), not orders. Geo and
  // time-series use event-scoped transactions (real orders), so they keep the "Transactions" label.
  if (isGa4Product && label === 'Transactions') return 'Items';
  return label;
}
function relabelGoogleAds(text: string): string {
  return text
    .replace(/Revenue/g, 'Conversion value')
    .replace(/revenue/g, 'conversion value')
    .replace(/Transactions/g, 'Conversions')
    .replace(/transactions/g, 'conversions')
    .replace(/\bOrders\b/g, 'Conversions')
    .replace(/\borders\b/g, 'conversions');
}
// GA4 product split prose: "transactions"/"orders" → "items" (itemsPurchased). Revenue wording is
// left as-is (itemRevenue is still revenue).
function relabelGa4Product(text: string): string {
  return text
    .replace(/Transactions/g, 'Items')
    .replace(/transactions/g, 'items')
    .replace(/\bOrders\b/g, 'Items')
    .replace(/\borders\b/g, 'items')
    .replace(/\border volume\b/g, 'item volume')
    .replace(/\bmore orders\b/g, 'more items');
}

const API_GROUP_COLORS = ['#94a3b8', '#346ed9', '#7c3aed', '#d97706'];
// Lighter shades for Last Year series — visually distinct from This Year
const API_GROUP_COLORS_YOY = ['#e2e8f0', '#93c5fd', '#ddd6fe', '#fde68a'];

function buildApiSeries(apiChartData, chartKey, rd) {
  if (!apiChartData || !rd) return null;
  const seriesData = apiChartData[chartKey];
  if (!seriesData) return null;
  const activeGroups = rd.groups.filter((g) => g.groupRole !== 'holdout');
  return seriesData.map((data, i) => ({
    data,
    color: API_GROUP_COLORS[i] || tokens.accentBlue,
    label: activeGroups[i]?.groupLabel || `Group ${i + 1}`,
  }));
}

function buildApiYoySeries(apiChartData, yoyChartData, chartKey, rd) {
  if (!apiChartData || !yoyChartData) return null;
  const currArrays = apiChartData[chartKey];
  const yoyArrays = yoyChartData[chartKey];
  if (!currArrays || !yoyArrays) return null;
  const activeGroups = rd.groups.filter((g) => g.groupRole !== 'holdout');
  const series = [];
  activeGroups.forEach((g, i) => {
    series.push({
      data: currArrays[i] || [],
      color: API_GROUP_COLORS[i] || tokens.accentBlue,
      label: `${g.groupLabel} (This Year)`,
      dashArray: null,
      opacity: 1,
    });
    series.push({
      data: yoyArrays[i] || [],
      color: API_GROUP_COLORS_YOY[i] || '#93c5fd',
      label: `${g.groupLabel} (Last Year)`,
      dashArray: '6,3',
      opacity: 0.9,
    });
  });
  return series;
}

function buildApiYoyLegendGroups(rd) {
  if (!rd) return [];
  const activeGroups = rd.groups.filter((g) => g.groupRole !== 'holdout');
  const result = [];
  activeGroups.forEach((g, i) => {
    result.push({
      label: `${g.groupLabel} (This Year)`,
      color: API_GROUP_COLORS[i] || tokens.accentBlue,
      dashed: false,
    });
    result.push({
      label: `${g.groupLabel} (Last Year)`,
      color: API_GROUP_COLORS_YOY[i] || '#93c5fd',
      dashed: true,
    });
  });
  return result;
}

function buildYoyChartData(yoyApiData, currentDates, reportApiData) {
  if (!yoyApiData || !currentDates || !currentDates.length) return null;
  const groupIds = reportApiData.groups.filter((g) => g.groupRole !== 'holdout').map((g) => g.id);
  // Map prior-year dates to current-year dates by day offset from test start
  const testStartMs = new Date(yoyApiData.testStartDate).getTime();
  const yoyStartMs = new Date(yoyApiData.testStartDate);
  yoyStartMs.setFullYear(yoyStartMs.getFullYear() - 1);
  const yoyStartTime = yoyStartMs.getTime();

  const byDateGroup = {};
  yoyApiData.snapshots.forEach((s) => {
    byDateGroup[`${s.date}_${s.groupId}`] = s;
  });

  // Align: for each current date, find the corresponding prior-year date
  const alignedDates = currentDates.map((d) => {
    const offset = new Date(d).getTime() - testStartMs;
    const yoyDate = new Date(yoyStartTime + offset);
    return yoyDate.toISOString().split('T')[0];
  });

  return {
    revenue: groupIds.map((gid) =>
      alignedDates.map((d) => byDateGroup[`${d}_${gid}`]?.revenue ?? null),
    ),
    transactions: groupIds.map((gid) =>
      alignedDates.map((d) => byDateGroup[`${d}_${gid}`]?.transactions ?? null),
    ),
    sessions: groupIds.map((gid) =>
      alignedDates.map((d) => byDateGroup[`${d}_${gid}`]?.sessions ?? null),
    ),
  };
}

// Returns overall YoY lift % across all active groups for a given metric key (null if no data)
function computeYoyLift(apiChartData, yoyChartData, metricKey) {
  if (!apiChartData || !yoyChartData) return null;
  const currArrays = apiChartData[metricKey];
  const yoyArrays = yoyChartData[metricKey];
  if (!currArrays?.length || !yoyArrays?.length) return null;
  let currTotal = 0,
    yoyTotal = 0;
  currArrays.forEach((arr) =>
    (arr || []).forEach((v) => {
      if (v != null) currTotal += v;
    }),
  );
  yoyArrays.forEach((arr) =>
    (arr || []).forEach((v) => {
      if (v != null) yoyTotal += v;
    }),
  );
  if (!yoyTotal) return null;
  return ((currTotal - yoyTotal) / yoyTotal) * 100;
}

// Returns per-group YoY lift % array (index matches active groups; null entry if no prior-year data)
function computeYoyGroupLifts(apiChartData, yoyChartData, metricKey) {
  if (!apiChartData || !yoyChartData) return null;
  const currArrays = apiChartData[metricKey];
  const yoyArrays = yoyChartData[metricKey];
  if (!currArrays?.length || !yoyArrays?.length) return null;
  return currArrays.map((arr, i) => {
    const yoyArr = yoyArrays[i] || [];
    const curr = (arr || []).filter((v) => v != null).reduce((s, v) => s + v, 0);
    const yoy = yoyArr.filter((v) => v != null).reduce((s, v) => s + v, 0);
    if (!yoy) return null;
    return ((curr - yoy) / yoy) * 100;
  });
}

const MODAL_DAYS = [
  { key: 'mon', label: 'Mon' },
  { key: 'tue', label: 'Tue' },
  { key: 'wed', label: 'Wed' },
  { key: 'thu', label: 'Thu' },
  { key: 'fri', label: 'Fri' },
  { key: 'sat', label: 'Sat' },
  { key: 'sun', label: 'Sun' },
];

// ── Calendar helpers ──────────────────────────────────────────────────────────

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const DAY_LABELS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

function buildCalendarCells(year, month) {
  const firstWeekday = new Date(year, month - 1, 1).getDay();
  const daysInMonth = new Date(year, month, 0).getDate();
  const daysInPrev = new Date(year, month - 1, 0).getDate();
  const cells = [];
  for (let i = firstWeekday - 1; i >= 0; i--) {
    const m = month === 1 ? 12 : month - 1;
    const y = month === 1 ? year - 1 : year;
    cells.push({ day: daysInPrev - i, month: m, year: y, faded: true });
  }
  for (let d = 1; d <= daysInMonth; d++) cells.push({ day: d, month, year, faded: false });
  const remaining = 42 - cells.length;
  for (let d = 1; d <= remaining; d++) {
    const m = month === 12 ? 1 : month + 1;
    const y = month === 12 ? year + 1 : year;
    cells.push({ day: d, month: m, year: y, faded: true });
  }
  return cells;
}

function formatDisplayDate(dateStr) {
  const [year, month, day] = dateStr.split('-').map(Number);
  return `${MONTH_NAMES[month - 1]} ${String(day).padStart(2, '0')}, ${year}`;
}

// ── DatePicker ────────────────────────────────────────────────────────────────

function DatePicker({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const triggerRef = useRef(null);
  const calendarRef = useRef(null);
  const [calPos, setCalPos] = useState({ top: 0, left: 0 });

  const [selYear, selMonth] = value.split('-').map(Number);
  const [viewYear, setViewYear] = useState(selYear);
  const [viewMonth, setViewMonth] = useState(selMonth);

  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  useEffect(() => {
    if (!open) return;
    function onOutside(e) {
      if (
        triggerRef.current &&
        !triggerRef.current.contains(e.target) &&
        calendarRef.current &&
        !calendarRef.current.contains(e.target)
      ) {
        setOpen(false);
        setFocused(false);
      }
    }
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [open]);

  function handleToggle() {
    if (!open && triggerRef.current) {
      const r = triggerRef.current.getBoundingClientRect();
      setCalPos({ top: r.bottom + 4, left: r.left });
    }
    setOpen((o) => !o);
    setFocused(true);
  }

  function prevMonth() {
    if (viewMonth === 1) {
      setViewMonth(12);
      setViewYear((y) => y - 1);
    } else setViewMonth((m) => m - 1);
  }
  function nextMonth() {
    if (viewMonth === 12) {
      setViewMonth(1);
      setViewYear((y) => y + 1);
    } else setViewMonth((m) => m + 1);
  }
  function selectDay(cell) {
    if (cell.faded) return;
    const d = `${cell.year}-${String(cell.month).padStart(2, '0')}-${String(cell.day).padStart(2, '0')}`;
    onChange(d);
    setOpen(false);
    setFocused(false);
  }

  const cells = buildCalendarCells(viewYear, viewMonth);

  return (
    <div style={{ position: 'relative' }}>
      <div
        ref={triggerRef}
        onClick={handleToggle}
        style={{
          width: '100%',
          height: tokens.inputHeight,
          boxSizing: 'border-box',
          border: `1px solid ${open || focused ? tokens.accentBlue : tokens.border}`,
          borderRadius: tokens.radius.lg,
          padding: '0 12px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontFamily: tokens.fontUI,
          fontSize: tokens.fontSize.base,
          color: tokens.textPrimary,
          background: tokens.surfaceBg,
          cursor: 'pointer',
          userSelect: 'none',
          transition: 'border-color 150ms',
        }}
      >
        <span>{formatDisplayDate(value)}</span>
        <Calendar style={{ color: tokens.textSecondary }} size={16} strokeWidth={1.75} />
      </div>

      {open && (
        <div
          ref={calendarRef}
          style={{
            position: 'fixed',
            top: calPos.top,
            left: calPos.left,
            zIndex: 500,
            background: tokens.surfaceBg,
            border: `1px solid ${tokens.border}`,
            borderRadius: tokens.radius.lg,
            boxShadow: '0 4px 16px rgba(0,0,0,0.12)',
            width: '280px',
            padding: '16px',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: '12px',
            }}
          >
            <button
              onClick={prevMonth}
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                padding: '4px',
                display: 'flex',
                borderRadius: tokens.radius.md,
              }}
            >
              <ChevronLeft style={{ color: tokens.textSecondary }} size={16} strokeWidth={2} />
            </button>
            <span
              style={{
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.base,
                fontWeight: tokens.fontWeight.semibold,
                color: tokens.textPrimary,
              }}
            >
              {MONTH_NAMES[viewMonth - 1]} {viewYear}
            </span>
            <button
              onClick={nextMonth}
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                padding: '4px',
                display: 'flex',
                borderRadius: tokens.radius.md,
              }}
            >
              <ChevronRight style={{ color: tokens.textSecondary }} size={16} strokeWidth={2} />
            </button>
          </div>
          <div
            style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 36px)', marginBottom: '4px' }}
          >
            {DAY_LABELS.map((d) => (
              <div
                key={d}
                style={{
                  width: '36px',
                  textAlign: 'center',
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.hint,
                  fontWeight: tokens.fontWeight.medium,
                  color: tokens.textSecondary,
                }}
              >
                {d}
              </div>
            ))}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 36px)' }}>
            {cells.map((cell, i) => {
              const cellStr = `${cell.year}-${String(cell.month).padStart(2, '0')}-${String(cell.day).padStart(2, '0')}`;
              const isSel = cellStr === value;
              const isToday = cellStr === todayStr && !cell.faded;
              return (
                <div
                  key={i}
                  onClick={() => selectDay(cell)}
                  style={{
                    width: '36px',
                    height: '36px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: tokens.radius.md,
                    cursor: cell.faded ? 'default' : 'pointer',
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.base,
                    fontWeight: isSel ? tokens.fontWeight.semibold : tokens.fontWeight.regular,
                    color: cell.faded
                      ? tokens.border
                      : isSel
                        ? '#ffffff'
                        : isToday
                          ? tokens.accentBlue
                          : tokens.textPrimary,
                    background: isSel ? tokens.accentBlue : 'transparent',
                    border: isToday && !isSel ? `1px solid ${tokens.accentBlue}` : 'none',
                    boxSizing: 'border-box',
                    transition: 'background 100ms',
                  }}
                  onMouseEnter={(e) => {
                    if (!cell.faded && !isSel)
                      e.currentTarget.style.background = tokens.activeSurface;
                  }}
                  onMouseLeave={(e) => {
                    if (!cell.faded && !isSel) e.currentTarget.style.background = 'transparent';
                  }}
                >
                  {cell.day}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Shared UI Components ──────────────────────────────────────────────────────

function StatusPill({ status }) {
  const cfg = statusConfig[status] || statusConfig['Insufficient Data'];
  const Icon = ICON_MAP[cfg.icon];
  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '5px',
        background: cfg.bg,
        border: `1px solid ${cfg.border}`,
        borderRadius: '99px',
        padding: '3px 10px',
        whiteSpace: 'nowrap',
      }}
    >
      <Icon style={{ color: cfg.color }} size={12} strokeWidth={2} />
      <span
        style={{
          fontFamily: tokens.fontUI,
          fontSize: tokens.fontSize.hint,
          fontWeight: tokens.fontWeight.medium,
          color: cfg.color,
        }}
      >
        {status}
      </span>
    </div>
  );
}

// Format a percent so small magnitudes don't collapse to "0.0%" (e.g. -0.04%, not -0.0%).
function fmtPctAdaptive(v) {
  const n = Number(v) || 0;
  const a = Math.abs(n);
  const dp = a > 0 && a < 0.1 ? (a < 0.01 ? 3 : 2) : 1;
  return (n >= 0 ? '+' : '-') + a.toFixed(dp) + '%';
}
// Below this absolute %, an effect is practically negligible (noise-level) — even if a highly
// powered test flags it "statistically significant".
const NEGLIGIBLE_PCT = 0.1;
function isSigLabel(s) {
  return (s || '').toLowerCase().includes('statistically significant');
}

function CICell({ lower, upper }) {
  const fmtBound = fmtPctAdaptive;
  const colorOf = (v) =>
    v > 0 ? tokens.successGreen : v < 0 ? tokens.dangerRed : tokens.textSecondary;
  return (
    <span style={{ fontFamily: tokens.fontUI, fontSize: tokens.fontSize.base }}>
      <span style={{ color: colorOf(lower) }}>{fmtBound(lower)}</span>
      <span style={{ color: tokens.textSecondary }}> to </span>
      <span style={{ color: colorOf(upper) }}>{fmtBound(upper)}</span>
    </span>
  );
}

function LiftBadge({ label }) {
  const isNeg = label && (label.startsWith('-') || label.startsWith('−'));
  const color = isNeg ? tokens.dangerRed : tokens.successGreen;
  const bg = isNeg ? 'rgb(var(--ds-brand-error) / 0.08)' : 'rgb(var(--ds-brand-success) / 0.08)';
  const border = isNeg
    ? '1px solid rgb(var(--ds-brand-error) / 0.2)'
    : '1px solid rgb(var(--ds-brand-success) / 0.2)';
  return (
    <span
      style={{
        background: bg,
        border,
        borderRadius: '99px',
        padding: '2px 8px',
        fontFamily: tokens.fontUI,
        fontSize: tokens.fontSize.hint,
        fontWeight: tokens.fontWeight.semibold,
        color,
      }}
    >
      {label}
    </span>
  );
}

function ChartLegend({ groups }) {
  return (
    <div style={{ display: 'flex', gap: '16px', marginBottom: '12px', flexWrap: 'wrap' }}>
      {groups.map(({ label, color, dashed }) => (
        <div key={label} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          {dashed ? (
            <svg width="16" height="2" style={{ flexShrink: 0, overflow: 'visible' }}>
              <line
                style={{ stroke: color }}
                x1="0"
                y1="1"
                x2="16"
                y2="1"
                strokeWidth="2"
                strokeDasharray="4,2"
                opacity="0.6"
              />
            </svg>
          ) : (
            <div
              style={{
                width: '16px',
                height: '2px',
                borderRadius: '1px',
                background: color,
                flexShrink: 0,
              }}
            />
          )}
          <span
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.hint,
              color: tokens.textSecondary,
            }}
          >
            {label}
          </span>
        </div>
      ))}
    </div>
  );
}

function HeaderBtn({ icon: Icon, label, onClick, danger }) {
  const [hov, setHov] = useState(false);
  const borderColor = hov ? (danger ? tokens.dangerRed : tokens.accentBlue) : tokens.border;
  const textColor = hov ? (danger ? tokens.dangerRed : tokens.accentBlue) : tokens.textSecondary;
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        height: '32px',
        padding: '0 12px',
        border: `1px solid ${borderColor}`,
        borderRadius: tokens.radius.md,
        background: tokens.surfaceBg,
        color: textColor,
        fontFamily: tokens.fontUI,
        fontSize: tokens.fontSize.sm,
        fontWeight: tokens.fontWeight.medium,
        cursor: 'pointer',
        transition: 'border-color 150ms, color 150ms',
      }}
    >
      <Icon style={{ color: textColor }} size={14} strokeWidth={2} />
      {label}
    </button>
  );
}

function ExportPDFBtn({ exporting, onClick }) {
  const [hov, setHov] = useState(false);
  const borderColor = hov && !exporting ? tokens.accentBlue : tokens.border;
  const textColor = hov && !exporting ? tokens.accentBlue : tokens.textSecondary;
  return (
    <button
      onClick={exporting ? undefined : onClick}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        height: '32px',
        padding: '0 12px',
        border: `1px solid ${borderColor}`,
        borderRadius: tokens.radius.md,
        background: tokens.surfaceBg,
        color: textColor,
        fontFamily: tokens.fontUI,
        fontSize: tokens.fontSize.sm,
        fontWeight: tokens.fontWeight.medium,
        cursor: exporting ? 'wait' : 'pointer',
        opacity: exporting ? 0.6 : 1,
        transition: 'border-color 150ms, color 150ms',
      }}
    >
      {exporting ? (
        <Loader2
          size={14}
          strokeWidth={2}
          style={{ animation: 'spinIcon 1s linear infinite', color: textColor }}
        />
      ) : (
        <FileDown style={{ color: textColor }} size={14} strokeWidth={2} />
      )}
      {exporting ? 'Exporting…' : 'Export PDF'}
    </button>
  );
}

function RefreshBtn({ refreshing, onClick }) {
  const [hov, setHov] = useState(false);
  const borderColor = hov && !refreshing ? tokens.accentBlue : tokens.border;
  const textColor = hov && !refreshing ? tokens.accentBlue : tokens.textSecondary;
  return (
    <button
      onClick={refreshing ? undefined : onClick}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        height: '32px',
        padding: '0 12px',
        border: `1px solid ${borderColor}`,
        borderRadius: tokens.radius.md,
        background: tokens.surfaceBg,
        color: textColor,
        fontFamily: tokens.fontUI,
        fontSize: tokens.fontSize.sm,
        fontWeight: tokens.fontWeight.medium,
        cursor: refreshing ? 'wait' : 'pointer',
        opacity: refreshing ? 0.6 : 1,
        transition: 'border-color 150ms, color 150ms',
      }}
    >
      {refreshing ? (
        <Loader2
          size={14}
          strokeWidth={2}
          style={{ animation: 'spinIcon 1s linear infinite', color: textColor }}
        />
      ) : (
        <RefreshCw style={{ color: textColor }} size={14} strokeWidth={2} />
      )}
      {refreshing ? 'Refreshing…' : 'Refresh Data'}
    </button>
  );
}

// ── Line Chart ────────────────────────────────────────────────────────────────

function useContainerWidth(ref) {
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver((entries) => setW(Math.floor(entries[0].contentRect.width)));
    ro.observe(ref.current);
    setW(Math.floor(ref.current.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, []);
  return w;
}

function smoothPath(pts) {
  // Split into contiguous non-null segments so gaps (null points) appear as breaks
  const segments = [];
  let current = [];
  pts.forEach((p) => {
    if (p == null) {
      if (current.length) segments.push(current);
      current = [];
    } else current.push(p);
  });
  if (current.length) segments.push(current);

  return segments
    .map((seg) => {
      if (seg.length === 0) return '';
      if (seg.length === 1) return `M ${seg[0].x.toFixed(1)},${seg[0].y.toFixed(1)}`;
      const d = [`M ${seg[0].x.toFixed(1)},${seg[0].y.toFixed(1)}`];
      for (let i = 1; i < seg.length; i++) {
        const p = seg[i - 1],
          c = seg[i];
        const mx = ((p.x + c.x) / 2).toFixed(1);
        d.push(
          `C ${mx},${p.y.toFixed(1)} ${mx},${c.y.toFixed(1)} ${c.x.toFixed(1)},${c.y.toFixed(1)}`,
        );
      }
      return d.join(' ');
    })
    .join(' ');
}

// Parse a chart label into milliseconds. Handles both "Jan 7" (mock) and "YYYY-MM-DD" (API).
const LABEL_MONTHS = {
  Jan: 0,
  Feb: 1,
  Mar: 2,
  Apr: 3,
  May: 4,
  Jun: 5,
  Jul: 6,
  Aug: 7,
  Sep: 8,
  Oct: 9,
  Nov: 10,
  Dec: 11,
};
const LABEL_MONTH_NAMES = [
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
function parseLabelMs(label) {
  if (!label) return NaN;
  if (label.includes('-')) {
    const [y, m, d] = label.split('-').map(Number);
    return new Date(y, m - 1, d).getTime();
  }
  const [m, d] = label.split(' ');
  return new Date(2026, LABEL_MONTHS[m], parseInt(d, 10)).getTime();
}
function fmtLabelMs(ms) {
  const d = new Date(ms);
  return `${LABEL_MONTH_NAMES[d.getMonth()]} ${d.getDate()}`;
}

function LineChart({ series, dataLabels, height, yFmt, tooltipFmt }) {
  const containerRef = useRef(null);
  const cWidth = useContainerWidth(containerRef);
  // hoverX: raw pixel x within the SVG, null when mouse is outside
  const [hoverX, setHoverX] = useState(null);

  if (cWidth === 0) return <div ref={containerRef} style={{ width: '100%', height }} />;

  const W = cWidth,
    H = height;
  const ML = 56,
    MR = 12,
    MT = 8,
    MB = 24;
  const cw = W - ML - MR,
    ch = H - MT - MB;

  const allVals = series.flatMap((s) => s.data).filter((v) => v != null);
  if (!allVals.length) return <div ref={containerRef} style={{ width: '100%', height }} />;
  const rawMin = Math.min(...allVals),
    rawMax = Math.max(...allVals);
  const pad = (rawMax - rawMin) * 0.14;
  const yMin = rawMin - pad,
    yMax = rawMax + pad;

  const n = series[0].data.length;
  const xOf = (i) => ML + (i / (n - 1)) * cw;
  const yOf = (v) => MT + (1 - (v - yMin) / (yMax - yMin)) * ch;
  const gridVals = [0, 1, 2, 3].map((i) => yMin + (i / 3) * (yMax - yMin));
  const xTickIdxs = [0, Math.floor((n - 1) / 2), n - 1];

  function handleMouseMove(e) {
    const rect = e.currentTarget.getBoundingClientRect();
    setHoverX(e.clientX - rect.left);
  }
  function handleMouseLeave() {
    setHoverX(null);
  }

  // Fractional index: 0.0 … n-1 mapped continuously to the chart x range
  const fracIdx =
    hoverX !== null ? Math.max(0, Math.min(n - 1, ((hoverX - ML) / cw) * (n - 1))) : null;

  // Nearest integer index for dot highlights only
  const nearestIdx = fracIdx !== null ? Math.round(fracIdx) : null;

  // Interpolation helpers
  const lo = fracIdx !== null ? Math.floor(fracIdx) : 0;
  const hi = fracIdx !== null ? Math.min(n - 1, lo + 1) : 0;
  const t = fracIdx !== null ? fracIdx - lo : 0;

  // Guideline follows the raw mouse x, clamped to chart bounds
  const guideX = hoverX !== null ? Math.max(ML, Math.min(ML + cw, hoverX)) : null;
  const isRightHalf = hoverX !== null && hoverX > W / 2;

  // Continuously interpolated date label
  let tooltipDate = '';
  if (fracIdx !== null && dataLabels) {
    const ms = parseLabelMs(dataLabels[lo]) * (1 - t) + parseLabelMs(dataLabels[hi]) * t;
    tooltipDate = fmtLabelMs(ms);
  }

  // Continuously interpolated values, one per series (null when either bracket is missing)
  const tooltipValues =
    fracIdx !== null
      ? series.map((s) => {
          const lv = s.data[lo],
            hv = s.data[hi];
          return lv != null && hv != null ? lv * (1 - t) + hv * t : null;
        })
      : [];

  return (
    <div ref={containerRef} style={{ width: '100%', position: 'relative' }}>
      <svg
        width={W}
        height={H}
        style={{ display: 'block', overflow: 'visible', cursor: 'crosshair' }}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
      >
        {/* Grid lines */}
        {gridVals.map((v, i) => (
          <line
            style={{ stroke: tokens.divider }}
            key={i}
            x1={ML}
            y1={yOf(v)}
            x2={ML + cw}
            y2={yOf(v)}
            strokeWidth={1}
          />
        ))}
        {/* Y-axis labels */}
        {gridVals.map((v, i) => (
          <text
            key={i}
            x={ML - 6}
            y={yOf(v) + 4}
            textAnchor="end"
            style={{ fontFamily: tokens.fontUI, fontSize: '11px', fill: tokens.textSecondary }}
          >
            {yFmt(v)}
          </text>
        ))}
        {/* Vertical guide — tracks raw mouse x continuously */}
        {guideX !== null && (
          <line
            style={{ stroke: tokens.border }}
            x1={guideX}
            y1={MT}
            x2={guideX}
            y2={MT + ch}
            strokeWidth={1}
            strokeDasharray="4,2"
          />
        )}
        {/* Series lines + dots */}
        {series.map((s, si) => {
          const pts = s.data.map((v, i) => (v != null ? { x: xOf(i), y: yOf(v) } : null));
          const lastPt = [...pts].reverse().find((p) => p != null);
          // Interpolated y position for the hover dot — glides smoothly along the line
          const tv = tooltipValues[si];
          const hoverDotY = fracIdx !== null && tv != null ? yOf(tv) : null;
          const seriesOpacity = s.opacity !== undefined ? s.opacity : 1;
          return (
            <g key={si} opacity={seriesOpacity}>
              <path
                style={{ stroke: s.color }}
                d={smoothPath(pts)}
                fill="none"
                strokeWidth={2}
                strokeDasharray={s.dashArray || undefined}
              />
              {/* Endpoint dot — only for solid lines */}
              {!s.dashArray && lastPt && (
                <circle style={{ fill: s.color }} cx={lastPt.x} cy={lastPt.y} r={3} />
              )}
              {/* Hover dot — follows guideX horizontally, interpolated y vertically */}
              {hoverDotY !== null && !s.dashArray && (
                <circle style={{ fill: s.color }} cx={guideX} cy={hoverDotY} r={5} />
              )}
            </g>
          );
        })}
        {/* X-axis tick labels */}
        {dataLabels &&
          xTickIdxs.map((idx, i) => (
            <text
              key={i}
              x={xOf(idx)}
              y={H - 4}
              textAnchor={i === 0 ? 'start' : i === xTickIdxs.length - 1 ? 'end' : 'middle'}
              style={{ fontFamily: tokens.fontUI, fontSize: '11px', fill: tokens.textSecondary }}
            >
              {dataLabels[idx]}
            </text>
          ))}
      </svg>

      {/* Tooltip — date + values fully interpolated, no snapping */}
      {fracIdx !== null && (
        <div
          style={{
            position: 'absolute',
            top: MT + 8,
            ...(isRightHalf ? { right: W - guideX + 12 } : { left: guideX + 12 }),
            background: tokens.surfaceBg,
            border: `1px solid ${tokens.border}`,
            borderRadius: tokens.radius.lg,
            padding: '10px 14px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
            zIndex: 20,
            minWidth: '160px',
            pointerEvents: 'none',
          }}
        >
          <p
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.hint,
              fontWeight: tokens.fontWeight.semibold,
              color: tokens.textPrimary,
              marginBottom: '6px',
            }}
          >
            {tooltipDate}
          </p>
          {series.map((s, si) => (
            <div
              key={s.label}
              style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '3px' }}
            >
              <div
                style={{
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  background: s.color,
                  flexShrink: 0,
                }}
              />
              <span
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.sm,
                  color: tokens.textPrimary,
                  flex: 1,
                }}
              >
                {s.label}
              </span>
              <span
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.sm,
                  fontWeight: tokens.fontWeight.semibold,
                  color: tooltipValues[si] != null ? tokens.textPrimary : tokens.textSecondary,
                }}
              >
                {tooltipValues[si] != null
                  ? tooltipFmt
                    ? tooltipFmt(tooltipValues[si])
                    : Math.round(tooltipValues[si])
                  : '—'}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── DiD Trend Chart ───────────────────────────────────────────────────────────

function DiDChart({ height = 200, values = [], ciUpper = [], ciLower = [] }) {
  const containerRef = useRef(null);
  const cWidth = useContainerWidth(containerRef);
  const [hoverIdx, setHoverIdx] = useState(null);

  if (cWidth === 0) return <div ref={containerRef} style={{ width: '100%', height }} />;

  const W = cWidth,
    H = height;
  const n = values.length;
  const ML = 48,
    MR = 16,
    MT = 16,
    MB = n > 15 ? 56 : 32; // extra bottom margin for rotated labels
  const cw = W - ML - MR,
    ch = H - MT - MB;

  const allVals = [...values, ...ciUpper, ...ciLower];
  const rawMin = Math.min(...allVals),
    rawMax = Math.max(...allVals);
  const pad = (rawMax - rawMin) * 0.12;
  const yMin = rawMin - pad,
    yMax = rawMax + pad;

  const xOf = (i) => ML + (i / (n - 1)) * cw;
  const yOf = (v) => MT + (1 - (v - yMin) / (yMax - yMin)) * ch;
  const y0 = yOf(0);

  const gridVals = [0, 1, 2, 3].map((k) => yMin + (k / 3) * (yMax - yMin));

  const upper = ciUpper.map((v, i) => `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`);
  const lower = [...ciLower]
    .reverse()
    .map((v, i, arr) => `${xOf(arr.length - 1 - i).toFixed(1)},${yOf(v).toFixed(1)}`);
  const areaPath = `M ${upper.join(' L ')} L ${lower.join(' L ')} Z`;

  const didPts = values.map((v, i) => ({ x: xOf(i), y: yOf(v) }));
  const didPath = smoothPath(didPts);

  function handleMouseMove(e) {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left - ML;
    const idx = Math.round(mx / (cw / (n - 1)));
    setHoverIdx(idx >= 0 && idx < n ? idx : null);
  }

  const isRightHalf = hoverIdx !== null && hoverIdx >= n / 2;

  return (
    <div ref={containerRef} style={{ position: 'relative', width: '100%' }}>
      <svg
        width={W}
        height={H}
        style={{ display: 'block', overflow: 'visible', cursor: 'crosshair' }}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        {gridVals.map((v, i) => (
          <line
            style={{ stroke: tokens.divider }}
            key={i}
            x1={ML}
            x2={ML + cw}
            y1={yOf(v).toFixed(1)}
            y2={yOf(v).toFixed(1)}
            strokeWidth={1}
          />
        ))}
        {y0 >= MT && y0 <= H - MB && (
          <line
            style={{ stroke: tokens.border }}
            x1={ML}
            x2={ML + cw}
            y1={y0.toFixed(1)}
            y2={y0.toFixed(1)}
            strokeWidth={1}
            strokeDasharray="4,2"
          />
        )}
        <path d={areaPath} fill="rgba(52,110,217,0.08)" />
        <path
          style={{ stroke: tokens.accentBlue }}
          d={didPath}
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle
          style={{ fill: tokens.accentBlue }}
          cx={xOf(n - 1).toFixed(1)}
          cy={yOf(values[n - 1]).toFixed(1)}
          r={3}
        />
        {hoverIdx !== null && (
          <>
            <line
              style={{ stroke: tokens.border }}
              x1={xOf(hoverIdx).toFixed(1)}
              x2={xOf(hoverIdx).toFixed(1)}
              y1={MT}
              y2={H - MB}
              strokeWidth={1}
              strokeDasharray="3,2"
            />
            <circle
              style={{ fill: tokens.accentBlue }}
              cx={xOf(hoverIdx).toFixed(1)}
              cy={yOf(values[hoverIdx]).toFixed(1)}
              r={5}
              stroke="#ffffff"
              strokeWidth={2}
            />
          </>
        )}
        {gridVals.map((v, i) => (
          <text
            key={i}
            x={ML - 6}
            y={yOf(v) + 4}
            textAnchor="end"
            style={{ fontFamily: tokens.fontUI, fontSize: '11px', fill: tokens.textSecondary }}
          >
            {(v >= 0 ? '+' : '') + v.toFixed(1) + '%'}
          </text>
        ))}
        {values.map((_, i) => {
          // Skip labels to avoid overlap: every 4 weeks when >15, every 8 when >30
          const step = n > 30 ? 8 : n > 15 ? 4 : 1;
          if (i % step !== 0) return null;
          const rotate = n > 15;
          const cx = parseFloat(xOf(i).toFixed(1));
          const cy = H - MB + 12;
          return (
            <text
              key={i}
              x={cx}
              y={cy}
              textAnchor={rotate ? 'end' : 'middle'}
              transform={rotate ? `rotate(-45, ${cx}, ${cy})` : undefined}
              style={{ fontFamily: tokens.fontUI, fontSize: '10px', fill: tokens.textSecondary }}
            >
              {`Week ${i + 1}`}
            </text>
          );
        })}
      </svg>
      {hoverIdx !== null && (
        <div
          style={{
            position: 'absolute',
            top: '20px',
            ...(isRightHalf ? { right: W - xOf(hoverIdx) + 12 } : { left: xOf(hoverIdx) + 12 }),
            background: tokens.surfaceBg,
            border: `1px solid ${tokens.border}`,
            borderRadius: tokens.radius.lg,
            padding: '8px 12px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
            zIndex: 20,
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.hint,
            color: tokens.textPrimary,
          }}
        >
          Week {hoverIdx + 1} — DiD: {values[hoverIdx] >= 0 ? '+' : ''}
          {values[hoverIdx].toFixed(1)}% (95% CI: {ciLower[hoverIdx] >= 0 ? '+' : ''}
          {ciLower[hoverIdx].toFixed(1)}%{' to '}
          {ciUpper[hoverIdx] >= 0 ? '+' : ''}
          {ciUpper[hoverIdx].toFixed(1)}%)
        </div>
      )}
    </div>
  );
}

// ── Power Curve Chart ─────────────────────────────────────────────────────────

function PowerCurveChart({ height = 240, currentDay = 21, curves = [], maxDay = 90 }) {
  const containerRef = useRef(null);
  const cWidth = useContainerWidth(containerRef);
  // Nearest whole day under the cursor (1..maxDay), null when mouse is outside the plot.
  const [hoverDay, setHoverDay] = useState(null);

  if (cWidth === 0) return <div ref={containerRef} style={{ width: '100%', height }} />;

  const W = cWidth,
    H = height;
  const ML = 48,
    MR = 80,
    MT = 28,
    MB = 32;
  const cw = W - ML - MR,
    ch = H - MT - MB;

  const xOf = (d) => ML + (d / maxDay) * cw;
  const yOf = (v) => MT + (1 - v) * ch;
  const y80 = yOf(0.8);
  const xDay = xOf(Math.min(currentDay, maxDay));

  // values[] is day-1 indexed: index 0 = day 1.
  const powerAtDay = (curve, day) => {
    if (!curve?.values?.length) return null;
    const idx = Math.max(0, Math.min(curve.values.length - 1, day - 1));
    const v = curve.values[idx];
    return v == null ? null : v;
  };

  function handleMouseMove(e) {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const day = Math.round(((mx - ML) / cw) * maxDay);
    setHoverDay(day >= 1 && day <= maxDay ? day : null);
  }

  // Compute right-edge label positions and spread to avoid overlap. The "80% power"
  // reference label is decluttered together with the lift labels — otherwise, when the
  // curves converge near 100%, the stacked lift labels collide with it.
  const LABEL_GAP = 14;
  const POWER80_KEY = '__power80';
  const edgeLabels = [
    ...curves.map((curve) => ({
      key: curve.label,
      text: curve.label,
      color: curve.color,
      y: yOf(curve.values[curve.values.length - 1]),
    })),
    { key: POWER80_KEY, text: '80% power', color: tokens.textSecondary, y: y80 },
  ].sort((a, b) => a.y - b.y);

  // Forward pass: push each label down so consecutive labels keep >= LABEL_GAP apart.
  for (let i = 1; i < edgeLabels.length; i++) {
    if (edgeLabels[i].y < edgeLabels[i - 1].y + LABEL_GAP) {
      edgeLabels[i].y = edgeLabels[i - 1].y + LABEL_GAP;
    }
  }
  // Backward pass: if the stack overflowed the plot bottom, pull it back up in-bounds.
  const labelBottom = H - MB;
  if (edgeLabels.length && edgeLabels[edgeLabels.length - 1].y > labelBottom) {
    edgeLabels[edgeLabels.length - 1].y = labelBottom;
    for (let i = edgeLabels.length - 2; i >= 0; i--) {
      if (edgeLabels[i].y > edgeLabels[i + 1].y - LABEL_GAP) {
        edgeLabels[i].y = edgeLabels[i + 1].y - LABEL_GAP;
      }
    }
  }
  const labelYMap = Object.fromEntries(edgeLabels.map((l) => [l.key, l.y]));

  const hoverX = hoverDay !== null ? xOf(hoverDay) : null;
  const isRightHalf = hoverDay !== null && hoverDay >= maxDay / 2;
  const tooltipRows =
    hoverDay !== null
      ? curves.map((curve) => {
          const p = powerAtDay(curve, hoverDay);
          return { label: curve.label, color: curve.color, power: p };
        })
      : [];

  return (
    <div ref={containerRef} style={{ position: 'relative', width: '100%' }}>
      <svg
        width={W}
        height={H}
        style={{ display: 'block', overflow: 'visible', cursor: 'crosshair' }}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverDay(null)}
      >
        {[0, 0.2, 0.4, 0.6, 0.8, 1.0].map((v, i) => (
          <line
            style={{ stroke: tokens.divider }}
            key={i}
            x1={ML}
            x2={ML + cw}
            y1={yOf(v)}
            y2={yOf(v)}
            strokeWidth={1}
          />
        ))}
        <line
          style={{ stroke: tokens.border }}
          x1={ML}
          x2={ML + cw}
          y1={y80}
          y2={y80}
          strokeWidth={1}
          strokeDasharray="4,2"
        />
        <text
          x={ML + cw + 6}
          y={labelYMap[POWER80_KEY] + 4}
          style={{ fontFamily: tokens.fontUI, fontSize: '11px', fill: tokens.textSecondary }}
        >
          80% power
        </text>
        {curves.map((curve) => {
          // Sample ~60 evenly-spaced days for a smooth SVG path regardless of maxDay
          const step = Math.max(1, Math.ceil(maxDay / 60));
          const plotDays = Array.from({ length: Math.ceil(maxDay / step) }, (_, i) =>
            Math.min(i * step + 1, maxDay),
          );
          const pts = plotDays.map((d) => ({
            x: xOf(d),
            y: yOf(curve.values[d - 1] ?? curve.values[curve.values.length - 1]),
          }));
          const path = smoothPath(pts);
          const hoverPower = hoverDay !== null ? powerAtDay(curve, hoverDay) : null;
          return (
            <g key={curve.label}>
              <path
                style={{ stroke: curve.color }}
                d={path}
                fill="none"
                strokeWidth={curve.strokeWidth}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <text
                x={ML + cw + 6}
                y={labelYMap[curve.label] + 4}
                style={{ fontFamily: tokens.fontUI, fontSize: '11px', fill: curve.color }}
              >
                {curve.label}
              </text>
              {hoverX !== null && hoverPower != null && (
                <circle
                  style={{ fill: curve.color }}
                  cx={hoverX}
                  cy={yOf(hoverPower)}
                  r={4}
                  stroke="#ffffff"
                  strokeWidth={2}
                />
              )}
            </g>
          );
        })}
        <line
          style={{ stroke: tokens.accentBlue }}
          x1={xDay}
          x2={xDay}
          y1={MT}
          y2={H - MB}
          strokeWidth={1}
          strokeDasharray="4,2"
          opacity={0.6}
        />
        <text
          x={xDay}
          y={MT - 8}
          textAnchor="middle"
          style={{ fontFamily: tokens.fontUI, fontSize: '11px', fill: tokens.accentBlue }}
        >
          Day {currentDay}
        </text>
        {hoverX !== null && (
          <line
            style={{ stroke: tokens.border }}
            x1={hoverX}
            x2={hoverX}
            y1={MT}
            y2={H - MB}
            strokeWidth={1}
            strokeDasharray="3,2"
          />
        )}
        {[0, 0.2, 0.4, 0.6, 0.8, 1.0].map((v, i) => (
          <text
            key={i}
            x={ML - 6}
            y={yOf(v) + 4}
            textAnchor="end"
            style={{ fontFamily: tokens.fontUI, fontSize: '11px', fill: tokens.textSecondary }}
          >
            {Math.round(v * 100)}%
          </text>
        ))}
        {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
          const d = Math.round(frac * maxDay);
          return (
            <text
              key={d}
              x={xOf(d)}
              y={H - 4}
              textAnchor="middle"
              style={{ fontFamily: tokens.fontUI, fontSize: '11px', fill: tokens.textSecondary }}
            >
              Day {d}
            </text>
          );
        })}
      </svg>
      {hoverDay !== null && (
        <div
          style={{
            position: 'absolute',
            top: MT + 8,
            ...(isRightHalf ? { right: W - hoverX + 12 } : { left: hoverX + 12 }),
            background: tokens.surfaceBg,
            border: `1px solid ${tokens.border}`,
            borderRadius: tokens.radius.lg,
            padding: '10px 14px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
            zIndex: 20,
            minWidth: '140px',
            pointerEvents: 'none',
          }}
        >
          <p
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.hint,
              fontWeight: tokens.fontWeight.semibold,
              color: tokens.textPrimary,
              marginBottom: '6px',
            }}
          >
            Day {hoverDay}
            {hoverDay === currentDay ? ' (today)' : ''}
          </p>
          {tooltipRows.map((row) => (
            <div
              key={row.label}
              style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '3px' }}
            >
              <div
                style={{
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  background: row.color,
                  flexShrink: 0,
                }}
              />
              <span
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.sm,
                  color: tokens.textPrimary,
                  flex: 1,
                }}
              >
                {row.label}
              </span>
              <span
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.sm,
                  fontWeight: tokens.fontWeight.semibold,
                  color: tokens.textPrimary,
                }}
              >
                {row.power != null ? `${Math.round(row.power * 100)}%` : '—'}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Modal Shared Primitives ───────────────────────────────────────────────────

function ModalOverlay({ children, width, onClose }) {
  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100,
        background: 'rgba(0,0,0,0.4)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{
          background: tokens.surfaceBg,
          borderRadius: tokens.radius.lg,
          width: `${width}px`,
          boxShadow: '0 8px 32px rgba(0,0,0,0.18)',
          display: 'flex',
          flexDirection: 'column',
          maxHeight: '85vh',
          overflow: 'hidden',
        }}
      >
        {children}
      </div>
    </div>
  );
}

function ModalCloseBtn({ onClose }) {
  const [hov, setHov] = useState(false);
  return (
    <button
      onClick={onClose}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '28px',
        height: '28px',
        borderRadius: tokens.radius.sm,
        border: 'none',
        background: hov ? tokens.activeSurface : 'transparent',
        cursor: 'pointer',
      }}
    >
      <X style={{ color: tokens.textSecondary }} size={16} strokeWidth={2} />
    </button>
  );
}

// ── Slack Alerts Modal ────────────────────────────────────────────────────────

function SlackAlertsModal({ onClose, cadence = 'Mon', nextAlert = null, alerts = [] }) {
  return (
    <ModalOverlay width={620} onClose={onClose}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '20px 24px',
          borderBottom: `1px solid ${tokens.border}`,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Bell style={{ color: tokens.textSecondary }} size={16} strokeWidth={2} />
          <h2
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.md,
              fontWeight: tokens.fontWeight.semibold,
              color: tokens.textPrimary,
              margin: 0,
            }}
          >
            Slack Alert History
          </h2>
        </div>
        <ModalCloseBtn onClose={onClose} />
      </div>
      <div style={{ flex: 1, overflowY: 'auto' }}>
        {alerts.length === 0 ? (
          <div style={{ padding: '40px 20px', textAlign: 'center' }}>
            <p
              style={{
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.sm,
                color: tokens.textSecondary,
                fontStyle: 'italic',
              }}
            >
              No alerts have been sent for this test yet.
            </p>
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr
                style={{
                  background: tokens.pageBg,
                  borderBottom: `1px solid ${tokens.border}`,
                  height: '36px',
                }}
              >
                {['Date', 'Day', 'Status', 'Channel'].map((h) => (
                  <th
                    key={h}
                    style={{
                      padding: '0 20px',
                      textAlign: 'left',
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.xs,
                      fontWeight: tokens.fontWeight.semibold,
                      color: tokens.textSecondary,
                      textTransform: 'uppercase',
                      letterSpacing: '0.5px',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {alerts.map((row, i) => (
                <tr
                  key={i}
                  style={{
                    height: '48px',
                    borderBottom: i < alerts.length - 1 ? `1px solid ${tokens.divider}` : 'none',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = tokens.pageBg;
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = 'transparent';
                  }}
                >
                  <td
                    style={{
                      padding: '0 20px',
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.sm,
                      color: tokens.textPrimary,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {row.date}
                  </td>
                  <td
                    style={{
                      padding: '0 20px',
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.sm,
                      color: tokens.textSecondary,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {row.day}
                  </td>
                  <td style={{ padding: '0 20px' }}>
                    <StatusPill status={row.status} />
                  </td>
                  <td
                    style={{
                      padding: '0 20px',
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.sm,
                      color: tokens.textSecondary,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {row.channel}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div
        style={{
          padding: '12px 20px',
          borderTop: `1px solid ${tokens.border}`,
          background: tokens.pageBg,
        }}
      >
        <span
          style={{
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.sm,
            color: tokens.textSecondary,
          }}
        >
          Cadence: {cadence} · Next alert: {nextAlert || 'Not scheduled'}
        </span>
      </div>
    </ModalOverlay>
  );
}

// ── Edit Test Modal ───────────────────────────────────────────────────────────

function EditTestModal({
  onClose,
  onSave,
  initialStartDate = '',
  initialEndDate = '',
  initialSlackDays = [],
  initialChannel = '',
  configItems = [],
}) {
  // The start-date state was called `endDate` and handed to onSave as `startDate`, which is why
  // this modal has only ever been able to edit one of the two.
  const [startDate, setStartDate] = useState(initialStartDate);
  const [endDate, setEndDate] = useState(initialEndDate);
  const [slackDays, setSlackDays] = useState(initialSlackDays);
  const [channel, setChannel] = useState(initialChannel);
  const [saveHov, setSaveHov] = useState(false);
  const [cancelHov, setCancelHov] = useState(false);

  function toggleDay(key) {
    setSlackDays((days) => (days.includes(key) ? days.filter((d) => d !== key) : [...days, key]));
  }

  return (
    <ModalOverlay width={480} onClose={onClose}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '20px 24px',
          borderBottom: `1px solid ${tokens.border}`,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Pencil style={{ color: tokens.textSecondary }} size={16} strokeWidth={2} />
          <h2
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.md,
              fontWeight: tokens.fontWeight.semibold,
              color: tokens.textPrimary,
              margin: 0,
            }}
          >
            Edit Test Settings
          </h2>
        </div>
        <ModalCloseBtn onClose={onClose} />
      </div>
      <div style={{ padding: '24px', overflowY: 'auto' }}>
        {/* ── Launched Configuration (read-only) ── */}
        {configItems.length > 0 && (
          <div style={{ marginBottom: '20px' }}>
            <p
              style={{
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.sm,
                fontWeight: tokens.fontWeight.semibold,
                color: tokens.textPrimary,
                marginBottom: '12px',
              }}
            >
              Launched Configuration
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              {configItems.map(({ label, value }) => (
                <div key={label} style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <span
                    style={{
                      fontFamily: tokens.fontUI,
                      fontSize: '11px',
                      fontWeight: tokens.fontWeight.regular,
                      color: tokens.textSecondary,
                      textTransform: 'uppercase',
                      letterSpacing: '0.5px',
                    }}
                  >
                    {label}
                  </span>
                  <span
                    style={{
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.sm,
                      fontWeight: tokens.fontWeight.semibold,
                      color: tokens.textPrimary,
                    }}
                  >
                    {value}
                  </span>
                </div>
              ))}
            </div>
            <div style={{ borderTop: `1px solid ${tokens.activeSurface}`, margin: '16px 0' }} />
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Lock
                size={12}
                strokeWidth={2}
                style={{ flexShrink: 0, color: tokens.textSecondary }}
              />
              <span
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.hint,
                  color: tokens.textSecondary,
                }}
              >
                These settings are frozen from the launched snapshot.
              </span>
            </div>
          </div>
        )}

        {/* ── Editable fields ── */}
        <div style={{ marginBottom: '20px' }}>
          <p
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.sm,
              fontWeight: tokens.fontWeight.semibold,
              color: tokens.textPrimary,
              marginBottom: '6px',
            }}
          >
            Test Start Date
          </p>
          <DatePicker value={startDate} onChange={setStartDate} />
        </div>
        <div style={{ marginBottom: '20px' }}>
          <p
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.sm,
              fontWeight: tokens.fontWeight.semibold,
              color: tokens.textPrimary,
              marginBottom: '6px',
            }}
          >
            Test End Date
          </p>
          <DatePicker value={endDate} onChange={setEndDate} />
          <p
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.hint,
              color: tokens.textSecondary,
              margin: '6px 0 0',
            }}
          >
            {endDate
              ? 'Clear this to put the test back to having no recorded end.'
              : 'Leave empty while the test is running. Ending a test records this automatically.'}
          </p>
        </div>
        <div style={{ marginBottom: '20px' }}>
          <p
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.sm,
              fontWeight: tokens.fontWeight.semibold,
              color: tokens.textPrimary,
              marginBottom: '8px',
            }}
          >
            Alert Cadence
          </p>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {MODAL_DAYS.map(({ key, label }) => {
              const sel = slackDays.includes(key);
              return (
                <button
                  key={key}
                  onClick={() => toggleDay(key)}
                  style={{
                    height: '28px',
                    padding: '0 10px',
                    borderRadius: '4px',
                    border: `1px solid ${sel ? tokens.accentBlue : tokens.border}`,
                    background: sel ? 'rgb(var(--ds-brand-primary) / 0.08)' : tokens.surfaceBg,
                    color: sel ? tokens.accentBlue : tokens.textSecondary,
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.hint,
                    fontWeight: sel ? tokens.fontWeight.semibold : tokens.fontWeight.medium,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    transition: 'all 120ms',
                  }}
                >
                  {sel && (
                    <Check style={{ color: tokens.accentBlue }} size={12} strokeWidth={2.5} />
                  )}
                  {label}
                </button>
              );
            })}
          </div>
        </div>
        <div>
          <p
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.sm,
              fontWeight: tokens.fontWeight.semibold,
              color: tokens.textPrimary,
              marginBottom: '6px',
            }}
          >
            Slack Channel
          </p>
          <input
            type="text"
            value={channel}
            onChange={(e) => setChannel(e.target.value)}
            placeholder="e.g. dungarees"
            style={{
              width: '100%',
              height: tokens.inputHeight,
              boxSizing: 'border-box',
              border: `1px solid ${tokens.border}`,
              borderRadius: tokens.radius.lg,
              padding: '0 12px',
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.base,
              color: tokens.textPrimary,
              background: tokens.surfaceBg,
              outline: 'none',
            }}
          />
        </div>
      </div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'flex-end',
          gap: '8px',
          padding: '12px 24px',
          borderTop: `1px solid ${tokens.border}`,
        }}
      >
        <button
          onClick={onClose}
          onMouseEnter={() => setCancelHov(true)}
          onMouseLeave={() => setCancelHov(false)}
          style={{
            height: '32px',
            padding: '0 14px',
            borderRadius: tokens.radius.md,
            border: `1px solid ${tokens.border}`,
            background: cancelHov ? tokens.activeSurface : tokens.surfaceBg,
            color: tokens.textSecondary,
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.sm,
            fontWeight: tokens.fontWeight.medium,
            cursor: 'pointer',
            transition: 'background 150ms',
          }}
        >
          Cancel
        </button>
        <button
          onClick={() => {
            if (onSave) onSave({ startDate, endDate });
            onClose();
          }}
          onMouseEnter={() => setSaveHov(true)}
          onMouseLeave={() => setSaveHov(false)}
          style={{
            height: '32px',
            padding: '0 14px',
            borderRadius: tokens.radius.md,
            border: 'none',
            background: saveHov ? tokens.accentBlueHover : tokens.accentBlue,
            color: '#ffffff',
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.sm,
            fontWeight: tokens.fontWeight.semibold,
            cursor: 'pointer',
            transition: 'background 150ms',
          }}
        >
          Save Changes
        </button>
      </div>
    </ModalOverlay>
  );
}

// ── End Test Modal ────────────────────────────────────────────────────────────

function EndTestModal({ onCancel, onConfirm }) {
  const now = new Date();
  const defaultDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const [endDate, setEndDate] = useState(defaultDate);

  return (
    <Modal
      title="End Test?"
      onClose={onCancel}
      actionsStyle={{ justifyContent: 'flex-end' }}
      actions={
        <>
          <ModalBtn onClick={onCancel}>Cancel</ModalBtn>
          <ModalBtn variant="danger" onClick={() => onConfirm(endDate)}>
            End Test
          </ModalBtn>
        </>
      }
    >
      <p
        style={{
          fontFamily: tokens.fontUI,
          fontSize: tokens.fontSize.base,
          color: tokens.textSecondary,
          lineHeight: 1.6,
        }}
      >
        Marking this test as ended will stop Slack alerts and persist the final results to the
        database. This action cannot be undone.
      </p>
      <div style={{ marginTop: '20px' }}>
        <p
          style={{
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.sm,
            fontWeight: tokens.fontWeight.semibold,
            color: tokens.textPrimary,
            marginBottom: '6px',
          }}
        >
          Test End Date
        </p>
        <DatePicker value={endDate} onChange={setEndDate} />
        <div
          style={{
            background: 'rgb(var(--ds-brand-warning) / 0.08)',
            border: '1px solid rgb(var(--ds-brand-warning) / 0.3)',
            borderRadius: tokens.radius.lg,
            padding: '10px 14px',
            marginTop: '12px',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '8px',
          }}
        >
          <AlertTriangle
            size={14}
            strokeWidth={2}
            style={{ flexShrink: 0, marginTop: '1px', color: tokens.warningAmber }}
          />
          <span
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.sm,
              color: tokens.warningAmber,
              lineHeight: 1.5,
            }}
          >
            Once ended, Slack alerts will stop immediately and results will be permanently frozen.
          </span>
        </div>
      </div>
    </Modal>
  );
}

// ── Toast ─────────────────────────────────────────────────────────────────────

function Toast({ message }) {
  return (
    <div
      style={{
        position: 'fixed',
        top: '24px',
        right: '24px',
        zIndex: 200,
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        background: tokens.successGreen,
        color: '#ffffff',
        borderRadius: tokens.radius.lg,
        padding: '10px 16px',
        fontFamily: tokens.fontUI,
        fontSize: tokens.fontSize.base,
        fontWeight: tokens.fontWeight.semibold,
        boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
      }}
    >
      <CheckCircle2 size={16} color="#ffffff" strokeWidth={2} />
      {message}
    </div>
  );
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const SHORT_MONTHS = [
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
const FULL_DAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];
const DAY_KEY_TO_NUM = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

// Returns "DayName, Mon D, YYYY" for the next scheduled alert day strictly after fromDate.
// If today is itself an alert day it advances to next week.
function nextAlertDate(slackDays, fromDate) {
  if (!slackDays || slackDays.length === 0) return null;
  const today = fromDate || new Date();
  const todayDow = today.getDay();
  let minDays = Infinity;
  slackDays.forEach((key) => {
    const target = DAY_KEY_TO_NUM[key];
    if (target === undefined) return;
    let diff = target - todayDow;
    if (diff <= 0) diff += 7; // always move forward; skip today even if it matches
    if (diff < minDays) minDays = diff;
  });
  if (!isFinite(minDays)) return null;
  const next = new Date(today.getTime() + minDays * 86400000);
  return `${FULL_DAY_NAMES[next.getDay()]}, ${SHORT_MONTHS[next.getMonth()]} ${next.getDate()}, ${next.getFullYear()}`;
}

function genChartLabels(start, end, count = 10) {
  const labels = [];
  const totalMs = end - start;
  for (let i = 0; i < count; i++) {
    const d = new Date(start.getTime() + (totalMs * i) / (count - 1));
    labels.push(`${SHORT_MONTHS[d.getMonth()]} ${d.getDate()}`);
  }
  return labels;
}

// Convert ISO "YYYY-MM-DD" → "Jan 7, 2026"
function fmtIsoDate(iso) {
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  return `${SHORT_MONTHS[m - 1]} ${d}, ${y}`;
}

function capitalize(str) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function groupsLabel(numGroups) {
  const testCount = (numGroups || 2) - 1;
  return `Control + ${testCount} Test Group${testCount !== 1 ? 's' : ''}`;
}

const COUNTRY_NAMES = { US: 'United States', CA: 'Canada', GB: 'United Kingdom', AU: 'Australia' };

const DAY_DISPLAY = {
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
  sun: 'Sun',
};

// ── Screen ────────────────────────────────────────────────────────────────────

// ── Data helpers for API response → chart format ─────────────────────────────

function buildApiChartData(rd) {
  if (!rd || !rd.snapshots.length) return null;
  const dates = [...new Set(rd.snapshots.map((s) => s.date))].sort();
  const byDateGroup = {};
  rd.snapshots.forEach((s) => {
    byDateGroup[`${s.date}_${s.groupId}`] = s;
  });
  const groupIds = rd.groups.filter((g) => g.groupRole !== 'holdout').map((g) => g.id);
  const lastDate = dates[dates.length - 1];
  // Use deduplicated byDateGroup values (last write wins per date+group) to avoid
  // double-counting when the monitoring script runs multiple times on the same date.
  const lastSnaps = Object.values(byDateGroup).filter(
    (s) => s.date === lastDate && groupIds.includes(s.groupId),
  );
  const sessionsSeries = groupIds.map((gid) =>
    dates.map((d) => byDateGroup[`${d}_${gid}`]?.sessions ?? null),
  );
  const sessionsAvailable = sessionsSeries.some((series) => series.some((v) => v != null && v > 0));
  return {
    dates,
    groupIds,
    revenue: groupIds.map((gid) => dates.map((d) => byDateGroup[`${d}_${gid}`]?.revenue ?? null)),
    sessions: sessionsSeries,
    transactions: groupIds.map((gid) =>
      dates.map((d) => byDateGroup[`${d}_${gid}`]?.transactions ?? null),
    ),
    unitsReporting: lastSnaps.reduce((sum, s) => sum + (s.unitsReporting ?? 0), 0),
    unitsTotal: lastSnaps.reduce((sum, s) => sum + (s.unitsTotal ?? 0), 0),
    sessionsAvailable,
  };
}

function buildApiDidSeries(rd) {
  if (!rd || !rd.snapshots.length) return null;
  const ctrl = rd.groups.find((g) => g.groupRole === 'control');
  const tst = rd.groups.find((g) => g.groupRole === 'test');
  if (!ctrl || !tst) return null;

  const dates = [...new Set(rd.snapshots.map((s) => s.date))].sort();
  const startDate = new Date(dates[0]);
  const weeklyCtrl = {};
  const weeklyTst = {};
  rd.snapshots.forEach((s) => {
    const week = Math.floor((new Date(s.date) - startDate) / (7 * 864e5));
    if (s.groupId === ctrl.id) weeklyCtrl[week] = (weeklyCtrl[week] || 0) + s.revenue;
    if (s.groupId === tst.id) weeklyTst[week] = (weeklyTst[week] || 0) + s.revenue;
  });

  const weeks = [
    ...new Set([...Object.keys(weeklyCtrl), ...Object.keys(weeklyTst)].map(Number)),
  ].sort((a, b) => a - b);
  const ctrlBase = ctrl.baselineRevenue / 13 || 1;
  const tstBase = tst.baselineRevenue / 13 || 1;

  const values = weeks.map(
    (w) => ((weeklyTst[w] ?? 0) / tstBase - (weeklyCtrl[w] ?? 0) / ctrlBase) * 100,
  );
  const ciUpper = values.map((v, i) => {
    if (i < 2) return v + 5;
    const slice = values.slice(0, i + 1);
    const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
    const std = Math.sqrt(slice.reduce((a, b) => a + (b - mean) ** 2, 0) / slice.length) || 2;
    return v + 1.96 * std;
  });
  const ciLower = values.map((v, i) => {
    if (i < 2) return v - 5;
    const slice = values.slice(0, i + 1);
    const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
    const std = Math.sqrt(slice.reduce((a, b) => a + (b - mean) ** 2, 0) / slice.length) || 2;
    return v - 1.96 * std;
  });
  return { values, ciUpper, ciLower };
}

// Standard normal CDF (Abramowitz–Stegun 7.1.26 erf approximation). Shared by the P(Test>Control)
// figure and the power curve so both use a true normal, not a linear approximation.
function normCDF(z) {
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * x);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-x * x);
  return 0.5 * (1 + sign * y);
}

function buildApiMetrics(rd) {
  if (!rd || !rd.results.length) return null;
  const GROUP_COLORS = ['#94a3b8', '#346ed9', '#7c3aed', '#d97706'];
  const metricOrder = ['revenue', 'transactions', 'sessions'];
  const groupMap = {};
  rd.groups.forEach((g) => {
    groupMap[g.id] = g;
  });

  // Where the two arms stood relative to each other BEFORE anything was changed. The split's own
  // baselines carry it, so no extra fetch: a test whose arms were already apart cannot attribute
  // the gap it later measures to the change.
  const controlGroup = rd.groups.find((g) => g.groupRole === 'control');
  const baselineFor = (g, metricKey) => {
    if (!g) return null;
    const v =
      metricKey === 'revenue'
        ? g.baselineRevenue
        : metricKey === 'transactions'
          ? g.baselineTransactions
          : g.baselineSessions;
    return typeof v === 'number' && v > 0 ? v : null;
  };

  const byMetric = {};
  rd.results.forEach((r) => {
    const key = r.metric.toLowerCase();
    if (!byMetric[key]) byMetric[key] = [];
    const g = groupMap[r.groupId];
    if (!g || g.groupRole === 'control') return;
    const halfWidth = (r.ciUpperPct - r.ciLowerPct) / 2;
    // P(Test > Control) = P(effect > 0) with effect ~ Normal(liftPct, SE), SE = halfWidth/1.96.
    // True normal CDF of the z-score (was a linear 50 + z·34.13 approximation that saturated to
    // 99.9% far too early — e.g. z=1.5 read ~99.9% instead of ~93%).
    const prob =
      halfWidth > 0
        ? Math.min(99.9, Math.max(0.1, normCDF((r.liftPct * 1.96) / halfWidth) * 100))
        : r.liftPct > 0
          ? 60
          : 40;
    // Same comparison in both periods: how far the test arm sat from the control arm.
    // Baselines are absent for sessions on older generations, so both sides are guarded.
    const baseCtrl = baselineFor(controlGroup, key);
    const baseTest = baselineFor(g, key);
    const beforePct = baseCtrl != null && baseTest != null ? (baseTest / baseCtrl - 1) * 100 : null;
    const duringPct =
      typeof r.controlTotal === 'number' && r.controlTotal > 0 && typeof r.testTotal === 'number'
        ? (r.testTotal / r.controlTotal - 1) * 100
        : null;

    byMetric[key].push({
      group: g.groupLabel,
      status: r.statusLabel,
      beforePct,
      duringPct,
      ciLower: r.ciLowerPct,
      ciUpper: r.ciUpperPct,
      probability: Math.round(prob * 10) / 10,
      liftPct: r.liftPct,
    });
  });

  return metricOrder
    .filter((k) => byMetric[k])
    .map((k) => ({ name: k.charAt(0).toUpperCase() + k.slice(1), rows: byMetric[k] }));
}

// Qualitative read of P(test > control). Strength = distance from 50%, direction = which side.
// Near 100% = strong evidence the test wins; near 0% = strong evidence it is WORSE than control
// (a significant negative), not "insignificant". ~50% = inconclusive.
// Direction names the group rather than saying "favors test": which group received the
// intervention is not recorded anywhere, and on a holdout it is routinely the control group that
// was changed — so "favors test" has been read as an endorsement of the wrong arm.
function probInterpretation(pct, controlLabel = 'control', testLabel = 'test') {
  const dist = Math.abs(pct - 50);
  const favorsTest = pct >= 50;
  let strength;
  if (dist >= 49.5) strength = 'Very strong';
  else if (dist >= 45) strength = 'Strong';
  else if (dist >= 40) strength = 'Moderate';
  else if (dist >= 25) strength = 'Weak';
  else strength = 'Inconclusive';
  if (strength === 'Inconclusive') return { label: 'Inconclusive', tone: 'neutral' };
  if (strength === 'Weak')
    return { label: `Leans ${favorsTest ? testLabel : controlLabel}`, tone: 'neutral' };
  return {
    label: `${strength} · favors ${favorsTest ? testLabel : controlLabel}`,
    tone: favorsTest ? 'pos' : 'neg',
  };
}

function buildPowerCurves(reportApiData, maxDay = 90) {
  if (!reportApiData) return null;

  // Detection sensitivity must reflect the SAME variance as the bootstrap CI, not the raw daily
  // revenue volatility (the geo/product DiD model cancels most common variance, so daily-revenue CV
  // wildly overstates the estimator's true SE and understates power — making the curve contradict
  // the displayed CI). Preferred: back the per-day SE out of the revenue CI half-width
  // (SE = halfWidth / 1.96) at the current day, then scale across days (SE ∝ 1/√n).
  // Fallback to control daily-revenue CV only when no bootstrap CI exists yet.
  let seAtDay = null; // (n) => standard error, expressed as a lift fraction, at day n
  const rev = reportApiData.results?.find(
    (r) => String(r.metric || '').toLowerCase() === 'revenue',
  );
  if (rev && rev.ciLowerPct != null && rev.ciUpperPct != null && rev.daysInTest > 0) {
    const halfWidthFrac = (rev.ciUpperPct - rev.ciLowerPct) / 2 / 100;
    const seNow = halfWidthFrac / 1.96;
    const dayNow = rev.daysInTest;
    if (seNow > 0) seAtDay = (n) => seNow * Math.sqrt(dayNow / n);
  }

  if (!seAtDay) {
    const ctrl = reportApiData.groups.find((g) => g.groupRole === 'control');
    if (!ctrl) return null;
    const ctrlSnaps = reportApiData.snapshots
      .filter((s) => s.groupId === ctrl.id && s.revenue > 0)
      .sort((a, b) => a.date.localeCompare(b.date));
    if (ctrlSnaps.length < 5) return null;
    const revenues = ctrlSnaps.map((s) => s.revenue);
    const mean = revenues.reduce((a, b) => a + b, 0) / revenues.length;
    if (mean === 0) return null;
    const variance = revenues.reduce((sum, v) => sum + (v - mean) ** 2, 0) / revenues.length;
    const cv = Math.sqrt(variance) / mean;
    seAtDay = (n) => cv * Math.sqrt(2 / n);
  }

  // Dense per-day array so values[d-1] = power at day d — supports any daysCurrent up to maxDay
  return [
    { label: '5% lift', lift: 0.05, color: '#94a3b8', strokeWidth: 1.5 },
    { label: '10% lift', lift: 0.1, color: '#346ed9', strokeWidth: 2 },
    { label: '15% lift', lift: 0.15, color: '#7c3aed', strokeWidth: 1.5 },
    { label: '20% lift', lift: 0.2, color: '#16a34a', strokeWidth: 1.5 },
  ].map(({ label, lift, color, strokeWidth }) => ({
    label,
    color,
    strokeWidth,
    values: Array.from({ length: maxDay }, (_, i) => {
      const n = i + 1;
      const se = seAtDay(n);
      const z = se > 0 ? lift / se - 1.96 : lift > 0 ? 10 : -10;
      return Math.min(0.999, Math.max(0.01, normCDF(z)));
    }),
  }));
}

export function TestReport({
  setCurrentScreen,
  test,
  launchedTest,
  hasExistingData = true,
  onViewSplit,
}) {
  const [showSlackModal, setShowSlackModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showEndModal, setShowEndModal] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [backHov, setBackHov] = useState(false);
  const [hasData, setHasData] = useState(hasExistingData);
  const [showSRM, setShowSRM] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshElapsed, setRefreshElapsed] = useState(0);
  const [chartView, setChartView] = useState('testVsControl');
  const [reportApiData, setReportApiData] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [yoyApiData, setYoyApiData] = useState(null);
  const [yoyLoading, setYoyLoading] = useState(false);
  const reportRef = useRef(null);

  // Elapsed time counter — runs whenever monitoring is in progress (both initial load and refresh)
  useEffect(() => {
    if (hasData && !refreshing) {
      setRefreshElapsed(0);
      return;
    }
    const t = setInterval(() => setRefreshElapsed((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [hasData, refreshing]);

  useEffect(() => {
    const testId = test?._apiId ?? test?.id;
    // Clear any prior test's data so switching tests never flashes stale results.
    setReportApiData(null);
    setLoaded(false);
    if (!testId || typeof testId !== 'number') {
      setLoaded(true);
      return;
    }
    fetchTestReport(testId)
      .then((res) => {
        if (res?.success && res.data) {
          setReportApiData(res.data);
          setHasData(res.data.snapshots.length > 0);
        }
      })
      .catch(() => {
        setToastMsg('Failed to load report data — check server logs');
        setTimeout(() => setToastMsg(''), 4000);
      })
      .finally(() => setLoaded(true));
  }, [test?._apiId ?? test?.id]);

  // Poll every 5s — catches snapshots AND results after launch/refresh.
  // Must NOT stop when snapshots arrive because Python writes results seconds later.
  useEffect(() => {
    const testId = test?._apiId ?? test?.id;
    if (!testId || typeof testId !== 'number') return;
    const interval = setInterval(async () => {
      try {
        const res = await fetchTestReport(testId);
        if (res?.success && res.data && res.data.snapshots.length > 0) {
          setReportApiData(res.data);
          setHasData(true);
          if (res.data.results.length > 0) setRefreshing(false);
        }
      } catch (_e) {
        /* ignore */
      }
    }, 5000);
    return () => clearInterval(interval);
  }, [test?._apiId ?? test?.id]); // stable: no hasData dep so interval never restarts mid-monitoring

  async function handleEndTest() {
    setShowEndModal(false);
    const testId = test?._apiId ?? test?.id;
    if (typeof testId === 'number') {
      try {
        await endTest(testId);
      } catch {
        /* non-fatal — still navigate; status simply stays launched */
      }
    }
    setToastMsg('Test ended successfully');
    setTimeout(() => {
      setToastMsg('');
      setCurrentScreen('testList');
    }, 1200);
  }

  const handleRefresh = () => {
    const testId = test?._apiId ?? test?.id;
    if (!testId || typeof testId !== 'number') return;
    setRefreshing(true);

    // Poll fetchTestReport every 5s until both snapshots AND results appear.
    // (Monitoring writes snapshots first then results — stopping on snapshots alone
    // risks missing the statistical summary if the poll fires in the gap.)
    const startTime = Date.now();
    const MAX_WAIT_MS = 15 * 60 * 1000; // 15 minutes
    const pollInterval = setInterval(async () => {
      try {
        const res = await fetchTestReport(testId);
        if (res?.success && res.data && res.data.snapshots.length > 0) {
          setReportApiData(res.data);
          setHasData(true);
          if (res.data.results.length > 0) {
            clearInterval(pollInterval);
            setRefreshing(false);
            setToastMsg('Data refreshed');
            setTimeout(() => setToastMsg(''), 2500);
          }
        }
      } catch (_e) {
        /* ignore poll errors */
      }
      if (Date.now() - startTime > MAX_WAIT_MS) {
        clearInterval(pollInterval);
        setRefreshing(false);
        setToastMsg('Refresh timed out — check server logs');
        setTimeout(() => setToastMsg(''), 3500);
      }
    }, 5000);

    // Fire monitoring without blocking — it takes 5-7 minutes. Started after the poll so the
    // failure path below has an interval to clear; the rejection arrives on a later tick either
    // way.
    //
    // The failure used to be discarded (`.catch(() => {})`). The poll then found the snapshots
    // already in the database — monitoring replaces them only once the Python processor answers,
    // so a failed run leaves the previous ones untouched — and rendered them as a successful
    // refresh, down to the "Data refreshed" toast. Clicking Refresh on a test whose monitoring
    // was broken looked exactly like clicking it on one that worked. Simply Seattle's test sat
    // three weeks stale that way, and the cause was the processor refusing connections.
    //
    // The server also answers 200 with { success: false } for failures it handles itself, so
    // both shapes count as errors.
    runMonitoring(testId)
      .then((res) => {
        if (res && res.success === false) {
          throw new Error(res.error || 'monitoring returned no result');
        }
      })
      .catch((err) => {
        clearInterval(pollInterval);
        setRefreshing(false);
        setToastMsg(`Refresh failed — ${err?.message || 'monitoring did not run'}`);
        setTimeout(() => setToastMsg(''), 6000);
      });
  };

  const handleSaveEdit = async ({ startDate, endDate }) => {
    const testId = test?._apiId ?? test?.id;
    if (!testId || typeof testId !== 'number') return;
    try {
      // endDate is sent even when empty — that is how a date recorded in error is cleared. The
      // server treats an omitted key as "leave alone" and an empty one as "set to null".
      await updateTest(testId, { startDate, endDate: endDate ?? '' });
      setToastMsg('Settings saved');
      setTimeout(() => setToastMsg(''), 2500);
    } catch (err) {
      setToastMsg(`Save failed — ${err?.message || 'check server logs'}`);
      setTimeout(() => setToastMsg(''), 4000);
    }
  };

  const exportPDF = async () => {
    setExporting(true);
    try {
      // Wait for web fonts so SVG <text> nodes render with Inter, not fallback serif
      await document.fonts.ready;

      const element = reportRef.current;

      const canvas = await html2canvas(element, {
        scale: 2, // 2× for crisp retina output
        useCORS: true,
        allowTaint: false,
        backgroundColor: tokens.pageBg,
        logging: false,
        // Capture the full scroll height of the element (not just the visible slice)
        width: element.scrollWidth,
        height: element.scrollHeight,
        // onclone: stamp font-family directly onto SVG text nodes so html2canvas
        // picks it up even before its own CSS-parsing stage has resolved fonts.
        onclone: (_doc, clonedEl) => {
          // The PDF is always light, whatever theme the app is in.
          clonedEl.classList.add('light');
          // html2canvas draws each <svg> as a standalone image, where the design-system CSS
          // variables don't exist, so resolve var() colors to their computed values first.
          const win = _doc.defaultView;
          if (win) {
            clonedEl.querySelectorAll<SVGElement>('svg, svg *').forEach((el) => {
              const computed = win.getComputedStyle(el);
              for (const prop of ['fill', 'stroke', 'color', 'stop-color']) {
                if (el.style.getPropertyValue(prop).includes('var('))
                  el.style.setProperty(prop, computed.getPropertyValue(prop));
              }
            });
          }
          clonedEl.querySelectorAll('svg text').forEach((t) => {
            if (!t.getAttribute('font-family')) {
              t.setAttribute('font-family', 'Inter, sans-serif');
              t.setAttribute('font-size', t.style.fontSize || '11');
              t.setAttribute('fill', t.style.fill || '#58657d');
            }
          });
        },
      });

      // A4 in points (the only unit that avoids jsPDF's internal px→pt overflows)
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
      const pageW = pdf.internal.pageSize.getWidth(); // 595.28 pt
      const pageH = pdf.internal.pageSize.getHeight(); // 841.89 pt

      // Collect safe break positions (canvas px) — the top edge of each sizeable block (cards,
      // charts, big text). Breaking only at a block's top means no block is ever sliced through
      // the middle; a block that won't fit moves whole to the next page (clean bottom whitespace).
      const scaleY = canvas.height / element.scrollHeight;
      const containerTop = element.getBoundingClientRect().top;
      const containerW = element.clientWidth;
      const blockTops = new Set<number>([0]);
      element.querySelectorAll('*').forEach((node) => {
        const el = node as HTMLElement;
        const r = el.getBoundingClientRect();
        if (r.height >= 36 && r.width >= containerW * 0.5) {
          blockTops.add(Math.max(0, Math.round((r.top - containerTop) * scaleY)));
        }
      });
      const tops = Array.from(blockTops).sort((a, b) => a - b);

      const pxPerPage = Math.floor(canvas.width * (pageH / pageW)); // canvas px filling one page
      const ptPerPx = pageW / canvas.width;

      let pageIndex = 0;
      let startPx = 0;
      while (startPx < canvas.height - 1) {
        const maxEnd = startPx + pxPerPage;
        let endPx: number;
        if (maxEnd >= canvas.height) {
          endPx = canvas.height;
        } else {
          // largest block top within (startPx, maxEnd]; hard-cut only if a block is taller than a page
          const candidate = tops.filter((y) => y > startPx + 4 && y <= maxEnd).pop();
          endPx = candidate ?? maxEnd;
        }
        const sliceH = endPx - startPx;
        const tmp = document.createElement('canvas');
        tmp.width = canvas.width;
        tmp.height = sliceH;
        const ctx = tmp.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#f7f7f7';
          ctx.fillRect(0, 0, tmp.width, tmp.height);
          ctx.drawImage(canvas, 0, startPx, canvas.width, sliceH, 0, 0, canvas.width, sliceH);
        }
        if (pageIndex > 0) pdf.addPage();
        pdf.addImage(tmp.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, pageW, sliceH * ptPerPx);
        pageIndex += 1;
        startPx = endPx;
      }

      const testName = (display.name || 'test-report').toLowerCase().replace(/\s+/g, '-');
      const date = new Date().toISOString().split('T')[0];
      pdf.save(`${testName}-report-${date}.pdf`);
    } catch (error) {
      console.error('PDF export failed:', error);
    } finally {
      setExporting(false);
    }
  };

  // lt = full testDraft snapshot from launch flow (preferred source)
  // test = basic row data from list navigation (fallback)
  const lt = launchedTest;
  // #779 Tier-3: relabel metric wording when the test was run on the Google Ads data source.
  // Fall back to the list-row (test.dataSource) since lt is null on list navigation.
  const isGoogleAds = (lt?.dataSource ?? test?.dataSource) === 'google_ads';

  // Gate rendering on the real report fetch so no mock/sample data can flash.
  if (!loaded) {
    return (
      <>
        <style>{`@keyframes spinIcon{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}`}</style>
        <div
          style={{
            minHeight: '100vh',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '12px',
            background: tokens.surfaceBg,
          }}
        >
          <Loader2
            size={28}
            strokeWidth={2}
            style={{ animation: 'spinIcon 0.8s linear infinite', color: tokens.textSecondary }}
          />
          <span
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.sm,
              color: tokens.textSecondary,
            }}
          >
            Loading report…
          </span>
        </div>
      </>
    );
  }

  if (!reportApiData) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '16px',
          background: tokens.surfaceBg,
        }}
      >
        <span
          style={{
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.base,
            color: tokens.textPrimary,
          }}
        >
          No report data available for this test.
        </span>
        <button
          onClick={() => setCurrentScreen('testList')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            background: 'none',
            border: `1px solid ${tokens.border}`,
            borderRadius: tokens.radius.sm,
            padding: '8px 14px',
            cursor: 'pointer',
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.sm,
            color: tokens.textSecondary,
          }}
        >
          <ArrowLeft style={{ color: tokens.textSecondary }} size={16} strokeWidth={2} />
          Back to tests
        </button>
      </div>
    );
  }

  // reportApiData is guaranteed truthy below this point.

  // Computed from real API data when available
  const apiChartData = buildApiChartData(reportApiData);
  const apiDidSeries = buildApiDidSeries(reportApiData);
  const apiMetrics = buildApiMetrics(reportApiData);
  // Metric label depends on test type. Geo tests measure real orders (GA4 `transactions`);
  // product tests measure item units (GA4 `itemsPurchased`) — GA4 can't attribute orders to a
  // single product, so the label reads "Items" there. Internal metric name stays "Transactions"
  // (used for lookups); only the user-facing wording changes.
  const isProductTest = lt?.testType === 'product' || test?.type === 'Product';
  const txnLabel = isProductTest ? 'Items' : 'Transactions';
  const txnNoun = isProductTest ? 'items' : 'transactions';
  const txnVolume = isProductTest ? 'unit volume' : 'order volume';
  // SRM percentages — metric depends on test type:
  // - Geo: sessions (traffic proxy). Revenue imbalance on geo could reflect test effect so sessions
  //   is a cleaner signal. Falls back to revenue if sessions weren't recorded.
  // - Product: units_reporting on the latest snapshot day. Revenue imbalance IS the test effect
  //   and must never be used here. An imbalanced product-reporting count is the real quality signal
  //   (e.g. 290 control products reporting vs 26 test products = likely tracking/assignment issue).
  const srmPercentages = (() => {
    if (!reportApiData) return null;
    const ctrl = reportApiData.groups.find((g) => g.groupRole === 'control');
    const tst = reportApiData.groups.find((g) => g.groupRole === 'test');
    if (!ctrl || !tst) return null;
    const isGeoTest = lt?.testType === 'geo' || test?.type === 'Geo';
    if (isGeoTest) {
      const ctrlSessions = reportApiData.snapshots
        .filter((s) => s.groupId === ctrl.id)
        .reduce((sum, s) => sum + (s.sessions ?? 0), 0);
      const tstSessions = reportApiData.snapshots
        .filter((s) => s.groupId === tst.id)
        .reduce((sum, s) => sum + (s.sessions ?? 0), 0);
      const totalSessions = ctrlSessions + tstSessions;
      if (totalSessions > 0) {
        return {
          ctrlPct: Math.round((ctrlSessions / totalSessions) * 100),
          tstPct: Math.round((tstSessions / totalSessions) * 100),
          metric: 'sessions',
        };
      }
      // Sessions unavailable: fall back to BASELINE revenue balance (pre-test) — NOT test-period
      // revenue. A real lift shifts test-period revenue and would falsely trip SRM. SRM is a
      // pre-test allocation check, so we compare the baseline split against the intended 50/50
      // (see srmBaseline).
      const ctrlRev = ctrl.baselineRevenue;
      const tstRev = tst.baselineRevenue;
      const total = ctrlRev + tstRev;
      if (total === 0) return null;
      return {
        ctrlPct: Math.round((ctrlRev / total) * 100),
        tstPct: Math.round((tstRev / total) * 100),
        metric: 'revenue',
      };
    } else {
      const latestDate = reportApiData.snapshots.reduce(
        (max, s) => (s.date > max ? s.date : max),
        '',
      );
      if (!latestDate) return null;
      const ctrlUnits =
        reportApiData.snapshots.find((s) => s.date === latestDate && s.groupId === ctrl.id)
          ?.unitsReporting ?? 0;
      const tstUnits =
        reportApiData.snapshots.find((s) => s.date === latestDate && s.groupId === tst.id)
          ?.unitsReporting ?? 0;
      const total = ctrlUnits + tstUnits;
      if (total === 0) return null;
      return {
        ctrlPct: Math.round((ctrlUnits / total) * 100),
        tstPct: Math.round((tstUnits / total) * 100),
        metric: 'products',
      };
    }
  })();

  // Parallel trends: based on baseline revenue balance between control and test groups
  const parallelTrendsPass = (() => {
    if (!reportApiData) return true;
    const ctrl = reportApiData.groups.find((g) => g.groupRole === 'control');
    const tst = reportApiData.groups.find((g) => g.groupRole === 'test');
    if (!ctrl || !tst) return true;
    const total = ctrl.baselineRevenue + tst.baselineRevenue;
    if (total === 0) return true;
    return Math.abs(ctrl.baselineRevenue - tst.baselineRevenue) / (total / 2) < 0.15;
  })();

  // Expected baseline split — product splits are always designed 50/50 by product count,
  // so the baseline is always 50/50. Geo splits use sessions baseline (or revenue fallback).
  const srmBaseline = (() => {
    if (!reportApiData) return { ctrlPct: 50, tstPct: 50 };
    const ctrl = reportApiData.groups.find((g) => g.groupRole === 'control');
    const tst = reportApiData.groups.find((g) => g.groupRole === 'test');
    if (!ctrl || !tst) return { ctrlPct: 50, tstPct: 50 };
    const isGeoTest = lt?.testType === 'geo' || test?.type === 'Geo';
    if (!isGeoTest) return { ctrlPct: 50, tstPct: 50 };
    const totalBaseSessions = (ctrl.baselineSessions ?? 0) + (tst.baselineSessions ?? 0);
    if (totalBaseSessions > 0) {
      return {
        ctrlPct: Math.round(((ctrl.baselineSessions ?? 0) / totalBaseSessions) * 100),
        tstPct: Math.round(((tst.baselineSessions ?? 0) / totalBaseSessions) * 100),
      };
    }
    // Revenue fallback (no session data): the intended allocation is a balanced 50/50, so the
    // baseline revenue split (used as "observed" above) is compared against 50/50 — never against
    // itself, and never against a test-period split that includes the treatment effect.
    return { ctrlPct: 50, tstPct: 50 };
  })();

  const typeLabel =
    lt?.testType === 'geo'
      ? 'Geo Split'
      : lt?.testType === 'product'
        ? 'Product Split'
        : test?.type === 'Product'
          ? 'Product Split'
          : test?.type === 'Geo'
            ? 'Geo Split'
            : test?.type || '—';

  // If snapshot data predates the UI launch date (retrospective test), use the
  // earliest snapshot date as the effective start so counters and charts stay consistent.
  const todayDate = new Date();
  const startIso = lt?.startDate || null;
  const allSnapDates = (reportApiData?.snapshots ?? []).map((s) => s.date).filter(Boolean);
  const earliestSnapshotIso = allSnapDates.length
    ? allSnapDates.reduce((min, d) => (d < min ? d : min), allSnapDates[0])
    : null;
  const effectiveStartIso =
    earliestSnapshotIso && startIso && earliestSnapshotIso < startIso
      ? earliestSnapshotIso
      : startIso;
  const effectiveStartObj = effectiveStartIso ? new Date(effectiveStartIso) : null;

  const display = {
    name: lt?.testName || test?.name || '—',
    client: lt?.client || test?.client || '—',
    website: lt?.website || test?.website || '—',
    type: typeLabel,
    startDate: (effectiveStartIso ? fmtIsoDate(effectiveStartIso) : null) || test?.startDate || '—',
    isGeo: lt?.testType === 'geo' || test?.type === 'Geo',
  };

  // GA4 product splits measure itemsPurchased (units), labeled "Items" instead of "Transactions".
  // Google Ads relabels take precedence; geo/time-series keep "Transactions" (real orders).
  const isGa4Product = !isGoogleAds && !display.isGeo;
  const relabelText = (t: string): string =>
    isGoogleAds ? relabelGoogleAds(t) : isGa4Product ? relabelGa4Product(t) : t;

  // Derived numeric values from launchedTest (fall back to per-test dataset, then default)
  const numGroups =
    lt?.numGroups || reportApiData.groups.filter((g) => g.groupRole !== 'holdout').length || 3;
  const numTestGroups = numGroups - 1;
  const slackDays = lt?.slackDays || ['mon'];
  const slackChannel = lt?.slackChannel || '';
  const cadenceStr = slackDays.map((d) => DAY_DISPLAY[d] || d).join(' / ');

  // Slice metrics rows to match numGroups — prefer real API metrics when available.
  // Do NOT fall back to mock metrics when reportApiData exists but has no results yet.
  const _rawMetrics = apiMetrics;
  const visibleMetrics = _rawMetrics
    ? _rawMetrics.map((m) => ({ ...m, rows: m.rows.slice(0, numTestGroups) }))
    : null;

  // Build Test Configuration items (product vs geo variant)
  // When launchedTest (lt) is absent — e.g. opening a launched test's report from the list —
  // the full config isn't available client-side. Show '—' rather than fabricating defaults.
  // (Backend getTestReport could return the saved config to populate these for real — follow-up.)
  const configRow1 = [
    { label: 'Data Source', value: lt?.dataSource ? lt.dataSource.toUpperCase() : '—' },
    { label: 'Test Type', value: display.type },
    { label: 'Split Metric', value: lt?.splitMetric ? capitalize(lt.splitMetric) : '—' },
  ];
  const adsDeliverySplitLabel = (() => {
    if (!lt?.channelFilter) return '—';
    const key = lt.channelFilter;
    if (key === 'sitewide' || key === 'all' || key === 'whole_account') {
      return lt?.dataSource === 'google_ads' ? 'All Ads' : 'Sitewide';
    }
    if (key === 'product' || key === 'shopping' || key === 'performance_max') {
      return 'Ads using product data';
    }
    if (key === 'non_product_search' || key === 'search') {
      return 'Search text ads (no products)';
    }
    return capitalize(key.replace(/_/g, ' '));
  })();

  const configRow2 = display.isGeo
    ? [
        { label: 'Granularity', value: lt?.granularity ? capitalize(lt.granularity) : '—' },
        {
          label: 'Country',
          value: lt?.country ? COUNTRY_NAMES[lt.country] || lt.country : '—',
        },
        {
          label: lt?.dataSource === 'google_ads' ? 'Ads split' : 'Channel Filter',
          value: adsDeliverySplitLabel,
        },
      ]
    : [
        { label: 'Groups', value: groupsLabel(lt?.numGroups || numGroups) },
        {
          label: 'Holdout',
          value: lt ? (lt.holdout > 0 ? `${lt.holdout}%` : 'None') : '—',
        },
        ...(lt?.dataSource === 'google_ads'
          ? [{ label: 'Ads split', value: adsDeliverySplitLabel }]
          : []),
        { label: 'Target Lift', value: lt ? `${lt.targetLift}%` : '—' },
      ];

  // Prefer the actual days_in_test written by the monitoring script (accurate),
  // then calendar diff from start date, then mock fallback.
  const resultsBasedDays = reportApiData?.results?.find((r) => r.metric === 'revenue')?.daysInTest;
  const daysCurrent = resultsBasedDays
    ? resultsBasedDays
    : effectiveStartObj
      ? Math.max(
          1,
          Math.round((todayDate.getTime() - effectiveStartObj.getTime()) / (1000 * 60 * 60 * 24)),
        )
      : 1;

  // ── Monitoring empty-state classification (only relevant while no snapshots exist) ──
  // The server declines to collect until a test is 2+ days old (runMonitoring's "too new"
  // guard returns without writing snapshots), so a freshly-launched / short test would
  // otherwise spin on "Collecting monitoring data…" forever. Distinguish that case, and a
  // genuinely-stalled collection, from a collection that is legitimately still in progress.
  const monitoringStartLabel = effectiveStartIso
    ? fmtIsoDate(effectiveStartIso)
    : test?.startDate || null;
  const monitoringTooNew = !hasData && daysCurrent < 2;
  const monitoringStalled = !hasData && !monitoringTooNew && refreshElapsed > 600; // ~10 min

  const powerMaxDay = Math.max(
    daysCurrent || 1,
    lt?.powerEstDays || reportApiData?.powerEstDays || 90,
  );
  const computedPowerCurves = buildPowerCurves(reportApiData, powerMaxDay);
  const activePowerCurves = computedPowerCurves || [];
  // Show power curve only when computed from real data
  // Hidden once the test has ended. The curve answers "will this test be able to detect an effect
  // of size X by day N", which is a question about a decision still to come. Its own caption says
  // so on a finished test — "informational context about detection sensitivity, not a gate on this
  // result" — and a chart that explains why it does not apply is a chart to remove.
  //
  // Also hidden once the test has run past the duration the curve was built to estimate. A test
  // reading "Day 120 of estimated 119" has already answered the question the chart exists to ask,
  // whatever its status field says — and the status field is the weaker signal of the two here,
  // because a test is only marked ended when someone remembers to stop it. Simply Seattle sat at
  // day 120 of 119, statistically significant, still flagged launched, still being offered a
  // projection of when it might become decidable.
  const powerEstDaysForGate = lt?.powerEstDays || reportApiData?.powerEstDays || 0;
  const pastPowerEstimate = powerEstDaysForGate > 0 && daysCurrent >= powerEstDaysForGate;
  const testHasEnded = test?.status === 'Completed' || pastPowerEstimate;
  const showPowerCurve = computedPowerCurves != null && !testHasEnded;
  // "Overpowered" — even the smallest curve (5% lift) is pinned near 100% from day one, so the
  // chart would just be a flat line at the top and conveys nothing. Show a one-line note instead.
  const smallestPowerCurve = activePowerCurves[0];
  const overpowered = showPowerCurve && (smallestPowerCurve?.values?.[0] ?? 0) >= 0.99;
  const smallestPowerLiftLabel = smallestPowerCurve?.label || '5% lift';
  const todayFmt = `${SHORT_MONTHS[todayDate.getMonth()]} ${todayDate.getDate()}, ${todayDate.getFullYear()}`;
  const todayShort = `${SHORT_MONTHS[todayDate.getMonth()]} ${todayDate.getDate()}`;
  const chartSubtitle =
    resultsBasedDays || effectiveStartObj
      ? `${display.startDate} — ${todayFmt} · ${daysCurrent} days in test`
      : '—';
  const dataLabels = apiChartData
    ? apiChartData.dates
    : effectiveStartObj
      ? genChartLabels(effectiveStartObj, todayDate)
      : [];
  const unitsLabel = display.isGeo ? 'regions' : 'products';
  const unitsReporting = apiChartData ? apiChartData.unitsReporting : null;
  const unitsTotal = apiChartData ? apiChartData.unitsTotal : null;
  const activeStatus = apiMetrics?.[0]?.rows?.[0]?.status || 'Insufficient Data';
  const sc = statusConfig[activeStatus] || statusConfig['Insufficient Data'];
  const HlIcon = ICON_MAP[sc.icon];
  const daysEstimated = lt?.powerEstDays || reportApiData?.powerEstDays || 90;
  const progressPct = Math.round((daysCurrent / daysEstimated) * 100);
  const nextAlertStr = lt?.slackDays?.length ? nextAlertDate(slackDays, todayDate) : null;
  const insightsRaw = buildInsights(
    numGroups,
    daysCurrent,
    nextAlertStr,
    daysEstimated,
    apiMetrics,
    txnNoun,
  );
  // #779 Tier-3: relabel revenue/transactions wording for Google Ads splits.
  const insights = insightsRaw.map(relabelText);

  const chartGroups = reportApiData.groups
    .filter((g) => g.groupRole !== 'holdout')
    .map((g, i) => ({ label: g.groupLabel, color: API_GROUP_COLORS[i] || tokens.accentBlue }));

  const showYoyData = chartView === 'yoy';
  const yoyChartData =
    yoyApiData && apiChartData
      ? buildYoyChartData(yoyApiData, apiChartData.dates, reportApiData)
      : null;

  const card = {
    background: tokens.surfaceBg,
    border: `1px solid ${tokens.border}`,
    borderRadius: tokens.radius.lg,
  };

  const earlySignificant =
    daysCurrent <= 3 &&
    apiMetrics != null &&
    (() => {
      const revRow = apiMetrics.find((m) => m.name === 'Revenue')?.rows?.[0];
      const txnRow = apiMetrics.find((m) => m.name === 'Transactions')?.rows?.[0];
      return (
        (revRow?.status?.toLowerCase().includes('statistically significant') ?? false) ||
        (txnRow?.status?.toLowerCase().includes('statistically significant') ?? false)
      );
    })();

  return (
    <>
      <style>{`@keyframes spinIcon{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}`}</style>
      {/* ── Header ──────────────────────────────────────────────────────────── */}
      <div
        style={{
          background: tokens.surfaceBg,
          borderBottom: `1px solid ${tokens.border}`,
          padding: '20px 32px',
        }}
      >
        {/* Row 1: Breadcrumb */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px' }}>
          <button
            onClick={() => setCurrentScreen('testList')}
            onMouseEnter={() => setBackHov(true)}
            onMouseLeave={() => setBackHov(false)}
            style={{
              display: 'flex',
              alignItems: 'center',
              background: 'none',
              border: 'none',
              padding: '2px',
              cursor: 'pointer',
              borderRadius: tokens.radius.sm,
            }}
          >
            <ArrowLeft
              style={{ color: backHov ? tokens.textPrimary : tokens.textSecondary }}
              size={16}
              strokeWidth={2}
            />
          </button>
          <span
            onClick={() => setCurrentScreen('testList')}
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.sm,
              color: tokens.textSecondary,
              cursor: 'pointer',
            }}
          >
            A/B Testing Tool
          </span>
          {onViewSplit && typeof (test?._apiId ?? test?.id) === 'number' && (
            <>
              <ChevronRight style={{ color: tokens.border }} size={14} strokeWidth={2} />
              <span
                onClick={() => onViewSplit(test)}
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.sm,
                  color: tokens.brandBlue ?? tokens.accentBlue,
                  cursor: 'pointer',
                }}
              >
                Split &amp; configuration
              </span>
            </>
          )}
          <ChevronRight style={{ color: tokens.border }} size={14} strokeWidth={2} />
          <span
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.sm,
              color: tokens.textSecondary,
            }}
          >
            {display.name}
          </span>
        </div>

        {/* Row 2: Title + Status badge */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h1
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.xl,
              fontWeight: tokens.fontWeight.semibold,
              color: tokens.textPrimary,
              letterSpacing: '-0.48px',
              margin: 0,
            }}
          >
            {display.name}
          </h1>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              background: sc.bg,
              border: `1px solid ${sc.border}`,
              borderRadius: '99px',
              padding: '5px 14px',
            }}
          >
            <HlIcon style={{ color: sc.color }} size={14} strokeWidth={2} />
            <span
              style={{
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.sm,
                fontWeight: tokens.fontWeight.semibold,
                color: sc.color,
              }}
            >
              {activeStatus}
            </span>
          </div>
        </div>

        {/* Row 3: Meta */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
            marginTop: '6px',
            flexWrap: 'wrap',
          }}
        >
          {[
            { Icon: Building2, text: display.client },
            { Icon: Globe, text: display.website },
            { Icon: LayoutGrid, text: display.type },
            { Icon: Calendar, text: `Started ${display.startDate}` },
          ].map(({ Icon, text }, i, arr) => (
            <>
              <div key={text} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <Icon style={{ color: tokens.textSecondary }} size={14} strokeWidth={1.75} />
                <span
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.sm,
                    color: tokens.textSecondary,
                  }}
                >
                  {text}
                </span>
              </div>
              {i < arr.length - 1 && (
                <div
                  key={`sep-${i}`}
                  style={{ width: '1px', height: '12px', background: tokens.border, flexShrink: 0 }}
                />
              )}
            </>
          ))}
          {/* Parallel Trends indicator */}
          <div style={{ width: '1px', height: '12px', background: tokens.border, flexShrink: 0 }} />
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
            {parallelTrendsPass ? (
              <CheckCircle2 style={{ color: tokens.successGreen }} size={13} strokeWidth={2} />
            ) : (
              <AlertTriangle style={{ color: tokens.warningAmber }} size={13} strokeWidth={2} />
            )}
            <span
              style={{
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.hint,
                fontWeight: tokens.fontWeight.regular,
                color: parallelTrendsPass ? tokens.successGreen : tokens.warningAmber,
              }}
            >
              {parallelTrendsPass ? 'Pre-test trends aligned' : 'Pre-test trends diverged'}
            </span>
          </div>
        </div>

        {/* Row 4: Progress + Action buttons */}
        <div style={{ height: '1px', background: tokens.border, margin: '16px 0' }} />
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
            <span
              style={{
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.sm,
                color: tokens.textSecondary,
              }}
            >
              Day {hasData ? daysCurrent : 0}
              {daysEstimated
                ? daysCurrent > daysEstimated
                  ? ` · past the ${daysEstimated}-day estimate`
                  : ` of estimated ${daysEstimated} days`
                : ''}
            </span>
            <div
              style={{
                width: '280px',
                height: '8px',
                background: tokens.activeSurface,
                borderRadius: '99px',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${hasData ? progressPct : 0}%`,
                  height: '100%',
                  background: tokens.accentBlue,
                  borderRadius: '99px',
                }}
              />
            </div>
            <span
              style={{
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.hint,
                color: tokens.textSecondary,
              }}
            >
              {unitsReporting != null
                ? `${unitsReporting} of ${unitsTotal} ${unitsLabel} reporting`
                : `Awaiting ${unitsLabel} data`}{' '}
              · {todayShort}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {(srmPercentages || hasData) && (
              <button
                onClick={() => setShowSRM((s) => !s)}
                style={{
                  height: '32px',
                  padding: '0 10px',
                  cursor: 'pointer',
                  background: 'none',
                  border: `1px solid ${tokens.border}`,
                  borderRadius: tokens.radius.md,
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.hint,
                  fontWeight: tokens.fontWeight.regular,
                  color: tokens.textSecondary,
                }}
              >
                {showSRM ? 'Hide SRM' : 'SRM Check'}
              </button>
            )}
            <div style={{ width: '1px', height: '20px', background: tokens.border }} />
            <RefreshBtn refreshing={refreshing} onClick={handleRefresh} />
            <ExportPDFBtn exporting={exporting} onClick={exportPDF} />
            <HeaderBtn icon={Bell} label="Slack Alerts" onClick={() => setShowSlackModal(true)} />
            <HeaderBtn icon={Pencil} label="Edit" onClick={() => setShowEditModal(true)} />
            <HeaderBtn
              icon={StopCircle}
              label="End Test"
              onClick={() => setShowEndModal(true)}
              danger
            />
          </div>
        </div>
      </div>
      {/* ── Content ─────────────────────────────────────────────────────────── */}
      <div ref={reportRef}>
        {!hasData ? (
          refreshing ? (
            /* ── Loading state (Refresh Data clicked, no snapshot yet) ── */
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                minHeight: '400px',
                padding: '48px 32px',
              }}
            >
              <Loader2
                size={40}
                strokeWidth={1.5}
                style={{
                  animation: 'spinIcon 1s linear infinite',
                  marginBottom: '20px',
                  color: tokens.accentBlue,
                }}
              />
              <p
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: '18px',
                  fontWeight: tokens.fontWeight.semibold,
                  color: tokens.textPrimary,
                  marginBottom: '8px',
                }}
              >
                Running monitoring analysis…
              </p>
              <p
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.base,
                  color: tokens.textSecondary,
                  textAlign: 'center',
                  maxWidth: '420px',
                  lineHeight: 1.6,
                  marginBottom: '12px',
                }}
              >
                Fetching {isGoogleAds ? 'Google Ads' : 'GA4'} data and computing statistics. Geo
                splits typically take 5–8 minutes; product splits 1–3 minutes. The page updates
                automatically when done.
              </p>
              <p
                style={{
                  fontFamily: tokens.fontMono ?? tokens.fontUI,
                  fontSize: tokens.fontSize.sm,
                  color: tokens.accentBlue,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {Math.floor(refreshElapsed / 60)}m {String(refreshElapsed % 60).padStart(2, '0')}s
                elapsed
              </p>
            </div>
          ) : monitoringTooNew ? (
            /* ── Not enough data yet: server won't collect until the test is 2+ days old ── */
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                minHeight: '400px',
                padding: '48px 32px',
              }}
            >
              <Clock
                size={40}
                strokeWidth={1.5}
                style={{ marginBottom: '20px', color: tokens.textSecondary }}
              />
              <p
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: '18px',
                  fontWeight: tokens.fontWeight.semibold,
                  color: tokens.textPrimary,
                  marginBottom: '8px',
                }}
              >
                Not enough data yet
              </p>
              <p
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.base,
                  color: tokens.textSecondary,
                  textAlign: 'center',
                  maxWidth: '440px',
                  lineHeight: 1.6,
                }}
              >
                Monitoring begins once the test has at least 2 full days of data
                {monitoringStartLabel ? ` — this test started ${monitoringStartLabel}` : ''}. Check
                back in a day or two, then click Refresh Data.
              </p>
            </div>
          ) : monitoringStalled ? (
            /* ── Stalled: old enough but no snapshots after a long wait → likely insufficient data ── */
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                minHeight: '400px',
                padding: '48px 32px',
              }}
            >
              <AlertTriangle
                size={40}
                strokeWidth={1.5}
                style={{ marginBottom: '20px', color: tokens.textSecondary }}
              />
              <p
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: '18px',
                  fontWeight: tokens.fontWeight.semibold,
                  color: tokens.textPrimary,
                  marginBottom: '8px',
                }}
              >
                No monitoring data collected yet
              </p>
              <p
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.base,
                  color: tokens.textSecondary,
                  textAlign: 'center',
                  maxWidth: '440px',
                  lineHeight: 1.6,
                }}
              >
                This test may not have enough data yet, or collection is delayed. Click Refresh Data
                to retry, or check the server logs.
              </p>
            </div>
          ) : (
            /* ── Empty state (collection in progress) ── */
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                minHeight: '400px',
                padding: '48px 32px',
              }}
            >
              <Loader2
                size={40}
                strokeWidth={1.5}
                style={{
                  marginBottom: '20px',
                  animation: 'spin 1.2s linear infinite',
                  color: tokens.accentBlue,
                }}
              />
              <p
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: '18px',
                  fontWeight: tokens.fontWeight.semibold,
                  color: tokens.textPrimary,
                  marginBottom: '8px',
                }}
              >
                Collecting monitoring data…
              </p>
              <p
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.base,
                  color: tokens.textSecondary,
                  textAlign: 'center',
                  maxWidth: '420px',
                  lineHeight: 1.6,
                }}
              >
                Monitoring is running in the background. This page will update automatically once
                the first snapshot is collected. Geo splits take 5–8 min; product splits 1–3 min.
              </p>
              <p
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.sm,
                  color: tokens.accentBlue,
                  fontVariantNumeric: 'tabular-nums',
                  marginTop: '8px',
                }}
              >
                {Math.floor(refreshElapsed / 60)}m {String(refreshElapsed % 60).padStart(2, '0')}s
                elapsed
              </p>
            </div>
          )
        ) : (
          <div style={{ padding: '32px' }}>
            {/* SRM Warning Banner — only when real snapshot data exists */}
            {showSRM &&
              srmPercentages &&
              (() => {
                const srmOk = Math.abs(srmPercentages.ctrlPct - srmBaseline.ctrlPct) <= 3;
                // #779 Tier-3: the SRM metric is "revenue" for a Google Ads geo split (no sessions),
                // but that's conversion value — relabel the metric word for Google Ads.
                const srmMetricWord =
                  isGoogleAds && srmPercentages.metric === 'revenue'
                    ? 'conversion value'
                    : srmPercentages.metric;
                const bg = srmOk
                  ? 'rgb(var(--ds-brand-success) / 0.08)'
                  : 'rgb(var(--ds-brand-error) / 0.08)';
                const border = srmOk
                  ? 'rgb(var(--ds-brand-success) / 0.3)'
                  : 'rgb(var(--ds-brand-error) / 0.3)';
                const color = srmOk ? tokens.successGreen : tokens.dangerRed;
                return (
                  <div
                    style={{
                      display: 'flex',
                      gap: '12px',
                      alignItems: 'flex-start',
                      background: bg,
                      border: `1px solid ${border}`,
                      borderRadius: tokens.radius.lg,
                      padding: '14px 16px',
                      marginBottom: '20px',
                    }}
                  >
                    {srmOk ? (
                      <CheckCircle2
                        size={20}
                        strokeWidth={2}
                        style={{ flexShrink: 0, color: color }}
                      />
                    ) : (
                      <AlertTriangle
                        size={20}
                        strokeWidth={2}
                        style={{ flexShrink: 0, color: color }}
                      />
                    )}
                    <div>
                      <p
                        style={{
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.base,
                          fontWeight: tokens.fontWeight.semibold,
                          color,
                          marginBottom: '4px',
                        }}
                      >
                        {srmOk
                          ? 'SRM Check — No Issue Detected'
                          : 'Data Quality Warning — SRM Detected'}
                      </p>
                      <p
                        style={{
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.sm,
                          color,
                          lineHeight: 1.5,
                        }}
                      >
                        {srmPercentages.metric === 'products'
                          ? `Observed product reporting split: Control ${srmPercentages.ctrlPct}% / Test ${srmPercentages.tstPct}% — expected 50% / 50%.`
                          : `Observed ${srmMetricWord} split: Control ${srmPercentages.ctrlPct}% / Test ${srmPercentages.tstPct}% — expected from baseline: Control ${srmBaseline.ctrlPct}% / Test ${srmBaseline.tstPct}%.`}{' '}
                        {srmOk
                          ? srmPercentages.metric === 'products'
                            ? 'Product reporting is balanced — no tracking issues detected.'
                            : `The ${srmMetricWord} allocation looks balanced — test results are not affected.`
                          : srmPercentages.metric === 'products'
                            ? 'Product reporting is skewed from expected. One group may have a tracking or assignment issue — check that both groups are correctly configured in Google Ads.'
                            : `${srmPercentages.metric === 'sessions' ? 'Session' : isGoogleAds ? 'Conversion value' : 'Revenue'} allocation differs from the pre-test baseline. Results may be unreliable — check tracking implementation before drawing conclusions.`}
                      </p>
                    </div>
                  </div>
                );
              })()}

            {/* Statistical Summary */}
            <p
              style={{
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.md,
                fontWeight: tokens.fontWeight.semibold,
                color: tokens.textPrimary,
                marginBottom: '12px',
              }}
            >
              Statistical Summary
            </p>
            <div style={{ ...card, overflow: 'hidden', marginBottom: '32px' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
                <colgroup>
                  <col style={{ width: '180px' }} />
                  <col style={{ width: '220px' }} />
                  <col style={{ width: '170px' }} />
                  <col />
                  <col style={{ width: '160px' }} />
                </colgroup>
                {/* Column headers */}
                <thead>
                  <tr
                    style={{
                      background: tokens.pageBg,
                      borderBottom: `1px solid ${tokens.border}`,
                      height: '40px',
                    }}
                  >
                    {[
                      'Group',
                      'Status',
                      'What the ads added',
                      // Named for what it is. "95% CI Lift Range" invited reading it as the
                      // range around the figure to its left, and "Measured gap" did not say gap
                      // between what. Each group is compared with its own past, and this is the
                      // difference between those two changes -- a different scale from the column
                      // beside it, which is what the legend has to spell out.
                      'Difference in growth',
                      // The result is only the change's doing if the arms were level to begin with.
                      // Nothing on this page said whether they were.
                      'Before \u2192 during',
                      'P(Test > Control)',
                    ].map((h) => (
                      <th
                        key={h}
                        style={{
                          padding: '8px 16px',
                          textAlign: 'left',
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.xs,
                          fontWeight: tokens.fontWeight.semibold,
                          color: tokens.textSecondary,
                          textTransform: 'uppercase',
                          letterSpacing: '0.5px',
                          // Was nowrap, which is what let a long header run under its neighbour
                          // once the table grew to seven columns. Wrapping costs a line of height
                          // and keeps every name inside its own cell.
                          verticalAlign: 'bottom',
                          lineHeight: 1.3,
                        }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {!visibleMetrics && (
                    <tr>
                      <td
                        colSpan={5}
                        style={{
                          padding: '24px 16px',
                          textAlign: 'center',
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.sm,
                          color: tokens.textSecondary,
                        }}
                      >
                        Statistical results will appear after the first monitoring run.
                      </td>
                    </tr>
                  )}
                  {(visibleMetrics || []).flatMap((metric, mi) => {
                    const isFirstMetric = mi === 0;
                    const isLastMetric = mi === visibleMetrics.length - 1;
                    return [
                      // Metric section header row
                      <tr
                        key={`hdr-${mi}`}
                        style={{
                          background: tokens.pageBg,
                          borderTop: isFirstMetric ? 'none' : `1px solid ${tokens.border}`,
                          borderBottom: `1px solid ${tokens.border}`,
                          height: '36px',
                        }}
                      >
                        <td
                          colSpan={6}
                          style={{
                            padding: '0 16px',
                            fontFamily: tokens.fontUI,
                            fontSize: tokens.fontSize.xs,
                            fontWeight: tokens.fontWeight.semibold,
                            color: tokens.textSecondary,
                            textTransform: 'uppercase',
                            letterSpacing: '0.5px',
                          }}
                        >
                          {gaMetricLabel(metric.name, isGoogleAds, isGa4Product)}
                        </td>
                      </tr>,
                      // Group data rows
                      ...metric.rows.map((row, ri) => {
                        const isLastRowInGroup = ri === metric.rows.length - 1;
                        const groupColor = groupColors[row.group] || tokens.accentBlue;
                        const borderStyle =
                          isLastRowInGroup && isLastMetric
                            ? 'none'
                            : isLastRowInGroup
                              ? `2px solid ${tokens.border}`
                              : `1px solid ${tokens.divider}`;

                        return (
                          <tr
                            key={`${mi}-${ri}`}
                            style={{ height: '48px', borderBottom: borderStyle }}
                            onMouseEnter={(e) => {
                              e.currentTarget.style.background = tokens.pageBg;
                            }}
                            onMouseLeave={(e) => {
                              e.currentTarget.style.background = 'transparent';
                            }}
                          >
                            {/* Group */}
                            <td style={{ padding: '0 16px' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <div
                                  style={{
                                    width: '8px',
                                    height: '8px',
                                    borderRadius: '50%',
                                    background: groupColor,
                                    flexShrink: 0,
                                  }}
                                />
                                <span
                                  style={{
                                    fontFamily: tokens.fontUI,
                                    fontSize: tokens.fontSize.base,
                                    color: tokens.textPrimary,
                                  }}
                                >
                                  {row.group}
                                </span>
                              </div>
                            </td>
                            {/* Status */}
                            <td style={{ padding: '0 16px' }}>
                              <StatusPill status={row.status} />
                            </td>
                            {/* What the ads added — the incremental total, in the metric's own
                                units. No interval beside it: the stored CI is on the growth-gap
                                scale and converting it here would mix a CUPED-adjusted centre with
                                a raw-ratio one. The Measured gap column carries the precision. */}
                            <td style={{ padding: '0 16px' }}>
                              {(() => {
                                const cf = liftVsCounterfactual(
                                  reportApiData,
                                  metric.name.toLowerCase() === 'revenue'
                                    ? 'revenue'
                                    : 'transactions',
                                );
                                if (!cf)
                                  return <span style={{ color: tokens.textSecondary }}>—</span>;
                                const isRev = metric.name.toLowerCase() === 'revenue';
                                const amount = isRev
                                  ? `$${Math.round(Math.abs(cf.incremental)).toLocaleString('en-US')}`
                                  : Math.round(Math.abs(cf.incremental)).toLocaleString('en-US');
                                return (
                                  <div
                                    style={{ display: 'flex', alignItems: 'baseline', gap: '6px' }}
                                  >
                                    <span
                                      style={{
                                        fontFamily: tokens.fontUI,
                                        fontSize: tokens.fontSize.base,
                                        fontWeight: tokens.fontWeight.semibold,
                                        color: tokens.textPrimary,
                                      }}
                                    >
                                      {cf.incremental >= 0 ? '+' : '−'}
                                      {amount}
                                    </span>
                                    <span
                                      style={{
                                        fontFamily: tokens.fontUI,
                                        fontSize: tokens.fontSize.hint,
                                        color: tokens.textSecondary,
                                      }}
                                      title={
                                        cf.range
                                          ? `95% range: ${
                                              isRev
                                                ? `$${Math.round(cf.range.low).toLocaleString('en-US')} to $${Math.round(cf.range.high).toLocaleString('en-US')}`
                                                : `${Math.round(cf.range.low).toLocaleString('en-US')} to ${Math.round(cf.range.high).toLocaleString('en-US')}`
                                            }`
                                          : undefined
                                      }
                                    >
                                      {cf.pct >= 0 ? '+' : '−'}
                                      {Math.abs(cf.pct).toFixed(1)}%
                                      {cf.range
                                        ? ` · ±${
                                            isRev
                                              ? `$${Math.round((cf.range.high - cf.range.low) / 2).toLocaleString('en-US')}`
                                              : Math.round(
                                                  (cf.range.high - cf.range.low) / 2,
                                                ).toLocaleString('en-US')
                                          }`
                                        : ''}
                                    </span>
                                  </div>
                                );
                              })()}
                            </td>
                            {/* Measured gap (95% range) */}
                            <td style={{ padding: '0 16px' }}>
                              <CICell lower={row.ciLower} upper={row.ciUpper} />
                            </td>
                            {/* Before -> during: the same comparison, either side of the change. */}
                            <td style={{ padding: '0 16px', whiteSpace: 'nowrap' }}>
                              {row.beforePct == null || row.duringPct == null ? (
                                <span
                                  style={{
                                    fontFamily: tokens.fontUI,
                                    fontSize: tokens.fontSize.sm,
                                    color: tokens.textSecondary,
                                  }}
                                >
                                  &mdash;
                                </span>
                              ) : (
                                (() => {
                                  const side = (v) =>
                                    `${Math.abs(v).toFixed(1)}% ${v < 0 ? 'behind' : 'ahead'}`;
                                  // Level beforehand is what makes the during figure attributable.
                                  // Anything past a few points is a head start worth seeing.
                                  const levelBefore = Math.abs(row.beforePct) <= 5;
                                  return (
                                    <>
                                      <div
                                        style={{
                                          fontFamily: tokens.fontUI,
                                          fontSize: tokens.fontSize.sm,
                                          color: levelBefore
                                            ? tokens.textSecondary
                                            : tokens.warningAmber,
                                        }}
                                      >
                                        Before: {side(row.beforePct)}
                                      </div>
                                      <div
                                        style={{
                                          fontFamily: tokens.fontUI,
                                          fontSize: tokens.fontSize.base,
                                          fontWeight: tokens.fontWeight.semibold,
                                          color: tokens.textPrimary,
                                        }}
                                      >
                                        During: {side(row.duringPct)}
                                      </div>
                                    </>
                                  );
                                })()
                              )}
                            </td>
                            {/* P(Test > Control) */}
                            <td style={{ padding: '0 16px' }}>
                              {(() => {
                                const interp = probInterpretation(
                                  row.probability,
                                  reportApiData?.groups.find((g) => g.groupRole === 'control')
                                    ?.groupLabel ?? 'control',
                                  reportApiData?.groups.find((g) => g.groupRole === 'test')
                                    ?.groupLabel ?? 'test',
                                );
                                const toneColor =
                                  interp.tone === 'pos'
                                    ? tokens.successGreen
                                    : interp.tone === 'neg'
                                      ? tokens.dangerRed
                                      : tokens.textSecondary;
                                return (
                                  <div
                                    style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}
                                  >
                                    <span
                                      style={{
                                        fontFamily: tokens.fontUI,
                                        fontSize: tokens.fontSize.base,
                                        fontWeight: tokens.fontWeight.semibold,
                                        color: tokens.textPrimary,
                                      }}
                                    >
                                      {row.probability.toFixed(1)}%
                                    </span>
                                    <span
                                      style={{
                                        fontFamily: tokens.fontUI,
                                        fontSize: tokens.fontSize.hint,
                                        color: toneColor,
                                      }}
                                    >
                                      {interp.label}
                                    </span>
                                  </div>
                                );
                              })()}
                            </td>
                          </tr>
                        );
                      }),
                    ];
                  })}
                </tbody>
              </table>
              {/* Multiple Metric Correction footnote */}
              <div
                style={{
                  borderTop: `1px solid ${tokens.divider}`,
                  padding: '10px 16px',
                  background: tokens.pageBg,
                  borderRadius: `0 0 ${tokens.radius.lg} ${tokens.radius.lg}`,
                }}
              >
                {/* Named, not numbered. Asterisk markers made the reader count symbols to find
                    the right line, and the markers themselves lengthened headers that were already
                    colliding. Every column that is not self-explanatory gets its name and a plain
                    sentence. */}
                <div
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.hint,
                    color: tokens.textSecondary,
                    lineHeight: 1.6,
                    marginBottom: '6px',
                    display: 'grid',
                    gap: '5px',
                  }}
                >
                  {[
                    [
                      'What the ads added',
                      'What the test group earned above what it would have earned without the ads.',
                    ],
                    [
                      'Difference in growth',
                      'Each group is compared with its own past, not with each other. This is the difference between those two changes, and the range we are 95% sure the true figure sits in. It is on a different scale from the figure on the left, so the two will not match. A narrower range means we measured it more precisely.',
                    ],
                    [
                      'Before \u2192 during',
                      'How far apart the two groups were in the year before the test, and during it. They should be close to level before. If the test group was already ahead, some of the gap measured during the test was a head start rather than the change.',
                    ],
                    [
                      'P(Test > Control)',
                      'How likely it is that the ads helped rather than hurt. It speaks to direction only, not to how big the effect was.',
                    ],
                  ].map(([name, text]) => (
                    <div key={name}>
                      <strong style={{ color: tokens.textPrimary }}>{name}</strong>
                      {' \u2014 '}
                      {text}
                    </div>
                  ))}
                </div>
                <span
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.hint,
                    fontWeight: tokens.fontWeight.regular,
                    color: tokens.textSecondary,
                    fontStyle: 'italic',
                  }}
                >
                  <span
                    title={`Significance thresholds are adjusted for evaluating ${
                      visibleMetrics?.length ?? 3
                    } metrics at once, so testing several does not inflate the chance of a false positive.`}
                    style={{ borderBottom: `1px dotted ${tokens.border}`, cursor: 'help' }}
                  >
                    Adjusted for multiple metrics
                  </span>
                </span>
              </div>
            </div>

            {/* Early-day significance caution banner */}
            {earlySignificant &&
              (() => {
                return (
                  <div
                    style={{
                      display: 'flex',
                      gap: '12px',
                      alignItems: 'flex-start',
                      background: 'rgb(var(--ds-brand-warning) / 0.08)',
                      border: '1px solid rgb(var(--ds-brand-warning) / 0.3)',
                      borderRadius: tokens.radius.lg,
                      padding: '14px 16px',
                      marginBottom: '20px',
                    }}
                  >
                    <AlertTriangle
                      size={18}
                      strokeWidth={2}
                      style={{ flexShrink: 0, color: tokens.warningAmber }}
                    />
                    <div>
                      <p
                        style={{
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.base,
                          fontWeight: tokens.fontWeight.semibold,
                          color: tokens.warningAmber,
                          margin: '0 0 4px',
                        }}
                      >
                        Day {daysCurrent} — Interpret these results with caution
                      </p>
                      <p
                        style={{
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.sm,
                          color: tokens.warningAmber,
                          lineHeight: 1.5,
                          margin: 0,
                        }}
                      >
                        Significant results this early most likely reflect a pre-existing imbalance
                        between groups in the baseline period, not the test effect. The statistical
                        model includes months of pre-test data — any prior difference between groups
                        can register as significant before the intervention has had time to take
                        effect. Continue monitoring for at least 7 days before drawing conclusions.
                      </p>
                    </div>
                  </div>
                );
              })()}

            {/* Plain-language summary — hidden when the Day 1 caution banner is showing to avoid contradiction */}
            {apiMetrics &&
              apiMetrics.length > 0 &&
              !earlySignificant &&
              (() => {
                const revRow = apiMetrics.find((m) => m.name === 'Revenue')?.rows?.[0];
                const txnRow = apiMetrics.find((m) => m.name === 'Transactions')?.rows?.[0];
                // A metric is "confirmed" only when the monitoring STATUS says significant — that
                // status gates on the test reaching its planned duration (an anti-peeking guard), so a
                // CI that momentarily clears zero before then reads as "trending", not "confirmed".
                // This keeps the summary, the charts and the Status chip all telling one story.
                const statusSig = (s?: string | null) =>
                  (s ?? '').toLowerCase().includes('significant');
                const ciClears = (r?: { ciLower?: number; ciUpper?: number } | null) =>
                  !!r && r.ciLower != null && r.ciUpper != null && (r.ciLower > 0 || r.ciUpper < 0);
                const revSig = statusSig(revRow?.status);
                const txnSig = statusSig(txnRow?.status);
                // CI already excludes zero but the status hasn't declared it yet (before planned length)
                const revTrend = !revSig && ciClears(revRow);
                const txnTrend = !txnSig && ciClears(txnRow);
                const revLift = revRow?.liftPct ?? 0;
                const txnLift = txnRow?.liftPct ?? 0;
                const revPos = revLift >= 0;
                const revNeg = revLift < 0;
                const txnNeg = txnLift < 0;
                const daysLeft = Math.max(0, daysEstimated - daysCurrent);
                let headline, detail;
                const revFlat = Math.abs(revLift) < NEGLIGIBLE_PCT;
                const txnFlat = Math.abs(txnLift) < NEGLIGIBLE_PCT;
                if (revFlat && txnFlat) {
                  headline = 'No meaningful difference — test and control are essentially flat.';
                  detail = `Revenue (${fmtPctAdaptive(revLift)}) and transactions (${fmtPctAdaptive(txnLift)}) are both within ${NEGLIGIBLE_PCT}% of control — a practically negligible difference${
                    revSig || txnSig
                      ? '. It only registers as "significant" because this test is highly powered; it is not a real-world change'
                      : ''
                  }. No action needed unless the gap widens.`;
                } else if (revSig && txnSig && !revNeg && !txnNeg) {
                  headline = 'Strong result — both metrics confirmed.';
                  // No sentence here. The Statistical Summary above already carries both
                  // percentages and their intervals; repeating them as "revenue is up 15.5% and
                  // transactions are up 11.3%" put a fourth and fifth number on the screen that
                  // read as a comparison between the groups, which they are not. The incremental
                  // totals below say what the test was worth without competing with any of it.
                  detail = '';
                } else if (txnSig && revPos) {
                  headline = `${txnLabel} confirmed positive. Revenue is building.`;
                  detail = `${txnLabel} are up ${txnLift.toFixed(1)}% — that's confirmed. Revenue is trending up ${revLift.toFixed(1)}% in the same direction but the confidence interval still spans zero. Keep running to lock in the revenue signal.`;
                } else if (revSig && txnSig && revNeg && txnNeg) {
                  headline = 'Clear negative result — both metrics confirmed declining.';
                  detail = `Revenue is down ${Math.abs(revLift).toFixed(1)}% and ${txnNoun} are down ${Math.abs(txnLift).toFixed(1)}% vs control, both statistically significant. Before attributing this to the intervention, verify the test setup (e.g. that the geo targeting matches the intended design) is correct.`;
                } else if (revSig && revNeg && !txnSig) {
                  headline = `Revenue confirmed negative. ${txnLabel} still uncertain.`;
                  detail = `Revenue is down ${Math.abs(revLift).toFixed(1)}% — confirmed. ${txnLabel} are ${txnNeg ? `down ${Math.abs(txnLift).toFixed(1)}%` : `up ${txnLift.toFixed(1)}%`} but the confidence interval still spans zero. The revenue signal is a concern — worth reviewing the intervention.`;
                } else if (txnSig && txnNeg && !revSig) {
                  headline = `${txnLabel} confirmed negative. Revenue still uncertain.`;
                  detail = `${txnLabel} are down ${Math.abs(txnLift).toFixed(1)}% — confirmed. Revenue is ${revNeg ? `down ${Math.abs(revLift).toFixed(1)}%` : `up ${revLift.toFixed(1)}%`} but the confidence interval still spans zero. Keep running to see if the revenue signal resolves.`;
                } else if (revSig && !revNeg && !txnSig) {
                  headline = `Revenue confirmed positive. ${txnLabel} are building.`;
                  detail =
                    txnLift >= 0
                      ? `Revenue is up ${revLift.toFixed(1)}% — confirmed. ${txnLabel} are also trending up ${txnLift.toFixed(1)}% but need a bit more data to cross the significance threshold.`
                      : `Revenue is up ${revLift.toFixed(1)}% — confirmed. ${txnLabel} are slightly down (${txnLift.toFixed(1)}%) but still within normal variation — not a concern yet. Check back as more data accumulates.`;
                } else if (revTrend || txnTrend) {
                  const dir = revNeg ? 'down' : 'up';
                  headline = `Trending ${revNeg ? 'negative' : 'positive'} — clear, but not yet declared.`;
                  detail = `Revenue is ${dir} ${Math.abs(revLift).toFixed(1)}% and its confidence interval already excludes zero — but it is not declared statistically significant until the test reaches its planned duration (Day ${daysCurrent} of ${daysEstimated}), an anti-peeking safeguard. ${txnLabel} ${txnTrend ? `are also trending (${txnLift >= 0 ? '+' : ''}${txnLift.toFixed(1)}%)` : `remain within normal variation (${txnLift >= 0 ? '+' : ''}${txnLift.toFixed(1)}%)`}. Keep running to confirm.`;
                } else if (!revPos) {
                  headline = 'Results trending negative — keep watching.';
                  detail = `Revenue is down ${Math.abs(revLift).toFixed(1)}% and ${txnNoun} are down ${Math.abs(txnLift).toFixed(1)}% at this stage, but the confidence intervals still span zero — within normal variation. Worth monitoring over the next ${daysLeft} days.`;
                } else {
                  headline = `Day ${daysCurrent} — too early to draw conclusions.`;
                  detail = `Revenue is up ${revLift.toFixed(1)}% and ${txnNoun} are up ${txnLift.toFixed(1)}%, both directionally positive, but the confidence intervals still span zero — within normal variation at this stage. Give it roughly ${daysLeft} more days.`;
                }
                return (
                  <div
                    style={{
                      background: tokens.pageBg,
                      border: `1px solid ${tokens.border}`,
                      borderRadius: tokens.radius.lg,
                      padding: '14px 18px',
                      marginBottom: '32px',
                    }}
                  >
                    <p
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.base,
                        fontWeight: tokens.fontWeight.semibold,
                        color: tokens.textPrimary,
                        margin: '0 0 4px',
                      }}
                    >
                      {relabelText(headline)}
                    </p>
                    {detail && (
                      <p
                        style={{
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.sm,
                          color: tokens.textSecondary,
                          margin: 0,
                          lineHeight: 1.6,
                        }}
                      >
                        {relabelText(detail)}
                      </p>
                    )}
                  </div>
                );
              })()}

            {/* Performance Charts */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: '4px',
              }}
            >
              <p
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.md,
                  fontWeight: tokens.fontWeight.semibold,
                  color: tokens.textPrimary,
                  margin: 0,
                }}
              >
                Test vs. Control Performance
              </p>
              {/* YOY / Test vs Control segmented control */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.sm,
                    fontWeight: tokens.fontWeight.regular,
                    color: tokens.textSecondary,
                  }}
                >
                  View
                </span>
                <div
                  style={{
                    display: 'inline-flex',
                    overflow: 'hidden',
                    border: `1px solid ${tokens.border}`,
                    borderRadius: tokens.radius.lg,
                    background: tokens.pageBg,
                  }}
                >
                  {[
                    { key: 'testVsControl', label: 'Test vs Control', disabled: false },
                    // #779 Tier-3: YoY pulls from GA4 (getTestYoy), so it isn't valid for a Google
                    // Ads test — hide the option rather than show GA4 data for a Google Ads split.
                    ...(isGoogleAds
                      ? []
                      : [
                          {
                            key: 'yoy',
                            label: yoyLoading ? 'Loading…' : 'Year-over-Year',
                            disabled: false,
                          },
                        ]),
                  ].map(({ key, label, disabled }, i, arr) => {
                    const sel = chartView === key;
                    return (
                      <button
                        key={key}
                        onClick={() => {
                          if (disabled) return;
                          setChartView(key);
                          if (key === 'yoy' && reportApiData && !yoyApiData && !yoyLoading) {
                            const testId = test?._apiId ?? test?.id;
                            if (testId) {
                              setYoyLoading(true);
                              fetchTestYoy(testId)
                                .then((res) => {
                                  if (res?.success && res.data) setYoyApiData(res.data);
                                })
                                .catch(() => {
                                  setToastMsg('Failed to load year-over-year data');
                                  setTimeout(() => setToastMsg(''), 4000);
                                })
                                .finally(() => setYoyLoading(false));
                            }
                          }
                        }}
                        title={undefined}
                        style={{
                          height: '32px',
                          padding: '0 14px',
                          background: sel ? tokens.surfaceBg : 'transparent',
                          color: disabled
                            ? tokens.border
                            : sel
                              ? tokens.textPrimary
                              : tokens.textSecondary,
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.sm,
                          fontWeight: sel ? tokens.fontWeight.semibold : tokens.fontWeight.medium,
                          border: 'none',
                          borderRight: i < arr.length - 1 ? `1px solid ${tokens.border}` : 'none',
                          boxShadow: sel ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                          cursor: disabled ? 'not-allowed' : 'pointer',
                          transition: 'all 150ms',
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            <p
              style={{
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.sm,
                color: tokens.textSecondary,
                marginBottom: apiChartData ? '4px' : '16px',
              }}
            >
              {showYoyData
                ? `${display.startDate} — ${todayFmt} · Comparing this year vs same period last year`
                : chartSubtitle}
            </p>
            {showYoyData && yoyLoading && (
              <div
                style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}
              >
                <Loader2
                  size={14}
                  style={{ animation: 'spinIcon 1s linear infinite', color: tokens.accentBlue }}
                />
                <span
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.sm,
                    color: tokens.textSecondary,
                  }}
                >
                  Fetching last year&apos;s data from {isGoogleAds ? 'Google Ads' : 'GA4'}…
                </span>
              </div>
            )}
            {apiChartData && !showYoyData && (
              <p
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.hint,
                  color: tokens.textSecondary,
                  marginBottom: '16px',
                  fontStyle: 'italic',
                }}
              >
                Historical data before {display.startDate} is the baseline period used to establish
                pre-test trends. The test effect starts from the launch date.
              </p>
            )}

            {/* Revenue — full width */}
            <div style={{ ...card, padding: '20px', marginBottom: '16px' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '8px',
                }}
              >
                <span
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.base,
                    fontWeight: tokens.fontWeight.semibold,
                    color: tokens.textPrimary,
                  }}
                >
                  {gaMetricLabel('Revenue', isGoogleAds)}
                </span>
                {showYoyData
                  ? (() => {
                      const lift = computeYoyLift(apiChartData, yoyChartData, 'revenue');
                      return lift != null ? (
                        <LiftBadge
                          label={`${lift >= 0 ? '+' : ''}${lift.toFixed(1)}% vs last year`}
                        />
                      ) : null;
                    })()
                  : // No badge in Test vs Control. The chart plots each group's raw revenue, so
                    // the lines sit about 25% apart on Simply Seattle while the badge read
                    // "+15.52%" — the difference-in-differences, a different quantity. Two numbers
                    // that disagree in the same glance, and the one in large type is the one that
                    // cannot be checked against the picture. The figure lives in the Statistical
                    // Summary, where it has a column header to define it.
                    null}
              </div>
              <ChartLegend
                groups={
                  showYoyData
                    ? yoyChartData
                      ? buildApiYoyLegendGroups(reportApiData)
                      : []
                    : chartGroups
                }
              />
              <LineChart
                series={
                  showYoyData
                    ? yoyChartData
                      ? buildApiYoySeries(apiChartData, yoyChartData, 'revenue', reportApiData)
                      : []
                    : buildApiSeries(apiChartData, 'revenue', reportApiData) || []
                }
                dataLabels={dataLabels}
                height={200}
                yFmt={CHART_DEFS[0].yFmt}
                tooltipFmt={CHART_DEFS[0].tooltipFmt}
              />
              {(() => {
                const pStyle = {
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.sm,
                  color: tokens.textSecondary,
                  marginTop: '10px',
                  paddingTop: '10px',
                  borderTop: `1px solid ${tokens.divider}`,
                  lineHeight: 1.5,
                };
                if (showYoyData && yoyChartData) {
                  const groupLifts = computeYoyGroupLifts(apiChartData, yoyChartData, 'revenue');
                  if (!groupLifts?.length) return null;
                  const ctrlLift = groupLifts[0],
                    testLift = groupLifts[1];
                  if (ctrlLift == null || testLift == null) return null;
                  const diff = testLift - ctrlLift;
                  let text;
                  if (Math.abs(diff) < 2)
                    text = `Both groups are tracking similarly vs last year (control ${ctrlLift >= 0 ? '+' : ''}${ctrlLift.toFixed(1)}%, test ${testLift >= 0 ? '+' : ''}${testLift.toFixed(1)}%). The macro revenue trend is consistent across groups, so the test-vs-control difference is not driven by external seasonality.`;
                  else if (testLift > ctrlLift)
                    text = `The test group is outpacing control year-over-year (test ${testLift >= 0 ? '+' : ''}${testLift.toFixed(1)}% vs control ${ctrlLift >= 0 ? '+' : ''}${ctrlLift.toFixed(1)}%). That ${diff.toFixed(1)}pp gap reinforces the positive test effect — the variant is generating more incremental revenue than prior-year trends would predict.`;
                  else
                    text = `Control is outpacing the test group year-over-year (control ${ctrlLift >= 0 ? '+' : ''}${ctrlLift.toFixed(1)}% vs test ${testLift >= 0 ? '+' : ''}${testLift.toFixed(1)}%). That ${Math.abs(diff).toFixed(1)}pp gap suggests the test variant may be holding back natural growth — worth keeping an eye on.`;
                  return <p style={pStyle}>{relabelText(text)}</p>;
                }
                const row = apiMetrics?.find((m) => m.name === 'Revenue')?.rows?.[0];
                if (!row) return null;
                const lift = row.liftPct ?? (row.ciLower + row.ciUpper) / 2;
                const ciClears =
                  row.ciLower != null &&
                  row.ciUpper != null &&
                  (row.ciLower > 0 || row.ciUpper < 0);
                // Declare significant only when the status says so (gated on planned duration);
                // a CI that clears zero before then is a clear "trend", not a "confirmed" result.
                const sig = (row.status ?? '').toLowerCase().includes('significant');
                const trend = !sig && ciClears;
                const flat = Math.abs(lift) < NEGLIGIBLE_PCT;
                let text;
                if (flat)
                  text = `Revenue is essentially flat — no practical difference between test and control${sig ? ', and the gap is far too small to matter even though it clears the significance threshold' : ' yet'}.`;
                else if (sig && lift > 0)
                  text = `Revenue is confirmed higher in the test group than in control. The size of the effect is in the Statistical Summary above.`;
                else if (sig)
                  text = `Revenue is confirmed lower in the test group than in control. Verify the test setup is correct before concluding the intervention caused it.`;
                else if (trend)
                  text = `Revenue is trending ${lift >= 0 ? 'up' : 'down'} and the confidence interval already excludes zero — a clear ${lift >= 0 ? 'positive' : 'negative'} trend — but it isn't declared significant until the test reaches its planned duration (an anti-peeking safeguard). Keep running to confirm.`;
                else if (lift > 0)
                  text = `Revenue is running above control — a positive early signal, but still within the margin of error. It needs more time to become conclusive.`;
                else
                  text = `Revenue is running below control but still within normal variation at this stage. Hold off on conclusions until the result is confirmed.`;
                return <p style={pStyle}>{relabelText(text)}</p>;
              })()}
            </div>

            {/* Sessions + Transactions — two columns */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: '16px',
                marginBottom: chartView === 'yoy' ? '16px' : '32px',
              }}
            >
              {[
                {
                  key: 'sessions',
                  label: 'Sessions',
                  yFmt: CHART_DEFS[1].yFmt,
                  tooltipFmt: CHART_DEFS[1].tooltipFmt,
                },
                {
                  key: 'transactions',
                  label: gaMetricLabel(txnLabel, isGoogleAds, isGa4Product),
                  yFmt: CHART_DEFS[2].yFmt,
                  tooltipFmt: CHART_DEFS[2].tooltipFmt,
                },
              ].map((ch) => {
                const sessionsUnavailable =
                  ch.key === 'sessions' && apiChartData && !apiChartData.sessionsAvailable;
                return (
                  <div key={ch.key} style={{ ...card, padding: '20px' }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        marginBottom: '8px',
                      }}
                    >
                      <span
                        style={{
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.base,
                          fontWeight: tokens.fontWeight.semibold,
                          color: tokens.textPrimary,
                        }}
                      >
                        {ch.label}
                      </span>
                      {!sessionsUnavailable &&
                        (showYoyData
                          ? (() => {
                              const lift = computeYoyLift(apiChartData, yoyChartData, ch.key);
                              return lift != null ? (
                                <LiftBadge
                                  label={`${lift >= 0 ? '+' : ''}${lift.toFixed(1)}% vs last year`}
                                />
                              ) : null;
                            })()
                          : // Same reason as the revenue chart above: these plot raw levels, and
                            // the lift is a difference-in-differences.
                            null)}
                    </div>
                    {sessionsUnavailable ? (
                      <div
                        style={{
                          height: '160px',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '6px',
                        }}
                      >
                        <AlertTriangle
                          style={{ color: tokens.textSecondary }}
                          size={18}
                          strokeWidth={1.75}
                        />
                        <p
                          style={{
                            fontFamily: tokens.fontUI,
                            fontSize: tokens.fontSize.sm,
                            color: tokens.textSecondary,
                            fontStyle: 'italic',
                            textAlign: 'center',
                          }}
                        >
                          {isGoogleAds ? (
                            <>
                              Sessions not tracked for Google Ads.
                              <br />
                              Google Ads reporting has no sessions metric — this test measures
                              conversion value and conversions.
                            </>
                          ) : display.isGeo ? (
                            <>
                              Sessions not yet available.
                              <br />
                              GA4 typically has a 1–2 day processing delay — data will populate
                              after the next monitoring run.
                            </>
                          ) : (
                            <>
                              Sessions data not available.
                              <br />
                              The monitoring script does not record sessions for product split
                              tests.
                            </>
                          )}
                        </p>
                      </div>
                    ) : (
                      <>
                        <ChartLegend
                          groups={
                            showYoyData
                              ? yoyChartData
                                ? buildApiYoyLegendGroups(reportApiData)
                                : []
                              : chartGroups
                          }
                        />
                        <LineChart
                          series={
                            showYoyData
                              ? yoyChartData
                                ? buildApiYoySeries(
                                    apiChartData,
                                    yoyChartData,
                                    ch.key,
                                    reportApiData,
                                  )
                                : []
                              : buildApiSeries(apiChartData, ch.key, reportApiData) || []
                          }
                          dataLabels={dataLabels}
                          height={160}
                          yFmt={ch.yFmt}
                          tooltipFmt={ch.tooltipFmt}
                        />
                        {(() => {
                          const pStyle = {
                            fontFamily: tokens.fontUI,
                            fontSize: tokens.fontSize.sm,
                            color: tokens.textSecondary,
                            marginTop: '10px',
                            paddingTop: '10px',
                            borderTop: `1px solid ${tokens.divider}`,
                            lineHeight: 1.5,
                          };
                          if (showYoyData && yoyChartData) {
                            const groupLifts = computeYoyGroupLifts(
                              apiChartData,
                              yoyChartData,
                              ch.key,
                            );
                            if (!groupLifts?.length) return null;
                            const ctrlLift = groupLifts[0],
                              testLift = groupLifts[1];
                            if (ctrlLift == null || testLift == null) return null;
                            const diff = testLift - ctrlLift;
                            const label = ch.key === 'sessions' ? 'Sessions' : txnLabel;
                            let text;
                            if (Math.abs(diff) < 2)
                              text = `${label} are tracking similarly across groups vs last year (control ${ctrlLift >= 0 ? '+' : ''}${ctrlLift.toFixed(1)}%, test ${testLift >= 0 ? '+' : ''}${testLift.toFixed(1)}%). No meaningful year-over-year divergence between groups.`;
                            else if (testLift > ctrlLift)
                              text = `The test group is ahead of control year-over-year on ${label.toLowerCase()} (test ${testLift >= 0 ? '+' : ''}${testLift.toFixed(1)}% vs control ${ctrlLift >= 0 ? '+' : ''}${ctrlLift.toFixed(1)}%). That ${diff.toFixed(1)}pp gap suggests the variant is driving incremental volume beyond seasonal trends.`;
                            else
                              text = `Control is ahead of the test group year-over-year on ${label.toLowerCase()} (control ${ctrlLift >= 0 ? '+' : ''}${ctrlLift.toFixed(1)}% vs test ${testLift >= 0 ? '+' : ''}${testLift.toFixed(1)}%). Worth monitoring whether the test variant is dampening natural volume growth.`;
                            return <p style={pStyle}>{relabelText(text)}</p>;
                          }
                          const metricName =
                            ch.key === 'transactions' ? 'Transactions' : 'Sessions';
                          const row = apiMetrics?.find((m) => m.name === metricName)?.rows?.[0];
                          if (!row) return null;
                          const lift = row.liftPct ?? (row.ciLower + row.ciUpper) / 2;
                          const ciClears =
                            row.ciLower != null &&
                            row.ciUpper != null &&
                            (row.ciLower > 0 || row.ciUpper < 0);
                          const sig = (row.status ?? '').toLowerCase().includes('significant');
                          const trend = !sig && ciClears;
                          let text;
                          if (ch.key === 'sessions') {
                            if (Math.abs(lift) < 1)
                              text = `Sessions are nearly identical in both groups — the test isn't affecting how much traffic each side gets, which is exactly what you want.`;
                            else if (sig && lift > 0)
                              text = `Sessions are confirmed higher in the test group. The test is driving more traffic on that side.`;
                            else if (sig)
                              text = `Sessions are confirmed lower in the test group. Worth understanding why that side is getting less traffic.`;
                            else if (trend)
                              text = `Sessions are trending ${lift >= 0 ? 'up' : 'down'} with the confidence interval already clear of zero — a clear trend, but not declared until the test reaches its planned duration.`;
                            else
                              text = `Sessions are directionally ${lift > 0 ? 'up' : 'down'} — within normal variation. No meaningful difference in traffic yet.`;
                          } else {
                            if (sig && lift > 0)
                              text = `${txnLabel} are confirmed higher in the test group than in control. That's a strong signal.`;
                            else if (sig)
                              text = `${txnLabel} are confirmed lower than control. Verify the test setup is correct before concluding the test reduced ${txnVolume}.`;
                            else if (trend)
                              text = `${txnLabel} are trending ${lift >= 0 ? 'up' : 'down'} with the confidence interval already clear of zero — a clear trend, but not declared until the test reaches its planned duration. Keep it running to confirm.`;
                            else if (lift > 0)
                              text = `${txnLabel} are running above control — a good early sign. The confidence interval still spans zero, so this could be random variation. Keep it running to find out.`;
                            else if (lift < -1)
                              text = `${txnLabel} are slightly below control but still within normal variation. Not a concern yet — check back as more data accumulates.`;
                            else
                              text = `${txnLabel} are flat between test and control right now. No meaningful difference in ${txnVolume} at this stage.`;
                          }
                          return <p style={pStyle}>{relabelText(text)}</p>;
                        })()}
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            {/* YOY explanatory note */}
            {showYoyData && (
              <div
                style={{
                  background: tokens.pageBg,
                  borderRadius: tokens.radius.lg,
                  padding: '10px 16px',
                  marginBottom: '32px',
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
                  Year-over-year view shows each group&apos;s current performance vs the same date
                  range 12 months prior. Use this to separate seasonal growth from test-driven lift.
                </span>
              </div>
            )}

            {/* Weekly DiD Trend — only show when real DiD data exists, or for demo tests (no DB record) */}
            {(apiDidSeries || !reportApiData) && (
              <p
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.md,
                  fontWeight: tokens.fontWeight.semibold,
                  color: tokens.textPrimary,
                  marginBottom: '4px',
                }}
              >
                Weekly DiD Trend (indicative)
              </p>
            )}
            {(apiDidSeries || !reportApiData) && (
              <>
                <p
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.sm,
                    color: tokens.textSecondary,
                    marginBottom: '16px',
                    lineHeight: 1.5,
                  }}
                >
                  This is here to show whether the effect held steady or came from one or two big
                  weeks. Each bar is that week&apos;s difference between the groups, measured
                  against their own baselines; the shaded band is the spread across weeks. Read the
                  pattern rather than any single figure — the tested, confirmed result is in the
                  Statistical Summary above.
                </p>
                <div
                  style={{
                    background: tokens.surfaceBg,
                    border: `1px solid ${tokens.border}`,
                    borderRadius: tokens.radius.lg,
                    padding: '20px',
                    marginBottom: '32px',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      marginBottom: '16px',
                    }}
                  >
                    <span
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.base,
                        fontWeight: tokens.fontWeight.semibold,
                        color: tokens.textPrimary,
                      }}
                    >
                      {gaMetricLabel('Revenue', isGoogleAds)} DiD
                    </span>
                    <LiftBadge
                      label={
                        apiDidSeries?.values?.length
                          ? `${apiDidSeries.values[apiDidSeries.values.length - 1] >= 0 ? '+' : ''}${apiDidSeries.values[apiDidSeries.values.length - 1].toFixed(1)}%`
                          : '—'
                      }
                    />
                  </div>
                  <DiDChart
                    height={200}
                    values={apiDidSeries?.values ?? []}
                    ciUpper={apiDidSeries?.ciUpper ?? []}
                    ciLower={apiDidSeries?.ciLower ?? []}
                  />
                  <p
                    style={{
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.sm,
                      color: tokens.textSecondary,
                      marginTop: '12px',
                      paddingTop: '12px',
                      borderTop: `1px solid ${tokens.divider}`,
                      lineHeight: 1.5,
                    }}
                  >
                    {(() => {
                      const vals = apiDidSeries?.values ?? [];
                      const lows = apiDidSeries?.ciLower ?? [];
                      const last = vals[vals.length - 1];
                      const lo = lows[lows.length - 1];
                      const positiveWeeks = vals.filter((v) => v > 0).length;
                      const overallConfirmed = apiMetrics
                        ? apiMetrics.some((m) =>
                            m.rows?.[0]?.status
                              ?.toLowerCase()
                              .includes('statistically significant'),
                          )
                        : false;
                      if (daysCurrent <= 3)
                        return `Most of the weeks shown above are from the baseline period before this test started — only ${daysCurrent} day${daysCurrent === 1 ? '' : 's'} of test data have been collected so far. The DiD trend will become meaningful as test-period data accumulates over the coming weeks.`;
                      if (lo > 0)
                        return `The weekly spread sits above zero this week (latest DiD: +${last.toFixed(1)}%) and ${positiveWeeks} of ${vals.length} weeks have been positive — a strong, consistent directional signal. The significance-tested result is in the Statistical Summary above.`;
                      if (overallConfirmed)
                        return `The weekly bars show natural week-to-week variation (latest: ${last > 0 ? '+' : ''}${last.toFixed(1)}%), but the cumulative result is statistically confirmed in the Statistical Summary above. Individual weekly readings fluctuate — the overall test result is what matters here.`;
                      if (last > 0)
                        return `Directionally positive this week (+${last.toFixed(1)}%), but the weekly spread still crosses zero, so it could be week-to-week noise. ${positiveWeeks} of ${vals.length} weeks have been positive — keep the test running and rely on the Statistical Summary for the verdict.`;
                      return `The weekly trend is inconsistent — the spread crosses zero and the latest reading is ${last.toFixed(1)}%. Not a clear direction yet; keep the test running.`;
                    })()}
                  </p>
                </div>
              </>
            )}

            {/* Power Curve — only show when computed from real data or for demo tests */}
            {showPowerCurve && (
              <p
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.md,
                  fontWeight: tokens.fontWeight.semibold,
                  color: tokens.textPrimary,
                  marginBottom: '4px',
                }}
              >
                Power Curve
              </p>
            )}
            {showPowerCurve && overpowered && (
              <div
                style={{
                  background: tokens.surfaceBg,
                  border: `1px solid ${tokens.border}`,
                  borderRadius: tokens.radius.lg,
                  padding: '16px 20px',
                  marginBottom: '48px',
                }}
              >
                <p
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.sm,
                    color: tokens.textSecondary,
                    lineHeight: 1.5,
                    margin: 0,
                  }}
                >
                  <strong style={{ color: tokens.textPrimary }}>This test is overpowered.</strong>{' '}
                  It already has ≥99% power to detect even a {smallestPowerLiftLabel} from day one,
                  so every lift size sits at ~100% the whole way — there&rsquo;s no &ldquo;wait for
                  more data&rdquo; threshold to cross here. You have more than enough precision to
                  call the result; see the summary above for what the result actually is (an effect
                  this size is detectable, but check whether it&rsquo;s large enough to matter in
                  practice).
                </p>
              </div>
            )}
            {showPowerCurve && !overpowered && (
              <>
                <p
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.sm,
                    color: tokens.textSecondary,
                    marginBottom: '16px',
                    lineHeight: 1.5,
                  }}
                >
                  Each line shows how likely the test is to detect a real lift of that size as more
                  days pass — based on the precision of this test&rsquo;s measured result (derived
                  from the same confidence interval shown above), not raw day-to-day{' '}
                  {isGoogleAds ? 'conversion-value' : 'revenue'} swings. A higher curve means the
                  lift is easier to detect. The vertical marker shows where you are today. When a
                  curve crosses 80%, you have enough data to confidently confirm or rule out that
                  lift size.
                </p>
                <div
                  style={{
                    background: tokens.surfaceBg,
                    border: `1px solid ${tokens.border}`,
                    borderRadius: tokens.radius.lg,
                    padding: '20px',
                    marginBottom: '48px',
                  }}
                >
                  <PowerCurveChart
                    height={240}
                    currentDay={daysCurrent}
                    curves={activePowerCurves}
                    maxDay={powerMaxDay}
                  />
                  {/* Legend */}
                  <div
                    style={{
                      display: 'flex',
                      gap: '16px',
                      justifyContent: 'center',
                      marginTop: '16px',
                      flexWrap: 'wrap',
                    }}
                  >
                    {activePowerCurves.map((curve) => (
                      <div
                        key={curve.label}
                        style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
                      >
                        <div
                          style={{
                            width: '16px',
                            height: '2px',
                            borderRadius: '1px',
                            background: curve.color,
                            flexShrink: 0,
                          }}
                        />
                        <span
                          style={{
                            fontFamily: tokens.fontUI,
                            fontSize: tokens.fontSize.hint,
                            color: tokens.textSecondary,
                          }}
                        >
                          {curve.label}
                        </span>
                      </div>
                    ))}
                  </div>
                  <p
                    style={{
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.sm,
                      color: tokens.textSecondary,
                      marginTop: '12px',
                      paddingTop: '12px',
                      borderTop: `1px solid ${tokens.divider}`,
                      lineHeight: 1.5,
                    }}
                  >
                    {(() => {
                      const tl = lt?.targetLift || 10;
                      const cur = activePowerCurves.find((c) => c.label === `${tl}% lift`);
                      const powerNow = cur
                        ? Math.round((cur.values?.[daysCurrent - 1] ?? 0) * 100)
                        : null;
                      const daysLeft = daysEstimated
                        ? Math.max(0, daysEstimated - daysCurrent)
                        : null;
                      const pastEstimate = daysEstimated && daysCurrent > daysEstimated;
                      const overallConfirmed = apiMetrics
                        ? apiMetrics.some((m) =>
                            m.rows?.[0]?.status
                              ?.toLowerCase()
                              .includes('statistically significant'),
                          )
                        : false;
                      if (overallConfirmed)
                        return `The power curve shows the pre-designed power to detect a ${tl}% lift — but the test has already returned a statistically confirmed result. The observed effect has been detected with sufficient evidence. The power curve is informational context about detection sensitivity, not a gate on this result.`;
                      if (powerNow != null && powerNow >= 80)
                        return `At ${daysCurrent} days in, this test already has ${powerNow}% power to detect a ${tl}% lift — you have enough data to call it.`;
                      if (powerNow != null && pastEstimate)
                        return `At ${daysCurrent} days in, the test has ${powerNow}% power to detect a ${tl}% lift. The original estimate was ${daysEstimated} days — the higher-than-expected noise means more time is needed.`;
                      if (powerNow != null)
                        return `At ${daysCurrent} days in, the test has ${powerNow}% power to detect a ${tl}% lift. You need approximately ${daysEstimated} days total to reach 80% confidence.${daysLeft ? ` ${daysLeft} days remaining.` : ''}`;
                      return `At the current noise level, a +${tl}% lift would be detectable with 80% confidence after approximately ${daysEstimated} days.${daysLeft != null ? ` ${daysLeft} days remaining.` : ''}`;
                    })()}
                  </p>
                </div>
              </>
            )}
          </div>
        )}{' '}
        {/* end hasData ternary */}
      </div>{' '}
      {/* end reportRef */}
      {/* ── Modals ──────────────────────────────────────────────────────────── */}
      {showSlackModal && (
        <SlackAlertsModal
          onClose={() => setShowSlackModal(false)}
          cadence={cadenceStr}
          nextAlert={nextAlertStr}
          alerts={[]}
        />
      )}
      {showEditModal && (
        <EditTestModal
          onClose={() => setShowEditModal(false)}
          onSave={handleSaveEdit}
          initialStartDate={lt?.startDate || effectiveStartIso || ''}
          initialEndDate={test?.tsEndDate || lt?.endDate || ''}
          initialSlackDays={slackDays}
          initialChannel={slackChannel}
          configItems={[...configRow1, ...configRow2]}
        />
      )}
      {showEndModal && (
        <EndTestModal onCancel={() => setShowEndModal(false)} onConfirm={handleEndTest} />
      )}
      {toastMsg && <Toast message={toastMsg} />}
    </>
  );
}
