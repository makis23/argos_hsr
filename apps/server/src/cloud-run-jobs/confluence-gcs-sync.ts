// apps/server/src/cloud-run-jobs/confluence-gcs-sync.ts
//
// Confluence → GCS export job.
// 1. Fetches fresh pages/users from Confluence API and updates the DB.
// 2. Generates a CSV of all active pages and uploads to GCS cache.
// Exports a run() function for the dispatcher.

export async function run(): Promise<string> {
  const { confluenceApiService } = require(
    '../modules/dev-tools/test-api-calls/confluence-api/service'
  );
  const { confluenceGcsService } = require(
    '../modules/dev-tools/test-api-calls/confluence-api/confluenceGcsService'
  );

  console.log('[confluence-gcs-sync] === STEP 1: Refreshing Database from Atlassian ===');
  const refreshResult = await confluenceApiService.refreshPagesAndUsers();

  if (!refreshResult.success) {
    throw new Error(refreshResult.error?.message || 'Database sync failed');
  }
  console.log(`[confluence-gcs-sync] Database updated: ${refreshResult.data.pages_synced} pages, ${refreshResult.data.users_synced} users.`);


  console.log('[confluence-gcs-sync] === STEP 2: Exporting to Google Cloud Storage ===');
  const uploadResult = await confluenceGcsService.uploadToGcs();

  if (!uploadResult.success) {
    throw new Error(uploadResult.error?.message || 'Upload to GCS failed');
  }

  const msg = 
    `Synced ${refreshResult.data.pages_synced} fresh pages to DB, and ` +
    `exported ${uploadResult.data.recordCount} pages to GCS ` +
    `(${uploadResult.data.filename}, ${uploadResult.data.duration})`;

  console.log(`[confluence-gcs-sync] ${msg}`);
  return msg;
}