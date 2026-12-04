// apps/server/src/modules/checks/checks/duplicate-reporting-label-microsoft/services/spend.ts
//
// Last-30-day spend per campaign, for affected_spend_30d only. CampaignPerformanceReport needs at
// least one measure column (the legacy request had none and failed with 2017 NoMeasureSelected);
// Spend is the measure here. Detection never reads this report: it only returns campaigns with
// activity in the window.

import { MicrosoftAdsError, runMicrosoftAdsReport } from '../../../services/microsoft-ads';

const COLUMNS = ['CampaignId', 'Spend'] as const;

/**
 * campaign id → spend over Last30Days (account time zone, excluding today). A campaign with no
 * row had no activity and is absent; the caller reads that as 0. Throws when the report fails.
 */
export async function campaignSpend30d(accountId: string, accessToken: string): Promise<Map<string, number>> {
  const rows = await runMicrosoftAdsReport(
    {
      accountId,
      accessToken,
      reportType: 'CampaignPerformanceReportRequest',
      reportRequestXml:
        '<ExcludeColumnHeaders>false</ExcludeColumnHeaders>' +
        '<ExcludeReportFooter>true</ExcludeReportFooter>' +
        '<ExcludeReportHeader>true</ExcludeReportHeader>' +
        '<Format>Csv</Format>' +
        '<ReportName>Duplicate Reporting Label Microsoft Check</ReportName>' +
        '<ReturnOnlyCompleteData>false</ReturnOnlyCompleteData>' +
        '<Aggregation>Summary</Aggregation>' +
        `<Columns>${COLUMNS.map((c) => `<CampaignPerformanceReportColumn>${c}</CampaignPerformanceReportColumn>`).join('')}</Columns>` +
        `<Scope><AccountIds><a:long>${accountId}</a:long></AccountIds></Scope>` +
        '<Time><PredefinedTime>Last30Days</PredefinedTime></Time>',
    },
    COLUMNS,
  );

  const spend = new Map<string, number>();
  for (const row of rows) {
    const value = Number(row.Spend!.replace(/,/g, ''));
    if (!Number.isFinite(value)) {
      throw new MicrosoftAdsError(`Spend report has a non-numeric Spend "${row.Spend}" (account ${accountId})`, 'ReportDownload');
    }
    spend.set(row.CampaignId!, (spend.get(row.CampaignId!) ?? 0) + value);
  }
  return spend;
}
