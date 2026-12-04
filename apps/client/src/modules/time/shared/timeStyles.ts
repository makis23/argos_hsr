// apps/client/src/modules/time/shared/timeStyles.ts

/**
 * Class names shared across the daily-log screen.
 *
 * Copied from `profiles/TimeProfiles.tsx` rather than imported from it: these
 * are two sibling feature folders, and importing across them would make either
 * one unable to change its own look without breaking the other. The brand
 * colours are the design-system tokens — #346ED9 light, #4A88FB dark — and every
 * interactive class carries a focus ring, matching the Phase 1b commits.
 */

export const inputClass = 'w-full rounded border border-gray-300 bg-white px-2 py-2.5 text-sm text-gray-900 '
  + 'focus:outline-none focus:ring-2 focus:ring-[#346ED9] focus:border-[#346ED9] '
  + 'dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100 dark:focus:ring-[#4A88FB] dark:focus:border-[#4A88FB]';

export const labelClass = 'block text-xs text-gray-600 dark:text-gray-400';

/**
 * A native `<select>`.
 *
 * Two deliberate differences from `inputClass`:
 *
 * - `pr-8` rather than a symmetric `px-2`. The browser draws the dropdown
 *   chevron inside the padding box at the right edge, so 8px leaves it flush
 *   against the border with nothing to breathe into.
 * - No `w-full`. A select sizes to its widest option by default, which is what
 *   a standalone one should do; the ones that live in a grid cell or a filter
 *   column add `w-full` themselves. Baking the width in here made every select
 *   stretch to its container no matter how short its options were, and could
 *   not be overridden — `w-full` and `w-auto` are the same Tailwind utility
 *   group, so which one wins depends on stylesheet order rather than on the
 *   call site.
 */
export const selectClass = 'rounded border border-gray-300 bg-white pl-2 pr-8 py-2.5 text-sm text-gray-900 '
  + 'focus:outline-none focus:ring-2 focus:ring-[#346ED9] focus:border-[#346ED9] '
  + 'dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100 dark:focus:ring-[#4A88FB] dark:focus:border-[#4A88FB]';

export const primaryButtonClass = 'inline-flex items-center gap-1 rounded bg-[#346ED9] px-3 py-2.5 text-sm text-white '
  + 'disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-[#346ED9] focus:ring-offset-1 '
  + 'dark:bg-[#4A88FB] dark:focus:ring-[#4A88FB]';

export const secondaryButtonClass = 'inline-flex items-center gap-1 rounded px-2 py-2.5 text-sm text-gray-600 hover:bg-gray-100 '
  + 'disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-[#346ED9] dark:text-gray-300 '
  + 'dark:hover:bg-gray-700 dark:focus:ring-[#4A88FB]';

export const dangerButtonClass = 'inline-flex items-center gap-1 rounded px-2 py-2.5 text-sm text-red-600 hover:bg-red-50 '
  + 'disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-red-500 dark:text-red-400 '
  + 'dark:hover:bg-red-950 dark:focus:ring-red-400';

export const linkButtonClass = 'inline-flex items-center gap-1 rounded px-2 py-2.5 text-sm text-[#346ED9] hover:bg-blue-50 '
  + 'focus:outline-none focus:ring-2 focus:ring-[#346ED9] dark:text-[#4A88FB] dark:hover:bg-blue-950 '
  + 'dark:focus:ring-[#4A88FB]';

export const cardClass = 'rounded border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900';

export const badgeClass = 'inline-flex items-center rounded px-1.5 py-0.5 text-xs';
