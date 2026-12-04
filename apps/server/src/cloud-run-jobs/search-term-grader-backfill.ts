// apps/server/src/cloud-run-jobs/search-term-grader-backfill.ts

/**
 * Full 3-year backfill. Run once per Google Ads account.
 * Almost always paired with TARGETED_SITE_IDS to scope the run.
 *
 *   $env:JOB_NAME="search-term-grader-backfill"
 *   $env:TARGETED_SITE_IDS="4608"
 *   pnpm job:local
 */

export async function run(): Promise<string> {
  // Lazy-load: the runner file transitively imports env.ts, which validates
  // process.env with Zod. Deferring until after run-local.ts has injected
  // secrets keeps that check happy.
  const { createRequire } = await import('module');
  const requireForJob = createRequire(__filename);
  const { runSearchTermGraderCron } = requireForJob(
    '../modules/dev-tools/search-term-grader/cron-runner'
  );

  console.log('[search-term-grader-backfill] Starting...');

  const result = await runSearchTermGraderCron({
    jobType: 'backfill',
    windowDays: 1095, // ~3 years
    taskConcurrency: 1,
    delayBetweenBatchesMs: 2000,
  });

  const targeted = result.targetedSiteIds
    ? ` [TARGETED: ${result.targetedSiteIds.join(', ')}]`
    : '';

  const msg =
    `Backfill${targeted}: ${result.processedAccounts} succeeded, ` +
    `${result.failedAccounts} failed, ${result.skippedAccounts} skipped ` +
    `(${result.totalAccounts} accounts, ${result.totalRowsIngested.toLocaleString()} rows, ` +
    `${Math.round(result.executionTimeMs / 1000)}s)`;

  console.log(`[search-term-grader-backfill] ${msg}`);
  return msg;
}