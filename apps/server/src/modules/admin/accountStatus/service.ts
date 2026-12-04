// apps/server/src/modules/accountStatus/service.ts
import argosPool from '../../../config/database';
import type { AccountStatus } from '@argos/types';
import { log } from '../../../utils/log';

interface DatabaseAccount {
  id: string;
  accountName: string;
  status: string;
}

export class AccountStatusService {
  async getAccountStatuses(): Promise<AccountStatus[]> {
    try {
      log.info('accountStatus', 'Fetching account statuses...');

      const [rows] = await argosPool.query(`
        SELECT 
          account_number as id,
          name as accountName, 
          status
        FROM ad_platform_account 
        WHERE status IN ('active', 'disabled')
        ORDER BY name ASC
      `);

      return Array.from(
        new Map(
          (rows as any[]).map((item) => [
            item.id,
            {
              id: item.id,
              accountName: item.accountName,
              status: item.status === 'active' ? 'Enabled' : 'Disabled',
            } satisfies AccountStatus,
          ]),
        ).values(),
      ) as AccountStatus[];
    } catch (error) {
      log.error('accountStatus', 'Database Error in getAccountStatuses:', error);
      throw error;
    }
  }

  // Helper method to ensure status is properly typed
  private mapDatabaseStatus(dbStatus: string): 'Enabled' | 'Disabled' {
    switch (dbStatus.toLowerCase()) {
      case 'active':
        return 'Enabled';
      case 'disabled':
      default:
        return 'Disabled';
    }
  }

  async updateAccountStatus(id: string, newStatus: 'Enabled' | 'Disabled'): Promise<void> {
    try {
      const dbStatus = newStatus === 'Enabled' ? 'active' : 'disabled';

      await argosPool.query('UPDATE ad_platform_account SET status = ? WHERE account_number = ?', [
        dbStatus,
        id,
      ]);
    } catch (error) {
      log.error('accountStatus', 'Error updating account status:', error);
      throw error;
    }
  }
}

export const accountStatusService = new AccountStatusService();
