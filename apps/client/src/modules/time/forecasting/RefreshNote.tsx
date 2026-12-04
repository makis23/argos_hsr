// apps/client/src/modules/time/forecasting/RefreshNote.tsx
import type { ForecastRefreshSummary } from '@argos/types';
import { describeRefresh, formatMonth } from './forecastingFormat';

/** What the automatic expected-hours recalculation did after a save (D16), with any failed months. */
export default function RefreshNote({ refresh }: { refresh: ForecastRefreshSummary }) {
  return (
    <div className="mb-3 space-y-1 text-sm">
      <p className="text-text-subtitle">{describeRefresh(refresh)}</p>
      {refresh.failed.map((f) => (
        <p key={f.month} className="text-text-error">{`${formatMonth(f.month)} was not recalculated: ${f.error}`}</p>
      ))}
    </div>
  );
}
