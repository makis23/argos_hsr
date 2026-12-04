// apps/server/src/cloud-run-jobs/reports-cache-sync.ts
//
// Reports Cache smart sync job.
// Incrementally syncs all 3 report cache tables (main, store, region).
// Queries MAX(date) from each table and only fetches the delta window.
// Falls back to full 2-year backfill if no data exists.
// Exports a run() function for the dispatcher.

const WEBSITE_ID = '4608';
const CLIENT_ID = '1436';
const OVERLAP_DAYS = 7;
const BACKFILL_YEARS = 2;

function formatDate(date: Date): string {
  return date.toISOString().split('T')[0]!;
}

function subtractDays(dateStr: string, days: number): string {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - days);
  return formatDate(d);
}

function getYesterday(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 1);
  return formatDate(d);
}

function getBackfillStart(): string {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - BACKFILL_YEARS);
  return formatDate(d);
}

// ── Smart sync window resolution ─────────────────────────────────────────────

interface SyncWindow {
  startDate: string;
  endDate: string;
  isBackfill: boolean;
}

async function resolveSyncWindow(
  argosPool: any,
  table: string,
  websiteId: string
): Promise<SyncWindow> {
  const endDate = getYesterday();

  const [rows] = await argosPool.query(
    `SELECT MAX(date) as newestDate FROM ${table} WHERE website_id = ?`,
    [websiteId]
  );

  const newestDate = rows[0]?.newestDate;

  if (newestDate) {
    const newestStr = formatDate(new Date(newestDate));
    const startDate = subtractDays(newestStr, OVERLAP_DAYS);
    return { startDate, endDate, isBackfill: false };
  }

  return { startDate: getBackfillStart(), endDate, isBackfill: true };
}

// ── Store discovery from GA4 ─────────────────────────────────────────────────

async function discoverStores(
  ga4ApiService: any,
  websiteId: string
): Promise<string[]> {
  console.log('[reports-cache-sync] Discovering stores from GA4...');

  try {
    const endDate = getYesterday();
    const startDate = subtractDays(endDate, 30);

    const result = await ga4ApiService.runReport({
      websiteId,
      clientId: '',
      dateRanges: [{ startDate, endDate }],
      dimensions: [{ name: 'pagePath' }],
      dimensionFilter: {
        filter: {
          fieldName: 'pagePath',
          stringFilter: {
            matchType: 'CONTAINS',
            value: '/locations/'
          }
        }
      },
      metrics: [{ name: 'totalUsers' }],
      limit: 10000
    });

    if (!result.success || !result.data?.rows) {
      console.warn('[reports-cache-sync] GA4 store discovery returned no rows, using fallback list');
      return getFallbackStores();
    }

    const storeNames = new Set<string>();

    for (const row of result.data.rows) {
      const path: string = row.dimensionValues?.[0]?.value || '';
      // Extract store slug from paths like /locations/store-name/ or /locations/store-name/something
      const match = path.match(/\/locations\/([a-z0-9-]+)/);
      if (match && match[1]) {
        const slug = match[1];
        // Skip generic pages like /locations/ itself or /locations/all
        if (slug !== 'locations' && slug !== 'all' && slug !== 'index') {
          const name = slugToStoreName(slug);
          if (name) storeNames.add(name);
        }
      }
    }

    if (storeNames.size === 0) {
      console.warn('[reports-cache-sync] No stores extracted from GA4 paths, using fallback list');
      return getFallbackStores();
    }

    const stores = Array.from(storeNames).sort();
    console.log(`[reports-cache-sync] Discovered ${stores.length} stores from GA4`);
    return stores;
  } catch (error) {
    console.error('[reports-cache-sync] Store discovery failed, using fallback list:', error);
    return getFallbackStores();
  }
}

