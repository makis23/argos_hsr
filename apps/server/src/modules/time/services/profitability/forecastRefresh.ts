// apps/server/src/modules/time/services/profitability/forecastRefresh.ts
import type { RowDataPacket } from 'mysql2/promise';
import type { ForecastRefreshSummary } from '@argos/types';
import { argosPool } from '../../../../config/database';
import { log } from '../../../../utils/log';
import { snapshotMonth } from './forecastSnapshot';
import { planForecastRefresh, todayPacific } from './forecastRefreshPlan';

/**
 * Recalculate the planned months after a forecast input changed. Called AFTER the change is
 * committed, one month (one transaction) at a time: a failure is reported per month and never
 * undoes the save that triggered it. Overrides are kept, as on every re-run.
 */
export async function refreshForecastMonths(actorUserId: number, onlyMonths?: string[]): Promise<ForecastRefreshSummary> {
  const summary: ForecastRefreshSummary = { months: [], failed: [] };
  for (const { month, mode } of planForecastRefresh(todayPacific(), onlyMonths ? new Set(onlyMonths) : undefined)) {
    try {
      const [existing] = await argosPool.query<RowDataPacket[]>(
        'SELECT 1 FROM website_role_forecast WHERE forecast_month = ? LIMIT 1',
        [month],
      );
      const hasSnapshot = existing.length > 0;
      if (mode === 'snapshot-if-missing' && hasSnapshot) {
        summary.months.push({ month, action: 'kept', rowsWritten: 0 });
        continue;
      }
      const result = await snapshotMonth(month, actorUserId, hasSnapshot);
      summary.months.push({ month, action: hasSnapshot ? 'rerun' : 'snapshotted', rowsWritten: result.rowsWritten });
    } catch (error) {
      log.error('forecasting', `Automatic recalculation failed for ${month}`, undefined, error);
      summary.failed.push({ month, error: error instanceof Error ? error.message : 'Recalculation failed' });
    }
  }
  return summary;
}
