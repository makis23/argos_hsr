// apps/server/src/cloud-run-jobs/conversion-lag-sync.ts
//
// Conversion Lag processing job.
// Fetches Google Ads conversion lag data for all websites and saves to database.
// Exports a run() function for the dispatcher.

export async function run(): Promise<string> {
  const { DevToolsGoogleAdsService } = require(
    '../modules/dev-tools/conversion-lag/ConversionLagGoogleAdsService'
  );

  console.log('[conversion-lag-sync] Starting conversion lag processing...');

  const service = DevToolsGoogleAdsService.getInstance();
  const today = new Date().toISOString().split('T')[0]!;
  const result = await service.processAllWebsites(today);

  if (!result.success) {
    throw new Error(result.message || 'Conversion lag processing failed');
  }

  const msg =
    `Processed ${result.totalProcessed} websites: ` +
    `${result.successCount} succeeded, ${result.failureCount} failed`;

  console.log(`[conversion-lag-sync] ${msg}`);
  return msg;
}