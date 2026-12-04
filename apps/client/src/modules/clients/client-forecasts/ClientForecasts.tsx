// apps/client/src/modules/clients/client-forecasts/ClientForecasts.tsx
import { useCallback, useEffect, useState } from 'react';
import type { ForecastListResponse, ForecastFilters } from '@argos/types';
import { TrendingUp, AlertCircle, ShieldAlert } from 'lucide-react';
import env from '../../../config/env';
import ForecastUpload from './components/ForecastUpload';
import ForecastFilterBar from './components/ForecastFilterBar';
import ForecastTable from './components/ForecastTable';

/** Thrown by `fetchForecasts` on a 403 so the component can tell "you're not
 *  an admin" apart from an actual failure and render a different state. */
class ForbiddenError extends Error {}

const currentYear = new Date().getFullYear();

const DEFAULT_FILTERS: ForecastFilters = {
  clientRecordId: null,
  startDate: `${currentYear}-01-01`,
  endDate: `${currentYear}-12-31`,
  service: null,
  status: 'Active',
  showSuperseded: false,
};

async function fetchForecasts(filters: ForecastFilters): Promise<ForecastListResponse> {
  const params = new URLSearchParams();
  params.set('from', filters.startDate);
  params.set('to', filters.endDate);
  if (filters.clientRecordId !== null) params.set('clientRecordId', String(filters.clientRecordId));
  if (filters.service !== null) params.set('service', filters.service);
  if (filters.status !== 'Any') params.set('status', filters.status);
  if (filters.showSuperseded) params.set('includeSuperseded', '1');

  const res = await fetch(`${env.API_URL}/api/clients/forecasts?${params.toString()}`, {
    credentials: 'include',
  });
  if (res.status === 403) throw new ForbiddenError('Forbidden');
  if (!res.ok) throw new Error('Failed to fetch client forecasts');
  const result = await res.json();
  if (!result.success) throw new Error(result.error || 'Failed to fetch client forecasts');
  return result.data;
}

export default function ClientForecasts() {
  const [filters, setFilters] = useState<ForecastFilters>(DEFAULT_FILTERS);
  const [data, setData] = useState<ForecastListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  // Bumped after a successful load so the effect below re-runs even when
  // none of the filter values themselves changed.
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setForbidden(false);
    fetchForecasts(filters)
      .then((response) => { if (!cancelled) setData(response); })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ForbiddenError) setForbidden(true);
        else setError(err instanceof Error ? err.message : 'Something went wrong');
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [filters, reloadToken]);

  const handleLoaded = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  return (
    <div className="p-4 space-y-8">
      <header className="flex items-center gap-3">
        <TrendingUp className="h-6 w-6 text-[#346ED9] dark:text-[#4A88FB]" />
        <div>
          <h1 className="text-xl font-semibold text-gray-900 dark:text-gray-50">
            Client Forecasts
          </h1>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Client invoice forecasts loaded from the owner&apos;s spreadsheet.
          </p>
        </div>
      </header>

      {forbidden ? (
        <div className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4
                        dark:border-amber-800 dark:bg-amber-950">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
          <div>
            <p className="font-medium text-amber-800 dark:text-amber-200">Admin access required</p>
            <p className="text-sm text-amber-700 dark:text-amber-300">
              You need Clients admin access to view client forecasts.
            </p>
          </div>
        </div>
      ) : (
        <>
          <section>
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide
                           text-gray-500 dark:text-gray-400">
              Load Forecasts
            </h2>
            <ForecastUpload onLoaded={handleLoaded} />
          </section>

          <section className="space-y-4">
            <h2 className="text-sm font-semibold uppercase tracking-wide
                           text-gray-500 dark:text-gray-400">
              Forecasts
            </h2>

            <ForecastFilterBar
              filters={filters}
              onChange={setFilters}
              services={data?.options.services ?? []}
            />

            {loading && (
              <div className="flex items-center justify-center h-32 text-sm text-gray-400 dark:text-gray-500">
                Loading forecasts…
              </div>
            )}

            {!loading && error && (
              <div className="flex items-start gap-3 rounded-lg border border-red-300 bg-red-50 p-4
                              dark:border-red-800 dark:bg-red-950">
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
                <div>
                  <p className="font-medium text-red-800 dark:text-red-200">Could not load forecasts</p>
                  <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
                </div>
              </div>
            )}

            {!loading && !error && data && (
              <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
                <ForecastTable
                  rows={data.rows}
                  totalAmount={data.totalAmount}
                  showSuperseded={filters.showSuperseded}
                />
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
