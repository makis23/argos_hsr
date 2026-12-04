// apps/server/src/modules/argos-v3/client-management/services/ads-accounts.service.ts
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { AdsAccount, AddAdsAccountRequest } from '@argos/types';
import { baseClientManagementService } from './base.service';
import { log } from '../../../../utils/log';

class AdsAccountsService {

  /**
   * Format date from database to YYYY-MM-DD for HTML date input
   */
  private formatDate(date: any): string {
    if (!date) return '';
    
    const d = new Date(date);
    if (isNaN(d.getTime())) return '';
    
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    
    return `${year}-${month}-${day}`;
  }

  /**
   * Get ads accounts for a website
   */
  async getAdsAccounts(websiteId: number): Promise<AdsAccount[]> {
    try {
      const accounts: AdsAccount[] = [];

      const [googleRows] = await argosPool.query<RowDataPacket[]>(`
        SELECT id, site_id, start_date, end_date
        FROM google_accounts
        WHERE site_id = ?
      `, [websiteId]);

      for (const row of googleRows) {
        const [budgetRows] = await argosPool.query<RowDataPacket[]>(`
          SELECT month, budget_amount
          FROM account_monthly_budgets
          WHERE account_id = ? AND channel = 'google' AND site_id = ?
          ORDER BY month
        `, [row.id.toString(), websiteId]);

        accounts.push({
          account_id: row.id.toString(),
          channel: 'google',
          site_id: row.site_id,
          start_date: this.formatDate(row.start_date),
          end_date: this.formatDate(row.end_date),
          monthly_budgets: budgetRows.map(b => ({
            month: b.month,
            amount: parseFloat(b.budget_amount)
          }))
        });
      }

      const [microsoftRows] = await argosPool.query<RowDataPacket[]>(`
        SELECT id, site_id, start_date, end_date
        FROM bing_accounts
        WHERE site_id = ?
      `, [websiteId]);

      for (const row of microsoftRows) {
        const [budgetRows] = await argosPool.query<RowDataPacket[]>(`
          SELECT month, budget_amount
          FROM account_monthly_budgets
          WHERE account_id = ? AND channel = 'microsoft' AND site_id = ?
          ORDER BY month
        `, [row.id.toString(), websiteId]);

        accounts.push({
          account_id: row.id.toString(),
          channel: 'microsoft',
          site_id: row.site_id,
          start_date: this.formatDate(row.start_date),
          end_date: this.formatDate(row.end_date),
          monthly_budgets: budgetRows.map(b => ({
            month: b.month,
            amount: parseFloat(b.budget_amount)
          }))
        });
      }

      return accounts;
    } catch (error) {
      log.error('client-management', 'Error fetching ads accounts:', error);
      throw error;
    }
  }

  /**
   * Save ads accounts for a website
   */
  async saveAdsAccounts(websiteId: number, accounts: AddAdsAccountRequest[]): Promise<void> {
    try {
      // Delete all existing Google and Bing accounts for this website
      await argosPool.query(`
        DELETE FROM google_accounts WHERE site_id = ?
      `, [websiteId]);

      await argosPool.query(`
        DELETE FROM bing_accounts WHERE site_id = ?
      `, [websiteId]);

      // Insert new accounts
      for (const account of accounts) {
        const endDate = account.end_date && account.end_date.trim() !== '' ? account.end_date : null;
        
        if (account.channel === 'google') {
          await argosPool.query(`
            INSERT INTO google_accounts (id, site_id, start_date, end_date)
            VALUES (?, ?, ?, ?)
          `, [
            account.account_id,
            websiteId,
            account.start_date,
            endDate
          ]);
        } else {
          await argosPool.query(`
            INSERT INTO bing_accounts (id, site_id, start_date, end_date)
            VALUES (?, ?, ?, ?)
          `, [
            account.account_id,
            websiteId,
            account.start_date,
            endDate
          ]);
        }
      }

      await baseClientManagementService.updateWebsiteLastModified(websiteId);
      await baseClientManagementService.updateOnboardingCompletion(websiteId);
    } catch (error) {
      log.error('client-management', 'Error saving ads accounts:', error);
      throw error;
    }
  }
}

export const adsAccountsService = new AdsAccountsService();