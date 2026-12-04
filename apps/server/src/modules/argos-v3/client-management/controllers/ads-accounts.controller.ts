// apps/server/src/modules/argos-v3/client-management/controllers/ads-accounts.controller.ts
import { Request, Response } from 'express';
import { adsAccountsService } from '../services';
import { GoogleAdsAuth } from '../../../../config/googleAdsAuth';
import { BingAdsApiService } from '../../../dev-tools/bing-ads-api/service';
import env from '../../../../config/env';
import { log } from '../../../../utils/log';

class AdsAccountsController {
  private bingAdsService: BingAdsApiService;

  constructor() {
    this.bingAdsService = new BingAdsApiService();
  }

  /**
   * Get ads accounts for a website
   */
  getAdsAccounts = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: 'Website ID is required'
        });
      }

      const accounts = await adsAccountsService.getAdsAccounts(parseInt(websiteId));

      res.json({
        success: true,
        data: accounts
      });
    } catch (error) {
      log.error('client-management', 'Error in getAdsAccounts:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch ads accounts'
      });
    }
    return;
  };

  /**
   * Save ads accounts for a website
   */
  saveAdsAccounts = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;
      const { accounts } = req.body;

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: 'Website ID is required'
        });
      }

      if (!accounts || !Array.isArray(accounts)) {
        return res.status(400).json({
          success: false,
          error: 'Accounts array is required'
        });
      }

      await adsAccountsService.saveAdsAccounts(parseInt(websiteId), accounts);

      res.json({
        success: true
      });
    } catch (error) {
      log.error('client-management', 'Error in saveAdsAccounts:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to save ads accounts'
      });
    }
    return;
  };

  /**
   * Test connection to ads account
   */
  testConnection = async (req: Request, res: Response) => {
    try {
      const { account_id, channel } = req.body;

      if (!account_id || !channel) {
        return res.status(400).json({
          success: false,
          error: 'Missing required fields: account_id, channel'
        });
      }

      const now = new Date();
      const pacificOffset = -8 * 60;
      const localOffset = now.getTimezoneOffset();
      const pacificTime = new Date(now.getTime() + (localOffset - pacificOffset) * 60000);
      
      const endDate = new Date(pacificTime);
      endDate.setHours(0, 0, 0, 0);
      
      const startDate = new Date(endDate);
      startDate.setDate(startDate.getDate() - 7);

      const formatDate = (date: Date) => date.toISOString().split('T')[0]!;
      const formattedStartDate = formatDate(startDate);
      const formattedEndDate = formatDate(endDate);

      try {
        let labelMap = new Map<string, { cost: number; conversion_value: number }>();

        if (channel === 'google') {
          const googleAdsAuth = GoogleAdsAuth.getInstance();
          await googleAdsAuth.refreshClient();
          const customer = googleAdsAuth.getClient().Customer({
            customer_id: account_id,
            login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
            refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN
          });

          const labelsQuery = `SELECT label.id, label.name FROM label`;
          const labelsResults = await customer.query(labelsQuery);
          
          const labelIdMap = new Map<string, string>();
          labelsResults.forEach((row: any) => {
            if (row.label) {
              labelIdMap.set(String(row.label.id), row.label.name);
            }
          });

          const campaignQuery = `
            SELECT
              campaign.id,
              campaign.name,
              campaign.labels,
              segments.date,
              metrics.cost_micros,
              metrics.conversions_value
            FROM campaign
            WHERE segments.date BETWEEN '${formattedStartDate}' AND '${formattedEndDate}'
          `;

          const campaignResults = await customer.query(campaignQuery);
          
          campaignResults.forEach((row: any) => {
            const campaignLabels = row.campaign?.labels || [];
            const cost = Number(row.metrics?.cost_micros || 0) / 1000000;
            const conversionValue = Number(row.metrics?.conversions_value || 0);

            const processedLabels = campaignLabels
              .map((resource: string) => {
                const labelId = resource.split('/').pop()!;
                return labelIdMap.get(labelId) || resource;
              })
              .filter((label: string) => label.startsWith('reporting_'))
              .map((label: string) => label.replace('reporting_', ''));

            if (processedLabels.length === 0) {
              processedLabels.push('Uncategorized');
            }

            processedLabels.forEach((label: string) => {
              if (!labelMap.has(label)) {
                labelMap.set(label, { cost: 0, conversion_value: 0 });
              }
              const labelData = labelMap.get(label)!;
              labelData.cost += cost;
              labelData.conversion_value += conversionValue;
            });
          });

        } else {
          const result = await this.bingAdsService.getCampaignPerformanceWithLabels(
            account_id,
            formattedStartDate,
            formattedEndDate,
            'Daily'
          );

          if (result.success && result.data) {
            const lines = result.data.split(/\r?\n/);
            let headerIndex = -1;

            for (let i = 0; i < lines.length; i++) {
              if (lines[i]!.includes('TimePeriod')) {
                headerIndex = i;
                break;
              }
            }

            if (headerIndex !== -1) {
              const headers = lines[headerIndex]!.replace(/"/g, '').split(',').map(h => h.trim());
              
              for (let i = headerIndex + 1; i < lines.length; i++) {
                const line = lines[i]!.trim();
                if (line.startsWith('"@') || line.startsWith('©') || line === '') continue;

                const values = this.parseCsvRow(line);
                if (values.length !== headers.length) continue;

                const row: any = {};
                headers.forEach((header, idx) => {
                  row[header] = values[idx];
                });

                const cost = Number(row.Spend?.replace(/,/g, '') || 0);
                const conversionValue = Number(row.Revenue?.replace(/,/g, '') || 0);
                const campaignLabels = row.CampaignLabels || '';

                const labels = campaignLabels
                  .split(';')
                  .map((l: string) => l.trim())
                  .filter((l: string) => l.startsWith('reporting_'))
                  .map((l: string) => l.replace('reporting_', ''));

                if (labels.length === 0) {
                  labels.push('Uncategorized');
                }

                labels.forEach((label: string) => {
                  if (!labelMap.has(label)) {
                    labelMap.set(label, { cost: 0, conversion_value: 0 });
                  }
                  const labelData = labelMap.get(label)!;
                  labelData.cost += cost;
                  labelData.conversion_value += conversionValue;
                });
              }
            }
          }
        }

        if (labelMap.size === 0) {
          return res.json({
            success: false,
            error: 'No data found for this account. Please verify the account ID and ensure it has data for the selected period.'
          });
        }

        const formattedData = Array.from(labelMap.entries()).map(([label, values]) => ({
          label,
          cost: values.cost,
          conversion_value: values.conversion_value
        }));

        res.json({
          success: true,
          date_range: {
            start_date: formattedStartDate,
            end_date: formattedEndDate
          },
          data: formattedData
        });

      } catch (apiError: any) {
        log.error('Test Connection', 'API Error:', apiError);
        res.json({
          success: false,
          error: apiError.message || 'Unable to connect to the account. Please verify the account ID is correct.'
        });
      }
    } catch (error) {
      log.error('Test Connection', 'Error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to test connection'
      });
    }
    return;
  };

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
}

export const adsAccountsController = new AdsAccountsController();