// apps/server/src/modules/sem/label-cost-revenue/service.ts
import type { RowDataPacket } from 'mysql2/promise';
import type {
  AdPlatformFilters,
  LabelCostRevenueClientScope,
  LabelCostRevenueMultiLabelCampaign,
  LabelCostRevenueRequest,
  LabelCostRevenueResponse,
} from '@argos/types';
import { argosPool } from '../../../config/database';
import { SharedGoogleAdsService } from '../../shared/data/GoogleAdsService';
import { SharedMicrosoftAdsService } from '../../shared/data/MicrosoftAdsService';
import { log } from '../../../utils/log';
import { sumByLabel, sumUncategorizedByCampaign } from './sumByLabel';
import { accountKey, getAccountNames } from './accountNames';

const MODULE = 'label-cost-revenue';
// Clients fetched at the same time; each one makes its own ad API calls.
const CLIENT_CONCURRENCY = 4;

interface ReportClient {
  id: string;
  name: string;
}

/**
 * Clients in the scope that have a connected Google or Microsoft account. The shared
 * services apply their own account rules per client; this only skips clients with none.
 */
async function getClients(scope: LabelCostRevenueClientScope): Promise<ReportClient[]> {
  let sql = `
    SELECT c.id, c.name
    FROM clients c
    WHERE (
      EXISTS (
        SELECT 1 FROM google_accounts g JOIN websites s ON g.site_id = s.id
        WHERE s.client_id = c.id AND g.start_date IS NOT NULL AND g.end_date IS NULL
      )
      OR EXISTS (
        SELECT 1 FROM bing_accounts b JOIN websites s ON b.site_id = s.id
        WHERE s.client_id = c.id
      )
    )`;
  if (scope === 'ALL_ACTIVE') sql += ` AND c.status = 'Active'`;
  sql += ' ORDER BY c.name';

  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.query<RowDataPacket[]>(sql);
    // The shared services compare clientId as a string ('1389'), so keep it one.
    return rows.map((row) => ({ id: String(row.id), name: row.name }));
  } finally {
    connection.release();
  }
}

/** COS targets for the given websites, keyed by `${websiteId}:${label in lower case}`. */
async function getCosTargets(websiteIds: string[]): Promise<Map<string, number>> {
  const targets = new Map<string, number>();
  const ids = websiteIds.filter(Boolean);
  if (ids.length === 0) return targets;

  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.query<RowDataPacket[]>(
      `SELECT site_id, tier_name, target FROM reporting_targets WHERE site_id IN (${ids.map(() => '?').join(',')})`,
      ids
    );
    for (const row of rows) {
      const target = parseFloat(row.target);
      const key = `${row.site_id}:${String(row.tier_name ?? '').trim().toLowerCase()}`;
      if (!Number.isNaN(target) && !targets.has(key)) targets.set(key, target);
    }
  } finally {
    connection.release();
  }
  return targets;
}

type SummedLabelRow = ReturnType<typeof sumByLabel>[number];
type SummedCampaign = ReturnType<typeof sumUncategorizedByCampaign>[number];

async function getClientData(client: ReportClient, startDate: string, endDate: string) {
  const filters: AdPlatformFilters = {
    clientId: client.id,
    websiteId: 'ALL',
    startDate,
    endDate,
    comparison: 'year',
    platform: 'google',
    metrics: [],
    adFormats: [],
    labels: [],
    rollingAverage: null,
  };

  const [google, microsoft] = await Promise.all([
    SharedGoogleAdsService.getInstance().fetchGoogleAdsDataWithLabels(filters, { returnWarnings: true }),
    SharedMicrosoftAdsService.getInstance().fetchMicrosoftAdsDataWithLabels({ ...filters, platform: 'microsoft' }),
  ]);

  const rows = sumByLabel(client, google.data, microsoft);
  const uncategorizedCampaigns = sumUncategorizedByCampaign(client, google.data, microsoft);
  const multiLabelCampaigns: LabelCostRevenueMultiLabelCampaign[] = google.multiLabelWarnings.map(
    (warning: { campaignName: string; labels: string[] }) => ({
      clientName: client.name,
      campaignName: warning.campaignName,
      labels: warning.labels,
    })
  );
  return { rows, uncategorizedCampaigns, multiLabelCampaigns };
}

export async function getLabelCostRevenue(request: LabelCostRevenueRequest): Promise<LabelCostRevenueResponse> {
  const clients = await getClients(request.clientScope);
  log.info(MODULE, `Fetching ${clients.length} clients`, request);

  const rows: SummedLabelRow[] = [];
  const uncategorizedCampaigns: SummedCampaign[] = [];
  const multiLabelCampaigns: LabelCostRevenueMultiLabelCampaign[] = [];
  const failedClients: string[] = [];

  const queue = [...clients];
  const worker = async () => {
    for (let client = queue.shift(); client; client = queue.shift()) {
      try {
        const data = await getClientData(client, request.startDate, request.endDate);
        rows.push(...data.rows);
        uncategorizedCampaigns.push(...data.uncategorizedCampaigns);
        multiLabelCampaigns.push(...data.multiLabelCampaigns);
      } catch (error) {
        log.warn(MODULE, `Skipping client ${client.id} (${client.name}): fetch failed`, undefined, error);
        failedClients.push(client.name);
      }
    }
  };
  await Promise.all(Array.from({ length: CLIENT_CONCURRENCY }, worker));

  const [accountNames, cosTargets] = await Promise.all([
    getAccountNames(rows),
    getCosTargets([...new Set(rows.map((row) => row.websiteId))]),
  ]);
  const nameOf = (row: { platform: SummedLabelRow['platform']; accountId: string }) =>
    accountNames.get(accountKey(row.platform, row.accountId)) ?? row.accountId;

  return {
    rows: rows
      .map((row) => ({
        ...row,
        accountName: nameOf(row),
        cosTarget: cosTargets.get(`${row.websiteId}:${row.label.trim().toLowerCase()}`) ?? null,
      }))
      .sort((a, b) => a.clientName.localeCompare(b.clientName)),
    uncategorizedCampaigns: uncategorizedCampaigns
      .map((campaign) => ({ ...campaign, accountName: nameOf(campaign) }))
      .sort(
        (a, b) =>
          a.clientName.localeCompare(b.clientName) || a.websiteName.localeCompare(b.websiteName) || b.cost - a.cost
      ),
    multiLabelCampaigns,
    failedClients: failedClients.sort(),
  };
}
