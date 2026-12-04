// apps/server/src/modules/sem/cos-trendlines/services/AccountService.ts
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { log } from '../../../../utils/log';

/**
 * Service for fetching account information
 */
export class AccountService {
  private static instance: AccountService;

  private constructor() {}

  public static getInstance(): AccountService {
    if (!AccountService.instance) {
      AccountService.instance = new AccountService();
    }
    return AccountService.instance;
  }

  /**
   * Get Google Ads account IDs associated with a website or client
   */
  public async getGoogleAccountIds(websiteId?: string, clientId?: string): Promise<{accountId: string, siteId: string}[]> {
    try {
      // Remove any date comparison from the query
      // We'll filter out accounts with '<NA>' start_date 
      let query = `
        SELECT g.id as accountId, g.site_id as siteId, g.start_date
        FROM argos.google_accounts g
        JOIN argos.websites s ON g.site_id = s.id
      `;
      
      const whereConditions = [];
      const params: any[] = [];
      
      if (websiteId && websiteId !== 'ALL') {
        whereConditions.push('s.id = ?');
        params.push(websiteId);
      } else if (clientId) {
        whereConditions.push('s.client_id = ?');
        params.push(clientId);
      }
      
      if (whereConditions.length > 0) {
        query += ' WHERE ' + whereConditions.join(' AND ');
      }
      
      const [rows] = await argosPool.query<RowDataPacket[]>(query, params);
      
      // Filter out rows with '<NA>' start_date in JavaScript - exactly like old code
      return rows
        .filter(row => row.start_date && row.start_date !== '<NA>')
        .map(row => ({
          accountId: row.accountId.toString().replace(/-/g, ''), // Remove dashes from account ID
          siteId: row.siteId.toString()
        }));
    } catch (error) {
      log.error('cos-tredlines', 'Error getting Google Ads account IDs:', error);
      return [];
    }
  }

  /**
   * Find Microsoft accounts associated with Google accounts for lag data

   */
  public async getMicrosoftAccountsForLag(microsoftAccountIds: string[]): Promise<Map<string, { searchLag: number; shoppingLag: number; lagDays?: number }>> {
    const lagMap = new Map<string, { searchLag: number; shoppingLag: number; lagDays?: number }>();
    
    try {
      if (!microsoftAccountIds || microsoftAccountIds.length === 0) {
        return lagMap;
      }
      
      // Format account IDs for SQL query
      const formattedIds = microsoftAccountIds.map(id => `'${id}'`).join(',');
      
      // Find Google Ads accounts for these Microsoft accounts (via the website)
  
      const query = `
        SELECT 
          b.id AS microsoft_account_id,
          g.id AS google_account_id,
          gl.lag_days,
          gl.search_lag,
          gl.shopping_lag
        FROM 
          argos.bing_accounts b
        JOIN 
          argos.websites s ON b.site_id = s.id
        JOIN 
          argos.google_accounts g ON g.site_id = s.id
        JOIN 
          argos.conversion_lag_automation gl ON gl.account_id = g.id
        WHERE 
          b.id IN (${formattedIds})
        ORDER BY 
          gl.lag_days ASC
      `;
      
      const [rows] = await argosPool.query<RowDataPacket[]>(query);
      
      // Group by Microsoft account ID
      const accountGroups = new Map<string, RowDataPacket[]>();
      rows.forEach(row => {
        const msId = row.microsoft_account_id;
        if (!accountGroups.has(msId)) {
          accountGroups.set(msId, []);
        }
        accountGroups.get(msId)!.push(row);
      });
      
     
      accountGroups.forEach((accountRows, msAccountId) => {
        // Sort by lag_days (ascending)
        accountRows.sort((a, b) => a.lag_days - b.lag_days);
        
        // Use the first (lowest lag_days) row
        const lagRow = accountRows[0];
        
        if (lagRow) {
          // Store raw lag values directly (not the reciprocal) - will apply division later
          lagMap.set(msAccountId, {
            // Use the raw lag values directly
            searchLag: lagRow.search_lag || 1,
            shoppingLag: lagRow.shopping_lag || 1,
            lagDays: lagRow.lag_days
          });
        }
      });
    } catch (error) {
      log.error('cos-tredlines', 'Error fetching Microsoft lag adjustments:', error);
    }
    
    return lagMap;
  }
}

export const accountService = AccountService.getInstance();