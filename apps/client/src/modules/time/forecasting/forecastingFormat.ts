// apps/client/src/modules/time/forecasting/forecastingFormat.ts
import type { ForecastRefreshSummary, WebsiteRole } from '@argos/types';
import type { ProgressTone } from '@/components/ui';

export const ROLE_LABELS: Record<WebsiteRole, string> = {
  CSM: 'CSM',
  SEM_ANALYST: 'SEM Analyst',
  SEM_SPECIALIST: 'SEM Specialist',
  SEO_ANALYST: 'SEO Analyst',
  SEO_SPECIALIST: 'SEO Specialist',
};

export function formatHours(hours: number): string {
  return hours.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatMoney(amount: number): string {
  return amount.toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
}

/** 'YYYY-MM-01' -> "Sep 2026". Parsed as local parts so it never shifts a month. */
export function formatMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y!, (m ?? 1) - 1, 1).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
}

/** First-of-month values from `back` months ago to `ahead` months ahead, newest first. */
export function monthOptions(back = 12, ahead = 3): string[] {
  const now = new Date();
  const out: string[] = [];
  for (let i = ahead; i >= -back; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`);
  }
  return out;
}

/** Logged above this multiple of forecast turns a pace bar red (25% over). */
const OVER_RED = 1.25;

/**
 * Pace bar color for logged hours against a role's forecast, shared by My Clients and the Daily
 * Log: red past 25% over, yellow over, green on pace for today, brand otherwise.
 */
export function paceTone(logged: number, forecast: number, expectedByToday: number | null): ProgressTone {
  if (logged > forecast * OVER_RED) return 'error';
  if (logged > forecast) return 'warning';
  return logged >= (expectedByToday ?? 0) ? 'success' : 'brand';
}

/** Logged as a share of forecast, e.g. "104%". Forecast must be above 0. */
export function pctOfForecast(logged: number, forecast: number): string {
  return `${Math.round((logged / forecast) * 100)}%`;
}

export function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
}

/**
 * One line describing an automatic expected-hours recalculation, e.g. "Expected hours calculated
 * for Oct 2026 – Oct 2027 (13 months), 1 of them for the first time." Failures are listed
 * separately by the caller.
 */
export function describeRefresh(summary: ForecastRefreshSummary): string {
  const calculated = summary.months.filter((m) => m.action !== 'kept');
  const firstTime = calculated.filter((m) => m.action === 'snapshotted').length;
  const parts: string[] = [];
  if (calculated.length > 0) {
    const range = calculated.length === 1
      ? formatMonth(calculated[0]!.month)
      : `${formatMonth(calculated[0]!.month)} – ${formatMonth(calculated.at(-1)!.month)}`;
    const firstTimeNote = firstTime > 0 ? `, ${firstTime} of them for the first time` : '';
    parts.push(`Expected hours calculated for ${range} (${calculated.length} month${calculated.length === 1 ? '' : 's'}${firstTimeNote}).`);
  }
  // Only the current month is ever kept: people are already pacing against it.
  for (const kept of summary.months.filter((m) => m.action === 'kept')) {
    parts.push(`${formatMonth(kept.month)} is under way, so it kept its snapshot; re-run it on the Monthly forecast tab to update it.`);
  }
  return parts.join(' ') || 'No upcoming months needed recalculating.';
}
