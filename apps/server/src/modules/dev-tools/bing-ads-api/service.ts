// apps/server/src/modules/dev-tools/bing-ads-api/service.ts
import env from '../../../config/env';
import { decode } from 'html-entities';
import type { BingCampaignWithLabels } from '@argos/types';
import { log } from '../../../utils/log';

import AdmZip = require('adm-zip');

interface OAuthTokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  refresh_token?: string;
  scope: string;
}


interface Label {
  Id: number;
  Name: string;
}


interface BingAdsApiCredentials {
  developerToken: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  redirectUri: string;
}

// Helper function to sleep for a specified duration
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export class BingAdsApiService {
  private credentials: BingAdsApiCredentials;

  constructor() {
    this.credentials = {
      developerToken: env.BING_ADS_DEVELOPER_TOKEN,
      clientId: env.BING_ADS_CLIENT_ID,
      clientSecret: env.BING_ADS_CLIENT_SECRET,
      refreshToken: env.BING_ADS_REFRESH_TOKEN,
      redirectUri: env.BING_ADS_REDIRECT_URI
    };

    log.info('bing-ads-api', 'BingAdsApiService initialized with credentials:');
    log.info('bing-ads-api', `  Developer Token: ${this.credentials.developerToken ? '******' : 'NOT SET'}`);
    log.info('bing-ads-api', `  Client ID: ${this.credentials.clientId || 'NOT SET'}`);
    log.info('bing-ads-api', `  Client Secret: ${this.credentials.clientSecret ? '******' : 'NOT SET'}`);
    log.info('bing-ads-api', `  Refresh Token: ${this.credentials.refreshToken ? '******' : 'NOT SET'}`);
    log.info('bing-ads-api', `  Redirect URI: ${this.credentials.redirectUri || 'NOT SET'}`);
  }

  public getAuthorizationUrl(): string {
    const authUrl = new URL('https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
    authUrl.searchParams.append('client_id', this.credentials.clientId);
    authUrl.searchParams.append('response_type', 'code');
    authUrl.searchParams.append('redirect_uri', this.credentials.redirectUri);
    authUrl.searchParams.append('scope', 'https://ads.microsoft.com/msads.manage offline_access');
    authUrl.searchParams.append('response_mode', 'query');
    authUrl.searchParams.append('state', 'random_state_string');

    log.info('bing-ads-api', `Generated Authorization URL: ${authUrl.toString()}`);
    return authUrl.toString();
  }

  public async exchangeAuthorizationCode(code: string): Promise<OAuthTokenResponse> {
    const tokenUrl = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
    const requestBody = new URLSearchParams({
      client_id: this.credentials.clientId,
      client_secret: this.credentials.clientSecret,
      code: code,
      redirect_uri: this.credentials.redirectUri,
      grant_type: 'authorization_code',
      scope: 'https://ads.microsoft.com/msads.manage offline_access'
    });

    log.info('bing-ads-api', `Attempting to exchange authorization code for tokens from: ${tokenUrl}`);

    try {
      const response = await fetch(tokenUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: requestBody
      });

      const responseText = await response.text();
      log.info('bing-ads-api', `OAuth Code Exchange Response Status: ${response.status}`);

      if (!response.ok) {
        let errorDetails = response.statusText;
        try {
          const errorJson = JSON.parse(responseText);
          if (errorJson && errorJson.error_description) {
            errorDetails = errorJson.error_description;
          } else if (errorJson && errorJson.error) {
            errorDetails = errorJson.error;
          }
        } catch (parseError) {
          log.warn('bing-ads-api', 'Could not parse OAuth error response as JSON:', parseError);
        }
        throw new Error(`Failed to exchange authorization code: ${errorDetails}`);
      }

      const data = JSON.parse(responseText) as OAuthTokenResponse;
      log.info('bing-ads-api', 'Successfully obtained new access and refresh tokens!');

      this.credentials.refreshToken = data.refresh_token || this.credentials.refreshToken;

      return data;
    } catch (error) {
      log.error('bing-ads-api', 'Error exchanging authorization code:', error);
      throw error;
    }
  }


async getAllLabels(accountId: number): Promise<{ success: boolean; data?: Label[]; error?: string }> {
  try {
    const accessToken = await this.refreshAccessToken();
    
    const soapRequest = `<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
  <s:Header>
    <h:AuthenticationToken xmlns:h="https://bingads.microsoft.com/CampaignManagement/v13">${accessToken}</h:AuthenticationToken>
    <h:DeveloperToken xmlns:h="https://bingads.microsoft.com/CampaignManagement/v13">${this.credentials.developerToken}</h:DeveloperToken>
    <h:CustomerAccountId xmlns:h="https://bingads.microsoft.com/CampaignManagement/v13">${accountId}</h:CustomerAccountId>
  </s:Header>
  <s:Body>
    <GetLabelsByIdsRequest xmlns="https://bingads.microsoft.com/CampaignManagement/v13">
      <AccountId>${accountId}</AccountId>
      <LabelIds xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:nil="true" />
    </GetLabelsByIdsRequest>
  </s:Body>
</s:Envelope>`;
    
    log.info('Bing Ads API', 'GetLabelsByIds request for account:', accountId);
    
    const response = await fetch('https://campaign.api.bingads.microsoft.com/Api/Advertiser/CampaignManagement/v13/CampaignManagementService.svc', {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset=utf-8', 'SOAPAction': 'GetLabelsByIds' },
      body: soapRequest
    });

    const responseText = await response.text();
    
    log.info('Bing Ads API', 'GetLabelsByIds response status:', response.status);
    log.info('Bing Ads API', 'GetLabelsByIds response length:', responseText.length);
    
    if (!response.ok) {
      log.error('Bing Ads API', 'HTTP error:', response.status);
      return { success: false, error: `HTTP ${response.status}` };
    }
    
    if (responseText.includes('s:Fault')) {
      const faultMatch = responseText.match(/<faultstring[^>]*>(.*?)<\/faultstring>/);
      const faultMsg = faultMatch ? faultMatch[1] : 'Unknown fault';
      log.error('Bing Ads API', 'SOAP Fault:', faultMsg);
      return { success: false, error: faultMsg };
    }

    if (!responseText.includes('<Labels')) {
      log.info('Bing Ads API', 'No <Labels element found in response - account may have no labels');
      return { success: true, data: [] };
    }
    
    const labels: Label[] = [];
    
    // Updated regex to match <Label> without namespace prefix
    const labelPattern = /<Label>(.*?)<\/Label>/gs;
    const labelMatches = [...responseText.matchAll(labelPattern)];
    
    log.info('Bing Ads API', 'Found label blocks:', labelMatches.length);
    
    for (const match of labelMatches) {
      const labelBlock = match[1];
      
      // Extract ID - try both with and without namespace
      const idMatch = labelBlock?.match(/<(?:a:)?Id>(\d+)<\/(?:a:)?Id>/);
      const id = idMatch ? parseInt(idMatch[1]!, 10) : null;
      
      // Extract Name - try multiple patterns
      let name = null;
      const nameMatch1 = labelBlock?.match(/<(?:a:)?Name>([^<]*)<\/(?:a:)?Name>/);
      
      if (nameMatch1) {
        name = decode(nameMatch1[1]!);
      }
      
      if (id && name) {
        labels.push({ Id: id, Name: name });
      }
    }
    
    log.info('Bing Ads API', 'Total labels parsed:', labels.length);
    log.info('Bing Ads API', 'First 5 labels:', labels.slice(0, 5));
    
    return { success: true, data: labels };
  } catch (error) {
    log.error('Bing Ads API', 'Exception in getAllLabels:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
}












async createLabels(accountId: number, labels: { Name: string }[]): Promise<{ success: boolean; data?: number[]; error?: string }> {
  try {
    const accessToken = await this.refreshAccessToken();
    const labelsXml = labels.map(l => `<ns:Label><ns:Name>${l.Name}</ns:Name></ns:Label>`).join('');
    const soapRequest = `<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns="https://bingads.microsoft.com/CampaignManagement/v13">
  <s:Header>
    <ns:AuthenticationToken>${accessToken}</ns:AuthenticationToken>
    <ns:DeveloperToken>${this.credentials.developerToken}</ns:DeveloperToken>
    <ns:CustomerAccountId>${accountId}</ns:CustomerAccountId>
  </s:Header>
  <s:Body>
    <ns:AddLabelsRequest>
      <ns:AccountId>${accountId}</ns:AccountId>
      <ns:Labels>${labelsXml}</ns:Labels>
    </ns:AddLabelsRequest>
  </s:Body>
</s:Envelope>`;

    log.info('Bing Ads API', 'Creating labels:', labels.map(l => l.Name));

    const response = await fetch('https://campaign.api.bingads.microsoft.com/Api/Advertiser/CampaignManagement/v13/CampaignManagementService.svc', {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset=utf-8', 'SOAPAction': 'AddLabels' },
      body: soapRequest
    });

    const responseText = await response.text();
    
    log.info('Bing Ads API', 'createLabels response status:', response.status);
    log.info('Bing Ads API', 'createLabels response (first 2000 chars):', responseText.substring(0, 2000));
    
    if (!response.ok) {
      log.error('Bing Ads API', 'HTTP error creating labels:', response.status);
      return { success: false, error: `HTTP ${response.status}` };
    }
    
    if (responseText.includes('s:Fault')) {
      const faultMatch = responseText.match(/<faultstring[^>]*>(.*?)<\/faultstring>/);
      const faultMsg = faultMatch ? faultMatch[1] : 'Unknown fault';
      log.error('Bing Ads API', 'SOAP Fault creating labels:', faultMsg);
      return { success: false, error: faultMsg };
    }
    
    // Parse created label IDs
    const labelIdMatches = [...responseText.matchAll(/<a:long[^>]*>(\d+)<\/a:long>/g)];
    const labelIds = labelIdMatches.map(match => parseInt(match[1]!, 10));

    // Check for partial errors (duplicates are OK)
    const hasDuplicateErrors = responseText.includes('CampaignServiceLabelNameDuplicate');
    if (hasDuplicateErrors) {
      log.info('Bing Ads API', 'Some labels already exist (duplicate errors) - this is expected');
    }

    log.info('Bing Ads API', 'Created label IDs:', labelIds);

    return { success: true, data: labelIds };
  } catch (error) {
    log.error('Bing Ads API', 'Exception in createLabels:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
}


async setCampaignLabelAssociations(accountId: number, campaignId: number, labelIds: number[]): Promise<{ success: boolean; error?: string }> {
  try {
    const accessToken = await this.refreshAccessToken();
    
    log.info('Bing Ads API', 'setCampaignLabelAssociations called with:', {
      accountId,
      campaignId,
      labelIds
    });
    
    const associationsXml = labelIds.map(id => `
      <ns:LabelAssociation>
        <ns:EntityId>${campaignId}</ns:EntityId>
        <ns:LabelId>${id}</ns:LabelId>
      </ns:LabelAssociation>`).join('');

    const soapRequest = `<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns="https://bingads.microsoft.com/CampaignManagement/v13">
  <s:Header>
    <ns:AuthenticationToken>${accessToken}</ns:AuthenticationToken>
    <ns:DeveloperToken>${this.credentials.developerToken}</ns:DeveloperToken>
    <ns:CustomerAccountId>${accountId}</ns:CustomerAccountId>
  </s:Header>
  <s:Body>
    <ns:SetLabelAssociationsRequest>
      <ns:EntityType>Campaign</ns:EntityType>
      <ns:LabelAssociations xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
        ${associationsXml}
      </ns:LabelAssociations>
    </ns:SetLabelAssociationsRequest>
  </s:Body>
</s:Envelope>`;


    const response = await fetch('https://campaign.api.bingads.microsoft.com/Api/Advertiser/CampaignManagement/v13/CampaignManagementService.svc', {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset=utf-8', 'SOAPAction': 'SetLabelAssociations' },
      body: soapRequest
    });
    
    const responseText = await response.text();
    
    log.info('Bing Ads API', 'SetLabelAssociations response status:', response.status);
    log.info('Bing Ads API', 'SetLabelAssociations response (first 2000 chars):', responseText.substring(0, 2000));
    
    if (!response.ok || responseText.includes('s:Fault')) {
      log.error('Bing Ads API', 'Error setting label associations:', responseText.substring(0, 500));
      return { success: false, error: 'Failed to set label associations.' };
    }

    return { success: true };
  } catch (error) {
    log.error('Bing Ads API', 'Exception in setCampaignLabelAssociations:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
}

async deleteCampaignLabelAssociations(accountId: number, campaignId: number, labelIds: number[]): Promise<{ success: boolean; error?: string }> {
  try {
    const accessToken = await this.refreshAccessToken();
    
    log.info('Bing Ads API', 'deleteCampaignLabelAssociations called with:', {
      accountId,
      campaignId,
      labelIds
    });
    
    const associationsXml = labelIds.map(id => `
      <ns:LabelAssociation>
        <ns:EntityId>${campaignId}</ns:EntityId>
        <ns:LabelId>${id}</ns:LabelId>
      </ns:LabelAssociation>`).join('');

    const soapRequest = `<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns="https://bingads.microsoft.com/CampaignManagement/v13">
  <s:Header>
    <ns:AuthenticationToken>${accessToken}</ns:AuthenticationToken>
    <ns:DeveloperToken>${this.credentials.developerToken}</ns:DeveloperToken>
    <ns:CustomerAccountId>${accountId}</ns:CustomerAccountId>
  </s:Header>
  <s:Body>
    <ns:DeleteLabelAssociationsRequest>
      <ns:EntityType>Campaign</ns:EntityType>
      <ns:LabelAssociations xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
        ${associationsXml}
      </ns:LabelAssociations>
    </ns:DeleteLabelAssociationsRequest>
  </s:Body>
</s:Envelope>`;


    const response = await fetch('https://campaign.api.bingads.microsoft.com/Api/Advertiser/CampaignManagement/v13/CampaignManagementService.svc', {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset=utf-8', 'SOAPAction': 'DeleteLabelAssociations' },
      body: soapRequest
    });
    
    const responseText = await response.text();
    
    log.info('Bing Ads API', 'DeleteLabelAssociations response status:', response.status);
    log.info('Bing Ads API', 'DeleteLabelAssociations response (first 2000 chars):', responseText.substring(0, 2000));
    
    if (!response.ok || responseText.includes('s:Fault')) {
      log.error('Bing Ads API', 'Error deleting label associations:', responseText.substring(0, 500));
      return { success: false, error: 'Failed to delete label associations.' };
    }

    return { success: true };
  } catch (error) {
    log.error('Bing Ads API', 'Exception in deleteCampaignLabelAssociations:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
}

async getLabelsByNames(accountId: number, labelNames: string[]): Promise<{ success: boolean; data?: Map<string, number>; error?: string }> {
  try {
    log.info('Bing Ads API', 'Getting label IDs for names:', labelNames);
    
    const allLabelsResult = await this.getAllLabels(accountId);
    
    if (!allLabelsResult.success || !allLabelsResult.data) {
      return { success: false, error: 'Failed to fetch account labels' };
    }
    
    const labelMap = new Map<string, number>();
    
    allLabelsResult.data.forEach(label => {
      if (labelNames.includes(label.Name)) {
        labelMap.set(label.Name, label.Id);
      }
    });
    
    log.info('Bing Ads API', 'Found label IDs:', Array.from(labelMap.entries()));
    
    return { success: true, data: labelMap };
  } catch (error) {
    log.error('Bing Ads API', 'Error in getLabelsByNames:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
}


















  public async refreshAccessToken(): Promise<string> {
    const tokenUrl = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
    const requestBody = new URLSearchParams({
      client_id: this.credentials.clientId,
      client_secret: this.credentials.clientSecret,
      refresh_token: this.credentials.refreshToken,
      grant_type: 'refresh_token',
      scope: 'https://ads.microsoft.com/msads.manage offline_access'
    });

    try {
      const response = await fetch(tokenUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: requestBody
      });

      const data = await response.json() as { error?: string; error_description?: string; access_token?: string };
      if (!response.ok) {
        throw new Error(`Failed to refresh token: ${data.error_description || data.error}`);
      }

      return data.access_token!;
    } catch (error) {
      log.error('bing-ads-api', 'Error refreshing access token:', error);
      throw error;
    }
  }


/**
 * Get performance report with custom metrics and dimensions
 */
async getPerformanceReport(
  accountId: string,
  startDate: string,
  endDate: string,
  metrics: string[],
  dimensions: string[]
): Promise<any> {
  try {
    const accessToken = await this.refreshAccessToken();

    const [startYear, startMonth, startDay] = startDate.split('-').map(num => parseInt(num, 10));
    const [endYear, endMonth, endDay] = endDate.split('-').map(num => parseInt(num, 10));

    const timeElement = `
      <Time>
        <CustomDateRangeEnd>
          <Day>${endDay}</Day>
          <Month>${endMonth}</Month>
          <Year>${endYear}</Year>
        </CustomDateRangeEnd>
        <CustomDateRangeStart>
          <Day>${startDay}</Day>
          <Month>${startMonth}</Month>
          <Year>${startYear}</Year>
        </CustomDateRangeStart>
      </Time>`;

    // Build columns XML from metrics and dimensions
    const columnsXml = [...dimensions, ...metrics]
      .map(col => `<CampaignPerformanceReportColumn>${col}</CampaignPerformanceReportColumn>`)
      .join('\n          ');

    const submitRequest = `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
  <s:Header>
    <h:DeveloperToken xmlns:h="https://bingads.microsoft.com/Reporting/v13">${this.credentials.developerToken}</h:DeveloperToken>
    <h:AuthenticationToken xmlns:h="https://bingads.microsoft.com/Reporting/v13">${accessToken}</h:AuthenticationToken>
    <h:CustomerAccountId xmlns:h="https://bingads.microsoft.com/Reporting/v13">${accountId}</h:CustomerAccountId>
  </s:Header>
  <s:Body>
    <SubmitGenerateReportRequest xmlns="https://bingads.microsoft.com/Reporting/v13">
      <ReportRequest xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="CampaignPerformanceReportRequest">
        <Format>Csv</Format>
        <Language>English</Language>
        <ReportName>Custom Performance Report</ReportName>
        <ReturnOnlyCompleteData>false</ReturnOnlyCompleteData>
        <Aggregation>Daily</Aggregation>
        <Columns>
          ${columnsXml}
        </Columns>
        <Scope>
          <AccountIds xmlns:a1="http://schemas.microsoft.com/2003/10/Serialization/Arrays">
            <a1:long>${accountId}</a1:long>
          </AccountIds>
        </Scope>${timeElement}
      </ReportRequest>
    </SubmitGenerateReportRequest>
  </s:Body>
</s:Envelope>`;

    const headers = {
      'SOAPAction': 'SubmitGenerateReport',
      'Content-Type': 'text/xml; charset=utf-8'
    };

    const uri = "https://reporting.api.bingads.microsoft.com/Api/Advertiser/Reporting/v13/ReportingService.svc";

    log.info('BingAds', `Submitting custom performance report for account ${accountId}`);

    const submitResponse = await fetch(uri, { method: 'POST', headers, body: submitRequest });
    const submitResponseText = await submitResponse.text();

    const reportRequestIdMatch = submitResponseText.match(/<ReportRequestId>(.*?)<\/ReportRequestId>/);
    const reportRequestId = reportRequestIdMatch ? reportRequestIdMatch[1] : null;

    if (!reportRequestId) {
      const errorMatch = submitResponseText.match(/<s:Fault>(.*?)<\/s:Fault>/s);
      if (errorMatch) {
        log.error('BingAds', 'SOAP Fault in submit response:', errorMatch[0]);
      }
      throw new Error(`Could not get ReportRequestId from submission response: ${submitResponseText}`);
    }

    log.info('BingAds', `Custom report request submitted successfully. Request ID: ${reportRequestId}`);

    const reportData = await this.pollAndDownloadReport(reportRequestId, accessToken, accountId);

    return {
      success: true,
      data: reportData
    };
  } catch (error) {
    log.error('BingAds', 'Error in getPerformanceReport:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error occurred'
    };
  }
}









  private async pollAndDownloadReport(reportRequestId: string, accessToken: string, accountId: string): Promise<string> {
    const pollRequest = `<?xml version="1.0" encoding="utf-8"?>
  <s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
    <s:Header>
      <h:DeveloperToken xmlns:h="https://bingads.microsoft.com/Reporting/v13">${this.credentials.developerToken}</h:DeveloperToken>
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
      'SOAPAction': 'PollGenerateReport',
      'Content-Type': 'text/xml; charset=utf-8'
    };
  
    const uri = "https://reporting.api.bingads.microsoft.com/Api/Advertiser/Reporting/v13/ReportingService.svc";
  
    for (let i = 0; i < 10; i++) {
      log.info('bing-ads-api', `Polling for report... Attempt ${i + 1}`);
      const response = await fetch(uri, { method: 'POST', headers, body: pollRequest });
      const responseText = await response.text();
  
      const statusMatch = responseText.match(/<Status>(.*?)<\/Status>/);
      const status = statusMatch ? statusMatch[1] : 'Error';
  
      log.info('bing-ads-api', `Report status: ${status}`);
  
      if (status === 'Success') {
        // Try multiple regex patterns to extract the download URL
        let downloadUrl: string | null = null;
        
        // Pattern 1: Standard ReportDownloadUrl tag
        const downloadUrlMatch1 = responseText.match(/<ReportDownloadUrl>(.*?)<\/ReportDownloadUrl>/);
        if (downloadUrlMatch1 && downloadUrlMatch1[1]) {
          downloadUrl = downloadUrlMatch1[1];
        }
        
        // Pattern 2: Try with namespace prefix
        if (!downloadUrl) {
          const downloadUrlMatch2 = responseText.match(/<.*?:?ReportDownloadUrl>(.*?)<\/.*?:?ReportDownloadUrl>/);
          if (downloadUrlMatch2 && downloadUrlMatch2[1]) {
            downloadUrl = downloadUrlMatch2[1];
          }
        }
  
        // Pattern 3: Log full response to debug
        if (!downloadUrl) {
          log.info('BingAds', 'Full poll response for debugging:', responseText);
          
          // Try to extract any URL-like string from the response
          const urlPattern = /(https?:\/\/[^\s<>"]+)/g;
          const urls = responseText.match(urlPattern);
          if (urls && urls.length > 0) {
            log.info('BingAds', 'Found URLs in response:', urls);
            downloadUrl = urls[0] || null;
          }
        }
  
        if (downloadUrl) {
          const decodedUrl = decode(downloadUrl);
          
          // Check if the URL is actually a SOAP envelope (indicates no data)
          if (decodedUrl.includes('schemas.xmlsoap.org') || decodedUrl.includes('soap/envelope')) {
            log.info('BingAds', 'Report contains no data (SOAP envelope URL), returning empty CSV');
            // Return empty CSV with just headers
            return 'Time period,Campaign name,Campaign Labels,Impressions,Clicks,Spend,Conversions,Revenue\n';
          }
          
          log.info('bing-ads-api', 'Report ready, downloading from (decoded URL):', decodedUrl);
  
          const reportResponse = await fetch(decodedUrl);
  
          if (!reportResponse.ok) {
            const errorText = await reportResponse.text();
            log.error('bing-ads-api', 'Downloaded report file contains an error or is not accessible:', errorText);
            // Check if it's a 404 or similar - might mean no data
            if (reportResponse.status === 404) {
              log.info('BingAds', 'Report file not found (404), assuming no data, returning empty CSV');
              return 'Time period,Campaign name,Campaign Labels,Impressions,Clicks,Spend,Conversions,Revenue\n';
            }
            throw new Error('Failed to download the report file. The resource was not found or the URL expired.');
          }
  
          const zipArrayBuffer = await reportResponse.arrayBuffer();
          const zipBuffer = Buffer.from(zipArrayBuffer);
          
          // Check if the buffer is actually a valid ZIP file
          // ZIP files start with 'PK' (0x504B)
          if (zipBuffer.length < 4 || zipBuffer[0] !== 0x50 || zipBuffer[1] !== 0x4B) {
            log.info('BingAds', 'Downloaded file is not a valid ZIP (no PK header), assuming no data');
            // Check if it's XML/SOAP error
            const bufferText = zipBuffer.toString('utf8', 0, Math.min(1000, zipBuffer.length));
            if (bufferText.includes('soap') || bufferText.includes('xml') || bufferText.includes('Envelope')) {
              log.info('BingAds', 'File contains SOAP/XML, returning empty CSV');
              return 'Time period,Campaign name,Campaign Labels,Impressions,Clicks,Spend,Conversions,Revenue\n';
            }
            throw new Error('Downloaded file is not a valid ZIP archive');
          }
          
          try {
            const zip = new AdmZip(zipBuffer as any);
            const zipEntries = zip.getEntries();
            const csvEntry = zipEntries.find(entry => entry.entryName.endsWith('.csv'));
  
            if (!csvEntry) {
              log.info('BingAds', 'No CSV file found in ZIP, returning empty CSV');
              return 'Time period,Campaign name,Campaign Labels,Impressions,Clicks,Spend,Conversions,Revenue\n';
            }
  
            const csvData = csvEntry.getData().toString('utf8');
            log.info('bing-ads-api', 'Report unzipped and CSV data extracted successfully.');
            return csvData;
          } catch (zipError) {
            log.error('BingAds', 'Error extracting ZIP file:', zipError);
            log.info('BingAds', 'Assuming no data, returning empty CSV');
            return 'Time period,Campaign name,Campaign Labels,Impressions,Clicks,Spend,Conversions,Revenue\n';
          }
  
        } else {
          log.error('BingAds', 'Report status is Success, but no download URL was found in response');
          throw new Error('Report status is Success, but no download URL was found.');
        }
      } else if (status === 'Error') {
        throw new Error(`Report generation failed. Full response: ${responseText}`);
      }
  
      await sleep(5000);
    }
  
    throw new Error('Report generation timed out after several polling attempts.');
  }


// apps/server/src/modules/dev-tools/bing-ads-api/service.ts

public async getCampaignPerformance(
  accountId: string, 
  startDate?: string, 
  endDate?: string,
  // MODIFICATION: Add new parameter for aggregation level
  aggregationLevel: 'Daily' | 'Hourly' = 'Daily' 
): Promise<any> {
  const accessToken = await this.refreshAccessToken();

  // Build the time element based on whether custom dates are provided
  let timeElement = '';
  if (startDate && endDate) {
    // Parse dates and create Date objects for custom range
    const [startYear, startMonth, startDay] = startDate.split('-').map(num => parseInt(num, 10));
    const [endYear, endMonth, endDay] = endDate.split('-').map(num => parseInt(num, 10));

    timeElement = `
      <Time>
       
        <CustomDateRangeEnd>
          <Day>${endDay}</Day>
          <Month>${endMonth}</Month>
          <Year>${endYear}</Year>
        </CustomDateRangeEnd>
        <CustomDateRangeStart>
        <Day>${startDay}</Day>
        <Month>${startMonth}</Month>
        <Year>${startYear}</Year>
      </CustomDateRangeStart>
      </Time>`;
  } 

  // MODIFICATION: Build columns list dynamically
  const columns = [
    'TimePeriod',
    'CampaignId', // Required by SharedMicrosoftAdsService
    'CampaignName',
    'Impressions',
    'Clicks',
    'Spend',
    'Conversions',
    'Revenue'
  ];

  if (aggregationLevel === 'Hourly') {
    columns.push('HourOfDay');
  }
  
  const columnsXml = columns.map(col => `<CampaignPerformanceReportColumn>${col}</CampaignPerformanceReportColumn>`).join('\n          ');

  const submitRequest = `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
<s:Header>
  <h:DeveloperToken xmlns:h="https://bingads.microsoft.com/Reporting/v13">${this.credentials.developerToken}</h:DeveloperToken>
  <h:AuthenticationToken xmlns:h="https://bingads.microsoft.com/Reporting/v13">${accessToken}</h:AuthenticationToken>
  <h:CustomerAccountId xmlns:h="https://bingads.microsoft.com/Reporting/v13">${accountId}</h:CustomerAccountId>
</s:Header>
<s:Body>
  <SubmitGenerateReportRequest xmlns="https://bingads.microsoft.com/Reporting/v13">
    <ReportRequest xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="CampaignPerformanceReportRequest">
      <Format>Csv</Format>
      <Language>English</Language>
      <ReportName>Campaign Performance Report</ReportName>
      <ReturnOnlyCompleteData>false</ReturnOnlyCompleteData>
      
      <!-- MODIFICATION: Use dynamic aggregation level -->
      <Aggregation>${aggregationLevel}</Aggregation>
      
      <Columns>
        <!-- MODIFICATION: Use dynamic columns XML -->
        ${columnsXml}
      </Columns>
      <Scope>
        <AccountIds xmlns:a1="http://schemas.microsoft.com/2003/10/Serialization/Arrays">
          <a1:long>${accountId}</a1:long>
        </AccountIds>
      </Scope>${timeElement}
    </ReportRequest>
  </SubmitGenerateReportRequest>
</s:Body>
</s:Envelope>`;

  const headers = {
    'SOAPAction': 'SubmitGenerateReport',
    'Content-Type': 'text/xml; charset=utf-8'
  };

  const uri = "https://reporting.api.bingads.microsoft.com/Api/Advertiser/Reporting/v13/ReportingService.svc";

  // MODIFICATION: Update log message
  log.info('bing-ads-api', `Submitting report request for account ${accountId} from ${startDate || 'default'} to ${endDate || 'default'} with aggregation: ${aggregationLevel}`);

  try {
    const submitResponse = await fetch(uri, { method: 'POST', headers, body: submitRequest });
    const submitResponseText = await submitResponse.text();

    const reportRequestIdMatch = submitResponseText.match(/<ReportRequestId>(.*?)<\/ReportRequestId>/);
    const reportRequestId = reportRequestIdMatch ? reportRequestIdMatch[1] : null;

    if (!reportRequestId) {
      // Check for errors in the response
      const errorMatch = submitResponseText.match(/<s:Fault>(.*?)<\/s:Fault>/s);
      if (errorMatch) {
        log.error('bing-ads-api', 'SOAP Fault in submit response:', errorMatch[0]);
      }
      throw new Error(`Could not get ReportRequestId from submission response: ${submitResponseText}`);
    }

    log.info('bing-ads-api', `Report request submitted successfully. Request ID: ${reportRequestId}`);

    const reportData = await this.pollAndDownloadReport(reportRequestId, accessToken, accountId);

    return {
      success: true,
      status: 200,
      data: reportData, // The actual CSV data
      accountId: accountId,
      dateRange: {
        start: startDate || "Last 7 Days",
        end: endDate || ""
      }
    };
  } catch (error) {
    log.error('bing-ads-api', 'Error in getCampaignPerformance:', error);
    throw error;
  }
}








async getLabelIdsByNames(accountId: number, labelNames: string[]): Promise<{ success: boolean; data?: Array<{ name: string; id: number }>; error?: string }> {
  try {
    log.info('Bing Ads API', 'Getting label IDs for names:', labelNames);
    
    const accessToken = await this.refreshAccessToken();
    
  
    const endDate = new Date();
    const startDate = new Date();
    startDate.setDate(endDate.getDate() - 7);
    
    const reportResult = await this.getCampaignPerformanceWithLabels(
      String(accountId),
      startDate.toISOString().split('T')[0]!,
      endDate.toISOString().split('T')[0]!
    );
    
    if (!reportResult.success || !reportResult.data) {
      log.error('Bing Ads API', 'Failed to get campaign report for label lookup');
      return { success: false, error: 'Could not fetch campaign data to find label IDs' };
    }
    
    // Parse the CSV to find campaigns with these labels
    const csvData = reportResult.data;
    const lines = csvData.split(/\r?\n/);
    let headerIndex = -1;
    
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]!.trim().startsWith('"TimePeriod"')) {
        headerIndex = i;
        break;
      }
    }
    
    if (headerIndex === -1) {
      return { success: false, error: 'Could not parse campaign report' };
    }
    
    const headers = lines[headerIndex]!.replace(/"/g, '').split(',');
    const labelIndex = headers.indexOf('CampaignLabels');
    
    if (labelIndex === -1) {
      return { success: false, error: 'CampaignLabels column not found in report' };
    }
    
    // Collect all unique labels from all campaigns
    const allLabelsMap = new Map<string, boolean>();
    
    for (let i = headerIndex + 1; i < lines.length; i++) {
      const line = lines[i]!.trim();
      if (!line || line.startsWith('"@') || line.startsWith('©')) continue;
      
      const values = this.parseCsvRow(line);
      const labelsString = values[labelIndex] || '';
      const labels = labelsString.split(';').map(l => l.trim()).filter(l => l.length > 0);
      
      labels.forEach(label => allLabelsMap.set(label, true));
    }
    
    log.info('Bing Ads API', 'Found labels in campaigns:', Array.from(allLabelsMap.keys()));
    
    
    
    return { success: false, error: 'GetLabelsByAccountId returns async 202 - cannot get label IDs synchronously' };
    
  } catch (error) {
    log.error('Bing Ads API', 'Error in getLabelIdsByNames:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
}

private parseCsvRow(rowString: string): string[] {
  const values: string[] = [];
  let currentVal = '';
  let inQuotes = false;

  for (let i = 0; i < rowString.length; i++) {
    const char = rowString[i];

    if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === ',' && !inQuotes) {
      values.push(currentVal);
      currentVal = '';
    } else {
      currentVal += char;
    }
  }
  values.push(currentVal);

  return values;
}
















  /**
   * Builds the SOAP envelope for a CampaignPerformanceReportRequest.
   *
   * Extracted so getCampaignPerformanceWithLabels and
   * getCampaignPerformanceWithImpressionShare share one request shape. The
   * generated XML is byte-identical to the original inline version — see the
   * equivalence check in the task notes. Aggregation stays a parameter because
   * Bing rejects impression-share columns with Hourly aggregation, so the two
   * callers legitimately differ here.
   */
  private buildCampaignPerformanceReportRequest(params: {
    accountId: string;
    accessToken: string;
    startDate: string;
    endDate: string;
    columns: string[];
    aggregation: string;
    reportName: string;
  }): string {
    const { accountId, accessToken, startDate, endDate, columns, aggregation, reportName } = params;

    const [startYear, startMonth, startDay] = startDate.split('-').map((num) => parseInt(num, 10));
    const [endYear, endMonth, endDay] = endDate.split('-').map((num) => parseInt(num, 10));

    const timeElement = `
      <Time>
        <CustomDateRangeEnd>
          <Day>${endDay}</Day>
          <Month>${endMonth}</Month>
          <Year>${endYear}</Year>
        </CustomDateRangeEnd>
        <CustomDateRangeStart>
          <Day>${startDay}</Day>
          <Month>${startMonth}</Month>
          <Year>${startYear}</Year>
        </CustomDateRangeStart>
      </Time>`;

    const columnsXml = columns
      .map((col) => `<CampaignPerformanceReportColumn>${col}</CampaignPerformanceReportColumn>`)
      .join('\n          ');

    return `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
  <s:Header>
    <h:DeveloperToken xmlns:h="https://bingads.microsoft.com/Reporting/v13">${this.credentials.developerToken}</h:DeveloperToken>
    <h:AuthenticationToken xmlns:h="https://bingads.microsoft.com/Reporting/v13">${accessToken}</h:AuthenticationToken>
    <h:CustomerAccountId xmlns:h="https://bingads.microsoft.com/Reporting/v13">${accountId}</h:CustomerAccountId>
  </s:Header>
  <s:Body>
    <SubmitGenerateReportRequest xmlns="https://bingads.microsoft.com/Reporting/v13">
      <ReportRequest xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="CampaignPerformanceReportRequest">
        <Format>Csv</Format>
        <Language>English</Language>
        <ReportName>${reportName}</ReportName>
        <ReturnOnlyCompleteData>false</ReturnOnlyCompleteData>
        
        <Aggregation>${aggregation}</Aggregation>
        
        <Columns>
          ${columnsXml}
        </Columns>
        <Scope>
          <AccountIds xmlns:a1="http://schemas.microsoft.com/2003/10/Serialization/Arrays">
            <a1:long>${accountId}</a1:long>
          </AccountIds>
        </Scope>${timeElement}
      </ReportRequest>
    </SubmitGenerateReportRequest>
  </s:Body>
</s:Envelope>`;
  }

  /**
   * Get campaign performance data with labels, retrying transient failures.
   *
   * A report submission that fails is not retried by the request/poll cycle itself, so a
   * single bad response used to cost a caller its Microsoft data outright — on 2026-08-03
   * the reporting API rejected label-bearing requests for about three hours and every
   * consumer of this method silently lost Microsoft for the day.
   *
   * Retries are here rather than in each caller because this is a transport concern and
   * the callers are many. Note the cost on the failure path: a genuine outage now takes
   * the backoff (~6s) before reporting failure, which UI callers will feel as a slower
   * error. Callers must still handle a false return — retries reduce transient failures,
   * they do not eliminate them.
   */
  async getCampaignPerformanceWithLabels(
    accountId: string,
    startDate: string,
    endDate: string,
    aggregationLevel: 'Daily' | 'Hourly' = 'Daily',
    attempts = 3,
  ): Promise<{ success: boolean; data?: string; error?: string }> {
    let last: { success: boolean; data?: string; error?: string } = {
      success: false,
      error: 'no attempts made',
    };

    for (let attempt = 1; attempt <= attempts; attempt++) {
      last = await this.fetchCampaignPerformanceWithLabelsOnce(
        accountId,
        startDate,
        endDate,
        aggregationLevel,
      );

      if (last.success) return last;

      // Only retry what retrying can fix. "Success with no download URL" is Bing's answer
      // for an account with no rows in the window — a settled outcome, so retrying it just
      // spends two more report requests per empty account to reach the same result.
      if (last.error?.includes('no download URL')) {
        log.info('BingAds', `Labels report for account ${accountId} reports no rows; not retrying.`);
        return last;
      }

      log.warn('BingAds', `Labels report attempt ${attempt}/${attempts} failed for account ${accountId}: ${last.error}`);

      if (attempt < attempts) {
        await sleep(attempt * 2000); // 2s, then 4s
      }
    }

    return last;
  }

/**
 * Get campaign performance data with labels for a specific account and date range
 */
private async fetchCampaignPerformanceWithLabelsOnce(
  accountId: string,
  startDate: string,
  endDate: string,

  aggregationLevel: 'Daily' | 'Hourly' = 'Daily'
): Promise<{ success: boolean; data?: string; error?: string }> {
  try {
    log.info('BingAds', `Getting campaign performance with labels for account ${accountId} from ${startDate} to ${endDate} (Aggregation: ${aggregationLevel})`);
    
    const accessToken = await this.refreshAccessToken();

    const columns = [
      'TimePeriod',
      'CampaignId',
      'CampaignName',
      'CampaignLabels',
      'Impressions',
      'Clicks',
      'Spend',
      'Conversions',
      'Revenue'
    ];

    const submitRequest = this.buildCampaignPerformanceReportRequest({
      accountId,
      accessToken,
      startDate,
      endDate,
      columns,
      aggregation: aggregationLevel,
      reportName: 'Campaign Performance Report With Labels',
    });

    const headers = {
      'SOAPAction': 'SubmitGenerateReport',
      'Content-Type': 'text/xml; charset=utf-8'
    };

    const uri = "https://reporting.api.bingads.microsoft.com/Api/Advertiser/Reporting/v13/ReportingService.svc";

    log.info('BingAds', `Submitting report request with labels for account ${accountId} with date range: ${startDate} to ${endDate}, Aggregation: ${aggregationLevel}`);

    try {
      const submitResponse = await fetch(uri, { method: 'POST', headers, body: submitRequest });
      const submitResponseText = await submitResponse.text();

      const reportRequestIdMatch = submitResponseText.match(/<ReportRequestId>(.*?)<\/ReportRequestId>/);
      const reportRequestId = reportRequestIdMatch ? reportRequestIdMatch[1] : null;

      if (!reportRequestId) {
        const errorMatch = submitResponseText.match(/<s:Fault>(.*?)<\/s:Fault>/s);
        if (errorMatch) {
          log.error('BingAds', 'SOAP Fault in submit response:', errorMatch[0]);
        }
        throw new Error(`Could not get ReportRequestId from submission response: ${submitResponseText}`);
      }

      log.info('BingAds', `Report with labels request submitted successfully. Request ID: ${reportRequestId}`);

      const reportData = await this.pollAndDownloadReport(reportRequestId, accessToken, accountId);

      return {
        success: true,
        data: reportData
      };
    } catch (error) {
      log.error('BingAds', 'Error in getCampaignPerformanceWithLabels:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error occurred'
      };
    }
  } catch (error) {
    log.error('BingAds', 'Error getting campaign performance with labels:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error occurred'
    };
  }
}

  /**
   * Campaign performance including search impression share.
   *
   * Aggregation is pinned to Daily: Bing rejects impression-share columns when
   * Aggregation is Hourly, and SameDaySpendService calls the sibling label method
   * with 'Hourly'. Keeping this method's aggregation fixed keeps that constraint
   * local to the code that has it.
   */
  async getCampaignPerformanceWithImpressionShare(
    accountId: string,
    startDate: string,
    endDate: string
  ): Promise<{ success: boolean; data?: string; error?: string }> {
    try {
      log.info('BingAds', `Getting campaign impression share for account ${accountId} from ${startDate} to ${endDate}`);

      const accessToken = await this.refreshAccessToken();

      const submitRequest = this.buildCampaignPerformanceReportRequest({
        accountId,
        accessToken,
        startDate,
        endDate,
        columns: [
          'TimePeriod',
          'CampaignId',
          'CampaignName',
          'CampaignLabels',
          'Spend',
          'ImpressionSharePercent',
          'ImpressionLostToRankAggPercent',
          'ImpressionLostToBudgetPercent',
        ],
        aggregation: 'Daily',
        reportName: 'Campaign Impression Share Report',
      });

      const headers = {
        'SOAPAction': 'SubmitGenerateReport',
        'Content-Type': 'text/xml; charset=utf-8',
      };

      const uri = 'https://reporting.api.bingads.microsoft.com/Api/Advertiser/Reporting/v13/ReportingService.svc';

      const submitResponse = await fetch(uri, { method: 'POST', headers, body: submitRequest });
      const submitResponseText = await submitResponse.text();

      const reportRequestIdMatch = submitResponseText.match(/<ReportRequestId>(.*?)<\/ReportRequestId>/);
      const reportRequestId = reportRequestIdMatch ? reportRequestIdMatch[1] : null;

      if (!reportRequestId) {
        const errorMatch = submitResponseText.match(/<s:Fault>(.*?)<\/s:Fault>/s);
        if (errorMatch) log.error('BingAds', 'SOAP Fault in impression share submit:', errorMatch[0]);
        throw new Error(`Could not get ReportRequestId from impression share submission: ${submitResponseText}`);
      }

      const reportData = await this.pollAndDownloadReport(reportRequestId, accessToken, accountId);
      return { success: true, data: reportData };
    } catch (error) {
      log.error('BingAds', 'Error in getCampaignPerformanceWithImpressionShare:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error occurred' };
    }
  }

  /**
   * Product performance broken out by one or more of the shopping feed's own fields —
   * ProductType1..5, ProductCategory1..5, CustomLabel0..4, Brand.
   *
   * This is deliberately NOT getProductPerformance above, which reports the
   * ProductGroup bid-tree partition path — a product of how someone subdivided the
   * campaign, not of the feed. The columns here are the same feed values Google exposes
   * as segments.product_type_lN and friends, so the two platforms can be grouped
   * together.
   *
   * Daily aggregation with TimePeriod, because callers apply per-day conversion-lag
   * factors. Note that Microsoft returns the feed's original casing here while the
   * Google Ads API lowercases the same values.
   *
   * `dimensionColumns` is supplied by the caller and must come from a fixed allow-list —
   * it is interpolated into the report request, so an unvalidated value would reach the
   * Bing API verbatim.
   */
  async getProductDimensionPerformance(
    accountId: string,
    startDate: string,
    endDate: string,
    dimensionColumns: string[]
  ): Promise<{ success: boolean; data?: string; error?: string }> {
    try {
      log.info('BingAds', `Getting product dimensions [${dimensionColumns.join(', ')}] for account ${accountId} ` +
        `from ${startDate} to ${endDate}`);

      const accessToken = await this.refreshAccessToken();

      const [startYear, startMonth, startDay] = startDate.split('-').map((num) => parseInt(num, 10));
      const [endYear, endMonth, endDay] = endDate.split('-').map((num) => parseInt(num, 10));

      const columns = [
        'TimePeriod',
        ...dimensionColumns,
        'Impressions',
        'Clicks',
        'Spend',
        'Conversions',
        'Revenue',
      ]
        .map((col) => `<ProductDimensionPerformanceReportColumn>${col}</ProductDimensionPerformanceReportColumn>`)
        .join('\n          ');

      // Element order inside <Time> is load-bearing: the v13 schema declares
      // CustomDateRangeEnd before CustomDateRangeStart, and the service rejects the
      // request outright ('invalid custom date range end') when they are swapped.
      const submitRequest = `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
  <s:Header>
    <h:DeveloperToken xmlns:h="https://bingads.microsoft.com/Reporting/v13">${this.credentials.developerToken}</h:DeveloperToken>
    <h:AuthenticationToken xmlns:h="https://bingads.microsoft.com/Reporting/v13">${accessToken}</h:AuthenticationToken>
    <h:CustomerAccountId xmlns:h="https://bingads.microsoft.com/Reporting/v13">${accountId}</h:CustomerAccountId>
  </s:Header>
  <s:Body>
    <SubmitGenerateReportRequest xmlns="https://bingads.microsoft.com/Reporting/v13">
      <ReportRequest xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="ProductDimensionPerformanceReportRequest">
        <Format>Csv</Format>
        <Language>English</Language>
        <ReportName>Product Dimension Performance Report</ReportName>
        <ReturnOnlyCompleteData>false</ReturnOnlyCompleteData>
        <Aggregation>Daily</Aggregation>
        <Columns>
          ${columns}
        </Columns>
        <Scope>
          <AccountIds xmlns:a1="http://schemas.microsoft.com/2003/10/Serialization/Arrays">
            <a1:long>${accountId}</a1:long>
          </AccountIds>
        </Scope>
        <Time>
          <CustomDateRangeEnd>
            <Day>${endDay}</Day>
            <Month>${endMonth}</Month>
            <Year>${endYear}</Year>
          </CustomDateRangeEnd>
          <CustomDateRangeStart>
            <Day>${startDay}</Day>
            <Month>${startMonth}</Month>
            <Year>${startYear}</Year>
          </CustomDateRangeStart>
        </Time>
      </ReportRequest>
    </SubmitGenerateReportRequest>
  </s:Body>
</s:Envelope>`;

      const headers = {
        'SOAPAction': 'SubmitGenerateReport',
        'Content-Type': 'text/xml; charset=utf-8',
      };

      const uri = 'https://reporting.api.bingads.microsoft.com/Api/Advertiser/Reporting/v13/ReportingService.svc';

      const submitResponse = await fetch(uri, { method: 'POST', headers, body: submitRequest });
      const submitResponseText = await submitResponse.text();

      const reportRequestIdMatch = submitResponseText.match(/<ReportRequestId>(.*?)<\/ReportRequestId>/);
      const reportRequestId = reportRequestIdMatch ? reportRequestIdMatch[1] : null;

      if (!reportRequestId) {
        const errorMatch = submitResponseText.match(/<s:Fault>(.*?)<\/s:Fault>/s);
        if (errorMatch) log.error('BingAds', 'SOAP Fault in product-dimension submit:', errorMatch[0]);
        throw new Error(`Could not get ReportRequestId from product-dimension submission: ${submitResponseText}`);
      }

      const reportData = await this.pollAndDownloadReport(reportRequestId, accessToken, accountId);
      return { success: true, data: reportData };
    } catch (error) {
      log.error('BingAds', 'Error in getProductDimensionPerformance:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error occurred' };
    }
  }








/**
 * Get geographic performance data
 */
async getGeographicPerformance(
  accountId: string,
  startDate?: string,
  endDate?: string,
  geoType: 'city' | 'state' | 'metro' = 'city'
): Promise<any> {
  try {
    const accessToken = await this.refreshAccessToken();

    let timeElement = '';
    if (startDate && endDate) {
      const [startYear, startMonth, startDay] = startDate.split('-').map(num => parseInt(num, 10));
      const [endYear, endMonth, endDay] = endDate.split('-').map(num => parseInt(num, 10));

      timeElement = `
        <Time>
          <CustomDateRangeEnd>
            <Day>${endDay}</Day>
            <Month>${endMonth}</Month>
            <Year>${endYear}</Year>
          </CustomDateRangeEnd>
          <CustomDateRangeStart>
            <Day>${startDay}</Day>
            <Month>${startMonth}</Month>
            <Year>${startYear}</Year>
          </CustomDateRangeStart>
        </Time>`;
    }

    const locationColumn = geoType === 'city' ? 'City' : geoType === 'state' ? 'State' : 'MetroArea';

    const submitRequest = `<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
  <s:Header>
    <h:AuthenticationToken xmlns:h="https://bingads.microsoft.com/Reporting/v13">${accessToken}</h:AuthenticationToken>
    <h:DeveloperToken xmlns:h="https://bingads.microsoft.com/Reporting/v13">${this.credentials.developerToken}</h:DeveloperToken>
  </s:Header>
  <s:Body>
    <SubmitGenerateReportRequest xmlns="https://bingads.microsoft.com/Reporting/v13">
      <ReportRequest xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="CampaignPerformanceReportRequest">
        <Format>Csv</Format>
        <ReportName>Geographic Performance Report</ReportName>
        <ReturnOnlyCompleteData>false</ReturnOnlyCompleteData>
        <Aggregation>Daily</Aggregation>
        <Columns>
          <CampaignPerformanceReportColumn>TimePeriod</CampaignPerformanceReportColumn>
          <CampaignPerformanceReportColumn>CampaignName</CampaignPerformanceReportColumn>
          <CampaignPerformanceReportColumn>${locationColumn}</CampaignPerformanceReportColumn>
          <CampaignPerformanceReportColumn>LocationType</CampaignPerformanceReportColumn>
          <CampaignPerformanceReportColumn>Impressions</CampaignPerformanceReportColumn>
          <CampaignPerformanceReportColumn>Clicks</CampaignPerformanceReportColumn>
          <CampaignPerformanceReportColumn>Spend</CampaignPerformanceReportColumn>
          <CampaignPerformanceReportColumn>Conversions</CampaignPerformanceReportColumn>
          <CampaignPerformanceReportColumn>Revenue</CampaignPerformanceReportColumn>
        </Columns>
        <Scope>
          <AccountIds xmlns:a1="http://schemas.microsoft.com/2003/10/Serialization/Arrays">
            <a1:long>${accountId}</a1:long>
          </AccountIds>
        </Scope>${timeElement}
      </ReportRequest>
    </SubmitGenerateReportRequest>
  </s:Body>
</s:Envelope>`;

    const headers = {
      'SOAPAction': 'SubmitGenerateReport',
      'Content-Type': 'text/xml; charset=utf-8'
    };

    const uri = "https://reporting.api.bingads.microsoft.com/Api/Advertiser/Reporting/v13/ReportingService.svc";

    log.info('BingAds', `Submitting geographic performance report (${geoType}) for account ${accountId}`);

    try {
      const submitResponse = await fetch(uri, { method: 'POST', headers, body: submitRequest });
      const submitResponseText = await submitResponse.text();

      const reportRequestIdMatch = submitResponseText.match(/<ReportRequestId>(.*?)<\/ReportRequestId>/);
      const reportRequestId = reportRequestIdMatch ? reportRequestIdMatch[1] : null;

      if (!reportRequestId) {
        const errorMatch = submitResponseText.match(/<s:Fault>(.*?)<\/s:Fault>/s);
        if (errorMatch) {
          log.error('BingAds', 'SOAP Fault in submit response:', errorMatch[0]);
        }
        throw new Error(`Could not get ReportRequestId from submission response: ${submitResponseText}`);
      }

      log.info('BingAds', `Geographic report request submitted. Request ID: ${reportRequestId}`);

      const reportData = await this.pollAndDownloadReport(reportRequestId, accessToken, accountId);

      return {
        success: true,
        data: reportData
      };
    } catch (error) {
      log.error('BingAds', 'Error in getGeographicPerformance:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error occurred'
      };
    }
  } catch (error) {
    log.error('BingAds', 'Error getting geographic performance:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error occurred'
    };
  }
}

/**
 * Get campaign types
 */
async getCampaignTypes(
  accountId: string,
  startDate?: string,
  endDate?: string
): Promise<any> {
  try {
    const accessToken = await this.refreshAccessToken();

    let timeElement = '';
    if (startDate && endDate) {
      const [startYear, startMonth, startDay] = startDate.split('-').map(num => parseInt(num, 10));
      const [endYear, endMonth, endDay] = endDate.split('-').map(num => parseInt(num, 10));

      timeElement = `
        <Time>
          <CustomDateRangeEnd>
            <Day>${endDay}</Day>
            <Month>${endMonth}</Month>
            <Year>${endYear}</Year>
          </CustomDateRangeEnd>
          <CustomDateRangeStart>
            <Day>${startDay}</Day>
            <Month>${startMonth}</Month>
            <Year>${startYear}</Year>
          </CustomDateRangeStart>
        </Time>`;
    }

    const submitRequest = `<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
  <s:Header>
    <h:AuthenticationToken xmlns:h="https://bingads.microsoft.com/Reporting/v13">${accessToken}</h:AuthenticationToken>
    <h:DeveloperToken xmlns:h="https://bingads.microsoft.com/Reporting/v13">${this.credentials.developerToken}</h:DeveloperToken>
  </s:Header>
  <s:Body>
    <SubmitGenerateReportRequest xmlns="https://bingads.microsoft.com/Reporting/v13">
      <ReportRequest xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="CampaignPerformanceReportRequest">
        <Format>Csv</Format>
        <ReportName>Campaign Type Report</ReportName>
        <ReturnOnlyCompleteData>false</ReturnOnlyCompleteData>
        <Aggregation>Summary</Aggregation>
        <Columns>
          <CampaignPerformanceReportColumn>CampaignId</CampaignPerformanceReportColumn>
          <CampaignPerformanceReportColumn>CampaignName</CampaignPerformanceReportColumn>
          <CampaignPerformanceReportColumn>CampaignType</CampaignPerformanceReportColumn>
        </Columns>
        <Scope>
          <AccountIds xmlns:a1="http://schemas.microsoft.com/2003/10/Serialization/Arrays">
            <a1:long>${accountId}</a1:long>
          </AccountIds>
        </Scope>${timeElement}
      </ReportRequest>
    </SubmitGenerateReportRequest>
  </s:Body>
</s:Envelope>`;

    const headers = {
      'SOAPAction': 'SubmitGenerateReport',
      'Content-Type': 'text/xml; charset=utf-8'
    };

    const uri = "https://reporting.api.bingads.microsoft.com/Api/Advertiser/Reporting/v13/ReportingService.svc";

    log.info('BingAds', `Submitting campaign type report for account ${accountId}`);

    try {
      const submitResponse = await fetch(uri, { method: 'POST', headers, body: submitRequest });
      const submitResponseText = await submitResponse.text();

      const reportRequestIdMatch = submitResponseText.match(/<ReportRequestId>(.*?)<\/ReportRequestId>/);
      const reportRequestId = reportRequestIdMatch ? reportRequestIdMatch[1] : null;

      if (!reportRequestId) {
        const errorMatch = submitResponseText.match(/<s:Fault>(.*?)<\/s:Fault>/s);
        if (errorMatch) {
          log.error('BingAds', 'SOAP Fault in submit response:', errorMatch[0]);
        }
        throw new Error(`Could not get ReportRequestId from submission response: ${submitResponseText}`);
      }

      log.info('BingAds', `Campaign type report request submitted. Request ID: ${reportRequestId}`);

      const reportData = await this.pollAndDownloadReport(reportRequestId, accessToken, accountId);

      return {
        success: true,
        data: reportData
      };
    } catch (error) {
      log.error('BingAds', 'Error in getCampaignTypes:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error occurred'
      };
    }
  } catch (error) {
    log.error('BingAds', 'Error getting campaign types:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error occurred'
    };
  }
}

/**
 * Get product performance data
 */
async getProductPerformance(
  accountId: string,
  startDate?: string,
  endDate?: string
): Promise<any> {
  try {
    const accessToken = await this.refreshAccessToken();

    let timeElement = '';
    if (startDate && endDate) {
      timeElement = `
        <Time>
          <CustomDateRangeStart>
            <Day>${startDate.split('-')[2]}</Day>
            <Month>${startDate.split('-')[1]}</Month>
            <Year>${startDate.split('-')[0]}</Year>
          </CustomDateRangeStart>
          <CustomDateRangeEnd>
            <Day>${endDate.split('-')[2]}</Day>
            <Month>${endDate.split('-')[1]}</Month>
            <Year>${endDate.split('-')[0]}</Year>
          </CustomDateRangeEnd>
        </Time>`;
    }

    const submitRequest = `<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
  <s:Header>
    <h:AuthenticationToken xmlns:h="https://bingads.microsoft.com/Reporting/v13">${accessToken}</h:AuthenticationToken>
    <h:DeveloperToken xmlns:h="https://bingads.microsoft.com/Reporting/v13">${this.credentials.developerToken}</h:DeveloperToken>
  </s:Header>
  <s:Body>
    <SubmitGenerateReportRequest xmlns="https://bingads.microsoft.com/Reporting/v13">
      <ReportRequest xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="ProductPartitionPerformanceReportRequest">
        <Format>Csv</Format>
        <ReportName>Product Performance Report</ReportName>
        <ReturnOnlyCompleteData>false</ReturnOnlyCompleteData>
        <Aggregation>Daily</Aggregation>
        <Columns>
          <ProductPartitionPerformanceReportColumn>TimePeriod</ProductPartitionPerformanceReportColumn>
          <ProductPartitionPerformanceReportColumn>CampaignName</ProductPartitionPerformanceReportColumn>
          <ProductPartitionPerformanceReportColumn>ProductGroup</ProductPartitionPerformanceReportColumn>
          <ProductPartitionPerformanceReportColumn>Impressions</ProductPartitionPerformanceReportColumn>
          <ProductPartitionPerformanceReportColumn>Clicks</ProductPartitionPerformanceReportColumn>
          <ProductPartitionPerformanceReportColumn>Spend</ProductPartitionPerformanceReportColumn>
          <ProductPartitionPerformanceReportColumn>Conversions</ProductPartitionPerformanceReportColumn>
          <ProductPartitionPerformanceReportColumn>Revenue</ProductPartitionPerformanceReportColumn>
        </Columns>
        <Scope>
          <AccountIds xmlns:a1="http://schemas.microsoft.com/2003/10/Serialization/Arrays">
            <a1:long>${accountId}</a1:long>
          </AccountIds>
        </Scope>${timeElement}
      </ReportRequest>
    </SubmitGenerateReportRequest>
  </s:Body>
</s:Envelope>`;

    const headers = {
      'SOAPAction': 'SubmitGenerateReport',
      'Content-Type': 'text/xml; charset=utf-8'
    };

    const uri = "https://reporting.api.bingads.microsoft.com/Api/Advertiser/Reporting/v13/ReportingService.svc";

    log.info('BingAds', `Submitting product performance report for account ${accountId}`);

    try {
      const submitResponse = await fetch(uri, { method: 'POST', headers, body: submitRequest });
      const submitResponseText = await submitResponse.text();

      const reportRequestIdMatch = submitResponseText.match(/<ReportRequestId>(.*?)<\/ReportRequestId>/);
      const reportRequestId = reportRequestIdMatch ? reportRequestIdMatch[1] : null;

      if (!reportRequestId) {
        const errorMatch = submitResponseText.match(/<s:Fault>(.*?)<\/s:Fault>/s);
        if (errorMatch) {
          log.error('BingAds', 'SOAP Fault in submit response:', errorMatch[0]);
        }
        throw new Error(`Could not get ReportRequestId from submission response: ${submitResponseText}`);
      }

      log.info('BingAds', `Product performance report request submitted. Request ID: ${reportRequestId}`);

      const reportData = await this.pollAndDownloadReport(reportRequestId, accessToken, accountId);

      return {
        success: true,
        data: reportData
      };
    } catch (error) {
      log.error('BingAds', 'Error in getProductPerformance:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error occurred'
      };
    }
  } catch (error) {
    log.error('BingAds', 'Error getting product performance:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error occurred'
    };
  }}
private async getAuthToken(): Promise<string> {
  return await this.refreshAccessToken();
}


async getCampaignLabels(accountId: number, campaignId: number): Promise<{ success: boolean; data?: string; error?: string }> {
  try {
    const accessToken = await this.refreshAccessToken();
    
    const campaignManagementUrl = 'https://campaign.api.bingads.microsoft.com/Api/Advertiser/CampaignManagement/v13/CampaignManagementService.svc';
    
    const soapRequest = `<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns="https://bingads.microsoft.com/CampaignManagement/v13">
  <s:Header>
    <ns:AuthenticationToken>${accessToken}</ns:AuthenticationToken>
    <ns:DeveloperToken>${this.credentials.developerToken}</ns:DeveloperToken>
    <ns:CustomerAccountId>${accountId}</ns:CustomerAccountId>
  </s:Header>
  <s:Body>
    <GetCampaignsByIdsRequest xmlns="https://bingads.microsoft.com/CampaignManagement/v13">
      <AccountId>${accountId}</AccountId>
      <CampaignIds xmlns:a="http://schemas.microsoft.com/2003/10/Serialization/Arrays">
        <a:long>${campaignId}</a:long>
      </CampaignIds>
      <CampaignType>Search Shopping</CampaignType>
      <ReturnAdditionalFields>CampaignLabels</ReturnAdditionalFields>
    </GetCampaignsByIdsRequest>
  </s:Body>
</s:Envelope>`;

    log.info('Bing Ads API', `Getting labels for campaign ${campaignId} in account ${accountId}`);

    const response = await fetch(campaignManagementUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset=utf-8',
        'SOAPAction': 'GetCampaignsByIds'
      },
      body: soapRequest
    });

    const responseText = await response.text();
    
    log.info('Bing Ads API', `Get labels response status: ${response.status}`);
    
    // Check for a SOAP Fault in the response
    if (!response.ok || responseText.includes('s:Fault')) {
      // Check for the specific "Invalid Campaign ID" partial error
      if (responseText.includes('CampaignServiceInvalidCampaignId')) {
         log.error('Bing Ads API', `Partial Error: The campaign ID ${campaignId} is invalid for account ${accountId}.`);
         return { success: false, error: `The campaign ID is invalid.` };
      }
      log.error('Bing Ads API', `Error getting labels: ${responseText.substring(0, 500)}`);
      return { success: false, error: 'Failed to get campaign labels due to a SOAP fault.' };
    }
    
    // Parse labels from XML response
    const labelsMatch = responseText.match(/<CampaignLabels[^>]*>(.*?)<\/CampaignLabels>/s);
    if (labelsMatch && labelsMatch[1]) {
      const labelValues = labelsMatch[1].match(/<d4p1:string>(.*?)<\/d4p1:string>/g);
      if (labelValues) {
        const labels = labelValues.map(l => l.replace(/<\/?d4p1:string>/g, '')).join(';');
        log.info('Bing Ads API', `Found labels: ${labels}`);
        return { success: true, data: labels };
      }
    }
    
    log.info('Bing Ads API', 'No labels found for campaign');
    return { success: true, data: '' };
  } catch (error) {
    log.error('Bing Ads API', 'Error getting campaign labels:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to get campaign labels'
    };
  }
}


/**
 * Issues a CampaignManagement SOAP call for an account and returns the raw response body.
 */
private async campaignManagementSoap(
  accountId: string,
  action: string,
  bodyXml: string,
  accessToken: string,
): Promise<{ ok: boolean; text: string; fault?: string }> {
  const campaignManagementUrl = 'https://campaign.api.bingads.microsoft.com/Api/Advertiser/CampaignManagement/v13/CampaignManagementService.svc';

  const envelope = `<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns="https://bingads.microsoft.com/CampaignManagement/v13">
  <s:Header>
    <ns:AuthenticationToken>${accessToken}</ns:AuthenticationToken>
    <ns:DeveloperToken>${this.credentials.developerToken}</ns:DeveloperToken>
    <ns:CustomerAccountId>${accountId}</ns:CustomerAccountId>
  </s:Header>
  <s:Body>
${bodyXml}
  </s:Body>
</s:Envelope>`;

  const response = await fetch(campaignManagementUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml; charset=utf-8',
      'SOAPAction': action
    },
    body: envelope
  });

  const text = await response.text();

  if (!response.ok || text.includes('s:Fault')) {
    const errorCode = text.match(/<ErrorCode>(.*?)<\/ErrorCode>/)?.[1];
    const message = text.match(/<Message>(.*?)<\/Message>/)?.[1];
    const fault = errorCode ? `${errorCode} — ${message}` : text.substring(0, 300);
    log.error('Bing Ads API', `${action} fault for account ${accountId}: ${fault}`);
    return { ok: false, text, fault };
  }

  return { ok: true, text };
}

/**
 * Returns every campaign carrying a `reporting_` label, with its labels and status.
 *
 * Unlike getCampaignPerformanceWithLabels, this reads campaign entities, so a campaign with
 * no impressions in any window is still returned. That distinction matters: from a
 * performance report, a long-paused label is indistinguishable from one that does not exist.
 *
 * Status is Bing's own string (Active, Paused, BudgetPaused, Suspended, Deleted) and is
 * deliberately not normalized here — callers decide what those mean.
 *
 * The API forces a label-first shape. CampaignLabels is not a valid ReturnAdditionalFields
 * value, GetLabelAssociationsByEntityIds caps entity ids below 1000 (~75 calls for a large
 * account), and GetLabelAssociationsByLabelIds accepts exactly one label id per request. So:
 * list labels, resolve each label's campaigns one label at a time, then fetch just those
 * campaigns. Roughly 3-10 small calls regardless of account size.
 */
async getCampaignsWithLabels(
  accountId: string,
): Promise<{ success: boolean; data?: BingCampaignWithLabels[]; error?: string }> {
  try {
    const accessToken = await this.refreshAccessToken();

    // 1. Every label in the account. A nil LabelIds list means "all", paged.
    const labelsResponse = await this.campaignManagementSoap(
      accountId,
      'GetLabelsByIds',
      `    <GetLabelsByIdsRequest xmlns="https://bingads.microsoft.com/CampaignManagement/v13">
      <LabelIds i:nil="true" xmlns:i="http://www.w3.org/2001/XMLSchema-instance"/>
      <PageInfo>
        <Index>0</Index>
        <Size>1000</Size>
      </PageInfo>
    </GetLabelsByIdsRequest>`,
      accessToken,
    );

    if (!labelsResponse.ok) {
      return { success: false, error: labelsResponse.fault || 'Failed to list labels' };
    }

    const reportingLabels = [...labelsResponse.text.matchAll(/<Label>[\s\S]*?<\/Label>/g)]
      .map((match) => {
        const block = match[0];
        return {
          id: block.match(/<Id[^>]*>(\d+)<\/Id>/)?.[1] ?? '',
          // Names come back HTML-encoded, e.g. reporting_Comp I&amp;T (A).
          name: decode(block.match(/<Name[^>]*>([\s\S]*?)<\/Name>/)?.[1]?.trim() ?? ''),
        };
      })
      .filter((label) => label.id !== '' && label.name.startsWith('reporting_'));

    log.info('Bing Ads API', `Account ${accountId}: ${reportingLabels.length} reporting labels`);

    if (reportingLabels.length === 0) {
      return { success: true, data: [] };
    }

    // 2. Campaigns per label. One label id per request is an API limit, not a choice.
    const labelsByCampaignId = new Map<string, string[]>();

    for (const label of reportingLabels) {
      const associations = await this.campaignManagementSoap(
        accountId,
        'GetLabelAssociationsByLabelIds',
        `    <GetLabelAssociationsByLabelIdsRequest xmlns="https://bingads.microsoft.com/CampaignManagement/v13">
      <EntityType>Campaign</EntityType>
      <LabelIds xmlns:a="http://schemas.microsoft.com/2003/10/Serialization/Arrays">
        <a:long>${label.id}</a:long>
      </LabelIds>
      <PageInfo>
        <Index>0</Index>
        <Size>1000</Size>
      </PageInfo>
    </GetLabelAssociationsByLabelIdsRequest>`,
        accessToken,
      );

      if (!associations.ok) continue;

      for (const match of associations.text.matchAll(
        /<LabelAssociation>[\s\S]*?<EntityId>(\d+)<\/EntityId>[\s\S]*?<\/LabelAssociation>/g,
      )) {
        const campaignId = match[1]!;
        const existing = labelsByCampaignId.get(campaignId);
        if (existing) {
          existing.push(label.name);
        } else {
          labelsByCampaignId.set(campaignId, [label.name]);
        }
      }
    }

    const campaignIds = [...labelsByCampaignId.keys()];
    if (campaignIds.length === 0) {
      return { success: true, data: [] };
    }

    // 3. Status for just those campaigns. GetCampaignsByAccountId would download every
    // campaign in the account — 7.5MB for the largest one — to read a handful of statuses.
    // CampaignType must list every type: when omitted the API returns Search campaigns only,
    // silently dropping Shopping and Performance Max labels.
    const campaigns: BingCampaignWithLabels[] = [];
    const BATCH_SIZE = 100;

    for (let i = 0; i < campaignIds.length; i += BATCH_SIZE) {
      const batch = campaignIds.slice(i, i + BATCH_SIZE);
      const details = await this.campaignManagementSoap(
        accountId,
        'GetCampaignsByIds',
        `    <GetCampaignsByIdsRequest xmlns="https://bingads.microsoft.com/CampaignManagement/v13">
      <AccountId>${accountId}</AccountId>
      <CampaignIds xmlns:a="http://schemas.microsoft.com/2003/10/Serialization/Arrays">
${batch.map((id) => `        <a:long>${id}</a:long>`).join('\n')}
      </CampaignIds>
      <CampaignType>Search Shopping DynamicSearchAds Audience Hotel PerformanceMax App</CampaignType>
    </GetCampaignsByIdsRequest>`,
        accessToken,
      );

      if (!details.ok) continue;

      for (const match of details.text.matchAll(/<Campaign(?:\s[^>]*)?>[\s\S]*?<\/Campaign>/g)) {
        const block = match[0];
        const id = block.match(/<Id[^>]*>(\d+)<\/Id>/)?.[1] ?? '';
        if (id === '') continue;

        campaigns.push({
          id,
          name: decode(block.match(/<Name[^>]*>([\s\S]*?)<\/Name>/)?.[1]?.trim() ?? ''),
          status: block.match(/<Status[^>]*>([A-Za-z]+)<\/Status>/)?.[1]?.trim() ?? '',
          labels: labelsByCampaignId.get(id) ?? [],
        });
      }
    }

    log.info('Bing Ads API', `Account ${accountId}: ${campaigns.length} labelled campaigns resolved`);
    return { success: true, data: campaigns };
  } catch (error) {
    log.error('Bing Ads API', 'Error getting campaigns with labels:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to get campaigns with labels'
    };
  }
}



async updateCampaignLabels(accountId: number, campaignId: number, labels: string): Promise<{ success: boolean; error?: string }> {
  try {
    const accessToken = await this.refreshAccessToken();
    
    const campaignManagementUrl = 'https://campaign.api.bingads.microsoft.com/Api/Advertiser/CampaignManagement/v13/CampaignManagementService.svc';
    
    // Split labels and create XML array
    const labelArray = labels ? labels.split(';').map(l => l.trim()).filter(l => l.length > 0) : [];
    const labelsXml = labelArray.length > 0 
      ? labelArray.map(label => `<d4p1:string>${label}</d4p1:string>`).join('')
      : '';
    
    const soapRequest = `<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns="https://bingads.microsoft.com/CampaignManagement/v13">
  <s:Header>
    <ns:AuthenticationToken>${accessToken}</ns:AuthenticationToken>
    <ns:DeveloperToken>${this.credentials.developerToken}</ns:DeveloperToken>
    <ns:CustomerAccountId>${accountId}</ns:CustomerAccountId>
  </s:Header>
  <s:Body>
    <UpdateCampaignsRequest xmlns="https://bingads.microsoft.com/CampaignManagement/v13">
      <AccountId>${accountId}</AccountId>
      <Campaigns>
        <Campaign xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
          <Id>${campaignId}</Id>
          <CampaignLabels xmlns:d4p1="http://schemas.microsoft.com/2003/10/Serialization/Arrays">
            ${labelsXml}
          </CampaignLabels>
        </Campaign>
      </Campaigns>
    </UpdateCampaignsRequest>
  </s:Body>
</s:Envelope>`;

    log.info('Bing Ads API', `Updating campaign ${campaignId} labels to: ${labels || '(empty)'}`);

    const response = await fetch(campaignManagementUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset=utf-8',
        'SOAPAction': 'UpdateCampaigns'
      },
      body: soapRequest
    });

    const responseText = await response.text();
    
    log.info('Bing Ads API', `Update response status: ${response.status}`);
    
    if (!response.ok) {
      log.error('Bing Ads API', `HTTP error: ${response.status} - ${responseText.substring(0, 500)}`);
      return { 
        success: false, 
        error: `HTTP ${response.status}: Failed to update campaign labels` 
      };
    }
    
    // Check for SOAP fault
    const hasFault = responseText.includes('s:Fault') || responseText.includes('faultstring');
    if (hasFault) {
      const faultMatch = responseText.match(/<faultstring>(.*?)<\/faultstring>/);
      const faultDetail = faultMatch ? faultMatch[1] : 'Unknown SOAP fault';
      log.error('Bing Ads API', `SOAP Fault: ${faultDetail}`);
      return { 
        success: false, 
        error: `SOAP Fault: ${faultDetail}` 
      };
    }
    
    
    const hasActualErrors = responseText.includes('<BatchError>') || responseText.includes('<Code>');
    
    if (hasActualErrors) {
      // Extract error details
      const codeMatch = responseText.match(/<Code>(.*?)<\/Code>/);
      const messageMatch = responseText.match(/<Message>(.*?)<\/Message>/);
      const errorCode = codeMatch ? codeMatch[1] : 'Unknown';
      const errorMessage = messageMatch ? messageMatch[1] : 'Unknown error';
      log.error('Bing Ads API', `API Error - Code: ${errorCode}, Message: ${errorMessage}`);
      return { 
        success: false, 
        error: `API Error ${errorCode}: ${errorMessage}` 
      };
    }
    
    log.info('Bing Ads API', 'Campaign labels updated successfully');
    return { success: true };
    
  } catch (error) {
    log.error('Bing Ads API', 'Error updating campaign labels:', error);
    return { 
      success: false, 
      error: error instanceof Error ? error.message : 'Failed to update campaign labels' 
    };
  }
}

















}
