// apps/client/src/modules/time/profitability/profitabilityFormat.ts
import type { AttributedRole, ProfitabilityFlag, ProfitabilityRow } from '@argos/types';
import type { BadgeVariant } from '@/components/ui';

export const ROLE_COLUMNS: Array<{ role: AttributedRole; label: string }> = [
  { role: 'CSM', label: 'CSM' },
  { role: 'SEM_ANALYST', label: 'SEM Analyst' },
  { role: 'SEM_SPECIALIST', label: 'SEM Specialist' },
  { role: 'SEO_ANALYST', label: 'SEO Analyst' },
  { role: 'SEO_SPECIALIST', label: 'SEO Specialist' },
  { role: 'UNASSIGNED', label: 'Unassigned' },
];

export const FLAG_LABELS: Record<ProfitabilityFlag, { label: string; variant: BadgeVariant }> = {
  'margin-below-target': { label: 'Margin below target', variant: 'error' },
  'role-over-budget': { label: 'Role over budget', variant: 'warning' },
  'forecast-overridden': { label: 'Overridden', variant: 'info' },
  'no-forecast': { label: 'No forecast', variant: 'neutral' },
  'no-website-split': { label: 'No website split', variant: 'neutral' },
};

export function money(v: number): string {
  return v.toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
}

export function hrs(v: number | null): string {
  return v === null ? '—' : v.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

/** A ratio (0.25) as a percentage ("25.0%"). */
export function pct(v: number | null): string {
  return v === null ? '—' : `${(v * 100).toFixed(1)}%`;
}

export function forecastTotal(row: ProfitabilityRow): number {
  return Object.values(row.roles).reduce((t, r) => t + (r.forecastHours ?? 0), 0);
}
