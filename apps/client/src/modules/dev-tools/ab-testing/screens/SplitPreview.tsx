// apps/client/src/modules/dev-tools/ab-testing/screens/SplitPreview.tsx
import React, { useState, useEffect, useRef } from 'react';
import { MAX_SENSIBLE_TEST_DAYS } from '../metrics';

// Deduplicates runScript across React 18 StrictMode double-mounts AND HMR reloads.
function getActiveAnalyses(): Set<string> {
  const w = window as unknown as Record<string, unknown>;
  if (!w.__abActiveAnalyses) w.__abActiveAnalyses = new Set<string>();
  return w.__abActiveAnalyses as Set<string>;
}

/** Resolve the DB test row for the current wizard draft — never grab another test's data. */
function findMatchingTest(
  tests: AbTestListItem[],
  draft: { website?: string; testType?: string; testName?: string; dbTestId?: number },
): AbTestListItem | undefined {
  const candidates = tests.filter(
    (t) => t.websiteName === draft.website && t.testType === draft.testType,
  );
  if (!candidates.length) return undefined;
  // An explicit dbTestId is authoritative (covers reopening/editing a specific test).
  if (draft.dbTestId != null) {
    const byId = candidates.find((t) => t.id === draft.dbTestId);
    if (byId) return byId;
  }
  // Otherwise we're resolving the split for a NEW/in-progress DRAFT. Never fall back to a
  // launched/ended test for the same client+type — its split is frozen and belongs to a
  // different test, so returning it shows a stale split and ignores the new draft's
  // exclusions. Only ever match draft rows; if none exists yet, return undefined so the
  // caller keeps polling until the server creates this draft.
  const drafts = candidates.filter((t) => t.status === 'draft');
  if (draft.testName?.trim()) {
    const byName = drafts
      .filter((t) => t.name === draft.testName!.trim())
      .sort((a, b) => b.id - a.id);
    if (byName.length) return byName[0];
  }
  return drafts.sort((a, b) => b.id - a.id)[0];
}
import {
  AlertTriangle,
  CheckCircle2,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Download,
  Info,
  PieChart,
} from 'lucide-react';
import { tokens } from '../tokens';
import { StepIndicator } from '../components/StepIndicator';

import { Modal, ModalBtn } from '../components/Modal';
import { fetchTests, fetchTestSplit, runScript, runMonitoring } from '../abApi';
import type {
  TestDraft,
  TestRow,
  AbTestListItem,
  AbTestSplitPreview,
  AbTestMoe,
} from '@argos/types/src/ab-testing';
import { Button } from '../components/Button';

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

function buildStatusMessages(website: string): string[] {
  const site = website || 'the selected website';
  return [
    `Fetching historical data for ${site}...`,
    'Running split optimization — 4,000 iterations...',
    'Calculating statistical power and test duration...',
    'Estimating margin of error at 30, 60, and 90 days...',
    'Finalizing split assignments...',
  ];
}

interface MoeRow {
  duration: string;
  sessions: string;
  transactions: string;
  revenue: string;
}

function buildMoeRows(moe: AbTestMoe[]): MoeRow[] {
  const byHorizon: Record<number, Record<string, number>> = {};
  moe.forEach((m) => {
    const entry = byHorizon[m.horizonDays];
    if (!entry) {
      byHorizon[m.horizonDays] = { [m.metric]: m.moePct };
    } else {
      entry[m.metric] = m.moePct;
    }
  });
  return [30, 60, 90].map((h) => {
    const entry = byHorizon[h];
    return {
      duration: `${h} days`,
      sessions: entry?.sessions != null ? `±${entry.sessions.toFixed(1)}%` : '—',
      transactions: entry?.transactions != null ? `±${entry.transactions.toFixed(1)}%` : '—',
      revenue: entry?.revenue != null ? `±${entry.revenue.toFixed(1)}%` : '—',
    };
  });
}

interface SplitStats {
  balanceScore: string;
  revenueDiff: string;
  purchasesDiff: string;
}

const TYPE_LABELS: Record<string, string> = { geo: 'Geo Split', product: 'Product Split' };

function fmtMoney(n: number): string {
  return '$' + n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function fmtNum(n: number): string {
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function formatDisplayDate(dateStr: string): string {
  const parts = dateStr.split('-').map(Number);
  const year = parts[0] ?? 0;
  const month = parts[1] ?? 1;
  const day = parts[2] ?? 1;
  return `${MONTH_NAMES[month - 1] ?? ''} ${String(day).padStart(2, '0')}, ${year}`;
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <p
      style={{
        fontFamily: tokens.fontUI,
        fontSize: tokens.fontSize.md,
        fontWeight: tokens.fontWeight.semibold,
        color: tokens.textPrimary,
        marginBottom: '12px',
      }}
    >
      {children}
    </p>
  );
}

function TableHeaderRow({ columns }: { columns: string[] }) {
  return (
    <tr>
      {columns.map((col, i) => (
        <th
          key={i}
          style={{
            padding: '8px 16px',
            textAlign: 'left',
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.hint,
            fontWeight: tokens.fontWeight.semibold,
            color: tokens.textSecondary,
            textTransform: 'uppercase',
            letterSpacing: '0.5px',
            background: tokens.pageBg,
            borderBottom: `1px solid ${tokens.border}`,
            whiteSpace: 'nowrap',
          }}
        >
          {col}
        </th>
      ))}
    </tr>
  );
}

function TableDataRow({ cells, isLast }: { cells: React.ReactNode[]; isLast: boolean }) {
  return (
    <tr>
      {cells.map((cell, i) => (
        <td
          key={i}
          style={{
            padding: '10px 16px',
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.base,
            color: tokens.textPrimary,
            borderBottom: isLast ? 'none' : `1px solid ${tokens.divider}`,
          }}
        >
          {cell}
        </td>
      ))}
    </tr>
  );
}

function DownloadCSVBtn({ onClick }: { onClick: () => void }) {
  const [hov, setHov] = useState(false);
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
        border: `1px solid ${tokens.border}`,
        borderRadius: tokens.radius.md,
        background: hov ? tokens.activeSurface : tokens.surfaceBg,
        color: hov ? tokens.textPrimary : tokens.textSecondary,
        fontFamily: tokens.fontUI,
        fontSize: tokens.fontSize.sm,
        fontWeight: tokens.fontWeight.medium,
        cursor: 'pointer',
        transition: 'background 150ms, color 150ms',
      }}
    >
      <Download size={16} strokeWidth={1.75} />
      Download Split CSV
    </button>
  );
}

function AlternateSplitBtn({ onClick }: { onClick: () => void }) {
  const [hov, setHov] = useState(false);
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        height: tokens.inputHeight,
        padding: '0 16px',
        border: `1px solid ${tokens.accentBlue}`,
        borderRadius: tokens.radius.md,
        background: hov ? 'rgb(var(--ds-brand-primary) / 0.06)' : tokens.surfaceBg,
        color: tokens.accentBlue,
        fontFamily: tokens.fontUI,
        fontSize: tokens.fontSize.base,
        fontWeight: tokens.fontWeight.semibold,
        cursor: 'pointer',
        transition: 'background 150ms',
        flexShrink: 0,
      }}
    >
      Try Alternate Split
    </button>
  );
}

interface CalendarCell {
  day: number;
  month: number;
  year: number;
  faded: boolean;
}

function buildCalendarCells(year: number, month: number): CalendarCell[] {
  const firstWeekday = new Date(year, month - 1, 1).getDay();
  const daysInMonth = new Date(year, month, 0).getDate();
  const daysInPrev = new Date(year, month - 1, 0).getDate();
  const cells: CalendarCell[] = [];
  for (let i = firstWeekday - 1; i >= 0; i--) {
    const m = month === 1 ? 12 : month - 1;
    const y = month === 1 ? year - 1 : year;
    cells.push({ day: daysInPrev - i, month: m, year: y, faded: true });
  }
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({ day: d, month, year, faded: false });
  }
  const remaining = 42 - cells.length;
  for (let d = 1; d <= remaining; d++) {
    const m = month === 12 ? 1 : month + 1;
    const y = month === 12 ? year + 1 : year;
    cells.push({ day: d, month: m, year: y, faded: true });
  }
  return cells;
}

