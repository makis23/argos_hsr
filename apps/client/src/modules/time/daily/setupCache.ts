// apps/client/src/modules/time/daily/setupCache.ts
import type { TimeSetupPayload } from '@argos/types';
import { getJson } from '../apiClient';

let cached: TimeSetupPayload | null = null;
let inFlight: Promise<TimeSetupPayload> | null = null;

/**
 * `GET /setup` for the daily log, fetched once per page load.
 *
 * The payload is 19 categories, 103 client rows and two capability flags — the
 * contents of both dropdowns. None of it changes while a member is logging time,
 * and re-fetching it on every visit to the screen costs two database round trips
 * for data already in memory. Latency here is round-trip COUNT rather than query
 * cost: measured through the Cloud SQL proxy, `SELECT 1` takes the same ~200ms as
 * the heaviest read in the module, so removing a request removes real time.
 *
 * Scoped to THIS folder on purpose. `setup/TimeSetup.tsx` and
 * `profiles/TimeProfiles.tsx` keep fetching fresh, because those screens EDIT the
 * things `/setup` returns — caching there would hide an admin's own change from
 * them, which is worse than a stale dropdown label.
 *
 * The cache has no invalidation and deliberately no expiry: it lives until a full
 * page reload. The consequence is bounded and worth stating — if an admin renames
 * a category or configures a client in another tab, a member already on the daily
 * log sees the old label until they reload. Nothing functional depends on it,
 * because the ids are what get submitted and the server validates every one.
 *
 * `inFlight` is not an optimisation but a correctness detail: React may mount this
 * screen twice in quick succession (StrictMode does exactly that in development),
 * and without it both mounts would issue the request.
 */
export function loadSetup(): Promise<TimeSetupPayload> {
  if (cached !== null) return Promise.resolve(cached);
  if (inFlight !== null) return inFlight;

  inFlight = getJson<TimeSetupPayload>('/setup')
    .then((payload) => {
      cached = payload;
      return payload;
    })
    .finally(() => {
      // Cleared on failure as well as success, so a network blip does not leave a
      // rejected promise cached and every later mount failing with it.
      inFlight = null;
    });

  return inFlight;
}
