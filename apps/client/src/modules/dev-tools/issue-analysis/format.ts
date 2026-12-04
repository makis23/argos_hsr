// apps/client/src/modules/dev-tools/issue-analysis/format.ts
import type { IssueAnalysisConfidence, IssueSeverity, IssueStatus } from '@argos/types';

export const TH_TEXT =
  'text-[11px] font-semibold font-inter text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-[0.5px] whitespace-nowrap';

export const CARD = 'bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg';

export const INPUT =
  'border border-border dark:border-border-dark rounded-lg text-body-sm font-inter text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark placeholder:text-text-subtitle dark:placeholder:text-text-subtitle-dark focus:outline-none focus:ring-1 focus:ring-brand-primary';

export const BADGE = 'text-body-xs font-inter rounded-md px-2 py-0.5 inline-flex items-center whitespace-nowrap';

export const MUTED_BADGE = `${BADGE} bg-ui-sidebar dark:bg-ui-sidebar-dark text-text-subtitle dark:text-text-subtitle-dark`;

export const SEVERITY_STYLE: Record<IssueSeverity, string> = {
  critical: 'bg-brand-error/10 dark:bg-brand-error-dark/10 text-brand-error dark:text-brand-error-dark',
  high: 'bg-brand-warning/10 dark:bg-brand-warning-dark/10 text-brand-warning dark:text-brand-warning-dark',
  medium: 'bg-brand-warning/10 dark:bg-brand-warning-dark/10 text-brand-warning dark:text-brand-warning-dark',
  low: 'bg-ui-sidebar dark:bg-ui-sidebar-dark text-text-subtitle dark:text-text-subtitle-dark',
};

export const STATUS_STYLE: Record<IssueStatus, string> = {
  open: 'bg-brand-primary/10 text-brand-primary',
  stale: 'bg-brand-warning/10 dark:bg-brand-warning-dark/10 text-brand-warning dark:text-brand-warning-dark',
  closed: 'bg-ui-sidebar dark:bg-ui-sidebar-dark text-text-subtitle dark:text-text-subtitle-dark',
};

export const CONFIDENCE_STYLE: Record<IssueAnalysisConfidence, string> = {
  high: 'bg-brand-success/10 dark:bg-brand-success-dark/10 text-brand-success dark:text-brand-success-dark',
  medium: 'bg-brand-warning/10 dark:bg-brand-warning-dark/10 text-brand-warning dark:text-brand-warning-dark',
  low: 'bg-ui-sidebar dark:bg-ui-sidebar-dark text-text-subtitle dark:text-text-subtitle-dark',
};

/** '2026-09-29T12:52:34Z' → 'Sep 29, 12:52 UTC'. */
export function formatUtc(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}, ${date
    .toISOString()
    .slice(11, 16)} UTC`;
}

export function checkLabel(checkKey: string): string {
  const name = checkKey.split('.').pop() ?? checkKey;
  return name.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

export function formatMs(ms: number | null): string {
  if (ms === null) return '—';
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

export function formatCost(usd: number | null): string {
  if (usd === null) return 'no price';
  return usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;
}

export function formatNumber(n: number | null): string {
  return n === null ? '—' : n.toLocaleString('en-US');
}