function DatePicker({ value, onChange }: { value: string; onChange: (d: string) => void }) {
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const triggerRef = useRef<HTMLDivElement>(null);
  const calendarRef = useRef<HTMLDivElement>(null);
  const [calPos, setCalPos] = useState({ top: 0, left: 0 });

  const parts = value.split('-').map(Number);
  const initYear = parts[0] ?? new Date().getFullYear();
  const initMonth = parts[1] ?? new Date().getMonth() + 1;
  const [viewYear, setViewYear] = useState(initYear);
  const [viewMonth, setViewMonth] = useState(initMonth);

  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      if (
        triggerRef.current &&
        !triggerRef.current.contains(e.target as Node) &&
        calendarRef.current &&
        !calendarRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
        setFocused(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  function handleToggle() {
    if (!open && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      setCalPos({ top: rect.bottom + 4, left: rect.left });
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

  function selectDay(cell: CalendarCell) {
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
              {MONTH_NAMES[viewMonth - 1] ?? ''} {viewYear}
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

function LoadingModal({ subtitle, messages }: { subtitle: string; messages: string[] }) {
  const [progress, setProgress] = useState(0);
  const [msgIdx, setMsgIdx] = useState(0);
  const [msgOpacity, setMsgOpacity] = useState(1);
  const MSG_INTERVAL_MS = 30000;

  useEffect(() => {
    const startTid = setTimeout(() => setProgress(100), 50);
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (let i = 1; i < messages.length; i++) {
      const idx = i;
      const fadeOut = setTimeout(() => {
        setMsgOpacity(0);
        const fadeIn = setTimeout(() => {
          setMsgIdx(idx);
          setMsgOpacity(1);
        }, 200);
        timers.push(fadeIn);
      }, idx * MSG_INTERVAL_MS);
      timers.push(fadeOut);
    }
    return () => {
      clearTimeout(startTid);
      timers.forEach(clearTimeout);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(1,3,7,0.5)',
        zIndex: 100,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div
        style={{
          background: tokens.surfaceBg,
          borderRadius: '12px',
          padding: '32px',
          width: '480px',
          maxWidth: '90vw',
          boxShadow: '0 20px 60px rgba(0,0,0,0.15)',
        }}
      >
        <p
          style={{
            fontFamily: tokens.fontUI,
            fontSize: '18px',
            fontWeight: tokens.fontWeight.semibold,
            color: tokens.textPrimary,
          }}
        >
          Running Analysis
        </p>
        <p
          style={{
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.base,
            color: tokens.textSecondary,
            marginTop: '4px',
            marginBottom: '24px',
          }}
        >
          {subtitle}
        </p>
        <div
          style={{
            width: '100%',
            height: '6px',
            background: tokens.activeSurface,
            borderRadius: '99px',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              height: '100%',
              background: tokens.accentBlue,
              borderRadius: '99px',
              width: `${progress}%`,
              transition: 'width 180s linear',
            }}
          />
        </div>
        <p
          style={{
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.hint,
            color: tokens.textSecondary,
            marginTop: '6px',
            textAlign: 'center',
          }}
        >
          This typically takes 1–3 minutes
        </p>
        <p
          style={{
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.base,
            color: tokens.textSecondary,
            marginTop: '12px',
            textAlign: 'center',
            opacity: msgOpacity,
            transition: 'opacity 200ms',
          }}
        >
          {messages[msgIdx] ?? ''}
        </p>
      </div>
    </div>
  );
}

function LaunchModal({
  testName,
  onCancel,
  onLaunch,
}: {
  testName: string;
  onCancel: () => void;
  onLaunch: (date: string) => void;
}) {
  const now = new Date();
  const defaultDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const [startDate, setStartDate] = useState(defaultDate);

  return (
    <Modal
      title="Launch Test?"
      onClose={onCancel}
      actionsStyle={{ justifyContent: 'flex-end' }}
      actions={
        <>
          <ModalBtn onClick={onCancel}>Cancel</ModalBtn>
          <ModalBtn variant="primary" onClick={() => onLaunch(startDate)}>
            Launch
          </ModalBtn>
        </>
      }
    >
      <p
        style={{
          fontFamily: tokens.fontUI,
          fontSize: tokens.fontSize.base,
          color: tokens.textSecondary,
        }}
      >
        {testName}
      </p>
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
          Test Start Date
        </p>
        <DatePicker value={startDate} onChange={setStartDate} />
        <p
          style={{
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.sm,
            color: tokens.textSecondary,
            marginTop: '8px',
            lineHeight: 1.5,
          }}
        >
          Once launched, the split is frozen and cannot be changed. Slack alerts will begin on the
          configured cadence. You can still edit the start date after launch.
        </p>
      </div>
    </Modal>
  );
}

type ToastIcon = React.ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;

function Toast({ message, icon: Icon, bg }: { message: string; icon?: ToastIcon; bg: string }) {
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
        background: bg,
        color: '#ffffff',
        borderRadius: tokens.radius.lg,
        padding: '10px 16px',
        fontFamily: tokens.fontUI,
        fontSize: tokens.fontSize.base,
        fontWeight: tokens.fontWeight.semibold,
        boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
      }}
    >
      {Icon && <Icon size={16} color="#ffffff" strokeWidth={2} />}
      {message}
    </div>
  );
}

interface DataGroup {
  label: string;
  isControl: boolean;
  count: number;
  revenue: string;
  revenuePct: string;
  transactions: string;
  transactionsPct: string;
  sessions: string;
  sessionsPct: string;
  _revRaw: number;
  _txnRaw: number;
  _sesRaw: number;
}

interface HoldoutGroup {
  count: number;
  countPct: string;
  revenue: string;
  revenuePct: string;
  transactions: string;
  transactionsPct: string;
  sessions: string;
  sessionsPct: string;
  _revRaw: number;
  _txnRaw: number;
  _sesRaw: number;
}

/**
 * Days needed = POWER_K x (moe30 / targetPct)^2, the 80%-power relation already used below.
 * Inverted it gives the lift a split can resolve in a given number of days.
 */
const POWER_K = 30 * 2.0408;

/**
 * The horizon the suggested target is sized for.
 *
 * The split API returns margin of error at 30, 60 and 90 days, so 90 is the end of what has
 * actually been measured on this account. Sizing a suggestion past it would mean extrapolating a
 * measured half-width by sqrt(n), which is what briefly made every metric on the time-series side
 * look unmeasurable.
 */
const SUGGEST_HORIZON_DAYS = 90;

/**
 * Above this, the suggestion is not a suggestion.
 *
 * A split that needs a 25% lift before it can see anything cannot answer the question being asked
 * of it, and printing "25%" as the recommended target invites someone to accept it.
 */
const MAX_SENSIBLE_TARGET_PCT = 20;

/** Readable steps: half a point under 10, whole points above it. */
function roundTargetPct(value: number): number {
  return value < 10 ? Math.round(value * 2) / 2 : Math.round(value);
}

interface SplitPreviewProps {
  setCurrentScreen: (screen: string, test?: TestRow, hasData?: boolean) => void;
  testDraft: TestDraft;
  /**
   * Applies the suggested target lift to the draft. Optional, because the suggestion is the only
   * thing on this screen that writes back to it.
   *
   * Safe to change here: targetLift plays no part in how the split is built. It sizes the duration
   * estimate and is carried into the saved test, so re-running the split is not needed.
   */
  setTestDraft?: (updater: (prev: TestDraft) => TestDraft) => void;
  onAddTest?: (test: TestRow) => void;
  setLaunchedTest?: (test: TestDraft) => void;
  // Raw screen setter for step-indicator navigation — does NOT reset the draft (unlike the
  // testList entry path), so jumping back to Identity/Configuration preserves the user's work.
  onStepNavigate?: (screen: string) => void;
}

export function SplitPreview({
  setCurrentScreen,
  testDraft,
  // Declared on SplitPreviewProps and used by the suggested-target control, but never taken off
  // the props here -- so the identifier resolved to nothing and the screen threw
  // "setTestDraft is not defined" as soon as a split with a margin of error rendered.
  setTestDraft,
  onAddTest,
  setLaunchedTest,
  onStepNavigate,
}: SplitPreviewProps) {
  const [isLoading, setIsLoading] = useState(true);
  const [showLaunchModal, setShowLaunchModal] = useState(false);
  const [showDraftToast, setShowDraftToast] = useState(false);
  const [showLaunchToast, setShowLaunchToast] = useState(false);
  const [showAlternateToast, setShowAlternateToast] = useState(false);
  const [currentSplit, setCurrentSplit] = useState<'best' | 'alternate'>('best');
  const [splitApiData, setSplitApiData] = useState<AbTestSplitPreview | null>(null);
  const [dbTestId, setDbTestId] = useState<number | null>(null);
  const [excludedUnits, setExcludedUnits] = useState<string[]>([]);
  // Units checked for batch exclusion but not yet applied (applied together via one re-run).
  const [selectedForExclusion, setSelectedForExclusion] = useState<string[]>([]);
  // Excluded units checked to be put back into the split (applied together via one re-run).
  const [selectedForRestore, setSelectedForRestore] = useState<string[]>([]);
  const hasRunRef = useRef(false);

  void setCurrentSplit; // may be used later for alternate split tracking

  const STATUS_MESSAGES = buildStatusMessages(testDraft?.website ?? '');
  const isGeo = testDraft.testType === 'geo';
  // Read-only review (opened from a launched/completed test's report). The split is frozen
  // after launch, so every mutating action and the new-analysis fallback are suppressed.
  const readOnly = Boolean(testDraft.readOnly);

  const subtitleParts = [
    testDraft.client,
    testDraft.website,
    TYPE_LABELS[testDraft.testType],
  ].filter((x): x is string => Boolean(x));
  const subtitle =
    subtitleParts.length === 3 ? subtitleParts.join(' — ') : 'Configure your test parameters';
  const testName = testDraft.testName || 'Unnamed Test';

  // Main content only renders when splitApiData is present (see render gate), so these
  // fallbacks are unreachable — kept as honest empties, never fabricated demo figures.
  const splitStats: SplitStats = splitApiData
    ? {
        balanceScore: splitApiData.balanceScore.toFixed(2) + '%',
        revenueDiff: splitApiData.revenueDiffPct.toFixed(2) + '%',
        purchasesDiff: splitApiData.purchasesDiffPct.toFixed(2) + '%',
      }
    : { balanceScore: '—', revenueDiff: '—', purchasesDiff: '—' };

  const activeMoeRows: MoeRow[] = splitApiData ? buildMoeRows(splitApiData.moe) : [];

  const revenueDiffNum = splitApiData ? splitApiData.revenueDiffPct : 0;
  const purchasesDiffNum = splitApiData ? splitApiData.purchasesDiffPct : 0;
  const revenueTier =
    revenueDiffNum <= 1
      ? 'excellent'
      : revenueDiffNum <= 5
        ? 'good'
        : revenueDiffNum <= 10
          ? 'moderate'
          : 'poor';
  // The badge was graded on revenue alone, so a split could read "Excellent Balance / 99.99%"
  // while transactions sat 19.65% apart -- which is what one state with a $361 average order
  // value does to a geo split. Revenue still sets the tier, because the split optimises for it
  // and transactions are naturally looser; a large transaction gap only caps the tier. Below
  // these thresholds nothing changes, so a genuinely good split is not downgraded for a couple
  // of points of transaction drift.
  const TXN_DIFF_CAP_MODERATE = 10;
  const TXN_DIFF_CAP_POOR = 15;
  const TIER_RANK = { excellent: 0, good: 1, moderate: 2, poor: 3 } as const;
  const txnCap =
    purchasesDiffNum > TXN_DIFF_CAP_POOR
      ? 'poor'
      : purchasesDiffNum > TXN_DIFF_CAP_MODERATE
        ? 'moderate'
        : 'excellent';
  const balanceTier = TIER_RANK[txnCap] > TIER_RANK[revenueTier] ? txnCap : revenueTier;

  type BalanceTier = 'excellent' | 'good' | 'moderate' | 'poor';
  const BALANCE_CONFIG: Record<
    BalanceTier,
    { label: string; color: string; bg: string; border: string; divider: string }
  > = {
    excellent: {
      label: 'Excellent Balance',
      color: tokens.successGreen,
      bg: 'rgb(var(--ds-brand-success) / 0.06)',
      border: '1px solid rgb(var(--ds-brand-success) / 0.2)',
      divider: 'rgb(var(--ds-brand-success) / 0.2)',
    },
    good: {
      label: 'Good Balance',
      color: tokens.accentBlue,
      bg: 'rgb(var(--ds-brand-primary) / 0.06)',
      border: '1px solid rgb(var(--ds-brand-primary) / 0.2)',
      divider: 'rgb(var(--ds-brand-primary) / 0.2)',
    },
    moderate: {
      label: 'Moderate Balance',
      color: tokens.warningAmber,
      bg: 'rgb(var(--ds-brand-warning) / 0.06)',
      border: '1px solid rgb(var(--ds-brand-warning) / 0.2)',
      divider: 'rgb(var(--ds-brand-warning) / 0.2)',
    },
    poor: {
      label: 'Imbalanced',
      color: tokens.dangerRed,
      bg: 'rgb(var(--ds-brand-error) / 0.06)',
      border: '1px solid rgb(var(--ds-brand-error) / 0.2)',
      divider: 'rgb(var(--ds-brand-error) / 0.2)',
    },
  };
  const balanceCfg = BALANCE_CONFIG[balanceTier as BalanceTier];

  const moe30Revenue = splitApiData?.moe?.find(
    (m) => m.horizonDays === 30 && m.metric === 'revenue',
  )?.moePct;
  const targetLift = testDraft.targetLift || 10;
  // Prefer the MoE-derived estimate; fall back to the recommended duration stored on the split
  // (power_est_days) so launched/older tests without per-horizon MoE rows still show a duration
  // instead of "Not available".
  const powerEstimateDays: number | null =
    moe30Revenue != null
      ? Math.ceil(POWER_K * Math.pow(moe30Revenue / targetLift, 2))
      : (splitApiData?.powerEstDays ?? null);

  /**
   * The smallest lift this split can resolve inside the measured horizon.
   *
   * The target used to default to a flat 10%, chosen before anything about the account was known.
   * On a noisy split that is unreachable and the duration estimate quietly reads in the hundreds
   * of days; on a quiet one it gives up precision that was available for free. The margin of error
   * needed to answer it is already on screen -- this reads it the other way round.
   */
  const suggestedTargetLift =
    moe30Revenue != null
      ? roundTargetPct(moe30Revenue * Math.sqrt(POWER_K / SUGGEST_HORIZON_DAYS))
      : null;
  const suggestionOutOfReach =
    suggestedTargetLift != null && suggestedTargetLift > MAX_SENSIBLE_TARGET_PCT;

  const autoExclusions = (splitApiData?.autoExcludedUnits ?? []).map((unit) => ({
    unit,
    reason: 'Auto-excluded by optimizer',
    revenueShare: '0',
  }));

  const numGroups = Math.min(testDraft.numGroups || 2, 4);

  const TOTAL_UNITS = splitApiData ? splitApiData.totalUnits : 0;
  const TOTAL_REVENUE = splitApiData ? splitApiData.totalRevenue : 0;
  const TOTAL_TXNS = splitApiData
    ? splitApiData.groups.reduce((s, g) => s + g.baselineTransactions, 0)
    : 0;
  const TOTAL_SESSIONS = splitApiData
    ? splitApiData.groups.reduce((s, g) => s + g.baselineSessions, 0)
    : 0;

  const HOLDOUT_REVENUE = TOTAL_REVENUE * (testDraft.holdout / 100);
  const HOLDOUT_TXNS = TOTAL_TXNS * (testDraft.holdout / 100);
  const HOLDOUT_SESSIONS = TOTAL_SESSIONS * (testDraft.holdout / 100);

  const holdoutUnits =
    testDraft.holdout > 0 ? Math.round((TOTAL_UNITS * testDraft.holdout) / 100) : 0;
  // A holdout can come from EITHER the holdout % input OR manually-assigned units. A launched
  // test often has a real holdout group in the split data with no % set (states kept out by
  // hand), so detect the API holdout group too — otherwise the Holdout column shows "—".
  const holdoutApiGroup = splitApiData?.groups.find((g) => g.groupRole === 'holdout');
  const hasApiHoldout = !!holdoutApiGroup && (holdoutApiGroup.unitCount ?? 0) > 0;
  const hasHoldout = holdoutUnits > 0 || hasApiHoldout;
  const activeUnits = TOTAL_UNITS - holdoutUnits;
  const activeRevenue = TOTAL_REVENUE - (hasHoldout ? HOLDOUT_REVENUE : 0);
  const activeTxns = TOTAL_TXNS - (hasHoldout ? HOLDOUT_TXNS : 0);
  const activeSessions = TOTAL_SESSIONS - (hasHoldout ? HOLDOUT_SESSIONS : 0);

  const REV_RATIOS: number[] = isGeo
    ? [0.502, 0.498]
    : [1010083.8 / TOTAL_REVENUE, 1008826.15 / TOTAL_REVENUE];
  const TXN_RATIOS: number[] = isGeo ? [0.501, 0.499] : [13201 / TOTAL_TXNS, 13197 / TOTAL_TXNS];
  const SESS_RATIOS: number[] = isGeo
    ? [0.499, 0.501]
    : [449088 / TOTAL_SESSIONS, 451203 / TOTAL_SESSIONS];

  const autoExcRevPct = autoExclusions.reduce((sum, ex) => sum + parseFloat(ex.revenueShare), 0);
  // Measured from what is actually in the running groups, not by subtracting the optimizer's own
  // exclusions. The old form only knew about auto-exclusions, so a manually excluded state still
  // reported "covers 100%": Dungarees read 100% while Control 48.64% + Test 48.65% left Missouri's
  // 2.71% out. Reading the groups also gets the holdout right for free, since a holdout is by
  // definition not part of the active split.
  type ActiveGroupShape = { groupRole: string; baselineRevenue: number };
  const activeGroupRevenue = splitApiData
    ? (splitApiData.groups as ActiveGroupShape[])
        .filter((g: ActiveGroupShape) => g.groupRole === 'control' || g.groupRole === 'test')
        .reduce((sum: number, g: ActiveGroupShape) => sum + (g.baselineRevenue || 0), 0)
    : 0;
  const coveragePct =
    splitApiData && TOTAL_REVENUE > 0
      ? Math.round((activeGroupRevenue / TOTAL_REVENUE) * 1000) / 10
      : 100;

  const dataGroups: DataGroup[] = Array.from({ length: numGroups }, (_, i) => {
    const baseCount = Math.floor(activeUnits / numGroups);
    const count = baseCount + (i < activeUnits % numGroups ? 1 : 0);

    const ag = splitApiData?.groups.find((g) => g.groupIndex === i);
    if (ag) {
      const rev = ag.baselineRevenue;
      const txn = ag.baselineTransactions;
      const ses = ag.baselineSessions;
      return {
        label: ag.groupLabel || (i === 0 ? 'Control Group' : `Test Group ${i}`),
        isControl: i === 0,
        count: ag.unitCount,
        revenue: fmtMoney(rev),
        revenuePct: `${((rev / (splitApiData?.totalRevenue || 1)) * 100).toFixed(2)}%`,
        transactions: txn > 0 ? fmtNum(txn) : '—',
        transactionsPct: txn > 0 ? `${((txn / (TOTAL_TXNS || 1)) * 100).toFixed(2)}%` : '',
        sessions: ses > 0 ? fmtNum(ses) : '—',
        sessionsPct: ses > 0 ? `${((ses / (TOTAL_SESSIONS || 1)) * 100).toFixed(2)}%` : '',
        _revRaw: rev,
        _txnRaw: txn,
        _sesRaw: ses,
      };
    }

    const unitRatio = count / activeUnits;
    const revRatio = i < REV_RATIOS.length ? (REV_RATIOS[i] ?? unitRatio) : unitRatio;
    const txnRatio = i < TXN_RATIOS.length ? (TXN_RATIOS[i] ?? unitRatio) : unitRatio;
    const sessRatio = i < SESS_RATIOS.length ? (SESS_RATIOS[i] ?? unitRatio) : unitRatio;

    return {
      label: i === 0 ? 'Control Group' : `Test Group ${i}`,
      isControl: i === 0,
      count,
      revenue: fmtMoney(activeRevenue * revRatio),
      revenuePct: `${(revRatio * 100).toFixed(2)}%`,
      transactions: fmtNum(Math.round(activeTxns * txnRatio)),
      transactionsPct: `${(txnRatio * 100).toFixed(2)}%`,
      sessions: fmtNum(Math.round(activeSessions * sessRatio)),
      sessionsPct: `${(sessRatio * 100).toFixed(2)}%`,
      _revRaw: activeRevenue * revRatio,
      _txnRaw: Math.round(activeTxns * txnRatio),
      _sesRaw: Math.round(activeSessions * sessRatio),
    };
  });

  const holdoutGroup: HoldoutGroup | null = hasHoldout
    ? (() => {
        const rev = holdoutApiGroup ? holdoutApiGroup.baselineRevenue : HOLDOUT_REVENUE;
        const txn = holdoutApiGroup ? holdoutApiGroup.baselineTransactions : HOLDOUT_TXNS;
        const ses = holdoutApiGroup ? holdoutApiGroup.baselineSessions : HOLDOUT_SESSIONS;
        const cnt = holdoutApiGroup ? holdoutApiGroup.unitCount : holdoutUnits;
        return {
          count: cnt,
          countPct: `${((cnt / TOTAL_UNITS) * 100).toFixed(2)}%`,
          revenue: fmtMoney(rev),
          revenuePct: `${((rev / TOTAL_REVENUE) * 100).toFixed(2)}%`,
          transactions: fmtNum(Math.round(txn)),
          transactionsPct: `${((txn / TOTAL_TXNS) * 100).toFixed(2)}%`,
          sessions: ses > 0 ? fmtNum(Math.round(ses)) : '—',
          sessionsPct: ses > 0 ? `${((ses / TOTAL_SESSIONS) * 100).toFixed(2)}%` : '',
          _revRaw: rev,
          _txnRaw: Math.round(txn),
          _sesRaw: Math.round(ses),
        };
      })()
    : null;

  useEffect(() => {
    // NOTE: hasRunRef is NOT used to gate this effect.
    // In React 18 StrictMode, refs are preserved across double-mounts, so
    // hasRunRef=true would block Mount 2 — but Mount 1 exits early (cancelled=true),
    // meaning nothing ever loads. Both mounts must be allowed to run loadSplitData().
    // The window-level getActiveAnalyses() Set deduplicates the runScript call.
    void hasRunRef;
    let cancelled = false;
    let resolvedTestId: number | null = testDraft.dbTestId ?? null;

    async function loadSplitData(): Promise<boolean> {
      try {
        const testsRes = await (fetchTests() as Promise<{
          success?: boolean;
          data?: AbTestListItem[];
        }>);
        if (cancelled) return false;
        if (testsRes.success && Array.isArray(testsRes.data)) {
          const match = findMatchingTest(testsRes.data, {
            ...testDraft,
            dbTestId: resolvedTestId ?? testDraft.dbTestId,
          });
          if (match) {
            resolvedTestId = match.id;
            if (!cancelled) setDbTestId(match.id);
            const splitRes = await (fetchTestSplit(match.id) as Promise<{
              success?: boolean;
              data?: AbTestSplitPreview;
            }>);
            if (!cancelled && splitRes?.success && splitRes.data) {
              setSplitApiData(splitRes.data);
              return true;
            }
          }
        }
      } catch (_err) {
        /* ignore */
      }
      return false;
    }

    async function runAndLoad() {
      if (!testDraft?.website) {
        if (!cancelled) setIsLoading(false);
        return;
      }

      // Fast path: only load existing split when editing a saved test (dbTestId set).
      // For fresh analysis from TestConfig, always run a new split — the user may have
      // changed holdout, numGroups, or other config that requires a new DB generation.
      if (testDraft.dbTestId) {
        const existingLoaded = await loadSplitData();
        if (existingLoaded || cancelled) {
          if (!cancelled) setIsLoading(false);
          return;
        }
      }

      // Read-only review must never trigger a fresh split run — the launched split is frozen.
      if (readOnly) {
        if (!cancelled) setIsLoading(false);
        return;
      }

      // Run new analysis — fire non-blocking then poll every 5s.
      // Use window-level Set so only one mount fires runScript across StrictMode double-mounts.
      const analysisKey = `${testDraft.website}|${testDraft.testType}`;
      if (!getActiveAnalyses().has(analysisKey)) {
        getActiveAnalyses().add(analysisKey);
        runScript(testDraft.website, 'split', {
          channelFilter: testDraft.channelFilter,
          dataSource: testDraft.dataSource,
          country: testDraft.testType === 'geo' ? testDraft.country : undefined,
          granularity: testDraft.testType === 'geo' ? testDraft.granularity : undefined,
          numGroups: testDraft.numGroups,
          holdout: testDraft.holdout,
          targetLift: testDraft.targetLift,
          splitMetric: testDraft.splitMetric,
          splitType: testDraft.testType,
          testName: testDraft.testName,
          excludedUnits: excludedUnits.length > 0 ? excludedUnits : undefined,
          segmentAxes: testDraft.segmentAxes,
        })
          .then((res) => {
            if (cancelled || !res?.success || !res.output) return;
            try {
              const parsed = JSON.parse(res.output) as { abTestId?: number };
              if (typeof parsed.abTestId === 'number') {
                resolvedTestId = parsed.abTestId;
                setDbTestId(parsed.abTestId);
              }
            } catch {
              /* ignore */
            }
          })
          .catch(() => {})
          .finally(() => getActiveAnalyses().delete(analysisKey));
      }

      const deadline = Date.now() + 3 * 60 * 1000; // 3-minute max
      while (Date.now() < deadline && !cancelled) {
        await new Promise<void>((r) => setTimeout(r, 5000));
        if (cancelled) return;
        const loaded = await loadSplitData();
        if (loaded) break;
      }

      if (!cancelled) setIsLoading(false);
    }

    void runAndLoad();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleSaveAsDraft() {
    if (readOnly) return;
    const newTest: TestRow = {
      id: Date.now(),
      name: testDraft.testName || 'Untitled Test',
      client: testDraft.client || '',
      website: testDraft.website || '',
      type: testDraft.testType === 'geo' ? 'Geo' : 'Product',
      status: 'Draft',
      startDate: null,
      endDate: null,
      draft: { ...testDraft },
    };
    if (onAddTest) onAddTest(newTest);
    setShowDraftToast(true);
    setTimeout(() => {
      setShowDraftToast(false);
      setCurrentScreen('testList');
    }, 1500);
  }

  function handleLaunch(startDate: string) {
    if (readOnly) return;
    setShowLaunchModal(false);
    if (setLaunchedTest) {
      setLaunchedTest({
        ...testDraft,
        dbTestId: dbTestId ?? testDraft.dbTestId,
        startDate,
        launchedAt: new Date().toISOString(),
        powerEstDays: powerEstimateDays,
      });
    }
    const displayDate = startDate ? formatDisplayDate(startDate) : null;
    const newTest: TestRow = {
      id: dbTestId ?? Date.now(),
      _apiId: dbTestId ?? undefined,
      name: testDraft.testName || 'Untitled Test',
      client: testDraft.client || '',
      website: testDraft.website || '',
      type: testDraft.testType === 'geo' ? 'Geo' : 'Product',
      status: 'Live',
      startDate: displayDate,
      endDate: null,
    };
    if (onAddTest) onAddTest(newTest);

    // Kick off monitoring immediately after launch — pass startDate so DB is stamped correctly.
    if (dbTestId) runMonitoring(dbTestId, startDate).catch(() => {});

    setShowLaunchToast(true);
    setTimeout(() => {
      setShowLaunchToast(false);
      setCurrentScreen('testReport', newTest, false);
    }, 1000);
  }

  // Shared: re-run the split analysis with a given exclusion list, then poll for the refreshed
  // split. Used by single exclude/restore AND batch exclude so there is exactly ONE re-run per
  // user action — never one re-run per unit.
  function rerunSplitWithExclusions(next: string[]) {
    if (readOnly) return;
    setExcludedUnits(next);
    setSplitApiData(null);
    setIsLoading(true);
    // Clear the analysis guard so the re-run fires fresh
    const key = `${testDraft.website}|${testDraft.testType}`;
    getActiveAnalyses().delete(key);
    // Fire new analysis with the updated exclusion list
    runScript(testDraft.website, 'split', {
      channelFilter: testDraft.channelFilter,
      dataSource: testDraft.dataSource,
      country: testDraft.testType === 'geo' ? testDraft.country : undefined,
      granularity: testDraft.testType === 'geo' ? testDraft.granularity : undefined,
      numGroups: testDraft.numGroups,
      holdout: testDraft.holdout,
      targetLift: testDraft.targetLift,
      splitMetric: testDraft.splitMetric,
      splitType: testDraft.testType,
      testName: testDraft.testName,
      excludedUnits: next.length > 0 ? next : undefined,
      segmentAxes: testDraft.segmentAxes,
    })
      .catch(() => {})
      .finally(async () => {
        // Poll until new split appears
        const deadline = Date.now() + 3 * 60 * 1000;
        while (Date.now() < deadline) {
          await new Promise<void>((r) => setTimeout(r, 5000));
          try {
            const testsRes = await (fetchTests() as Promise<{
              success?: boolean;
              data?: AbTestListItem[];
            }>);
            if (testsRes.success && Array.isArray(testsRes.data)) {
              const match = findMatchingTest(testsRes.data, {
                ...testDraft,
                dbTestId: dbTestId ?? testDraft.dbTestId,
              });
              if (match) {
                setDbTestId(match.id);
                const splitRes = await (fetchTestSplit(match.id) as Promise<{
                  success?: boolean;
                  data?: AbTestSplitPreview;
                }>);
                if (splitRes?.success && splitRes.data) {
                  setSplitApiData(splitRes.data);
                  setIsLoading(false);
                  break;
                }
              }
            }
          } catch (_e) {
            /* ignore */
          }
        }
        setIsLoading(false);
      });
  }

  // Toggle a unit into/out of the pending batch selection (no re-run — just marks it).
  function toggleSelectUnit(unitValue: string) {
    if (readOnly) return;
    setSelectedForExclusion((prev) =>
      prev.includes(unitValue) ? prev.filter((u) => u !== unitValue) : [...prev, unitValue],
    );
  }

  // Exclude every selected unit in a SINGLE re-run, then clear the selection.
  function handleExcludeSelected() {
    if (readOnly || selectedForExclusion.length === 0) return;
    const additions = selectedForExclusion.filter((u) => !excludedUnits.includes(u));
    setSelectedForExclusion([]);
    if (additions.length === 0) return;
    rerunSplitWithExclusions([...excludedUnits, ...additions]);
  }

  // Toggle an excluded unit into/out of the pending "include back" selection (no re-run).
  function toggleRestoreUnit(unitValue: string) {
    if (readOnly) return;
    setSelectedForRestore((prev) =>
      prev.includes(unitValue) ? prev.filter((u) => u !== unitValue) : [...prev, unitValue],
    );
  }

  // Include every selected excluded unit back in a SINGLE re-run, then clear the selection.
  function handleIncludeSelected() {
    if (readOnly || selectedForRestore.length === 0) return;
    const next = excludedUnits.filter((u) => !selectedForRestore.includes(u));
    setSelectedForRestore([]);
    rerunSplitWithExclusions(next);
  }

  async function handleAlternateSplit() {
    if (readOnly) return;
    if (!testDraft?.website) return;
    setIsLoading(true);
    setCurrentSplit('alternate');
    try {
      await runScript(testDraft.website, 'split', {
        channelFilter: testDraft.channelFilter,
        dataSource: testDraft.dataSource,
        country: testDraft.testType === 'geo' ? testDraft.country : undefined,
        granularity: testDraft.testType === 'geo' ? testDraft.granularity : undefined,
        numGroups: testDraft.numGroups,
        holdout: testDraft.holdout,
        targetLift: testDraft.targetLift,
        splitMetric: testDraft.splitMetric,
        testName: testDraft.testName,
        segmentAxes: testDraft.segmentAxes,
      });
    } catch (_err) {
      // Script failure is non-fatal
    }
    try {
      if (dbTestId) {
        const splitRes = await (fetchTestSplit(dbTestId) as Promise<{
          success?: boolean;
          data?: AbTestSplitPreview;
        }>);
        if (splitRes?.success && splitRes.data) setSplitApiData(splitRes.data);
      }
    } catch (_err) {
      // Fall through
    }
    setIsLoading(false);
    setShowAlternateToast(true);
    setTimeout(() => setShowAlternateToast(false), 2000);
  }

  function handleDownloadCSV() {
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const safeName = testName.replace(/\s+/g, '_');
    const filename = `split_export_${safeName}_${dateStr}.csv`;
    const unitCol = isGeo ? 'Region' : 'Product';

    // #779 Tier-3: Google Ads splits measure conversion value / conversions, not GA4 revenue.
    const rl = testDraft.dataSource === 'google_ads' ? 'Conversion value' : 'Revenue';
    const tl =
      testDraft.dataSource === 'google_ads' ? 'Conversions' : isGeo ? 'Transactions' : 'Items';
    let lines: string[];
    if (splitApiData?.units && splitApiData.units.length > 0) {
      // Full per-unit assignment from DB
      const totalRev = splitApiData.totalRevenue || 1;
      lines = [`${unitCol},Group,${rl} ($),${rl} (%),${tl}`];
      splitApiData.units.forEach((u) => {
        const pct = ((u.baselineRevenue / totalRev) * 100).toFixed(2);
        const groupLabel =
          u.groupRole === 'control'
            ? 'Control Group'
            : u.groupRole === 'test'
              ? 'Test Group 1'
              : 'Holdout';
        lines.push(
          `"${u.unitValue}",${groupLabel},${u.baselineRevenue.toFixed(2)},${pct}%,${u.baselineTransactions}`,
        );
      });
    } else {
      // Fallback: group-level summary
      lines = [`${unitCol},${rl},${tl},Sessions,Group`];
      dataGroups.forEach((g) =>
        lines.push(`${g.label},${g._revRaw},${g._txnRaw},${g._sesRaw},${g.label}`),
      );
      if (holdoutGroup)
        lines.push(
          `Holdout,${holdoutGroup._revRaw},${holdoutGroup._txnRaw},${holdoutGroup._sesRaw},Holdout`,
        );
    }

    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  const cardStyle: React.CSSProperties = {
    background: tokens.surfaceBg,
    border: `1px solid ${tokens.border}`,
    borderRadius: tokens.radius.lg,
    padding: '20px',
  };
  const unitLabel = isGeo ? 'states' : 'products';

  return (
    <>
      {isLoading && !splitApiData && (
        <LoadingModal subtitle={subtitle} messages={STATUS_MESSAGES} />
      )}

      {!isLoading && !splitApiData && (
        <div style={{ padding: '64px 32px', maxWidth: '860px', textAlign: 'center' }}>
          <p
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.base,
              fontWeight: tokens.fontWeight.semibold,
              color: tokens.textPrimary,
              marginBottom: '8px',
            }}
          >
            Couldn&rsquo;t load split data
          </p>
          <p
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.sm,
              color: tokens.textSecondary,
              marginBottom: '20px',
            }}
          >
            The split analysis returned no data — it may still be running or it may have failed. Go
            back and try again. (No figures are shown here to avoid displaying placeholder values.)
          </p>
          <Button variant="outlined" onClick={() => setCurrentScreen('testConfig')}>
            ← Back to configuration
          </Button>
        </div>
      )}

      {splitApiData && (
        <>
          <StepIndicator
            currentStep={3}
            onStepClick={
              readOnly
                ? undefined
                : (s) =>
                    (onStepNavigate ?? setCurrentScreen)(
                      s === 1 ? 'testIdentity' : s === 2 ? 'testConfig' : 'splitPreview',
                    )
            }
          />

          <div style={{ padding: '32px 32px 120px', maxWidth: '860px' }}>
            <div style={{ marginBottom: '32px' }}>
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
                Split Preview{readOnly ? ' · Read-only' : ''}
              </h1>
              <p
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.base,
                  color: tokens.textSecondary,
                  marginTop: '10px',
                  letterSpacing: tokens.letterSpacing,
                }}
              >
                {subtitle}
              </p>
              {readOnly && (
                <div
                  style={{
                    background: 'rgb(var(--ds-brand-primary) / 0.08)',
                    border: '1px solid rgb(var(--ds-brand-primary) / 0.3)',
                    borderRadius: tokens.radius.lg,
                    padding: '10px 14px',
                    marginTop: '12px',
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.sm,
                    color: tokens.textSecondary,
                  }}
                >
                  This test is launched — the split is frozen and shown here for review only. To
                  start a new test, go back and create one from the test list.
                </div>
              )}
            </div>

            {isGeo && splitApiData?.clusterWarning && (
              <div
                style={{
                  background: 'rgb(var(--ds-brand-warning) / 0.08)',
                  border: '1px solid rgb(var(--ds-brand-warning) / 0.3)',
                  borderRadius: tokens.radius.lg,
                  padding: '12px 16px',
                  marginBottom: '16px',
                  display: 'flex',
                  gap: '10px',
                  alignItems: 'flex-start',
                }}
              >
                <AlertTriangle
                  size={16}
                  strokeWidth={2}
                  style={{ flexShrink: 0, marginTop: '1px', color: tokens.warningAmber }}
                />
                <p
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.base,
                    color: tokens.warningAmber,
                    lineHeight: 1.5,
                  }}
                >
                  Geographic clustering detected: {splitApiData.clusterWarning}
                </p>
              </div>
            )}

            {/* ── Section 1: Proposed Split ── */}
            <div style={{ marginBottom: '40px' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '12px',
                }}
              >
                <p
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.md,
                    fontWeight: tokens.fontWeight.semibold,
                    color: tokens.textPrimary,
                  }}
                >
                  Proposed Split
                </p>
                <DownloadCSVBtn onClick={handleDownloadCSV} />
              </div>
              <p
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.xs,
                  fontWeight: tokens.fontWeight.regular,
                  color: tokens.textSecondary,
                  marginBottom: '8px',
                  letterSpacing: tokens.letterSpacing,
                }}
              >
                12-month baseline totals per group
              </p>
              <div
                style={{
                  background: balanceCfg.bg,
                  border: balanceCfg.border,
                  borderRadius: tokens.radius.lg,
                  padding: '10px 16px',
                  marginBottom: '12px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '24px',
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  {balanceTier === 'poor' || balanceTier === 'moderate' ? (
                    <AlertTriangle style={{ color: balanceCfg.color }} size={14} strokeWidth={2} />
                  ) : (
                    <CheckCircle2 style={{ color: balanceCfg.color }} size={14} strokeWidth={2} />
                  )}
                  <span
                    style={{
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.sm,
                      fontWeight: tokens.fontWeight.semibold,
                      color: balanceCfg.color,
                    }}
                  >
                    {balanceCfg.label}
                  </span>
                </div>
                <div
                  style={{
                    width: '1px',
                    height: '16px',
                    background: balanceCfg.divider,
                    flexShrink: 0,
                  }}
                />
                <div
                  style={{ display: 'flex', alignItems: 'center', gap: '24px', flexWrap: 'wrap' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.hint,
                        fontWeight: tokens.fontWeight.regular,
                        color: tokens.textSecondary,
                      }}
                    >
                      Balance Score
                    </span>
                    <span
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.sm,
                        fontWeight: tokens.fontWeight.semibold,
                        color: balanceCfg.color,
                      }}
                    >
                      {splitStats.balanceScore}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <span
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.hint,
                        color: tokens.textSecondary,
                      }}
                    >
                      {testDraft.dataSource === 'google_ads' ? 'Conversion Value' : 'Revenue'} Diff
                    </span>
                    <span
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.sm,
                        fontWeight: tokens.fontWeight.semibold,
                        color: balanceCfg.color,
                      }}
                    >
                      {splitStats.revenueDiff}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <span
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.hint,
                        color: tokens.textSecondary,
                      }}
                    >
                      {testDraft.dataSource === 'google_ads'
                        ? 'Conversions'
                        : isGeo
                          ? 'Transactions'
                          : 'Items'}{' '}
                      Diff
                    </span>
                    <span
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.sm,
                        fontWeight: tokens.fontWeight.semibold,
                        color: tokens.textSecondary,
                      }}
                    >
                      {splitStats.purchasesDiff}
                    </span>
                  </div>
                </div>
              </div>

              <div
                style={{
                  background: tokens.surfaceBg,
                  border: `1px solid ${tokens.border}`,
                  borderRadius: tokens.radius.lg,
                  overflow: 'hidden',
                }}
              >
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr
                      style={{
                        background: tokens.pageBg,
                        borderBottom: `1px solid ${tokens.border}`,
                        height: '40px',
                      }}
                    >
                      <th
                        style={{
                          width: '120px',
                          padding: '0 16px',
                          background: tokens.pageBg,
                          borderRight: `1px solid ${tokens.divider}`,
                        }}
                      />
                      {dataGroups.map((g) => (
                        <th
                          key={g.label}
                          style={{
                            padding: '0 16px',
                            textAlign: 'left',
                            fontFamily: tokens.fontUI,
                            fontSize: tokens.fontSize.sm,
                            fontWeight: tokens.fontWeight.semibold,
                            color: g.isControl ? tokens.textPrimary : tokens.accentBlue,
                          }}
                        >
                          {g.label}
                        </th>
                      ))}
                      <th
                        style={{
                          padding: '0 16px',
                          textAlign: 'left',
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.sm,
                          fontWeight: tokens.fontWeight.semibold,
                          color: tokens.textSecondary,
                        }}
                      >
                        {holdoutApiGroup?.groupLabel && holdoutApiGroup.groupLabel !== 'Holdout'
                          ? holdoutApiGroup.groupLabel
                          : 'Holdout'}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr style={{ borderBottom: `1px solid ${tokens.divider}` }}>
                      <td
                        style={{
                          width: '120px',
                          padding: '12px 16px',
                          background: tokens.pageBg,
                          borderRight: `1px solid ${tokens.divider}`,
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.sm,
                          fontWeight: tokens.fontWeight.medium,
                          color: tokens.textSecondary,
                        }}
                      >
                        {isGeo ? 'States' : 'Products'}
                      </td>
                      {dataGroups.map((g) => (
                        <td
                          key={g.label}
                          style={{
                            padding: '12px 16px',
                            fontFamily: tokens.fontUI,
                            fontSize: tokens.fontSize.base,
                            fontWeight: tokens.fontWeight.regular,
                            color: tokens.textPrimary,
                          }}
                        >
                          {g.count} {unitLabel}
                        </td>
                      ))}
                      <td
                        style={{
                          padding: '12px 16px',
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.base,
                          fontWeight: tokens.fontWeight.regular,
                          color: hasHoldout ? tokens.textPrimary : tokens.textSecondary,
                        }}
                      >
                        {hasHoldout && holdoutGroup
                          ? `${holdoutGroup.count} ${unitLabel} (${holdoutGroup.countPct})`
                          : '—'}
                      </td>
                    </tr>
                    <tr style={{ borderBottom: `1px solid ${tokens.divider}` }}>
                      <td
                        style={{
                          width: '120px',
                          padding: '12px 16px',
                          background: tokens.pageBg,
                          borderRight: `1px solid ${tokens.divider}`,
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.sm,
                          fontWeight: tokens.fontWeight.medium,
                          color: tokens.textSecondary,
                        }}
                      >
                        {testDraft.dataSource === 'google_ads' ? 'Conversion value' : 'Revenue'}
                        {testDraft.splitMetric === 'revenue' && (
                          <span
                            style={{
                              background: 'rgb(var(--ds-brand-primary) / 0.08)',
                              border: '1px solid rgb(var(--ds-brand-primary) / 0.15)',
                              borderRadius: '99px',
                              padding: '1px 6px',
                              fontFamily: tokens.fontUI,
                              fontSize: '11px',
                              fontWeight: tokens.fontWeight.medium,
                              color: tokens.accentBlue,
                              marginLeft: '6px',
                              verticalAlign: 'middle',
                            }}
                          >
                            Primary
                          </span>
                        )}
                      </td>
                      {dataGroups.map((g) => (
                        <td key={g.label} style={{ padding: '12px 16px' }}>
                          <p
                            style={{
                              fontFamily: tokens.fontUI,
                              fontSize: tokens.fontSize.base,
                              fontWeight: tokens.fontWeight.semibold,
                              color: tokens.textPrimary,
                            }}
                          >
                            {g.revenue}
                          </p>
                          <p
                            style={{
                              fontFamily: tokens.fontUI,
                              fontSize: tokens.fontSize.hint,
                              fontWeight: tokens.fontWeight.regular,
                              color: tokens.textSecondary,
                              marginTop: '2px',
                            }}
                          >
                            ({g.revenuePct})
                          </p>
                        </td>
                      ))}
                      <td style={{ padding: '12px 16px' }}>
                        {hasHoldout && holdoutGroup ? (
                          <>
                            <p
                              style={{
                                fontFamily: tokens.fontUI,
                                fontSize: tokens.fontSize.base,
                                fontWeight: tokens.fontWeight.semibold,
                                color: tokens.textPrimary,
                              }}
                            >
                              {holdoutGroup.revenue}
                            </p>
                            <p
                              style={{
                                fontFamily: tokens.fontUI,
                                fontSize: tokens.fontSize.hint,
                                fontWeight: tokens.fontWeight.regular,
                                color: tokens.textSecondary,
                                marginTop: '2px',
                              }}
                            >
                              ({holdoutGroup.revenuePct})
                            </p>
                          </>
                        ) : (
                          <span style={{ color: tokens.textSecondary }}>—</span>
                        )}
                      </td>
                    </tr>
                    <tr style={{ borderBottom: `1px solid ${tokens.divider}` }}>
                      <td
                        style={{
                          width: '120px',
                          padding: '12px 16px',
                          background: tokens.pageBg,
                          borderRight: `1px solid ${tokens.divider}`,
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.sm,
                          fontWeight: tokens.fontWeight.medium,
                          color: tokens.textSecondary,
                        }}
                      >
                        {testDraft.dataSource === 'google_ads'
                          ? 'Conversions'
                          : isGeo
                            ? 'Transactions'
                            : 'Items'}
                        {testDraft.splitMetric === 'transactions' && (
                          <span
                            style={{
                              background: 'rgb(var(--ds-brand-primary) / 0.08)',
                              border: '1px solid rgb(var(--ds-brand-primary) / 0.15)',
                              borderRadius: '99px',
                              padding: '1px 6px',
                              fontFamily: tokens.fontUI,
                              fontSize: '11px',
                              fontWeight: tokens.fontWeight.medium,
                              color: tokens.accentBlue,
                              marginLeft: '6px',
                              verticalAlign: 'middle',
                            }}
                          >
                            Primary
                          </span>
                        )}
                      </td>
                      {dataGroups.map((g) => (
                        <td key={g.label} style={{ padding: '12px 16px' }}>
                          <p
                            style={{
                              fontFamily: tokens.fontUI,
                              fontSize: tokens.fontSize.base,
                              fontWeight: tokens.fontWeight.semibold,
                              color: tokens.textPrimary,
                            }}
                          >
                            {g.transactions}
                          </p>
                          {g.transactionsPct && (
                            <p
                              style={{
                                fontFamily: tokens.fontUI,
                                fontSize: tokens.fontSize.hint,
                                fontWeight: tokens.fontWeight.regular,
                                color: tokens.textSecondary,
                                marginTop: '2px',
                              }}
                            >
                              ({g.transactionsPct})
                            </p>
                          )}
                        </td>
                      ))}
                      <td style={{ padding: '12px 16px' }}>
                        {hasHoldout && holdoutGroup ? (
                          <>
                            <p
                              style={{
                                fontFamily: tokens.fontUI,
                                fontSize: tokens.fontSize.base,
                                fontWeight: tokens.fontWeight.semibold,
                                color: tokens.textPrimary,
                              }}
                            >
                              {holdoutGroup.transactions}
                            </p>
                            <p
                              style={{
                                fontFamily: tokens.fontUI,
                                fontSize: tokens.fontSize.hint,
                                fontWeight: tokens.fontWeight.regular,
                                color: tokens.textSecondary,
                                marginTop: '2px',
                              }}
                            >
                              ({holdoutGroup.transactionsPct})
                            </p>
                          </>
                        ) : (
                          <span style={{ color: tokens.textSecondary }}>—</span>
                        )}
                      </td>
                    </tr>
                    <tr>
                      <td
                        style={{
                          width: '120px',
                          padding: '12px 16px',
                          background: tokens.pageBg,
                          borderRight: `1px solid ${tokens.divider}`,
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.sm,
                          fontWeight: tokens.fontWeight.medium,
                          color: tokens.textSecondary,
                        }}
                      >
                        Sessions
                        {testDraft.splitMetric === 'sessions' && (
                          <span
                            style={{
                              background: 'rgb(var(--ds-brand-primary) / 0.08)',
                              border: '1px solid rgb(var(--ds-brand-primary) / 0.15)',
                              borderRadius: '99px',
                              padding: '1px 6px',
                              fontFamily: tokens.fontUI,
                              fontSize: '11px',
                              fontWeight: tokens.fontWeight.medium,
                              color: tokens.accentBlue,
                              marginLeft: '6px',
                              verticalAlign: 'middle',
                            }}
                          >
                            Primary
                          </span>
                        )}
                      </td>
                      {dataGroups.map((g) => (
                        <td key={g.label} style={{ padding: '12px 16px' }}>
                          <p
                            style={{
                              fontFamily: tokens.fontUI,
                              fontSize: tokens.fontSize.base,
                              fontWeight: tokens.fontWeight.semibold,
                              color: tokens.textPrimary,
                            }}
                          >
                            {g.sessions}
                          </p>
                          {g.sessionsPct && (
                            <p
                              style={{
                                fontFamily: tokens.fontUI,
                                fontSize: tokens.fontSize.hint,
                                fontWeight: tokens.fontWeight.regular,
                                color: tokens.textSecondary,
                                marginTop: '2px',
                              }}
                            >
                              ({g.sessionsPct})
                            </p>
                          )}
                        </td>
                      ))}
                      <td style={{ padding: '12px 16px' }}>
                        {hasHoldout && holdoutGroup ? (
                          <>
                            <p
                              style={{
                                fontFamily: tokens.fontUI,
                                fontSize: tokens.fontSize.base,
                                fontWeight: tokens.fontWeight.semibold,
                                color: tokens.textPrimary,
                              }}
                            >
                              {holdoutGroup.sessions}
                            </p>
                            {holdoutGroup.sessionsPct && (
                              <p
                                style={{
                                  fontFamily: tokens.fontUI,
                                  fontSize: tokens.fontSize.hint,
                                  fontWeight: tokens.fontWeight.regular,
                                  color: tokens.textSecondary,
                                  marginTop: '2px',
                                }}
                              >
                                ({holdoutGroup.sessionsPct})
                              </p>
                            )}
                          </>
                        ) : (
                          <span style={{ color: tokens.textSecondary }}>—</span>
                        )}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {isGeo && (
                <div
                  style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '12px' }}
                >
                  <PieChart style={{ color: tokens.textSecondary }} size={14} strokeWidth={2} />
                  <span
                    style={{
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.sm,
                      fontWeight: tokens.fontWeight.regular,
                      color: tokens.textSecondary,
                    }}
                  >
                    Active split covers{' '}
                  </span>
                  <span
                    style={{
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.sm,
                      fontWeight: tokens.fontWeight.semibold,
                      color: tokens.textPrimary,
                    }}
                  >
                    {coveragePct}% of total client{' '}
                    {testDraft.dataSource === 'google_ads' ? 'conversion value' : 'revenue'}
                  </span>
                  {autoExcRevPct > 0 && (
                    <span
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.hint,
                        fontWeight: tokens.fontWeight.regular,
                        color: tokens.textSecondary,
                      }}
                    >
                      ({autoExcRevPct.toFixed(1)}% auto-excluded by optimizer)
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* ── Section 2: Split breakdown (per-unit, matches the CSV export) ── */}
            <div style={{ marginBottom: '40px' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  flexWrap: 'wrap',
                  marginBottom: '12px',
                }}
              >
                <SectionTitle>Split Breakdown</SectionTitle>
                <DownloadCSVBtn onClick={handleDownloadCSV} />
              </div>
              <div style={cardStyle}>
                <p
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.sm,
                    color: tokens.textSecondary,
                    marginBottom: '12px',
                  }}
                >
                  Every {isGeo ? 'state' : 'product'} in the split with its group and 12-month
                  baseline totals — the same rows as the CSV export.
                </p>
                <div
                  style={{
                    overflowX: 'auto',
                    maxHeight: '420px',
                    overflowY: 'auto',
                    border: `1px solid ${tokens.border}`,
                    borderRadius: tokens.radius.md,
                  }}
                >
                  <table
                    style={{
                      width: '100%',
                      borderCollapse: 'collapse',
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.sm,
                    }}
                  >
                    <thead>
                      <tr>
                        {[
                          isGeo ? 'Region' : 'Product',
                          'Group',
                          'Revenue',
                          'Rev %',
                          'Transactions',
                        ].map((h, i) => (
                          <th
                            key={h}
                            style={{
                              position: 'sticky',
                              top: 0,
                              background: tokens.surfaceBg,
                              textAlign: i <= 1 ? 'left' : 'right',
                              padding: '8px 12px',
                              color: tokens.textSecondary,
                              fontWeight: tokens.fontWeight.semibold,
                              borderBottom: `1px solid ${tokens.border}`,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {[...splitApiData.units]
                        .sort((a, b) => {
                          const order: Record<string, number> = {
                            control: 0,
                            test: 1,
                            holdout: 2,
                          };
                          const ra = order[a.groupRole] ?? 3;
                          const rb = order[b.groupRole] ?? 3;
                          return ra !== rb ? ra - rb : b.baselineRevenue - a.baselineRevenue;
                        })
                        .map((u) => {
                          const groupLabel =
                            u.groupRole === 'control'
                              ? 'Control'
                              : u.groupRole === 'test'
                                ? 'Test Group 1'
                                : 'Holdout';
                          const color =
                            u.groupRole === 'control'
                              ? tokens.textSecondary
                              : u.groupRole === 'test'
                                ? tokens.accentBlue
                                : tokens.warningAmber;
                          const pct =
                            splitApiData.totalRevenue > 0
                              ? ((u.baselineRevenue / splitApiData.totalRevenue) * 100).toFixed(2)
                              : '0.00';
                          const isExcluded = excludedUnits.includes(u.unitValue);
                          return (
                            <tr
                              key={u.unitValue}
                              style={{
                                borderBottom: `1px solid ${tokens.border}`,
                                opacity: isExcluded ? 0.4 : 1,
                              }}
                            >
                              <td
                                style={{
                                  padding: '7px 12px',
                                  color: tokens.textPrimary,
                                  whiteSpace: 'nowrap',
                                  textDecoration: isExcluded ? 'line-through' : 'none',
                                }}
                              >
                                {u.unitValue}
                              </td>
                              <td
                                style={{
                                  padding: '7px 12px',
                                  color,
                                  fontWeight: tokens.fontWeight.medium,
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {isExcluded ? 'Excluded' : groupLabel}
                              </td>
                              <td
                                style={{
                                  padding: '7px 12px',
                                  textAlign: 'right',
                                  color: tokens.textPrimary,
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {fmtMoney(u.baselineRevenue)}
                              </td>
                              <td
                                style={{
                                  padding: '7px 12px',
                                  textAlign: 'right',
                                  color: tokens.textSecondary,
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {pct}%
                              </td>
                              <td
                                style={{
                                  padding: '7px 12px',
                                  textAlign: 'right',
                                  color: tokens.textPrimary,
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {fmtNum(u.baselineTransactions)}
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* ── Section 3: Statistical Power Estimate ── */}
            <div style={{ marginBottom: '40px' }}>
              <SectionTitle>Statistical Power Estimate</SectionTitle>
              <div style={cardStyle}>
                <p
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.sm,
                    fontWeight: tokens.fontWeight.medium,
                    color: tokens.textSecondary,
                    marginBottom: '16px',
                  }}
                >
                  Recommended Test Duration
                </p>
                {powerEstimateDays != null ? (
                  <>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: '12px' }}>
                      <span
                        style={{
                          fontFamily: tokens.fontUI,
                          fontSize: '30px',
                          fontWeight: tokens.fontWeight.semibold,
                          color: tokens.textPrimary,
                          lineHeight: 1,
                        }}
                      >
                        {powerEstimateDays}
                      </span>
                      <span
                        style={{
                          fontFamily: tokens.fontUI,
                          fontSize: '18px',
                          fontWeight: tokens.fontWeight.regular,
                          color: tokens.textSecondary,
                          alignSelf: 'flex-end',
                          paddingBottom: '4px',
                        }}
                      >
                        days
                      </span>
                    </div>
                    <p
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.base,
                        fontWeight: tokens.fontWeight.regular,
                        color: tokens.textSecondary,
                        marginTop: '4px',
                      }}
                    >
                      To detect a {testDraft.targetLift}% lift at 80% statistical power
                    </p>
                    {suggestedTargetLift != null && (
                      <p
                        style={{
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.sm,
                          color: tokens.textSecondary,
                          marginTop: '10px',
                          lineHeight: 1.5,
                        }}
                      >
                        {suggestionOutOfReach ? (
                          <>
                            This split would need a {suggestedTargetLift}% lift before it could
                            resolve anything in {SUGGEST_HORIZON_DAYS} days. It is too noisy to
                            settle a question of the size you are asking.
                          </>
                        ) : (
                          <>
                            In {SUGGEST_HORIZON_DAYS} days this split can resolve{' '}
                            <strong style={{ color: tokens.textPrimary }}>
                              {suggestedTargetLift}%
                            </strong>
                            .{' '}
                            {suggestedTargetLift !== testDraft.targetLift && setTestDraft && (
                              <button
                                type="button"
                                onClick={() =>
                                  setTestDraft((prev) => ({
                                    ...prev,
                                    targetLift: suggestedTargetLift,
                                  }))
                                }
                                style={{
                                  background: 'none',
                                  border: 'none',
                                  padding: 0,
                                  color: tokens.accentBlue,
                                  fontFamily: tokens.fontUI,
                                  fontSize: tokens.fontSize.sm,
                                  fontWeight: tokens.fontWeight.semibold,
                                  cursor: 'pointer',
                                  textDecoration: 'underline',
                                }}
                              >
                                Use {suggestedTargetLift}%
                              </button>
                            )}
                          </>
                        )}
                      </p>
                    )}
                    {/* The config warns when the target looks large. The costlier mistake is the
                        other way: a target small enough that the test cannot finish. 90 days is
                        the last horizon the margin of error was measured at, so past it the
                        estimate is an extrapolation. */}
                    {powerEstimateDays > SUGGEST_HORIZON_DAYS && (
                      <p
                        style={{
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.sm,
                          color: tokens.warningAmber,
                          marginTop: '8px',
                          lineHeight: 1.5,
                        }}
                      >
                        {powerEstimateDays > MAX_SENSIBLE_TEST_DAYS
                          ? `At ${testDraft.targetLift}% this test does not finish — ${powerEstimateDays} days is longer than anyone will wait. Raise the target or accept no verdict.`
                          : `Past ${SUGGEST_HORIZON_DAYS} days this is an estimate beyond the window the margin of error was measured in — treat it as approximate.`}
                      </p>
                    )}
                  </>
                ) : (
                  <p
                    style={{
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.base,
                      color: tokens.textSecondary,
                    }}
                  >
                    Not available — run the split analysis to calculate an estimate.
                  </p>
                )}

                <div
                  style={{
                    borderTop: `1px solid ${tokens.border}`,
                    marginTop: '20px',
                    marginBottom: '20px',
                  }}
                />

                <p
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.hint,
                    fontWeight: tokens.fontWeight.medium,
                    color: tokens.textSecondary,
                    textTransform: 'uppercase',
                    letterSpacing: '0.5px',
                    marginBottom: '10px',
                  }}
                >
                  Margin of Error by Duration
                </p>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr
                      style={{
                        background: tokens.pageBg,
                        borderBottom: `1px solid ${tokens.border}`,
                      }}
                    >
                      {[
                        'Duration',
                        testDraft.dataSource === 'google_ads'
                          ? 'Conversions'
                          : isGeo
                            ? 'Transactions'
                            : 'Items',
                        testDraft.dataSource === 'google_ads' ? 'Conversion value' : 'Revenue',
                      ].map((col) => (
                        <th
                          key={col}
                          style={{
                            padding: '6px 16px',
                            textAlign: 'left',
                            fontFamily: tokens.fontUI,
                            fontSize: '11px',
                            fontWeight: tokens.fontWeight.semibold,
                            color: tokens.textSecondary,
                            textTransform: 'uppercase',
                            letterSpacing: '0.5px',
                          }}
                        >
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {activeMoeRows.map((row, i) => {
                      const nearestHorizon =
                        powerEstimateDays != null
                          ? ([30, 60, 90].find((h) => h >= (powerEstimateDays as number)) ?? 90)
                          : 60;
                      const isHighlighted = row.duration === `${nearestHorizon} days`;
                      return (
                        <tr
                          key={row.duration}
                          style={{
                            borderBottom:
                              i < activeMoeRows.length - 1 ? `1px solid ${tokens.divider}` : 'none',
                            background: isHighlighted
                              ? 'rgb(var(--ds-brand-primary) / 0.04)'
                              : 'transparent',
                            borderLeft: isHighlighted
                              ? `2px solid ${tokens.accentBlue}`
                              : '2px solid transparent',
                          }}
                        >
                          <td
                            style={{
                              padding: '8px 16px',
                              fontFamily: tokens.fontUI,
                              fontSize: tokens.fontSize.sm,
                              fontWeight: tokens.fontWeight.regular,
                              color: tokens.textPrimary,
                            }}
                          >
                            {row.duration}
                            {isHighlighted && (
                              <span
                                style={{
                                  marginLeft: '8px',
                                  background: 'rgb(var(--ds-brand-primary) / 0.08)',
                                  color: tokens.accentBlue,
                                  borderRadius: '99px',
                                  padding: '1px 6px',
                                  fontFamily: tokens.fontUI,
                                  fontSize: '11px',
                                  fontWeight: tokens.fontWeight.medium,
                                }}
                              >
                                nearest to estimate
                              </span>
                            )}
                          </td>
                          <td
                            style={{
                              padding: '8px 16px',
                              fontFamily: tokens.fontUI,
                              fontSize: tokens.fontSize.sm,
                              fontWeight: tokens.fontWeight.regular,
                              color: tokens.textPrimary,
                            }}
                          >
                            {row.transactions}
                          </td>
                          <td
                            style={{
                              padding: '8px 16px',
                              fontFamily: tokens.fontUI,
                              fontSize: tokens.fontSize.sm,
                              fontWeight: tokens.fontWeight.regular,
                              color: tokens.textPrimary,
                            }}
                          >
                            {row.revenue}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* ── Section 4: Catalog Data Quality (product only) ── */}
            {!isGeo && (
              <div style={{ marginBottom: '40px' }}>
                <SectionTitle>Catalog Data Quality</SectionTitle>
                <div style={cardStyle}>
                  {(() => {
                    const start = splitApiData?.analysisStartDate
                      ? new Date(splitApiData.analysisStartDate)
                      : null;
                    const end = splitApiData?.analysisEndDate
                      ? new Date(splitApiData.analysisEndDate)
                      : null;
                    const windowMonths =
                      start && end
                        ? Math.round(
                            (end.getTime() - start.getTime()) / (30.44 * 24 * 60 * 60 * 1000),
                          )
                        : null;
                    const isShort = windowMonths !== null && windowMonths < 11;
                    const fmtDate = (d: Date) =>
                      d.toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      });
                    return (
                      <>
                        <p
                          style={{
                            fontFamily: tokens.fontUI,
                            fontSize: tokens.fontSize.sm,
                            fontWeight: tokens.fontWeight.regular,
                            color: tokens.textSecondary,
                            marginBottom: isShort ? '12px' : '20px',
                            lineHeight: 1.5,
                          }}
                        >
                          Products included in this split, based on the analysis window{' '}
                          {start && end ? (
                            <strong
                              style={{
                                color: tokens.textPrimary,
                                fontWeight: tokens.fontWeight.medium,
                              }}
                            >
                              {fmtDate(start)} → {fmtDate(end)}
                              {windowMonths ? ` (${windowMonths} months)` : ''}
                            </strong>
                          ) : (
                            'used to generate this split'
                          )}
                          . The Validate Data check uses a 13-month lookback, so its product count
                          will differ if the split used a shorter window.
                        </p>
                        {isShort && (
                          <div
                            style={{
                              display: 'flex',
                              gap: '8px',
                              alignItems: 'flex-start',
                              background: 'rgb(var(--ds-brand-warning) / 0.07)',
                              border: '1px solid rgb(var(--ds-brand-warning) / 0.25)',
                              borderRadius: tokens.radius.md,
                              padding: '10px 14px',
                              marginBottom: '20px',
                            }}
                          >
                            <AlertTriangle
                              size={14}
                              strokeWidth={2}
                              style={{
                                flexShrink: 0,
                                marginTop: '2px',
                                color: tokens.warningAmber,
                              }}
                            />
                            <p
                              style={{
                                fontFamily: tokens.fontUI,
                                fontSize: tokens.fontSize.sm,
                                color: tokens.warningAmber,
                                lineHeight: 1.5,
                                margin: 0,
                              }}
                            >
                              <strong>Short analysis window ({windowMonths} months).</strong>{' '}
                              Products that only sell seasonally — e.g. winter gear, holiday items —
                              may be missing from this split if they didn&apos;t sell in the past{' '}
                              {windowMonths} months. For a complete catalog that covers the full
                              seasonal cycle, regenerate the split with a 12-month window.
                            </p>
                          </div>
                        )}
                      </>
                    );
                  })()}
                  <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap' }}>
                    <div>
                      <p
                        style={{
                          fontFamily: tokens.fontUI,
                          fontSize: '26px',
                          fontWeight: tokens.fontWeight.semibold,
                          color: tokens.textPrimary,
                          lineHeight: 1,
                        }}
                      >
                        {splitApiData
                          ? splitApiData.groups
                              .filter((g) => g.groupRole !== 'holdout')
                              .reduce((s, g) => s + g.unitCount, 0)
                              .toLocaleString()
                          : '1,048'}
                      </p>
                      <p
                        style={{
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.sm,
                          fontWeight: tokens.fontWeight.regular,
                          color: tokens.textSecondary,
                          marginTop: '4px',
                        }}
                      >
                        Active Products (Control + Test)
                      </p>
                      {splitApiData &&
                        (() => {
                          const excluded = splitApiData.groups
                            .filter((g) => g.groupRole === 'holdout')
                            .reduce((s, g) => s + g.unitCount, 0);
                          return excluded > 0 ? (
                            <p
                              style={{
                                fontFamily: tokens.fontUI,
                                fontSize: tokens.fontSize.hint,
                                color: tokens.textSecondary,
                                marginTop: '2px',
                              }}
                            >
                              +{excluded.toLocaleString()} excluded (
                              {testDraft.dataSource === 'google_ads'
                                ? 'zero-conversion'
                                : 'zero-revenue'}{' '}
                              or holdout)
                            </p>
                          ) : null;
                        })()}
                    </div>
                    {!splitApiData && (
                      <>
                        <div
                          style={{
                            width: '1px',
                            background: tokens.divider,
                            alignSelf: 'stretch',
                            flexShrink: 0,
                          }}
                        />
                        <div>
                          <p
                            style={{
                              fontFamily: tokens.fontUI,
                              fontSize: '26px',
                              fontWeight: tokens.fontWeight.semibold,
                              color: tokens.warningAmber,
                              lineHeight: 1,
                            }}
                          >
                            214{' '}
                            <span
                              style={{
                                fontSize: tokens.fontSize.base,
                                fontWeight: tokens.fontWeight.regular,
                              }}
                            >
                              (20.4%)
                            </span>
                          </p>
                          <p
                            style={{
                              fontFamily: tokens.fontUI,
                              fontSize: tokens.fontSize.sm,
                              fontWeight: tokens.fontWeight.regular,
                              color: tokens.textSecondary,
                              marginTop: '4px',
                            }}
                          >
                            Products with Zero{' '}
                            {testDraft.dataSource === 'google_ads' ? 'Conversion Value' : 'Revenue'}
                          </p>
                          <p
                            style={{
                              fontFamily: tokens.fontUI,
                              fontSize: tokens.fontSize.hint,
                              fontWeight: tokens.fontWeight.regular,
                              color: tokens.warningAmber,
                              marginTop: '2px',
                            }}
                          >
                            Included in split as low-end products
                          </p>
                        </div>
                        <div
                          style={{
                            width: '1px',
                            background: tokens.divider,
                            alignSelf: 'stretch',
                            flexShrink: 0,
                          }}
                        />
                        <div>
                          <p
                            style={{
                              fontFamily: tokens.fontUI,
                              fontSize: '26px',
                              fontWeight: tokens.fontWeight.semibold,
                              color: tokens.successGreen,
                              lineHeight: 1,
                            }}
                          >
                            0
                          </p>
                          <p
                            style={{
                              fontFamily: tokens.fontUI,
                              fontSize: tokens.fontSize.sm,
                              fontWeight: tokens.fontWeight.regular,
                              color: tokens.textSecondary,
                              marginTop: '4px',
                            }}
                          >
                            Products Missing Item ID
                          </p>
                        </div>
                      </>
                    )}
                  </div>
                  <div
                    style={{
                      borderTop: `1px solid ${tokens.border}`,
                      marginTop: '20px',
                      marginBottom: '14px',
                    }}
                  />
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                    <Info
                      size={14}
                      strokeWidth={2}
                      style={{ flexShrink: 0, marginTop: '2px', color: tokens.textSecondary }}
                    />
                    <p
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.sm,
                        fontWeight: tokens.fontWeight.regular,
                        color: tokens.textSecondary,
                        lineHeight: 1.5,
                      }}
                    >
                      <strong
                        style={{ color: tokens.textPrimary, fontWeight: tokens.fontWeight.medium }}
                      >
                        What are{' '}
                        {testDraft.dataSource === 'google_ads' ? 'zero-conversion' : 'zero-revenue'}{' '}
                        products?
                      </strong>{' '}
                      Some products in your catalog appeared in the data but generated $0 in
                      purchases during this analysis window. These are included in the split by
                      default — a feed or campaign change might make a previously non-converting
                      product start selling, and you want that lift captured in the results. If you
                      want to exclude specific products (e.g. discontinued items, samples), use the{' '}
                      <strong
                        style={{ color: tokens.textPrimary, fontWeight: tokens.fontWeight.medium }}
                      >
                        Custom List
                      </strong>{' '}
                      option in Step 2.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* ── Section 5: Data Quality (geo only, exclusions) ── */}
            {autoExclusions.length > 0 && (
              <div style={{ marginBottom: '40px' }}>
                <SectionTitle>Data Quality</SectionTitle>
                <div style={cardStyle}>
                  <p
                    style={{
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.sm,
                      color: tokens.textSecondary,
                      marginBottom: '12px',
                      lineHeight: 1.5,
                    }}
                  >
                    The following {unitLabel} were automatically excluded by the optimizer as
                    outliers. They appear as Holdout in the export.
                  </p>
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                      <TableHeaderRow
                        columns={[
                          'Region',
                          'Reason',
                          testDraft.dataSource === 'google_ads'
                            ? 'Conv Value Share'
                            : 'Revenue Share',
                        ]}
                      />
                    </thead>
                    <tbody>
                      {autoExclusions.map((ex, i) => (
                        <TableDataRow
                          key={ex.unit}
                          cells={[ex.unit, ex.reason, ex.revenueShare]}
                          isLast={i === autoExclusions.length - 1}
                        />
                      ))}
                    </tbody>
                  </table>
                  <p
                    style={{
                      marginTop: '12px',
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.hint,
                      fontWeight: tokens.fontWeight.regular,
                      color: tokens.textSecondary,
                      lineHeight: 1.5,
                    }}
                  >
                    Auto-exclusions are applied by the optimizer to protect split quality. To try a
                    different result, use Try Alternate Split below.
                  </p>
                </div>
              </div>
            )}

            {/* ── Section 6: Try Alternate Split (hidden in read-only review) ── */}
            {!readOnly && (
              <div style={{ marginBottom: '40px' }}>
                <div
                  style={{
                    border: `1px dashed ${tokens.border}`,
                    borderRadius: tokens.radius.lg,
                    padding: '16px 20px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <div>
                    <p
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.base,
                        fontWeight: tokens.fontWeight.semibold,
                        color: tokens.textPrimary,
                      }}
                    >
                      Not happy with this split?
                    </p>
                    <p
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.sm,
                        color: tokens.textSecondary,
                        marginTop: '2px',
                      }}
                    >
                      Try a different combination of control and test groups.
                    </p>
                  </div>
                  <AlternateSplitBtn onClick={handleAlternateSplit} />
                </div>
              </div>
            )}
          </div>

          {/* ── Unit exclusion panel (editing tool — hidden in read-only review) ── */}
          {!readOnly && splitApiData?.units && splitApiData.units.length > 0 && (
            <div
              style={{
                background: tokens.surfaceBg,
                borderRadius: tokens.radius.lg,
                border: `1px solid ${tokens.border}`,
                padding: '20px',
                marginTop: '0',
              }}
            >
              <p
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.md,
                  fontWeight: tokens.fontWeight.semibold,
                  color: tokens.textPrimary,
                  marginBottom: '4px',
                }}
              >
                Exclude specific {isGeo ? 'states' : 'products'}
              </p>
              <p
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.sm,
                  color: tokens.textSecondary,
                  marginBottom: '14px',
                }}
              >
                Click the {isGeo ? 'states' : 'products'} you want to drop (they highlight — nothing
                runs yet), then press <strong>Exclude selected</strong> to remove them all in a
                single re-run. Remaining percentages recalculate after the re-run.
              </p>

              {/* Active exclusions — click a chip to select, then Include back selected */}
              {excludedUnits.length > 0 && (
                <div style={{ marginBottom: '12px' }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      flexWrap: 'wrap',
                      marginBottom: '6px',
                    }}
                  >
                    <span
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.hint,
                        color: tokens.textSecondary,
                      }}
                    >
                      Excluded ({excludedUnits.length})
                      {selectedForRestore.length > 0
                        ? ` · ${selectedForRestore.length} to add back`
                        : ''}
                    </span>
                    {!readOnly && selectedForRestore.length > 0 && (
                      <Button variant="outlined" onClick={handleIncludeSelected}>
                        Include back selected ({selectedForRestore.length})
                      </Button>
                    )}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                    {excludedUnits.map((u) => {
                      const picked = selectedForRestore.includes(u);
                      return (
                        <span
                          key={u}
                          onClick={() => toggleRestoreUnit(u)}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            padding: '2px 10px',
                            background: picked
                              ? tokens.dangerRed
                              : 'rgb(var(--ds-brand-error) / 0.08)',
                            border: '1px solid rgb(var(--ds-brand-error) / 0.25)',
                            borderRadius: '999px',
                            fontFamily: tokens.fontUI,
                            fontSize: tokens.fontSize.sm,
                            color: picked ? '#fff' : tokens.dangerRed,
                            cursor: readOnly ? 'default' : 'pointer',
                          }}
                        >
                          {picked ? '✓ ' : ''}
                          {u}
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Batch-exclude toolbar */}
              {!readOnly && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px',
                    flexWrap: 'wrap',
                    marginBottom: '12px',
                  }}
                >
                  <span
                    style={{
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.sm,
                      color: tokens.textSecondary,
                    }}
                  >
                    {selectedForExclusion.length > 0
                      ? (() => {
                          const selRev = splitApiData.units
                            .filter((u) => selectedForExclusion.includes(u.unitValue))
                            .reduce((s, u) => s + u.baselineRevenue, 0);
                          const pct =
                            splitApiData.totalRevenue > 0
                              ? ((selRev / splitApiData.totalRevenue) * 100).toFixed(1)
                              : '0.0';
                          return `${selectedForExclusion.length} selected · ${pct}% of revenue`;
                        })()
                      : `Select ${isGeo ? 'states' : 'products'} to exclude`}
                  </span>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    {selectedForExclusion.length > 0 && (
                      <Button variant="ghost" onClick={() => setSelectedForExclusion([])}>
                        Clear
                      </Button>
                    )}
                    <Button
                      variant="primary"
                      onClick={handleExcludeSelected}
                      disabled={selectedForExclusion.length === 0}
                    >
                      {selectedForExclusion.length > 0
                        ? `Exclude selected (${selectedForExclusion.length})`
                        : 'Exclude selected'}
                    </Button>
                  </div>
                </div>
              )}

              {/* Unit list — all for geo, top 15 for product */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
                  gap: '6px',
                }}
              >
                {(isGeo ? splitApiData.units : splitApiData.units.slice(0, 15))
                  .filter((u) => !excludedUnits.includes(u.unitValue))
                  .map((unit) => {
                    const revPct =
                      splitApiData.totalRevenue > 0
                        ? ((unit.baselineRevenue / splitApiData.totalRevenue) * 100).toFixed(1)
                        : '0.0';
                    const roleColor =
                      unit.groupRole === 'control'
                        ? tokens.textSecondary
                        : unit.groupRole === 'test'
                          ? tokens.accentBlue
                          : tokens.warningAmber;
                    const isSelected = selectedForExclusion.includes(unit.unitValue);
                    return (
                      <div
                        key={unit.unitValue}
                        onClick={() => toggleSelectUnit(unit.unitValue)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          padding: '6px 10px',
                          background: isSelected
                            ? 'rgb(var(--ds-brand-error) / 0.06)'
                            : tokens.pageBg,
                          borderRadius: tokens.radius.md,
                          border: `1px solid ${isSelected ? 'rgba(220,38,38,0.45)' : tokens.border}`,
                          cursor: readOnly ? 'default' : 'pointer',
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            minWidth: 0,
                          }}
                        >
                          <span
                            aria-hidden
                            style={{
                              flexShrink: 0,
                              width: '15px',
                              height: '15px',
                              borderRadius: '3px',
                              border: `1.5px solid ${isSelected ? tokens.dangerRed : tokens.border}`,
                              background: isSelected ? tokens.dangerRed : 'transparent',
                              color: '#fff',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontSize: '11px',
                              lineHeight: 1,
                            }}
                          >
                            {isSelected ? '✓' : ''}
                          </span>
                          <div style={{ minWidth: 0 }}>
                            <span
                              style={{
                                fontFamily: tokens.fontUI,
                                fontSize: tokens.fontSize.sm,
                                fontWeight: tokens.fontWeight.medium,
                                color: tokens.textPrimary,
                                display: 'block',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {unit.unitValue}
                            </span>
                            <span
                              style={{
                                fontFamily: tokens.fontUI,
                                fontSize: tokens.fontSize.hint,
                                color: tokens.textSecondary,
                              }}
                            >
                              ${(unit.baselineRevenue / 1000).toFixed(0)}k · {revPct}%{' '}
                              {testDraft.dataSource === 'google_ads' ? 'conv val' : 'rev'}
                              {' · '}
                              <span style={{ color: roleColor }}>{unit.groupRole}</span>
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
              </div>
              {!isGeo && splitApiData.units.length > 15 && (
                <p
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.hint,
                    color: tokens.textSecondary,
                    marginTop: '8px',
                  }}
                >
                  Showing top 15 by{' '}
                  {testDraft.dataSource === 'google_ads' ? 'conversion value' : 'revenue'}. Use
                  Custom List in TestConfig to exclude specific products by ID.
                </p>
              )}
            </div>
          )}

          <div
            style={{
              position: 'sticky',
              bottom: 0,
              zIndex: 10,
              background: tokens.pageBg,
              borderTop: `1px solid ${tokens.border}`,
              padding: '16px 32px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            {readOnly ? (
              <Button variant="ghost" onClick={() => setCurrentScreen('testReport')}>
                ← Back to report
              </Button>
            ) : (
              <Button variant="ghost" onClick={() => setCurrentScreen('testConfig')}>
                ← Back
              </Button>
            )}
            {!readOnly && (
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <Button variant="outlined" onClick={handleSaveAsDraft}>
                  Save as Draft
                </Button>
                <Button
                  variant="primary"
                  onClick={() => setShowLaunchModal(true)}
                  disabled={!dbTestId}
                >
                  Launch Test →
                </Button>
              </div>
            )}
          </div>
        </>
      )}

      {showLaunchModal && (
        <LaunchModal
          testName={testName}
          onCancel={() => setShowLaunchModal(false)}
          onLaunch={handleLaunch}
        />
      )}

      {showDraftToast && (
        <Toast
          message="Test saved as draft"
          icon={CheckCircle2 as ToastIcon}
          bg={tokens.successGreen}
        />
      )}
      {showLaunchToast && (
        <Toast
          message="Test launched successfully"
          icon={CheckCircle2 as ToastIcon}
          bg={tokens.successGreen}
        />
      )}
      {showAlternateToast && <Toast message="Loading alternate split..." bg={tokens.textPrimary} />}
    </>
  );
}
