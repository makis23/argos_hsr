import { argosPool } from '../../../../config/database';
import { RowDataPacket, ResultSetHeader } from 'mysql2';
import { Competitor } from '@argos/types';
import { baseClientManagementService } from './base.service';
import { log } from '../../../../utils/log';

class CompetitorsService {
  async getCompetitors(websiteId: number): Promise<Competitor[]> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(`
        SELECT id, site_id, domain, is_primary
        FROM competitors
        WHERE site_id = ?
        ORDER BY is_primary DESC, id ASC
      `, [websiteId]);

      return rows.map(row => ({
        id: row.id,
        site_id: row.site_id,
        domain: row.domain,
        is_primary: row.is_primary === 1,
      }));
    } catch (error) {
      log.error('client-management', 'Error fetching competitors:', error);
      throw error;
    }
  }

  async addCompetitors(websiteId: number, domains: string[]): Promise<void> {
    try {
      // Bulk insert values: [[site_id, domain1], [site_id, domain2], ...]
      const values = domains.map(domain => [websiteId, domain.toLowerCase()]);

      await argosPool.query<ResultSetHeader>(`
        INSERT INTO competitors (site_id, domain)
        VALUES ?
      `, [values]);

      await baseClientManagementService.updateWebsiteLastModified(websiteId);
      await baseClientManagementService.updateOnboardingCompletion(websiteId);
    } catch (error) {
      log.error('client-management', 'Error adding competitors:', error);
      throw error;
    }
  }

  async toggleIsPrimary(competitorId: number): Promise<{ id: number; is_primary: boolean }> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(
        'SELECT id, is_primary FROM competitors WHERE id = ?',
        [competitorId]
      );

      if (rows.length === 0) {
        throw new Error('Competitor not found');
      }

      await argosPool.query(
        'UPDATE competitors SET is_primary = 1 - is_primary WHERE id = ?',
        [competitorId]
      );

      return { id: competitorId, is_primary: rows[0]!.is_primary === 0 };
    } catch (error) {
      log.error('client-management', 'Error toggling is_primary:', error);
      throw error;
    }
  }

  async removeCompetitor(competitorId: number): Promise<void> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(`
        SELECT site_id FROM competitors WHERE id = ?
      `, [competitorId]);

      if (rows.length === 0) {
        throw new Error('Competitor not found');
      }

      const websiteId = rows[0]!.site_id;

      await argosPool.query(`DELETE FROM competitors WHERE id = ?`, [competitorId]);

      await baseClientManagementService.updateWebsiteLastModified(websiteId);
      await baseClientManagementService.updateOnboardingCompletion(websiteId);
    } catch (error) {
      log.error('client-management', 'Error removing competitor:', error);
      throw error;
    }
  }
}

export const competitorsService = new CompetitorsService();