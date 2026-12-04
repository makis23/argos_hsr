// apps/server/src/modules/jobs/alerts/brand-search-underperforming/eda-handler.ts
// EDA endpoint — logs brand campaign data with flag preview. No Slack. Local only.
import { Request, Response } from 'express';
import { RowDataPacket } from 'mysql2';
import { argosPool } from '../../../../config/database';
import { alertRunLogger } from '../../services/alertRunLogger';
import { brandSearchGoogleAdsService } from './services/google-ads';
import { detectBrandSearch, isBrandCampaign, findCampaignTargetCos, computeClickThreshold } from './services/detection';

const WEAVER_CLIENT_ID = '1389';
const ALERT_RULE_ID = 'brand_search_underperforming_eda';

interface AccountRow extends RowDataPacket {
  id: string;
  name: string;
  site_id: number;
  client_id: string;
}

interface ReportingTargetRow extends RowDataPacket {
  tier_name: string;
  target: number;
}

interface ActiveAccount {
  google_account_id: string;
  account_name: string;
  site_id: number;
  client_id: string;
  all_site_ids?: number[];
}

async function getActiveGoogleAccounts(): Promise<ActiveAccount[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<AccountRow[]>(`
      SELECT ga.id, w.name, ga.site_id, w.client_id
      FROM google_accounts ga
      JOIN websites w ON w.id = ga.site_id
      WHERE ga.start_date IS NOT NULL
        AND ga.end_date IS NULL
      ORDER BY w.name
    `);

    const weaverRows = rows.filter(row => String(row.client_id) === WEAVER_CLIENT_ID);
    const nonWeaverRows = rows.filter(row => String(row.client_id) !== WEAVER_CLIENT_ID);

    const weaverAccountMap = new Map<string, ActiveAccount>();
    for (const row of weaverRows) {
      const accountId = String(row.id).replace(/-/g, '');
      if (!weaverAccountMap.has(accountId)) {
        weaverAccountMap.set(accountId, {
          google_account_id: accountId,
          account_name: row.name,
          site_id: row.site_id,
          client_id: String(row.client_id),
          all_site_ids: [row.site_id],
        });
      } else {
        weaverAccountMap.get(accountId)!.all_site_ids!.push(row.site_id);
      }
    }

    const nonWeaverAccounts: ActiveAccount[] = nonWeaverRows.map(row => ({
      google_account_id: String(row.id).replace(/-/g, ''),
      account_name: row.name,
      site_id: row.site_id,
      client_id: String(row.client_id),
    }));

    return [...Array.from(weaverAccountMap.values()), ...nonWeaverAccounts];
  } finally {
    connection.release();
  }
}

async function getCosTargetsForSite(siteId: number): Promise<Map<string, number>> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<ReportingTargetRow[]>(`
      SELECT tier_name, target
      FROM reporting_targets
      WHERE site_id = ?
        AND target IS NOT NULL
    `, [siteId]);
    const map = new Map<string, number>();
    for (const row of rows) map.set(row.tier_name, Number(row.target));
    return map;
  } finally {
    connection.release();
  }
}

function getDateRange() {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const start = new Date(yesterday);
  start.setDate(start.getDate() - 29);
  const fmt = (d: Date) => d.toISOString().split('T')[0]!;
  return { startDate: fmt(start), endDate: fmt(yesterday) };
}

