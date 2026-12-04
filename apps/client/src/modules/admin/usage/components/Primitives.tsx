// apps/client/src/modules/admin/usage/components/Primitives.tsx
//
// The small pieces every usage tab is built from. Kept here so the four tabs
// stay about their own data rather than about spacing.

import React from 'react';
import { AlertCircle } from 'lucide-react';

export const Panel: React.FC<{
  title?: string;
  subtitle?: string;
  children: React.ReactNode;
  className?: string;
}> = ({ title, subtitle, children, className = '' }) => (
  <section
    className={`rounded-lg border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900 ${className}`}
  >
    {(title || subtitle) && (
      <header className="border-b border-gray-200 px-4 py-3 dark:border-gray-700">
        {title && (
          <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100">{title}</h3>
        )}
        {subtitle && (
          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{subtitle}</p>
        )}
      </header>
    )}
    {children}
  </section>
);

/**
 * A headline number.
 *
 * No plot, no sparkline: one number answering one question reads faster than
 * any chart of it would.
 */
export const StatTile: React.FC<{ label: string; value: string; hint?: string }> = ({
  label,
  value,
  hint,
}) => (
  <div className="rounded-lg border border-gray-200 bg-white px-4 py-3 dark:border-gray-700 dark:bg-gray-900">
    <div className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
      {label}
    </div>
    <div className="mt-1 text-2xl font-semibold tabular-nums text-gray-900 dark:text-gray-100">
      {value}
    </div>
    {hint && <div className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{hint}</div>}
  </div>
);

export const TableShell: React.FC<{ headers: React.ReactNode; children: React.ReactNode }> = ({
  headers,
  children,
}) => (
  <div className="overflow-x-auto">
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-gray-200 text-left text-xs uppercase tracking-wide text-gray-500 dark:border-gray-700 dark:text-gray-400">
          {headers}
        </tr>
      </thead>
      <tbody className="divide-y divide-gray-100 dark:divide-gray-800">{children}</tbody>
    </table>
  </div>
);

export const EmptyState: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="px-4 py-6 text-sm text-gray-500 dark:text-gray-400">{children}</p>
);

export const ErrorNote: React.FC<{ message: string }> = ({ message }) => (
  <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-300">
    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
    <span>{message}</span>
  </div>
);

/**
 * Change against recent history.
 *
 * The arrow carries the direction as well as the colour, so the cell is still
 * readable to someone who cannot separate the red from the green.
 */
export const ChangeMark: React.FC<{ percentage: number | null }> = ({ percentage }) => {
  if (percentage === null) {
    return <span className="text-gray-400 dark:text-gray-500">—</span>;
  }
  if (Math.abs(percentage) < 5) {
    return <span className="text-gray-500 dark:text-gray-400">→ flat</span>;
  }
  const up = percentage > 0;
  return (
    <span className={up ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
      {up ? '↑' : '↓'} {Math.abs(percentage)}%
    </span>
  );
};

/**
 * A module split as one horizontal bar.
 *
 * Every segment is separated by a 2px gap in the surface colour so two
 * neighbouring bands never touch, which is what keeps them distinguishable
 * without relying on the hue difference alone.
 */
export const ModuleBar: React.FC<{
  slices: { label: string; minutes: number; color: string }[];
  totalMinutes: number;
}> = ({ slices, totalMinutes }) => {
  if (totalMinutes <= 0) return null;
  return (
    <div className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800">
      {slices.map((slice) => (
        <div
          key={slice.label}
          className="h-full first:rounded-l-full last:rounded-r-full"
          style={{
            width: `${Math.max((slice.minutes / totalMinutes) * 100, 1)}%`,
            backgroundColor: slice.color,
          }}
          title={`${slice.label}: ${slice.minutes}m`}
        />
      ))}
    </div>
  );
};

/** Identity is never colour alone: the legend spells out every band. */
export const Legend: React.FC<{ series: { label: string; color: string }[] }> = ({ series }) => (
  <ul className="flex flex-wrap gap-x-4 gap-y-1 px-4 py-3">
    {series.map((s) => (
      <li key={s.label} className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300">
        <span
          aria-hidden
          className="inline-block h-2.5 w-2.5 rounded-sm"
          style={{ backgroundColor: s.color }}
        />
        {s.label}
      </li>
    ))}
  </ul>
);
