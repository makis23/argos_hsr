// apps/server/src/modules/clients/portfolio-performance-over-time/services/limiter.ts

/**
 * Minimal concurrency limiter — an inline stand-in for `p-limit`, which is not a
 * server dependency and which this repo deliberately avoids adding.
 *
 * Rejections propagate to the caller of the wrapped task; the slot is released
 * either way, so one failing account cannot stall the pool.
 */
export function createLimiter(concurrency: number) {
  let active = 0;
  const queue: Array<() => void> = [];

  const release = () => {
    active--;
    const next = queue.shift();
    if (next) next();
  };

  return function limit<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const run = () => {
        active++;
        task().then(resolve, reject).finally(release);
      };

      if (active < concurrency) {
        run();
      } else {
        queue.push(run);
      }
    });
  };
}
