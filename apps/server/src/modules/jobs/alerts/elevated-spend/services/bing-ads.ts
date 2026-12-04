// apps/server/src/modules/jobs/alerts/elevated-spend/services/bing-ads.ts
import env from '../../../../../config/env';
import AdmZip from 'adm-zip';
import { decode } from 'html-entities';

export interface LabelMetrics {
  spend: number;
  revenue: number;
}

const REPORTING_URI =
  'https://reporting.api.bingads.microsoft.com/Api/Advertiser/Reporting/v13/ReportingService.svc';

async function refreshAccessToken(): Promise<string> {
  const body = new URLSearchParams({
    client_id: env.BING_ADS_CLIENT_ID,
    client_secret: env.BING_ADS_CLIENT_SECRET,
    refresh_token: env.BING_ADS_REFRESH_TOKEN,
    grant_type: 'refresh_token',
    scope: 'https://ads.microsoft.com/msads.manage offline_access',
  });

  const res = await fetch(
    'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body },
  );
  const data = await res.json() as { access_token?: string; error?: string; error_description?: string };
  if (!res.ok) throw new Error(`Bing token refresh failed: ${data.error_description ?? data.error}`);
  return data.access_token!;
}

async function pollAndDownloadReport(
  reportRequestId: string,
  accessToken: string,
  accountId: string,
): Promise<string> {
  const pollBody = `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
  <s:Header>
    <h:DeveloperToken xmlns:h="https://bingads.microsoft.com/Reporting/v13">${env.BING_ADS_DEVELOPER_TOKEN}</h:DeveloperToken>
    <h:AuthenticationToken xmlns:h="https://bingads.microsoft.com/Reporting/v13">${accessToken}</h:AuthenticationToken>
    <h:CustomerAccountId xmlns:h="https://bingads.microsoft.com/Reporting/v13">${accountId}</h:CustomerAccountId>
  </s:Header>
  <s:Body>
    <PollGenerateReportRequest xmlns="https://bingads.microsoft.com/Reporting/v13">
      <ReportRequestId>${reportRequestId}</ReportRequestId>
    </PollGenerateReportRequest>
  </s:Body>
</s:Envelope>`;

  const headers = { 'SOAPAction': 'PollGenerateReport', 'Content-Type': 'text/xml; charset=utf-8' };
  const EMPTY_CSV = 'CampaignName,CampaignLabels,Spend,Revenue\n';

  for (let attempt = 0; attempt < 12; attempt++) {
    await new Promise(r => setTimeout(r, 5000));
    const res = await fetch(REPORTING_URI, { method: 'POST', headers, body: pollBody });
    const text = await res.text();

    const status = text.match(/<Status>(.*?)<\/Status>/)?.[1] ?? 'Pending';
    console.log(`[ElevatedSpend] Bing report poll attempt ${attempt + 1}, status: ${status}`);

    if (status === 'Success') {
      let downloadUrl: string | null = null;
      const urlMatch = text.match(/<ReportDownloadUrl>(.*?)<\/ReportDownloadUrl>/);
      if (urlMatch?.[1]) downloadUrl = decode(urlMatch[1]);

      if (!downloadUrl) {
        const anyUrl = text.match(/(https?:\/\/[^\s<>"]+)/)?.[1];
        if (anyUrl) downloadUrl = decode(anyUrl);
      }

      if (!downloadUrl) return EMPTY_CSV;

      if (downloadUrl.includes('schemas.xmlsoap.org')) return EMPTY_CSV;

      const dlRes = await fetch(downloadUrl);
      if (!dlRes.ok) return EMPTY_CSV;

      const buf = Buffer.from(await dlRes.arrayBuffer());
      if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4B) return EMPTY_CSV;

      try {
        const zip = new AdmZip(buf as any);
        const csvEntry = zip.getEntries().find(e => e.entryName.endsWith('.csv'));
        return csvEntry ? csvEntry.getData().toString('utf8') : EMPTY_CSV;
      } catch {
        return EMPTY_CSV;
      }
    } else if (status === 'Error') {
      throw new Error(`Bing report generation failed. Full response: ${text}`);
    }
  }

  throw new Error(`Bing report timed out after polling for account ${accountId}`);
}

function parseCsvRow(row: string): string[] {
  const values: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (const ch of row) {
    if (ch === '"') { inQuotes = !inQuotes; }
    else if (ch === ',' && !inQuotes) { values.push(cur); cur = ''; }
    else { cur += ch; }
  }
  values.push(cur);
  return values;
}

function parseCsv(csv: string): Array<Record<string, string>> {
  const lines = csv.split(/\r?\n/);
  let headerIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.includes('CampaignName') || lines[i]!.includes('Campaign name')) {
      headerIdx = i;
      break;
    }
  }
  if (headerIdx === -1) return [];

  const headers = parseCsvRow(lines[headerIdx]!).map(h => h.replace(/"/g, '').trim());
  const rows: Array<Record<string, string>> = [];

  for (let i = headerIdx + 1; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line || line.startsWith('"@') || line.startsWith('©')) continue;
    const values = parseCsvRow(line);
    if (values.length !== headers.length) continue;
    const row: Record<string, string> = {};
    headers.forEach((h, idx) => { row[h] = (values[idx] ?? '').replace(/"/g, '').trim(); });
    rows.push(row);
  }

  return rows;
}

/**
 * Fetches MTD Bing Ads campaign spend and revenue grouped by reporting label.
 * Uses Summary aggregation so the API returns one aggregated row per campaign.
 * Labels are in the CampaignLabels field (semicolon-separated); reporting_ prefix is stripped.
 *
 * Returns Map<tierName, { spend, revenue }>.
 */
export async function getBingMtdSpendByLabel(
  accountId: string,
  startDate: string,
  endDate: string,
): Promise<Map<string, LabelMetrics>> {
  const accessToken = await refreshAccessToken();

  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);

  const submitBody = `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
  <s:Header>
    <h:DeveloperToken xmlns:h="https://bingads.microsoft.com/Reporting/v13">${env.BING_ADS_DEVELOPER_TOKEN}</h:DeveloperToken>
    <h:AuthenticationToken xmlns:h="https://bingads.microsoft.com/Reporting/v13">${accessToken}</h:AuthenticationToken>
    <h:CustomerAccountId xmlns:h="https://bingads.microsoft.com/Reporting/v13">${accountId}</h:CustomerAccountId>
  </s:Header>
  <s:Body>
    <SubmitGenerateReportRequest xmlns="https://bingads.microsoft.com/Reporting/v13">
      <ReportRequest xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="CampaignPerformanceReportRequest">
        <Format>Csv</Format>
        <Language>English</Language>
        <ReportName>Elevated Spend MTD</ReportName>
        <ReturnOnlyCompleteData>false</ReturnOnlyCompleteData>
        <Aggregation>Summary</Aggregation>
        <Columns>
          <CampaignPerformanceReportColumn>CampaignName</CampaignPerformanceReportColumn>
          <CampaignPerformanceReportColumn>CampaignLabels</CampaignPerformanceReportColumn>
          <CampaignPerformanceReportColumn>Spend</CampaignPerformanceReportColumn>
          <CampaignPerformanceReportColumn>Revenue</CampaignPerformanceReportColumn>
        </Columns>
        <Scope>
          <AccountIds xmlns:a1="http://schemas.microsoft.com/2003/10/Serialization/Arrays">
            <a1:long>${accountId}</a1:long>
          </AccountIds>
        </Scope>
        <Time>
          <CustomDateRangeEnd>
            <Day>${ed}</Day>
            <Month>${em}</Month>
            <Year>${ey}</Year>
          </CustomDateRangeEnd>
          <CustomDateRangeStart>
            <Day>${sd}</Day>
            <Month>${sm}</Month>
            <Year>${sy}</Year>
          </CustomDateRangeStart>
        </Time>
      </ReportRequest>
    </SubmitGenerateReportRequest>
  </s:Body>
</s:Envelope>`;

  const submitHeaders = { 'SOAPAction': 'SubmitGenerateReport', 'Content-Type': 'text/xml; charset=utf-8' };
  const submitRes = await fetch(REPORTING_URI, { method: 'POST', headers: submitHeaders, body: submitBody });
  const submitText = await submitRes.text();

  const reportRequestId = submitText.match(/<ReportRequestId>(.*?)<\/ReportRequestId>/)?.[1];
  if (!reportRequestId) {
    console.error(`[ElevatedSpend] Bing report submit failed for ${accountId}: ${submitText.substring(0, 500)}`);
    return new Map();
  }

  const csvData = await pollAndDownloadReport(reportRequestId, accessToken, accountId);
  const rows = parseCsv(csvData);

  const labelMetrics = new Map<string, LabelMetrics>();

  for (const row of rows) {
    const labelsRaw = row['CampaignLabels'] ?? '';
    const spend = parseFloat(row['Spend']?.replace(/,/g, '') ?? '0') || 0;
    const revenue = parseFloat(row['Revenue']?.replace(/,/g, '') ?? '0') || 0;

    if (spend === 0) continue;

    const tierNames = labelsRaw
      .split(';')
      .map(l => l.trim())
      .filter(l => l.startsWith('reporting_'))
      .map(l => l.replace('reporting_', ''));

    if (tierNames.length === 0) continue;

    for (const tierName of tierNames) {
      const existing = labelMetrics.get(tierName) ?? { spend: 0, revenue: 0 };
      existing.spend += spend;
      existing.revenue += revenue;
      labelMetrics.set(tierName, existing);
    }
  }

  return labelMetrics;
}
