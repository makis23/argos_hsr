// apps/server/src/modules/sem/sem-budgets/services/dedupeCampaignDateRows.ts

/**
 * Collapse the duplicate rows that the shared Google Ads label pipeline emits.
 *
 * `fetchGoogleAdsDataWithLabels` pushes one row per `reporting_` label on a campaign, so a
 * campaign labelled both `reporting_brand` and `reporting_nonbrand` yields two rows carrying
 * the same cost. That is intentional for label-segmented reports, but SEM Budgets sums cost
 * across the whole account, so those extra rows would double-count spend.
 *
 * Rows are keyed by account + campaign + date and the first occurrence wins. Rows missing a
 * campaign id or a date are passed through untouched — without both parts the key cannot
 * distinguish them, and dropping them would lose real spend.
 */
export function dedupeCampaignDateRows<T extends { accountId?: unknown; campaignId?: unknown; date?: unknown }>(
  rows: T[]
): T[] {
  const seen = new Set<string>();
  const result: T[] = [];

  for (const row of rows) {
    if (row.campaignId == null || row.date == null) {
      result.push(row);
      continue;
    }

    const key = `${String(row.accountId ?? '')}|${String(row.campaignId)}|${String(row.date)}`;
    if (seen.has(key)) continue;

    seen.add(key);
    result.push(row);
  }

  return result;
}
