// apps/server/src/modules/sem/metrics-vitals/services/filterByReportingLabels.ts

/**
 * Keep the rows whose own label is one of the selected ones.
 *
 * The shared Google Ads service emits one row per `reporting_` label on a campaign, each row
 * tagged with the single label it stands for. Matching against the campaign's whole label array
 * instead let every one of those rows through as soon as any of its labels was selected, so a
 * campaign labelled `reporting_brand` and `reporting_nonbrand` was counted twice on every date —
 * even when only one of the two was selected.
 *
 * Matching on the row's own label counts a campaign once per selected label it actually carries.
 * With a single label selected that is exactly its metrics; with several selected it appears
 * under each, which is what a label-segmented report means.
 *
 * An empty selection means no label filter, and every row is kept.
 */
export function filterByReportingLabels<T extends { processedLabel?: unknown }>(
  rows: T[],
  selected?: string[] | null
): T[] {
  if (!selected || selected.length === 0) return rows;

  const wanted = new Set(selected.map(String));
  return rows.filter(row => wanted.has(String(row.processedLabel)));
}
