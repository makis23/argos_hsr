// apps/server/src/cloud-run-jobs/change-history-sync.ts
//
// Google Ads Change History smart sync job.
// Fetches only new change history records since the last sync.
// Exports a run() function for the dispatcher.

export async function run(): Promise<string> {
  const { googleAdsChangeHistoryService } = require(
    '../modules/dev-tools/test-api-calls/google-ads-change-history/service'
  );

  console.log('[change-history-sync] Starting smart sync...');

  const result = await googleAdsChangeHistoryService.smartSync('scheduled');

  if (result.recordsInserted === 0 && result.recordsSkipped === 0) {
    const msg = `Database already up to date (${result.dateRange.start} → ${result.dateRange.end})`;
    console.log(`[change-history-sync] ${msg}`);
    return msg;
  }

  const msg =
    `Synced ${result.recordsInserted} new records, ` +
    `${result.recordsSkipped} skipped, ` +
    `${result.accountsChecked} accounts checked ` +
    `(${result.dateRange.start} → ${result.dateRange.end}, ${result.durationSeconds}s)` +
    (result.accountsWithErrors > 0 ? ` — ${result.accountsWithErrors} accounts with errors` : '');

  console.log(`[change-history-sync] ${msg}`);
  return msg;
}