// apps/server/src/modules/checks/checks/conflicting-negative-keywords/services/impressions.ts
//
// 30-day impressions per keyword criterion, for the conflicts only. Keyed by ad group id +
// criterion id: one keyword text often exists in two match types, and criterion ids are only
// unique within an ad group, so merging on text or on criterion id alone misattributes traffic.

import type { KeywordImpressions } from '@argos/types';
import { googleAdsCustomer } from '../../../services/google-ads';

export const criterionKey = (adGroupId: string, criterionId: string) => `${adGroupId}~${criterionId}`;

/** 'YYYY-MM-DD' of `at` in `timeZone`, minus one day: the last day of LAST_30_DAYS. */
export function windowLastDay(at: Date, timeZone: string): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  return new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

/**
 * Impressions over LAST_30_DAYS for the given criteria. Criteria with no rows took no
 * impressions. Throws when the query fails.
 */
export async function keywordImpressions30d(
  customerId: string,
  criterionIds: string[],
  at: Date,
): Promise<{ byCriterion: Map<string, KeywordImpressions>; lastDay: string | null }> {
  const byCriterion = new Map<string, KeywordImpressions>();
  const ids = [...new Set(criterionIds)].filter((id) => /^\d+$/.test(id));
  if (ids.length === 0) return { byCriterion, lastDay: null };

  const rows = await googleAdsCustomer(customerId).query(`
    SELECT customer.time_zone, ad_group.id, ad_group_criterion.criterion_id, segments.date, metrics.impressions
      FROM keyword_view
     WHERE segments.date DURING LAST_30_DAYS
       AND ad_group_criterion.criterion_id IN (${ids.join(', ')})
       AND metrics.impressions > 0
  `);
  const timeZone = rows[0]?.customer?.time_zone;
  const lastDay = timeZone ? windowLastDay(at, timeZone) : null;
  for (const row of rows) {
    const key = criterionKey(String(row.ad_group?.id), String(row.ad_group_criterion?.criterion_id));
    const entry = byCriterion.get(key) ?? { impressions: 0, servedLastDay: false };
    entry.impressions += Number(row.metrics?.impressions ?? 0);
    if (lastDay && row.segments?.date === lastDay) entry.servedLastDay = true;
    byCriterion.set(key, entry);
  }
  return { byCriterion, lastDay };
}
