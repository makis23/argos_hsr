// apps/server/src/modules/jobs/alerts/duplicate-reporting-label/services/microsoft-ads.ts
import env from '../../../../../config/env';
import AdmZip from 'adm-zip';
import { decode } from 'html-entities';
import type { CampaignLabelInfo } from '@argos/types';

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
  const data = await res.json() as {
    access_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!res.ok) {
    throw new Error(`Bing token refresh failed: ${data.error_description ?? data.error}`);
  }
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

  const headers = {
    SOAPAction: 'PollGenerateReport',
    'Content-Type': 'text/xml; charset=utf-8',
  };
  const EMPTY_CSV = 'CampaignId,CampaignName,CampaignLabels\n';

  for (let attempt = 0; attempt < 12; attempt++) {
    await new Promise(r => setTimeout(r, 5000));
    const res = await fetch(REPORTING_URI, { method: 'POST', headers, body: pollBody });
    const text = await res.text();

    const status = text.match(/<Status>(.*?)<\/Status>/)?.[1] ?? 'Pending';
    console.log(
      `[DuplicateReportingLabel] Bing poll attempt ${attempt + 1} for ${accountId}, status: ${status}`,
    );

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
      if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) return EMPTY_CSV;

      try {
        const zip = new AdmZip(buf as any);
        const csvEntry = zip.getEntries().find(e => e.entryName.endsWith('.csv'));
        return csvEntry ? csvEntry.getData().toString('utf8') : EMPTY_CSV;
      } catch {
        return EMPTY_CSV;
      }
    } else if (status === 'Error') {
      throw new Error(`Bing report generation failed for account ${accountId}`);
    }
  }

  throw new Error(`Bing report timed out after polling for account ${accountId}`);
}

function parseCsvRow(row: string): string[] {
  const values: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (const ch of row) {
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      values.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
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
    headers.forEach((h, idx) => {
      row[h] = (values[idx] ?? '').replace(/"/g, '').trim();
    });
    rows.push(row);
  }

  return rows;
}

function getYesterday(): { year: number; month: number; day: number } {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
}

export async function getCampaignsWithReportingLabels(
  accountId: string,
): Promise<CampaignLabelInfo[]> {
  const accessToken = await refreshAccessToken();
  const { year, month, day } = getYesterday();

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
        <ReportName>Duplicate Reporting Label Check</ReportName>
        <ReturnOnlyCompleteData>false</ReturnOnlyCompleteData>
        <Aggregation>Summary</Aggregation>
        <Columns>
          <CampaignPerformanceReportColumn>CampaignId</CampaignPerformanceReportColumn>
          <CampaignPerformanceReportColumn>CampaignName</CampaignPerformanceReportColumn>
          <CampaignPerformanceReportColumn>CampaignLabels</CampaignPerformanceReportColumn>
        </Columns>
        <Scope>
          <AccountIds xmlns:a1="http://schemas.microsoft.com/2003/10/Serialization/Arrays">
            <a1:long>${accountId}</a1:long>
          </AccountIds>
        </Scope>
        <Time>
          <CustomDateRangeEnd>
            <Day>${day}</Day>
            <Month>${month}</Month>
            <Year>${year}</Year>
          </CustomDateRangeEnd>
          <CustomDateRangeStart>
            <Day>${day}</Day>
            <Month>${month}</Month>
            <Year>${year}</Year>
          </CustomDateRangeStart>
        </Time>
      </ReportRequest>
    </SubmitGenerateReportRequest>
  </s:Body>
</s:Envelope>`;

  const submitHeaders = {
    SOAPAction: 'SubmitGenerateReport',
    'Content-Type': 'text/xml; charset=utf-8',
  };
  const submitRes = await fetch(REPORTING_URI, {
    method: 'POST',
    headers: submitHeaders,
    body: submitBody,
  });
  const submitText = await submitRes.text();

  const reportRequestId = submitText.match(/<ReportRequestId>(.*?)<\/ReportRequestId>/)?.[1];
  if (!reportRequestId) {
    console.error(
      `[DuplicateReportingLabel] Bing submit failed for ${accountId}: ${submitText.substring(0, 500)}`,
    );
    return [];
  }

  const csvData = await pollAndDownloadReport(reportRequestId, accessToken, accountId);
  const rows = parseCsv(csvData);

  return rows
    .map(row => {
      const labelsRaw = row['CampaignLabels'] ?? '';
      const reportingLabels = labelsRaw
        .split(';')
        .map(l => l.trim())
        .filter(l => l.startsWith('reporting_'));

      return {
        campaignId: row['CampaignId'] ?? '',
        campaignName: row['CampaignName'] ?? '',
        labels: reportingLabels,
      };
    })
    .filter(c => c.campaignName !== '');
}
