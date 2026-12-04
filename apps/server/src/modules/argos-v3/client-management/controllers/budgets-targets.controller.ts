// apps/server/src/modules/argos-v3/client-management/controllers/budgets-targets.controller.ts
import { Request, Response } from 'express';
import { budgetsTargetsService, adsAccountsService } from '../services';
import { GoogleAdsAuth } from '../../../../config/googleAdsAuth';
import { BingAdsApiService } from '../../../dev-tools/bing-ads-api/service';
import env from '../../../../config/env';
import {
  deriveReportingLabels,
  describeAccountError,
  normalizeBingStatus,
  normalizeGoogleStatus,
} from '../services/reporting-labels.service';
import type { NormalizedCampaign, ReportingLabel, UnreadableAdsAccount } from '@argos/types';
import { log } from '../../../../utils/log';

class BudgetsTargetsController {
  private bingAdsService: BingAdsApiService;

  constructor() {
    this.bingAdsService = new BingAdsApiService();
  }

  /**
   * Get monthly budgets for a website
   */
  getMonthlyBudgets = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: 'Website ID is required'
        });
      }

      const budgets = await budgetsTargetsService.getMonthlyBudgets(parseInt(websiteId));

      res.json({
        success: true,
        data: budgets
      });
    } catch (error) {
      log.error('client-management', 'Error in getMonthlyBudgets:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch monthly budgets'
      });
    }
    return;
  };

  /**
   * Save monthly budgets for a website
   */
  saveMonthlyBudgets = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;
      const { budgets } = req.body;

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: 'Website ID is required'
        });
      }

      if (!budgets || !Array.isArray(budgets)) {
        return res.status(400).json({
          success: false,
          error: 'Budgets array is required'
        });
      }

      await budgetsTargetsService.saveMonthlyBudgets(parseInt(websiteId), budgets);

      res.json({
        success: true
      });
    } catch (error) {
      log.error('client-management', 'Error in saveMonthlyBudgets:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to save monthly budgets'
      });
    }
    return;
  };

  /**
   * Get monthly budgets by account for a website
   */
  getMonthlyBudgetsByAccount = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: 'Website ID is required'
        });
      }

      const budgets = await budgetsTargetsService.getMonthlyBudgetsByAccount(parseInt(websiteId));

      res.json({
        success: true,
        data: budgets
      });
    } catch (error) {
      log.error('client-management', 'Error in getMonthlyBudgetsByAccount:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch monthly budgets'
      });
    }
    return;
  };

  /**
   * Save monthly budgets by account for a website
   */
  saveMonthlyBudgetsByAccount = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;
      const { budgets } = req.body;

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: 'Website ID is required'
        });
      }

      if (!budgets || !Array.isArray(budgets)) {
        return res.status(400).json({
          success: false,
          error: 'Budgets array is required'
        });
      }

      await budgetsTargetsService.saveMonthlyBudgetsByAccount(parseInt(websiteId), budgets);

      res.json({
        success: true
      });
    } catch (error) {
      log.error('client-management', 'Error in saveMonthlyBudgetsByAccount:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to save monthly budgets'
      });
    }
    return;
  };

  /**
   * Get reporting labels for a website
   */
  getReportingLabels = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: 'Website ID is required'
        });
      }

      const websiteIdNum = parseInt(websiteId);
      const labels: ReportingLabel[] = [];
      const labelSet = new Map<string, ReportingLabel>();
      // Returned so the client knows the label list is incomplete. Without it, every target
      // belonging to an unreadable account looks orphaned and is offered for removal.
      const unreadableAccounts: UnreadableAdsAccount[] = [];

      const accounts = await adsAccountsService.getAdsAccounts(websiteIdNum);

      for (const account of accounts) {
        try {
          // Both channels normalize into this shape and go through one derivation function,
          // so Google and Microsoft cannot drift apart in logic or output.
          let normalizedCampaigns: NormalizedCampaign[] = [];

          if (account.channel === 'google') {
            const googleAdsAuth = GoogleAdsAuth.getInstance();
            await googleAdsAuth.refreshClient();
            const customer = googleAdsAuth.getClient().Customer({
              customer_id: account.account_id,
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

            const campaignQuery = `SELECT campaign.id, campaign.labels, campaign.status FROM campaign`;
            const campaignResults = await customer.query(campaignQuery);

            normalizedCampaigns = campaignResults.map((row: any) => ({
              status: normalizeGoogleStatus(row.campaign?.status, String(row.campaign?.id ?? '')),
              labels: (row.campaign?.labels || [])
                .map((resource: string) => labelIdMap.get(resource.split('/').pop()!))
                .filter((name: string | undefined): name is string => Boolean(name)),
            }));

          } else {
            const campaignsResult = await this.bingAdsService.getCampaignsWithLabels(
              account.account_id
            );

            if (campaignsResult.success && campaignsResult.data) {
              normalizedCampaigns = campaignsResult.data.map((campaign) => ({
                status: normalizeBingStatus(campaign.status, campaign.id),
                labels: campaign.labels,
              }));
            } else {
              log.warn('ReportingLabels', `Bing campaign lookup failed for account ${account.account_id}` +
                  ` (${campaignsResult.error}) — falling back to the performance report`);
              normalizedCampaigns = await this.fetchBingLabelsFromPerformanceReport(
                account.account_id
              );
            }
          }

          for (const derived of deriveReportingLabels(normalizedCampaigns, account.channel)) {
            const key = `${derived.channel}_${derived.label}`;
            const existing = labelSet.get(key);
            if (existing) {
              existing.hasEnabledCampaigns =
                existing.hasEnabledCampaigns || derived.hasEnabledCampaigns;
            } else {
              labelSet.set(key, derived);
              labels.push(derived);
            }
          }

        } catch (err) {
          log.error('client-management', `Error fetching labels for account ${account.account_id}:`, err);
          // getAdsAccounts can list the same account more than once.
          if (!unreadableAccounts.some(a =>
            a.account_id === account.account_id && a.channel === account.channel)) {
            unreadableAccounts.push({
              account_id: account.account_id,
              channel: account.channel,
              reason: describeAccountError(err),
            });
          }
        }
      }

      res.json({
        success: true,
        data: labels,
        unreadableAccounts
      });
    } catch (error) {
      log.error('client-management', 'Error in getReportingLabels:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch reporting labels'
      });
    }
    return;
  };

  /**
   * Fallback for when the campaign-entity call fails. The performance report only contains
   * campaigns with activity in the window and carries no status, so every campaign it returns
   * normalizes as enabled — no label is hidden and no false inactive badge is raised.
   */
  private async fetchBingLabelsFromPerformanceReport(
    accountId: string
  ): Promise<NormalizedCampaign[]> {
    const endDate = new Date();
    endDate.setHours(0, 0, 0, 0);
    const startDate = new Date(endDate);
    startDate.setDate(startDate.getDate() - 7);
    const formatDate = (date: Date) => date.toISOString().split('T')[0]!;

    const result = await this.bingAdsService.getCampaignPerformanceWithLabels(
      accountId,
      formatDate(startDate),
      formatDate(endDate),
      'Daily'
    );

    // A failed report means the labels are unknown, not absent: throw so the account is
    // reported as unreadable rather than contributing no labels.
    if (!result.success) throw new Error(result.error || 'Microsoft Ads report failed');
    if (!result.data) return [];

    const lines = result.data.split(/\r?\n/);
    let headerIndex = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]!.includes('TimePeriod')) {
        headerIndex = i;
        break;
      }
    }
    if (headerIndex === -1) return [];

    const headers = lines[headerIndex]!.replace(/"/g, '').split(',').map(h => h.trim());
    const campaigns: NormalizedCampaign[] = [];

    for (let i = headerIndex + 1; i < lines.length; i++) {
      const line = lines[i]!.trim();
      if (line.startsWith('"@') || line.startsWith('©') || line === '') continue;

      const values = this.parseCsvRow(line);
      if (values.length !== headers.length) continue;

      const row: any = {};
      headers.forEach((header, idx) => {
        row[header] = values[idx];
      });

      campaigns.push({
        status: 'enabled',
        labels: (row.CampaignLabels || '')
          .split(';')
          .map((l: string) => l.trim())
          .filter((l: string) => l.length > 0),
      });
    }

    return campaigns;
  }

  /**
   * Get reporting targets for a website
   */
  getReportingTargets = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: 'Website ID is required'
        });
      }

      const targets = await budgetsTargetsService.getReportingTargets(parseInt(websiteId));

      res.json({
        success: true,
        data: targets
      });
    } catch (error) {
      log.error('client-management', 'Error in getReportingTargets:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch reporting targets'
      });
    }
    return;
  };

  /**
   * Save reporting targets for a website
   */
  saveReportingTargets = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;
      const { targets } = req.body;

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: 'Website ID is required'
        });
      }

      if (!targets || !Array.isArray(targets)) {
        return res.status(400).json({
          success: false,
          error: 'Targets array is required'
        });
      }

      await budgetsTargetsService.saveReportingTargets(parseInt(websiteId), targets);

      res.json({
        success: true
      });
    } catch (error) {
      log.error('client-management', 'Error in saveReportingTargets:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to save reporting targets'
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

export const budgetsTargetsController = new BudgetsTargetsController();