export const brandSearchEdaHandler = async (req: Request, res: Response) => {
  const { runId, startTime: logStart } = await alertRunLogger.start(ALERT_RULE_ID, '/brand-search-eda', 'uat');
  console.log(`\n${'='.repeat(60)}`);
  console.log(`[BrandSearch EDA] Starting — ${new Date().toISOString()}`);
  console.log('='.repeat(60));

  try {
  const { startDate, endDate } = getDateRange();
  console.log(`[BrandSearch EDA] Lookback: ${startDate} → ${endDate}\n`);

  const allAccounts = await getActiveGoogleAccounts();
  const limit = req.query.limit ? parseInt(String(req.query.limit), 10) : allAccounts.length;
  const accounts = allAccounts.slice(0, limit);
  console.log(`[BrandSearch EDA] ${allAccounts.length} active accounts (running ${accounts.length})\n`);

  const summary: object[] = [];

  for (const account of accounts) {
    const { campaigns, totalAccountSpend } = await brandSearchGoogleAdsService.getSearchCampaignData(
      account.google_account_id, startDate, endDate,
    );

    const cosTargets = await getCosTargetsForSite(account.site_id);
    const { targetCos: brandTarget, tierLabel: brandTierLabel } = findCampaignTargetCos([], cosTargets);

    const brandCampaigns = Array.from(campaigns.values()).filter(c =>
      isBrandCampaign(c.campaignName, c.labels),
    );

    if (brandCampaigns.length === 0) {
      console.log(`[${account.account_name}] No brand Search campaigns found`);
      continue;
    }

    console.log(`\n[${account.account_name}]`);
    console.log(`  Total Search Spend: $${Math.round(totalAccountSpend).toLocaleString()}`);
    console.log(`  Brand target COS: ${brandTarget !== null ? (brandTarget * 100).toFixed(1) + '%' : 'N/A'}${brandTierLabel ? ` (tier: ${brandTierLabel})` : ' (blended fallback)'}`);
    console.log(`  Brand campaigns found: ${brandCampaigns.length}`);

    for (const c of brandCampaigns) {
      const spend = c.dailyRows.reduce((s, r) => s + r.cost, 0);
      const clicks = c.dailyRows.reduce((s, r) => s + r.clicks, 0);
      const conversions = c.dailyRows.reduce((s, r) => s + r.conversions, 0);
      const conversionValue = c.dailyRows.reduce((s, r) => s + r.conversionValue, 0);
      const actualCos = conversionValue > 0 ? spend / conversionValue : null;
      const deviation = actualCos !== null && brandTarget !== null
        ? ((actualCos - brandTarget) / brandTarget * 100).toFixed(1) + '%'
        : 'N/A';
      const cr = clicks > 0 ? conversions / clicks : 0;
      const threshold = computeClickThreshold(cr);
      const sufficientData = clicks >= threshold;

      console.log(`  • ${c.campaignName}`);
      console.log(`    Labels: [${c.labels.join(', ')}]`);
      console.log(`    Spend: $${Math.round(spend).toLocaleString()} | Clicks: ${clicks.toLocaleString()} | Conv: ${Math.round(conversions)} | Rev: $${Math.round(conversionValue).toLocaleString()}`);
      console.log(`    Actual COS: ${actualCos !== null ? (actualCos * 100).toFixed(1) + '%' : 'N/A'} | Target: ${brandTarget !== null ? (brandTarget * 100).toFixed(1) + '%' : 'N/A'} | Deviation: ${deviation}`);
      console.log(`    Click threshold: ${threshold === Infinity ? '∞' : threshold} | Sufficient data: ${sufficientData}`);
    }

    const detection = detectBrandSearch(account.google_account_id, account.account_name, campaigns, cosTargets, totalAccountSpend);
    if (detection.flaggedCampaigns.length > 0) {
      console.log(`  ⚑ Would flag ${detection.flaggedCampaigns.length} campaign(s):`);
      for (const f of detection.flaggedCampaigns) {
        console.log(`    → ${f.campaignName}: [${f.flagTypes.join(', ')}]`);
      }
    } else {
      console.log(`  ✓ No campaigns would be flagged`);
    }

    summary.push({
      account: account.account_name,
      brandCampaigns: brandCampaigns.length,
      flagged: detection.flaggedCampaigns.length,
      totalAccountSpend: Math.round(totalAccountSpend),
      brandTargetCos: brandTarget,
    });
  }

  console.log(`\n${'='.repeat(60)}`);
  console.log('[BrandSearch EDA] Complete. Summary:');
  console.table(summary);

  const body = { success: true, summary, timestamp: new Date().toISOString() };
  const issuesFound = (summary as { flagged?: number }[]).reduce((n, r) => n + (r.flagged ?? 0), 0);
  await alertRunLogger.complete(runId, logStart, {
    success: true,
    summary: body,
    accountsChecked: accounts.length,
    issuesFound,
    errorsCount: 0,
  });
  return res.status(200).json(body);
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error('[BrandSearch EDA] Failed:', msg);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: msg,
      errorsCount: 1,
    });
    return res.status(500).json({ success: false, error: msg, timestamp: new Date().toISOString() });
  }
};