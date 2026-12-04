// apps/server/src/modules/dev-tools/test-api-calls/gmc-api/service.ts
import { RowDataPacket } from 'mysql2/promise';
import { argosPool } from '../../../../config/database';
import { GmcServiceResponse } from '@argos/types';
import { MerchantApiError, getShippingSettings } from '../../../../services/merchant-api';
import { log } from '../../../../utils/log';

class GmcApiService {
  private async getMerchantId(websiteId: string): Promise<string> {
    const connection = await argosPool.getConnection();
    try {
      const [rows] = await connection.execute<RowDataPacket[]>(
        'SELECT merchant_id FROM gmc_accounts WHERE site_id = ? LIMIT 1',
        [websiteId]
      );
      const row = rows[0];
      if (!row?.merchant_id) {
        throw new Error(`No GMC merchant account found for website ID: ${websiteId}`);
      }
      return String(row.merchant_id);
    } finally {
      connection.release();
    }
  }

  async getShippingSettings(websiteId: string): Promise<GmcServiceResponse> {
    try {
      const merchantId = await this.getMerchantId(websiteId);
      const data = await getShippingSettings(merchantId);
      return { success: true, merchantId, data };
    } catch (error: any) {
      log.error('GmcApiService', 'getShippingSettings error:', error);
      const isApiError = error instanceof MerchantApiError;
      let details: unknown = undefined;
      if (isApiError) {
        try {
          details = JSON.parse(error.responseBody);
        } catch {
          details = error.responseBody;
        }
      }
      return {
        success: false,
        error: {
          message: error instanceof Error ? error.message : 'Unknown error',
          status: isApiError ? error.statusCode : undefined,
          details,
        },
      };
    }
  }
}

export const gmcApiService = new GmcApiService();
