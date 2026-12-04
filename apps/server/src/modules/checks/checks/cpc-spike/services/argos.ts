// apps/server/src/modules/checks/checks/cpc-spike/services/argos.ts
//
// The two Argos reads behind cost of sale: reporting_targets for the account's websites and the
// account's conversion_lag_automation multipliers. A failure here makes the run partial, not
// failed (spec, Run Recording), so the caller catches it.

import { RowDataPacket } from 'mysql2';
import type { CpcSpikeLagFactor, CpcSpikeTierTarget } from '@argos/types';
import { argosPool } from '../../../../../config/database';
import { parseTarget } from './detect';

interface TargetRow extends RowDataPacket {
  site_id: number;
  tier_name: string | null;
  target: string | null;
}

interface LagRow extends RowDataPacket {
  lag_days: number;
  search_lag: number | null;
  shopping_lag: number | null;
}

/**
 * Usable tier targets for these websites, in the order given (the pinned website first), so a
 * tier name present on two websites of a shared account matches the pinned website's target.
 */
export async function tierTargets(websiteIds: number[]): Promise<CpcSpikeTierTarget[]> {
  if (websiteIds.length === 0) return [];
  const [rows] = await argosPool.query<TargetRow[]>(
    `SELECT site_id, tier_name, target FROM reporting_targets
      WHERE site_id IN (?) AND tier_name IS NOT NULL AND tier_name <> ''`,
    [websiteIds],
  );
  const tiers: CpcSpikeTierTarget[] = [];
  for (const websiteId of websiteIds) {
    for (const row of rows) {
      const target = parseTarget(row.target);
      if (Number(row.site_id) === websiteId && target !== null) tiers.push({ websiteId, tierName: String(row.tier_name), target });
    }
  }
  return tiers;
}

/** days-ago → factors. Empty when the account has no rows (scored on unadjusted revenue). */
export async function lagFactors(customerId: string): Promise<Map<number, CpcSpikeLagFactor>> {
  const [rows] = await argosPool.query<LagRow[]>(
    'SELECT lag_days, search_lag, shopping_lag FROM conversion_lag_automation WHERE account_id = ?',
    [customerId],
  );
  const lag = new Map<number, CpcSpikeLagFactor>();
  for (const row of rows) {
    lag.set(Number(row.lag_days), { search: Number(row.search_lag ?? 0), shopping: Number(row.shopping_lag ?? 0) });
  }
  return lag;
}