function slugToStoreName(slug: string): string | null {
  // Known multi-word mappings where simple title-casing would be wrong
  const knownMappings: Record<string, string> = {
    'calgary-north': 'Calgary North',
    'calgary-south': 'Calgary South',
    'calgary-south-east': 'Calgary South East',
    'calgary-west': 'Calgary West',
    'campbell-river': 'Campbell River',
    'dawson-creek': 'Dawson Creek',
    'edmonton-north': 'Edmonton North',
    'edmonton-north-east': 'Edmonton North East',
    'edmonton-south': 'Edmonton South',
    'edmonton-west': 'Edmonton West',
    'fort-st-john': 'Fort St. John',
    'grande-prairie': 'Grande Prairie',
    'medicine-hat': 'Medicine Hat',
    'port-alberni': 'Port Alberni',
    'prince-albert': 'Prince Albert',
    'prince-george': 'Prince George',
    'qualicum-beach': 'Qualicum Beach',
    'red-deer': 'Red Deer',
    'salt-spring': 'Salt Spring',
    'sherwood-park': 'Sherwood Park',
    'spokane-north': 'Spokane North',
    'thunder-bay': 'Thunder Bay',
    'victoria-saanichton': 'Victoria Saanichton',
    'victoria-western-communities': 'Victoria Western Communities',
    'winnipeg-century-street': 'Winnipeg Century Street',
    'winnipeg-main-street': 'Winnipeg Main Street',
    'winnipeg-pembina-hwy': 'Winnipeg Pembina Hwy',
  };

  if (knownMappings[slug]) return knownMappings[slug];

  // Generic title-case for single-word stores (airdrie → Airdrie, etc.)
  if (!slug.includes('-') || slug.length <= 1) {
    return slug.charAt(0).toUpperCase() + slug.slice(1);
  }

  // For unknown multi-word slugs, title-case each word
  return slug
    .split('-')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function getFallbackStores(): string[] {
  return [
    'Airdrie', 'Bellingham', 'Brandon', 'Burnaby', 'Calgary North', 'Calgary South',
    'Calgary South East', 'Calgary West', 'Campbell River', 'Camrose', 'Chilliwack',
    'Coquitlam', 'Courtenay', 'Cranbrook', 'Dawson Creek', 'Duncan', 'Edmonton North',
    'Edmonton North East', 'Edmonton South', 'Edmonton West', 'Fort St. John',
    'Grande Prairie', 'Kamloops', 'Kennewick', 'Langley', 'Lethbridge', 'Medicine Hat',
    'Nanaimo', 'Parksville', 'Port Alberni', 'Prince Albert', 'Prince George',
    'Qualicum Beach', 'Red Deer', 'Regina', 'Salt Spring', 'Saskatoon', 'Sherwood Park',
    'Spokane', 'Spokane North', 'Thunder Bay', 'Ucluelet', 'Vancouver', 'Vernon',
    'Victoria Saanichton', 'Victoria Western Communities', 'Westlock', 'Whistler',
    'Winnipeg Century Street', 'Winnipeg Main Street', 'Winnipeg Pembina Hwy', 'Yorkton'
  ];
}

// ── Fetch daily GSC data via postSearchAnalytics ─────────────────────────────

async function fetchGscDaily(
  gscApiService: any,
  startDate: string,
  endDate: string
): Promise<Record<string, { impressions: number; clicks: number; position: number }>> {
  const daily: Record<string, { impressions: number; clicks: number; position: number }> = {};

  try {
    const result = await gscApiService.postSearchAnalytics({
      clientId: CLIENT_ID,
      websiteId: WEBSITE_ID,
      startDate,
      endDate,
      dimensions: ['date'],
      rowLimit: 25000
    });

    if (result.success && result.data?.rows) {
      for (const row of result.data.rows) {
        const dateKey = row.keys?.[0]; // date dimension value e.g. "2025-01-15"
        if (dateKey) {
          daily[dateKey] = {
            impressions: row.impressions || 0,
            clicks: row.clicks || 0,
            position: row.position || 0 // this is the avg position for that day
          };
        }
      }
    }
  } catch (err) {
    console.error('[reports-cache-sync] GSC daily fetch failed:', err);
  }

  return daily;
}

// ── Fetch GA4 full daily metrics (totalUsers, newUsers, sessions, engagedSessions, userEngagementDuration) ──

async function fetchGa4FullDaily(
  ga4ApiService: any,
  startDate: string,
  endDate: string
): Promise<Record<string, {
  totalUsers: number;
  newUsers: number;
  sessions: number;
  engagedSessions: number;
  userEngagementDuration: number;
}>> {
  const daily: Record<string, any> = {};

  try {
    const result = await ga4ApiService.runReport({
      websiteId: WEBSITE_ID,
      clientId: '',
      dateRanges: [{ startDate, endDate }],
      dimensions: [{ name: 'date' }],
      metrics: [
        { name: 'totalUsers' },
        { name: 'newUsers' },
        { name: 'sessions' },
        { name: 'engagedSessions' },
        { name: 'userEngagementDuration' }
      ],
      limit: 10000
    });

    if (result.success && result.data?.rows) {
      for (const row of result.data.rows) {
        const dateRaw = row.dimensionValues?.[0]?.value || '';
        const fd = dateRaw.length === 8
          ? `${dateRaw.slice(0, 4)}-${dateRaw.slice(4, 6)}-${dateRaw.slice(6, 8)}`
          : dateRaw;

        daily[fd] = {
          totalUsers: parseInt(row.metricValues?.[0]?.value || '0'),
          newUsers: parseInt(row.metricValues?.[1]?.value || '0'),
          sessions: parseInt(row.metricValues?.[2]?.value || '0'),
          engagedSessions: parseInt(row.metricValues?.[3]?.value || '0'),
          userEngagementDuration: parseFloat(row.metricValues?.[4]?.value || '0')
        };
      }
    }
  } catch (err) {
    console.error('[reports-cache-sync] GA4 full daily fetch failed:', err);
  }

  return daily;
}

// ── Main cache sync ──────────────────────────────────────────────────────────

async function syncMainCache(
  argosPool: any,
  ga4ApiService: any,
  metaApiService: any,
  hubspotApiService: any,
  gscApiService: any
): Promise<string> {
  const window = await resolveSyncWindow(argosPool, 'reports_daily_cache', WEBSITE_ID);
  console.log(`[reports-cache-sync] Main cache: ${window.startDate} → ${window.endDate} (backfill: ${window.isBackfill})`);

  let totalDaysUpserted = 0;
  const currentStart = new Date(window.startDate + 'T00:00:00Z');
  const endDate = new Date(window.endDate + 'T00:00:00Z');

  while (currentStart <= endDate) {
    const chunkEnd = new Date(currentStart);
    chunkEnd.setUTCMonth(chunkEnd.getUTCMonth() + 1);
    if (chunkEnd > endDate) chunkEnd.setTime(endDate.getTime());

    const chunkStartStr = formatDate(currentStart);
    const chunkEndStr = formatDate(chunkEnd);

    console.log(`[reports-cache-sync] Main cache chunk: ${chunkStartStr} → ${chunkEndStr}`);

    // Fetch all sources in parallel — GA4 now uses runReport for full daily metrics
    const [ga4FullData, metaData, hubspotData, gscDailyData] = await Promise.allSettled([
      fetchGa4FullDaily(ga4ApiService, chunkStartStr, chunkEndStr),
      metaApiService.getAnalytics({ startDate: chunkStartStr, endDate: chunkEndStr }),
      hubspotApiService.getAnalytics({ startDate: chunkStartStr, endDate: chunkEndStr }),
      fetchGscDaily(gscApiService, chunkStartStr, chunkEndStr)
    ]);

    const ga4Daily = ga4FullData.status === 'fulfilled' ? ga4FullData.value : {};
    const metaDaily = metaData.status === 'fulfilled' && metaData.value.success ? metaData.value.data?.dailyData || {} : {};
    const hubspotDaily = hubspotData.status === 'fulfilled' && hubspotData.value.success ? hubspotData.value.data?.dailyData || {} : {};
    const gscDaily = gscDailyData.status === 'fulfilled' ? gscDailyData.value : {};

    const allDates = new Set<string>();
    Object.keys(ga4Daily).forEach(d => allDates.add(d));
    Object.keys(metaDaily).forEach(d => allDates.add(d));
    Object.keys(hubspotDaily).forEach(d => allDates.add(d));
    Object.keys(gscDaily).forEach(d => allDates.add(d));

    for (const date of allDates) {
      const ga4Day = ga4Daily[date];
      const metaDay = metaDaily[date];
      const hubspotDay = hubspotDaily[date];
      const gscDay = gscDaily[date];

      const sessions = ga4Day?.sessions || 0;
      const userEngagementDuration = ga4Day?.userEngagementDuration || 0;
      const avgSessionDuration = sessions > 0 ? userEngagementDuration / sessions : 0;

      await argosPool.query(
        `INSERT INTO reports_daily_cache (
          website_id, date,
          ga4_total_users, ga4_new_users, ga4_sessions, ga4_engaged_sessions,
          ga4_avg_session_duration, ga4_user_engagement_duration,
          meta_impressions, meta_clicks, meta_cost, meta_conversions, meta_revenue,
          hubspot_emails_delivered, hubspot_lead_inquiry_forms, hubspot_contact_forms,
          hubspot_windsor_pro_forms, hubspot_door_vision_forms,
          gsc_impressions, gsc_clicks, gsc_position_sum, gsc_position_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          ga4_total_users = VALUES(ga4_total_users), ga4_new_users = VALUES(ga4_new_users),
          ga4_sessions = VALUES(ga4_sessions), ga4_engaged_sessions = VALUES(ga4_engaged_sessions),
          ga4_avg_session_duration = VALUES(ga4_avg_session_duration),
          ga4_user_engagement_duration = VALUES(ga4_user_engagement_duration),
          meta_impressions = VALUES(meta_impressions), meta_clicks = VALUES(meta_clicks),
          meta_cost = VALUES(meta_cost), meta_conversions = VALUES(meta_conversions),
          meta_revenue = VALUES(meta_revenue), hubspot_emails_delivered = VALUES(hubspot_emails_delivered),
          hubspot_lead_inquiry_forms = VALUES(hubspot_lead_inquiry_forms),
          hubspot_contact_forms = VALUES(hubspot_contact_forms),
          hubspot_windsor_pro_forms = VALUES(hubspot_windsor_pro_forms),
          hubspot_door_vision_forms = VALUES(hubspot_door_vision_forms),
          gsc_impressions = VALUES(gsc_impressions), gsc_clicks = VALUES(gsc_clicks),
          gsc_position_sum = VALUES(gsc_position_sum), gsc_position_count = VALUES(gsc_position_count),
          updated_at = CURRENT_TIMESTAMP`,
        [
          WEBSITE_ID, date,
          ga4Day?.totalUsers || 0, ga4Day?.newUsers || 0,
          sessions, ga4Day?.engagedSessions || 0,
          avgSessionDuration, userEngagementDuration,
          metaDay?.impressions || 0, metaDay?.clicks || 0, metaDay?.cost || 0,
          metaDay?.conversions || 0, metaDay?.revenue || 0,
          hubspotDay?.emailsDelivered || 0, hubspotDay?.leadInquiryForms || 0,
          hubspotDay?.contactForms || 0, hubspotDay?.windsorProForms || 0,
          hubspotDay?.doorVisionForms || 0,
          gscDay?.impressions || 0, gscDay?.clicks || 0,
          gscDay?.position || 0, gscDay ? 1 : 0
        ]
      );

      totalDaysUpserted++;
    }

    currentStart.setUTCMonth(currentStart.getUTCMonth() + 1);
  }

  return `${totalDaysUpserted} days (${window.startDate} → ${window.endDate})`;
}

// ── Store cache sync ─────────────────────────────────────────────────────────

async function syncStoreCache(
  argosPool: any,
  ga4ApiService: any,
  metaApiService: any,
  hubspotApiService: any,
  stores: string[]
): Promise<string> {
  const window = await resolveSyncWindow(argosPool, 'reports_daily_cache_by_store', WEBSITE_ID);
  console.log(`[reports-cache-sync] Store cache: ${window.startDate} → ${window.endDate} (backfill: ${window.isBackfill}), ${stores.length} stores`);

  let totalUpserts = 0;
  let storesProcessed = 0;

  const getStoreSlug = (name: string) => name.toLowerCase().replace(/ /g, '-');

  for (const storeName of stores) {
    const currentStart = new Date(window.startDate + 'T00:00:00Z');
    const endDate = new Date(window.endDate + 'T00:00:00Z');

    while (currentStart <= endDate) {
      const chunkEnd = new Date(currentStart);
      chunkEnd.setUTCMonth(chunkEnd.getUTCMonth() + 1);
      if (chunkEnd > endDate) chunkEnd.setTime(endDate.getTime());

      const chunkStartStr = formatDate(currentStart);
      const chunkEndStr = formatDate(chunkEnd);

      // Fetch GA4 store-filtered data — now stores raw userEngagementDuration
      const ga4Daily: Record<string, {
        totalUsers: number;
        engagedSessions: number;
        sessions: number;
        userEngagementDuration: number;
        avgSessionDuration: number;
      }> = {};
      try {
        const storeSlug = getStoreSlug(storeName);
        const ga4Result = await ga4ApiService.runReport({
          websiteId: WEBSITE_ID,
          clientId: '',
          dateRanges: [{ startDate: chunkStartStr, endDate: chunkEndStr }],
          dimensions: [{ name: 'date' }],
          dimensionFilter: {
            filter: {
              fieldName: 'pagePath',
              stringFilter: { matchType: 'CONTAINS', value: storeSlug }
            }
          },
          metrics: [
            { name: 'totalUsers' },
            { name: 'engagedSessions' },
            { name: 'sessions' },
            { name: 'userEngagementDuration' }
          ]
        });

        if (ga4Result.success && ga4Result.data?.rows) {
          for (const row of ga4Result.data.rows) {
            const dateRaw = row.dimensionValues?.[0]?.value || '';
            const fd = dateRaw.length === 8
              ? `${dateRaw.slice(0, 4)}-${dateRaw.slice(4, 6)}-${dateRaw.slice(6, 8)}`
              : dateRaw;
            const sessions = parseInt(row.metricValues?.[2]?.value || '0');
            const engagementDuration = parseFloat(row.metricValues?.[3]?.value || '0');
            ga4Daily[fd] = {
              totalUsers: parseInt(row.metricValues?.[0]?.value || '0'),
              engagedSessions: parseInt(row.metricValues?.[1]?.value || '0'),
              sessions,
              userEngagementDuration: engagementDuration,
              avgSessionDuration: sessions > 0 ? engagementDuration / sessions : 0
            };
          }
        }
      } catch (err) {
        console.error(`[reports-cache-sync] GA4 store fetch failed for ${storeName}:`, err);
      }

      // Fetch Meta + HubSpot for this chunk
      const [metaData, hubspotData] = await Promise.allSettled([
        metaApiService.getStoreAnalytics({
          startDate: chunkStartStr,
          endDate: chunkEndStr,
          storeFilter: storeName
        }),
        hubspotApiService.getAnalytics({ startDate: chunkStartStr, endDate: chunkEndStr })
      ]);

      const metaDaily = metaData.status === 'fulfilled' && metaData.value.success
        ? metaData.value.data?.dailyData || {} : {};

      // Calculate store ratio for HubSpot attribution
      let storeRatio = 0;
      if (hubspotData.status === 'fulfilled' && hubspotData.value.success) {
        const storeBreakdown = hubspotData.value.data?.storeBreakdown || [];
        const totalSubmissions = storeBreakdown.reduce((sum: number, s: any) => sum + (s.submissions || 0), 0);
        const storeData = storeBreakdown.find((s: any) => s.storeName.toLowerCase() === storeName.toLowerCase());
        storeRatio = totalSubmissions > 0 && storeData ? (storeData.submissions || 0) / totalSubmissions : 0;
      }

      const hubspotDaily = hubspotData.status === 'fulfilled' && hubspotData.value.success
        ? hubspotData.value.data?.dailyData || {} : {};

      // Merge all dates
      const allDates = new Set<string>();
      Object.keys(ga4Daily).forEach(d => allDates.add(d));
      Object.keys(metaDaily).forEach(d => allDates.add(d));
      Object.keys(hubspotDaily).forEach(d => allDates.add(d));

      for (const date of allDates) {
        const ga4Day = ga4Daily[date];
        const metaDay = metaDaily[date];
        const hubspotDay = hubspotDaily[date];

        const totalForms = (hubspotDay?.leadInquiryForms || 0) +
          (hubspotDay?.contactForms || 0) +
          (hubspotDay?.windsorProForms || 0) +
          (hubspotDay?.doorVisionForms || 0);

        await argosPool.query(
          `INSERT INTO reports_daily_cache_by_store (
            website_id, store_name, date,
            ga4_total_users, ga4_engaged_sessions, ga4_sessions,
            ga4_avg_session_duration, ga4_user_engagement_duration,
            meta_impressions, meta_clicks, meta_cost, hubspot_submissions
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE
            ga4_total_users = VALUES(ga4_total_users), ga4_engaged_sessions = VALUES(ga4_engaged_sessions),
            ga4_sessions = VALUES(ga4_sessions), ga4_avg_session_duration = VALUES(ga4_avg_session_duration),
            ga4_user_engagement_duration = VALUES(ga4_user_engagement_duration),
            meta_impressions = VALUES(meta_impressions), meta_clicks = VALUES(meta_clicks),
            meta_cost = VALUES(meta_cost), hubspot_submissions = VALUES(hubspot_submissions),
            updated_at = CURRENT_TIMESTAMP`,
          [
            WEBSITE_ID, storeName, date,
            ga4Day?.totalUsers || 0, ga4Day?.engagedSessions || 0,
            ga4Day?.sessions || 0, ga4Day?.avgSessionDuration || 0,
            ga4Day?.userEngagementDuration || 0,
            metaDay?.impressions || 0, metaDay?.clicks || 0, metaDay?.cost || 0,
            Math.round(totalForms * storeRatio)
          ]
        );

        totalUpserts++;
      }

      currentStart.setUTCMonth(currentStart.getUTCMonth() + 1);
    }

    storesProcessed++;
    if (storesProcessed % 10 === 0) {
      console.log(`[reports-cache-sync] Store cache progress: ${storesProcessed}/${stores.length} stores`);
    }
  }

  return `${totalUpserts} rows across ${stores.length} stores (${window.startDate} → ${window.endDate})`;
}

// ── Region cache sync ────────────────────────────────────────────────────────

async function syncRegionCache(
  argosPool: any,
  ga4ApiService: any
): Promise<string> {
  const window = await resolveSyncWindow(argosPool, 'reports_daily_cache_by_region', WEBSITE_ID);
  console.log(`[reports-cache-sync] Region cache: ${window.startDate} → ${window.endDate} (backfill: ${window.isBackfill})`);

  let totalUpserts = 0;
  const currentStart = new Date(window.startDate + 'T00:00:00Z');
  const endDate = new Date(window.endDate + 'T00:00:00Z');

  while (currentStart <= endDate) {
    const chunkEnd = new Date(currentStart);
    chunkEnd.setUTCMonth(chunkEnd.getUTCMonth() + 1);
    if (chunkEnd > endDate) chunkEnd.setTime(endDate.getTime());

    const chunkStartStr = formatDate(currentStart);
    const chunkEndStr = formatDate(chunkEnd);

    console.log(`[reports-cache-sync] Region cache chunk: ${chunkStartStr} → ${chunkEndStr}`);

    const result = await ga4ApiService.runReport({
      clientId: CLIENT_ID,
      websiteId: WEBSITE_ID,
      dateRanges: [{ startDate: chunkStartStr, endDate: chunkEndStr }],
      dimensions: [{ name: 'date' }, { name: 'region' }, { name: 'country' }],
      metrics: [{ name: 'totalUsers' }, { name: 'engagedSessions' }],
      limit: 10000
    });

    if (result.success && result.data?.rows) {
      for (const row of result.data.rows) {
        const dateRaw = row.dimensionValues?.[0]?.value || '';
        const fd = dateRaw.length === 8
          ? `${dateRaw.slice(0, 4)}-${dateRaw.slice(4, 6)}-${dateRaw.slice(6, 8)}`
          : dateRaw;
        const region = row.dimensionValues?.[1]?.value || '(not set)';
        const country = row.dimensionValues?.[2]?.value || '(not set)';
        const totalUsers = parseInt(row.metricValues?.[0]?.value || '0');
        const engagedSessions = parseInt(row.metricValues?.[1]?.value || '0');

        await argosPool.query(
          `INSERT INTO reports_daily_cache_by_region (
            website_id, region_name, country, date,
            ga4_total_users, ga4_engaged_sessions
          ) VALUES (?, ?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE
            ga4_total_users = VALUES(ga4_total_users),
            ga4_engaged_sessions = VALUES(ga4_engaged_sessions),
            updated_at = CURRENT_TIMESTAMP`,
          [WEBSITE_ID, region, country, fd, totalUsers, engagedSessions]
        );

        totalUpserts++;
      }
    }

    currentStart.setUTCMonth(currentStart.getUTCMonth() + 1);
  }

  return `${totalUpserts} rows (${window.startDate} → ${window.endDate})`;
}

// ── Entrypoint ───────────────────────────────────────────────────────────────

export async function run(): Promise<string> {
  const { argosPool } = require('../config/database');
  const { ga4ApiService } = require('../modules/dev-tools/test-api-calls/ga4-api/service');
  const { metaApiService } = require('../modules/dev-tools/test-api-calls/meta-api/service');
  const { hubspotApiService } = require('../modules/dev-tools/test-api-calls/hubspot-api/service');
  const { gscApiService } = require('../modules/dev-tools/test-api-calls/gsc-api/service');

  const startTime = Date.now();

  // 1. Discover stores dynamically
  const stores = await discoverStores(ga4ApiService, WEBSITE_ID);

  // 2. Sync main cache
  console.log('[reports-cache-sync] ── Starting main cache sync ──');
  const mainResult = await syncMainCache(argosPool, ga4ApiService, metaApiService, hubspotApiService, gscApiService);

  // 3. Sync store cache
  console.log('[reports-cache-sync] ── Starting store cache sync ──');
  const storeResult = await syncStoreCache(argosPool, ga4ApiService, metaApiService, hubspotApiService, stores);

  // 4. Sync region cache
  console.log('[reports-cache-sync] ── Starting region cache sync ──');
  const regionResult = await syncRegionCache(argosPool, ga4ApiService);

  const durationSeconds = Math.round((Date.now() - startTime) / 1000);

  const msg =
    `Main: ${mainResult} | Store: ${storeResult} | Region: ${regionResult} — ${durationSeconds}s total`;

  console.log(`[reports-cache-sync] ${msg}`);
  return msg;
}