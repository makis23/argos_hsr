// apps/client/src/modules/sem/label-cost-revenue/lib/exportCsv.ts
import type { LabelCostRevenueRequest, LabelCostRevenueResponse } from '@argos/types';

const SCOPE_LABELS: Record<LabelCostRevenueRequest['clientScope'], string> = {
  ALL_ACTIVE: 'All active clients',
  ALL: 'All clients (active and inactive)',
};

function csvEscape(value: string | number): string {
  const s = String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Plain numbers (no "$" or thousands separators), so the columns stay numeric in a spreadsheet. */
const money = (value: number) => value.toFixed(2);

/** "31.5%", which spreadsheets read as a number; "Not Set" when there's no target. */
const target = (value: number | null) => (value === null ? 'Not Set' : `${Number((value * 100).toFixed(4))}%`);

const PLATFORM_LABELS = { google: 'Google', microsoft: 'Microsoft' } as const;

/**
 * Downloads every row of a report run (not just the page on screen), with its filters and caveats
 * on top and the Uncategorized campaign breakout as a second block.
 */
export function exportLabelCostRevenueCsv(result: LabelCostRevenueResponse, request: LabelCostRevenueRequest): void {
  const preamble = [
    `# Label Cost & Revenue — Google and Microsoft Ads`,
    `# Scope: ${SCOPE_LABELS[request.clientScope]} | ${request.startDate} to ${request.endDate}`,
    ...(result.failedClients.length > 0
      ? [`# Google Ads data could not be loaded for: ${result.failedClients.join(', ')}`]
      : []),
    ...(result.multiLabelCampaigns.length > 0
      ? [
          `# Google campaigns with more than one reporting label, counted under each:`,
          ...result.multiLabelCampaigns.map((c) => `#   ${c.clientName}: ${c.campaignName} (${c.labels.join(', ')})`),
        ]
      : []),
  ];

  const header = ['Client', 'Website', 'Channel Account Name', 'Channel', 'Label', 'Cost', 'Revenue', 'COS Target'];
  const lines = result.rows.map((row) =>
    [
      csvEscape(row.clientName),
      csvEscape(row.websiteName),
      csvEscape(row.accountName),
      PLATFORM_LABELS[row.platform],
      csvEscape(row.label),
      money(row.cost),
      money(row.revenue),
      target(row.cosTarget),
    ].join(',')
  );

  const campaignHeader = ['Client', 'Website', 'Channel Account Name', 'Channel', 'Campaign', 'Cost', 'Revenue'];
  const campaignLines = result.uncategorizedCampaigns.map((campaign) =>
    [
      csvEscape(campaign.clientName),
      csvEscape(campaign.websiteName),
      csvEscape(campaign.accountName),
      PLATFORM_LABELS[campaign.platform],
      csvEscape(campaign.campaignName),
      money(campaign.cost),
      money(campaign.revenue),
    ].join(',')
  );

  const csv = [
    ...preamble,
    '',
    '# Cost and revenue by label',
    header.join(','),
    ...lines,
    '',
    '# Uncategorized campaigns (campaigns without a reporting_ label)',
    campaignHeader.join(','),
    ...campaignLines,
  ].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `label-cost-revenue_${request.clientScope.toLowerCase()}_${request.startDate}_${request.endDate}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
