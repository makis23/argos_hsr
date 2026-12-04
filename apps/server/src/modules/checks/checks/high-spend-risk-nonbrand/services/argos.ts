// apps/server/src/modules/checks/checks/high-spend-risk-nonbrand/services/argos.ts
//
// The two Argos reads: reporting_targets for the account's websites, and the account's
// conversion_lag_automation multipliers. A failure in either makes the run partial, not failed
// (spec, Run Recording), so the caller catches them.

import { RowDataPacket } from 'mysql2';
import type {
  HighSpendRiskLagFactors,
  HighSpendRiskTargets,
  HighSpendRiskTierTarget,
} from '@argos/types';
import { argosPool } from '../../../../../config/database';
import { parseTarget } from '../detect';

interface TargetRow extends RowDataPacket {
  site_id: number;
  tier_name: string | null;
  target: string | null;
}

interface LagRow extends RowDataPacket {
  lag_days: number;
  search_lag: number | null;
}

export async function tierTargets(websiteIds: readonly number[]): Promise<HighSpendRiskTargets> {
  if (websiteIds.length === 0) return { usable: [], raw: new Map(), anyRows: false };

  const [rows] = await argosPool.query<TargetRow[]>(
    `SELECT site_id, tier_name, target FROM reporting_targets
      WHERE site_id IN (?) AND tier_name IS NOT NULL AND tier_name <> ''`,
    [websiteIds],
  );

  const usable: HighSpendRiskTierTarget[] = [];
  const raw = new Map<string, number>();
  for (const websiteId of websiteIds) {
    for (const row of rows) {
      if (Number(row.site_id) !== websiteId) continue;
      const tierName = String(row.tier_name);
      const numeric = Number(String(row.target ?? '').trim());
      if (Number.isFinite(numeric) && !raw.has(tierName)) raw.set(tierName, numeric);
      const target = parseTarget(row.target);
      if (target !== null) usable.push({ websiteId, tierName, target });
    }
  }
  return { usable, raw, anyRows: rows.length > 0 };
}

/** days-ago → search multiplier. Empty when the account has no rows (unadjusted revenue). */
export async function lagFactors(customerId: string): Promise<HighSpendRiskLagFactors> {
  const [rows] = await argosPool.query<LagRow[]>(
    'SELECT lag_days, search_lag FROM conversion_lag_automation WHERE account_id = ?',
    [customerId],
  );
  const lag: HighSpendRiskLagFactors = new Map();
  for (const row of rows) lag.set(Number(row.lag_days), Number(row.search_lag ?? 0));
  return lag;
}
