// apps/server/src/cloud-run-jobs/ga4-website-daily-sync.ts
//
// Pull GA4 daily channel + sitewide metrics into ga4_website_daily.
// Env: DAYS (default 14 for nightly; use 400 for backfill), WEBSITE_ID (optional).

type Ga4DailyPullModule =
  typeof import('../modules/dev-tools/revenue-synthesis/ga4DailyPull');

export async function run(): Promise<string> {
  // Lazy load so secrets are injected before the module reads env at import time.
  // CJS require (not `await import`) keeps NodeNext resolution happy without a .js suffix.
  const { createRequire } = await import('module');
  const requireForJob = createRequire(__filename);
  const { defaultPullWindow, pullGa4WebsiteDaily } = requireForJob(
    '../modules/dev-tools/revenue-synthesis/ga4DailyPull'
  ) as Ga4DailyPullModule;

  const days = Number(process.env.DAYS || 14);
  const websiteId =
    process.env.WEBSITE_ID != null && process.env.WEBSITE_ID !== ''
      ? Number(process.env.WEBSITE_ID)
      : undefined;
  const { from, to } = defaultPullWindow(Number.isFinite(days) && days > 0 ? days : 14);

  console.log(
    `[ga4-website-daily-sync] Pulling ${from} → ${to}` +
      (websiteId != null ? ` website_id=${websiteId}` : ' (all Active GA4 sites)'),
  );

  const result = await pullGa4WebsiteDaily({
    from,
    to,
    websiteId: Number.isFinite(websiteId as number) ? websiteId : undefined,
  });

  const msg =
    `ga4_website_daily: ${result.sitesOk}/${result.sitesAttempted} sites ok, ` +
    `${result.sitesFailed} failed, ${result.rowsUpserted} rows upserted`;

  if (result.errors.length) {
    console.error('[ga4-website-daily-sync] errors:', result.errors.slice(0, 20));
  }
  if (result.sitesOk === 0 && result.sitesAttempted > 0) {
    throw new Error(msg + ` — ${result.errors[0] || 'all sites failed'}`);
  }
  console.log(`[ga4-website-daily-sync] ${msg}`);
  return msg;
}
