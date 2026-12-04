// apps/server/src/cloud-run-jobs/search-term-grader-daily-sync.ts

/**
 * Rolling last-35-day refresh. Runs on schedule. Replaces the last 35 date
 * partitions per Google Ads account so late-arriving conversion
 * restatements from Google Ads are captured.
 */

export async function run(): Promise<string> {
 const { createRequire } = await import('module');
  const requireForJob = createRequire(__filename);
  const { runSearchTermGraderCron } = requireForJob(
    '../modules/dev-tools/search-term-grader/cron-runner'
  );

  console.log('[search-term-grader-daily-sync] Starting...');

  const result = await runSearchTermGraderCron({
    jobType: 'daily',
    windowDays: 35,
    taskConcurrency: 3,
    delayBetweenBatchesMs: 2000,
    freshnessSkipDays: 1, // skip accounts already fresh through yesterday
  });

  const targeted = result.targetedSiteIds
    ? ` [TARGETED: ${result.targetedSiteIds.join(', ')}]`
    : '';

  const msg =
    `Daily sync${targeted}: ${result.processedAccounts} succeeded, ` +
    `${result.failedAccounts} failed, ${result.skippedAccounts} skipped ` +
    `(${result.totalAccounts} accounts, ${result.totalRowsIngested.toLocaleString()} rows, ` +
    `${Math.round(result.executionTimeMs / 1000)}s)`;

  console.log(`[search-term-grader-daily-sync] ${msg}`);
  return msg;
}