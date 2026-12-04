// apps/server/src/modules/argos-v3/client-management/services/google-tools.service.ts
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { baseClientManagementService } from './base.service';
import { log } from '../../../../utils/log';

class GoogleToolsService {
  /**
   * Get Google tools configuration for a website
   */
  async getGoogleTools(websiteId: number): Promise<{
    ga4: string | null;
    gmc: string | null;
    gsc: { gsc_url: string; permission: string } | null;
  }> {
    try {
      const [websiteRows] = await argosPool.query<RowDataPacket[]>(`
        SELECT ga4 FROM websites WHERE id = ?
      `, [websiteId]);
  
      const ga4 = (websiteRows.length > 0 && websiteRows[0]?.ga4) ? websiteRows[0].ga4 : null;
  
      const [gmcRows] = await argosPool.query<RowDataPacket[]>(`
        SELECT merchant_id FROM gmc_accounts WHERE site_id = ? LIMIT 1
      `, [websiteId]);
  
      const gmc = (gmcRows.length > 0 && gmcRows[0]?.merchant_id) ? gmcRows[0].merchant_id : null;
  
      const [gscRows] = await argosPool.query<RowDataPacket[]>(`
        SELECT gsc_url, permission FROM google_search_accounts WHERE site_id = ? LIMIT 1
      `, [websiteId]);
  
      const gsc = (gscRows.length > 0 && gscRows[0]) ? {
        gsc_url: gscRows[0].gsc_url || '',
        permission: gscRows[0].permission || ''
      } : null;
  
      return { ga4, gmc, gsc };
    } catch (error) {
      log.error('client-management', 'Error fetching Google tools:', error);
      throw error;
    }
  }

  /**
   * Save Google tools configuration for a website
   */
  async saveGoogleTools(
    websiteId: number, 
    data: {
      ga4: string | null;
      gmc: string | null;
      gsc: { gsc_url: string; permission: string } | null;
    }
  ): Promise<void> {
    try {
      // Handle GA4
      if (data.ga4) {
        await argosPool.query(`
          UPDATE websites SET ga4 = ?, last_modified_at = NOW(6) WHERE id = ?
        `, [data.ga4, websiteId]);
      } else {
        // Clear GA4 if null
        await argosPool.query(`
          UPDATE websites SET ga4 = NULL, last_modified_at = NOW(6) WHERE id = ?
        `, [websiteId]);
      }

      // Handle GMC
      if (data.gmc) {
        const [existingGmc] = await argosPool.query<RowDataPacket[]>(`
          SELECT id FROM gmc_accounts WHERE site_id = ?
        `, [websiteId]);

        if (existingGmc.length > 0) {
          await argosPool.query(`
            UPDATE gmc_accounts SET merchant_id = ?, updated_at = CURRENT_TIMESTAMP WHERE site_id = ?
          `, [data.gmc, websiteId]);
        } else {
          await argosPool.query(`
            INSERT INTO gmc_accounts (site_id, merchant_id) VALUES (?, ?)
          `, [websiteId, data.gmc]);
        }
      } else {
        // Delete GMC record if null
        await argosPool.query(`
          DELETE FROM gmc_accounts WHERE site_id = ?
        `, [websiteId]);
      }

      // Handle GSC
      if (data.gsc) {
        const [existingGsc] = await argosPool.query<RowDataPacket[]>(`
          SELECT id FROM google_search_accounts WHERE site_id = ?
        `, [websiteId]);

        if (existingGsc.length > 0) {
          await argosPool.query(`
            UPDATE google_search_accounts SET gsc_url = ?, permission = ? WHERE site_id = ?
          `, [data.gsc.gsc_url, data.gsc.permission, websiteId]);
        } else {
          await argosPool.query(`
            INSERT INTO google_search_accounts (site_id, gsc_url, permission) VALUES (?, ?, ?)
          `, [websiteId, data.gsc.gsc_url, data.gsc.permission]);
        }
      } else {
        // Delete GSC record if null
        await argosPool.query(`
          DELETE FROM google_search_accounts WHERE site_id = ?
        `, [websiteId]);
      }

      await baseClientManagementService.updateWebsiteLastModified(websiteId);
      await baseClientManagementService.updateOnboardingCompletion(websiteId);
    } catch (error) {
      log.error('client-management', 'Error saving Google tools:', error);
      throw error;
    }
  }
}

export const googleToolsService = new GoogleToolsService();