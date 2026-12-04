// apps/client/src/modules/dev-tools/feed-data-tool/components/wait-for-run.ts

/** One poll of an export run; null when the lookup itself failed. */
type PolledRun = { status: string; error?: string | null; error_category?: string | null } | null;

type WaitOutcome =
  | { outcome: 'done'; run: NonNullable<PolledRun> }
  | { outcome: 'cancelled' }
  | { outcome: 'timeout' }
  | { outcome: 'lost' };

/** Consecutive failed lookups tolerated before giving up (a deploy, a blip). */
const MAX_LOOKUP_FAILURES = 3;

/**
 * Poll a run until it ends. A retryable failure is not an end: the worker
 * redelivers it, so keep waiting. Bounded by `maxMs` so a crashed run can't
 * hold the caller forever.
 */
export async function waitForRunEnd(
  fetchRun: () => Promise<PolledRun>,
  opts: {
    intervalMs: number;
    maxMs: number;
    isCancelled: () => boolean;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
  }
): Promise<WaitOutcome> {
  const sleep = opts.sleep ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const now = opts.now ?? Date.now;
  const deadline = now() + opts.maxMs;
  let lookupFailures = 0;

  while (true) {
    await sleep(opts.intervalMs);
    if (opts.isCancelled()) return { outcome: 'cancelled' };
    if (now() > deadline) return { outcome: 'timeout' };

    const run = await fetchRun();
    if (!run) {
      if (++lookupFailures >= MAX_LOOKUP_FAILURES) return { outcome: 'lost' };
      continue;
    }
    lookupFailures = 0;
    const retrying = run.status === 'failed' && run.error_category === 'retryable';
    if (run.status !== 'queued' && run.status !== 'running' && !retrying) {
      return { outcome: 'done', run };
    }
  }
}
