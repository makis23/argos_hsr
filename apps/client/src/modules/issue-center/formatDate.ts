// apps/client/src/modules/issue-center/formatDate.ts

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * "30 Sep 2026" — the design system's date form.
 *
 * Written out rather than taken from `toLocaleDateString`, which gives "30
 * Sept 2026" under en-GB and "Sep 30, 2026" under en-US, and would change the
 * reading with the viewer's locale.
 */
export function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/**
 * "2 Oct 2026, 17:29" — the same date with its clock time.
 *
 * Runs of the same check land minutes apart, so a run list that showed only the
 * date would repeat it and read as one run three times.
 */
export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${formatDate(iso)}, ${hh}:${mm}`;
}
