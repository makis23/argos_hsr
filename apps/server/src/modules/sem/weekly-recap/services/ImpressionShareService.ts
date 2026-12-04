// apps/server/src/modules/sem/weekly-recap/services/ImpressionShareService.ts
import { GoogleAdsAuth } from '../../../../config/googleAdsAuth';
import env from '../../../../config/env';
import { GoogleAdsDimensionalService } from '../../pivot-tables/services';
import { weekEnd } from './weeks';
import { SharedMicrosoftAdsService } from '../../../shared/data/MicrosoftAdsService';
import { ImpressionShareWeek } from '@argos/types';
import { log } from '../../../../utils/log';

/** Accumulator for one week: numerator is sum(value * cost), denominator is sum(cost). */
interface WeightedAcc {
  imprShareWeighted: number;
  lostRankWeighted: number;
  lostBudgetWeighted: number;
  imprShareCost: number;
  lostRankCost: number;
  lostBudgetCost: number;
}

function emptyAcc(): WeightedAcc {
  return {
    imprShareWeighted: 0, lostRankWeighted: 0, lostBudgetWeighted: 0,
    imprShareCost: 0, lostRankCost: 0, lostBudgetCost: 0,
  };
}

function finalize(acc: WeightedAcc): ImpressionShareWeek {
  const div = (weighted: number, cost: number) => (cost > 0 ? weighted / cost : null);
  return {
    searchImprShare: div(acc.imprShareWeighted, acc.imprShareCost),
    searchLostIsRank: div(acc.lostRankWeighted, acc.lostRankCost),
    searchLostIsBudget: div(acc.lostBudgetWeighted, acc.lostBudgetCost),
  };
}

/** Google returns these as 0..1 fractions, or omits them entirely for low-volume campaigns. */
function metricOrNull(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * Cost-weighted search impression share per week, over campaigns carrying a reporting_ label.
 * Returns a map keyed by week-start date; weeks with no usable data map to all-null.
 */
export async function fetchImpressionShare(
  websiteId: string,
  clientId: string | undefined,
  weekStarts: string[]
): Promise<Map<string, ImpressionShareWeek>> {
  const result = new Map<string, ImpressionShareWeek>();
  if (weekStarts.length === 0) return result;

  const sorted = [...weekStarts].sort();
  const rangeStart = sorted[0]!;
  const rangeEnd = weekEnd(sorted[sorted.length - 1]!);

  // Map every date in range to its week start, so daily rows can be bucketed.
  const dateToWeek = new Map<string, string>();
  for (const week of sorted) {
    const start = new Date(`${week}T12:00:00Z`);
    for (let d = 0; d < 7; d++) {
      const day = new Date(start.getTime() + d * 86_400_000);
      dateToWeek.set(day.toISOString().slice(0, 10), week);
    }
  }

  const accumulators = new Map<string, WeightedAcc>();
  for (const week of sorted) accumulators.set(week, emptyAcc());

  // --- Google Ads ---
  // Account lookup and token refresh are wrapped too: an auth hiccup here must not
  // reject the whole function and take out the independently-available Microsoft data.
  try {
    const dimensionalService = new GoogleAdsDimensionalService();
    let accounts = await dimensionalService.getGoogleAdsAccountsV2(websiteId, clientId);
    if (websiteId !== 'ALL') {
      accounts = accounts.filter((account: any) => String(account.websiteId) === String(websiteId));
    }

    const auth = GoogleAdsAuth.getInstance();
    await auth.refreshClient();

    for (const account of accounts) {
      try {
        const customer = auth.getClient().Customer({
          customer_id: String(account.googleAccountId),
          login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
          refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
        });

        // Resolve label resource names to label names, per the SharedGoogleAdsService pattern.
        const labelRows = await customer
          .query('SELECT label.id, label.name FROM label')
          .catch(() => [] as any[]);
        const labelMap = new Map<string, string>();
        for (const row of labelRows) {
          if (row?.label) labelMap.set(String(row.label.id), row.label.name);
        }

        const query = `
          SELECT campaign.id, campaign.labels, segments.date,
                 metrics.cost_micros,
                 metrics.search_impression_share,
                 metrics.search_rank_lost_impression_share,
                 metrics.search_budget_lost_impression_share
          FROM campaign
          WHERE segments.date BETWEEN '${rangeStart}' AND '${rangeEnd}'
            AND campaign.advertising_channel_type = 'SEARCH'
        `;

        const rows = await customer.query(query).catch((error: any) => {
          log.error('WeeklyRecap', `Impression share query failed for account ${account.googleAccountId}: ${error?.message}`);
          return [] as any[];
        });

        for (const row of rows) {
          const date = row?.segments?.date;
          const week = date ? dateToWeek.get(String(date)) : undefined;
          if (!week) continue;

          const labels: string[] = (row?.campaign?.labels ?? []).map((resource: string) => {
            const id = resource.split('/').pop() ?? '';
            return labelMap.get(id) ?? resource;
          });
          if (!labels.some((label) => label.startsWith('reporting_'))) continue;

          const cost = Number(row?.metrics?.cost_micros ?? 0) / 1_000_000;
          if (cost <= 0) continue; // zero spend carries no auction-participation weight

          const acc = accumulators.get(week)!;
          const imprShare = metricOrNull(row?.metrics?.search_impression_share);
          const lostRank = metricOrNull(row?.metrics?.search_rank_lost_impression_share);
          const lostBudget = metricOrNull(row?.metrics?.search_budget_lost_impression_share);

          if (imprShare !== null) { acc.imprShareWeighted += imprShare * cost; acc.imprShareCost += cost; }
          if (lostRank !== null) { acc.lostRankWeighted += lostRank * cost; acc.lostRankCost += cost; }
          if (lostBudget !== null) { acc.lostBudgetWeighted += lostBudget * cost; acc.lostBudgetCost += cost; }
        }
      } catch (error) {
        log.error('WeeklyRecap', `Impression share fetch failed for account ${account?.googleAccountId}:`, error);
      }
    }
  } catch (error) {
    // Account lookup or token refresh failed; Microsoft data is still worth returning.
    log.error('WeeklyRecap', 'Google impression share unavailable:', error);
  }

  // --- Microsoft Ads, via the method added in Task 8A ---
  try {
    const msRows = await SharedMicrosoftAdsService.getInstance().fetchCampaignImpressionShare(
      websiteId === 'ALL' ? undefined : websiteId,
      clientId,
      rangeStart,
      rangeEnd
    );

    for (const row of msRows) {
      const week = dateToWeek.get(row.date);
      if (!week) continue;
      if (!row.labels.some((label) => label.startsWith('reporting_'))) continue;
      if (row.cost <= 0) continue;

      const acc = accumulators.get(week)!;
      // Already normalized to 0..1 by fetchCampaignImpressionShare.
      if (row.searchImprShare !== null) {
        acc.imprShareWeighted += row.searchImprShare * row.cost;
        acc.imprShareCost += row.cost;
      }
      if (row.searchLostIsRank !== null) {
        acc.lostRankWeighted += row.searchLostIsRank * row.cost;
        acc.lostRankCost += row.cost;
      }
      if (row.searchLostIsBudget !== null) {
        acc.lostBudgetWeighted += row.searchLostIsBudget * row.cost;
        acc.lostBudgetCost += row.cost;
      }
    }
  } catch (error) {
    // Google data alone is still worth returning; log and carry on.
    log.error('WeeklyRecap', 'Microsoft impression share unavailable:', error);
  }

  for (const [week, acc] of accumulators) result.set(week, finalize(acc));
  return result;
}
