// apps/server/src/modules/argos-v3/client-management/services/client.service.ts
import { argosPool } from '../../../../config/database';
import { RowDataPacket, ResultSetHeader } from 'mysql2';
import { Client2, Website2, CreateClientRequest, CreateWebsiteRequest } from '@argos/types';
import { baseClientManagementService } from './base.service';
import { log } from '../../../../utils/log';

class ClientService {
  /**
   * Update client status
   */
  async updateClientStatus(clientRecordId: number, status: 'Active' | 'Inactive'): Promise<void> {
    try {
      const userId = undefined; // You can pass this if available from request

      await argosPool.query(
        `
      UPDATE clients 
      SET status = ?
      WHERE record_id = ?
    `,
        [status, clientRecordId],
      );

      if (userId) {
        await baseClientManagementService.updateClientLastModified(clientRecordId, userId);
      }
    } catch (error) {
      log.error('client-management', 'Error updating client status:', error);
      throw error;
    }
  }

  /**
   * Update SEO start date
   */
  async updateSeoStartDate(
    websiteId: number,
    seoStart: string | null,
    userId?: number,
  ): Promise<void> {
    try {
      if (userId) {
        await argosPool.query(
          `
        UPDATE websites 
        SET seo_start = ?, last_modified_at = NOW(6), last_modified_by = ?
        WHERE id = ?
      `,
          [seoStart, userId, websiteId],
        );
      } else {
        await argosPool.query(
          `
        UPDATE websites 
        SET seo_start = ?, last_modified_at = NOW(6)
        WHERE id = ?
      `,
          [seoStart, websiteId],
        );
      }

      // Update client's last_modified_by
      if (userId) {
        const [websiteRows] = await argosPool.query<RowDataPacket[]>(
          `
        SELECT c.record_id 
        FROM websites w
        JOIN clients c ON c.id = w.client_id
        WHERE w.id = ?
      `,
          [websiteId],
        );

        if (websiteRows.length > 0) {
          await baseClientManagementService.updateClientLastModified(
            websiteRows[0]!.record_id,
            userId,
          );
        }
      }
    } catch (error) {
      log.error('client-management', 'Error updating SEO start date:', error);
      throw error;
    }
  }

  /**
   * Update SEO end date
   */
  async updateSeoEndDate(websiteId: number, seoEnd: string | null, userId?: number): Promise<void> {
    try {
      if (userId) {
        await argosPool.query(
          `
        UPDATE websites
        SET seo_end = ?, last_modified_at = NOW(6), last_modified_by = ?
        WHERE id = ?
      `,
          [seoEnd, userId, websiteId],
        );
      } else {
        await argosPool.query(
          `
        UPDATE websites
        SET seo_end = ?, last_modified_at = NOW(6)
        WHERE id = ?
      `,
          [seoEnd, websiteId],
        );
      }

      // Update client's last_modified_by
      if (userId) {
        const [websiteRows] = await argosPool.query<RowDataPacket[]>(
          `
        SELECT c.record_id
        FROM websites w
        JOIN clients c ON c.id = w.client_id
        WHERE w.id = ?
      `,
          [websiteId],
        );

        if (websiteRows.length > 0) {
          await baseClientManagementService.updateClientLastModified(
            websiteRows[0]!.record_id,
            userId,
          );
        }
      }
    } catch (error) {
      log.error('client-management', 'Error updating SEO end date:', error);
      throw error;
    }
  }

  /**
   * Get all clients with stats and last modified by user info
   */
  async getClients(): Promise<Client2[]> {
    try {
      // FIX: Removed "WHERE c.status = 'Active'" so inactive clients are included in the response
      const [rows] = await argosPool.query<RowDataPacket[]>(`
        SELECT 
          c.id,
          c.record_id,
          c.name,
          c.status,
          c.business_type,
          COUNT(w.id) as website_count,
          SUM(CASE WHEN w.onboarding_completed = 0 OR w.onboarding_completed IS NULL THEN 1 ELSE 0 END) as incomplete_websites,
          MAX(w.last_modified_at) as last_modified,
          (SELECT u.name FROM user u WHERE u.id = c.last_modified_by LIMIT 1) as last_modified_by_name,
          (SELECT u.profile_picture FROM user u WHERE u.id = c.last_modified_by LIMIT 1) as last_modified_by_picture
        FROM clients c
        LEFT JOIN websites w ON CAST(w.client_id AS CHAR) = c.id
        GROUP BY c.id, c.record_id, c.name, c.status, c.business_type, c.last_modified_by
        ORDER BY last_modified DESC
      `);

      return rows.map((row) => ({
        id: row.id,
        record_id: row.record_id,
        name: row.name,
        status: row.status,
        business_type: row.business_type,
        website_count: row.website_count || 0,
        needs_attention: (row.incomplete_websites || 0) > 0,
        last_modified: row.last_modified || null,
        last_modified_by_name: row.last_modified_by_name || null,
        last_modified_by_picture: row.last_modified_by_picture || null,
      }));
    } catch (error) {
      log.error('client-management', 'Error fetching clients:', error);
      throw error;
    }
  }

  /**
   * Create a new client
   */
  async createClient(
    data: CreateClientRequest,
    userId?: number,
  ): Promise<{ client_id: string; record_id: number }> {
    try {
      let clientId = '';
      let idExists = true;

      while (idExists) {
        const randomNum = Math.floor(Math.random() * 90000) + 20000;
        clientId = randomNum.toString();

        const [existingRows] = await argosPool.query<RowDataPacket[]>(
          `
          SELECT id FROM clients WHERE id = ?
        `,
          [clientId],
        );

        idExists = existingRows.length > 0;
      }

      const [result] = await argosPool.query<ResultSetHeader>(
        `
        INSERT INTO clients (id, name, status, business_type, include_in_alerts, last_modified_by)
        VALUES (?, ?, ?, ?, 0, ?)
      `,
        [clientId, data.name, data.status, data.business_type, userId || null],
      );

      return {
        client_id: clientId,
        record_id: result.insertId,
      };
    } catch (error) {
      log.error('client-management', 'Error creating client:', error);
      throw error;
    }
  }

  /**
   * Get client ID from record_id
   */
  async getClientId(recordId: number): Promise<string | null> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(
        `
        SELECT id FROM clients WHERE record_id = ?
      `,
        [recordId],
      );

      return rows.length > 0 ? rows[0]!.id : null;
    } catch (error) {
      log.error('client-management', 'Error getting client ID:', error);
      throw error;
    }
  }

  /**
   * Get all websites for a specific client
   */
  async getClientWebsites(clientRecordId: number): Promise<Website2[]> {
    try {
      const [clientRows] = await argosPool.query<RowDataPacket[]>(
        `
        SELECT id FROM clients WHERE record_id = ?
      `,
        [clientRecordId],
      );

      if (clientRows.length === 0) {
        return [];
      }

      const clientId = clientRows[0]!.id;

      const [rows] = await argosPool.query<RowDataPacket[]>(
        `
        SELECT 
          id,
          client_id,
          name,
          domain,
          platform,
          onboarding_completed,
          last_modified_at
        FROM websites
        WHERE client_id = ?
        ORDER BY id DESC
      `,
        [clientId],
      );

      return rows.map((row) => ({
        id: row.id,
        client_id: row.client_id,
        name: row.name,
        domain: row.domain,
        platform: row.platform,
        onboarding_completed: row.onboarding_completed === 1,
        last_modified_at: row.last_modified_at || null,
      }));
    } catch (error) {
      log.error('client-management', 'Error fetching client websites:', error);
      throw error;
    }
  }

  /**
   * Create a new website
   */
  async createWebsite(
    data: CreateWebsiteRequest,
    userId?: number,
  ): Promise<{ website_id: number }> {
    try {
      const [clientRows] = await argosPool.query<RowDataPacket[]>(
        `
        SELECT id FROM clients WHERE record_id = ?
      `,
        [data.client_id],
      );

      if (clientRows.length === 0) {
        throw new Error('Client not found');
      }

      const clientId = clientRows[0]!.id;

      const [result] = await argosPool.query<ResultSetHeader>(
        `
        INSERT INTO websites (client_id, name, domain, platform, seo_only, onboarding_completed, last_modified_at, last_modified_by)
        VALUES (?, ?, ?, ?, ?, 0, NOW(6), ?)
      `,
        [clientId, data.name, data.domain, data.platform, data.seo_only ? 1 : 0, userId || null],
      );

      // Update client's last_modified_by
      if (userId) {
        await baseClientManagementService.updateClientLastModified(data.client_id, userId);
      }

      return { website_id: result.insertId };
    } catch (error) {
      log.error('client-management', 'Error creating website:', error);
      throw error;
    }
  }

  /**
   * Get website basic info
   */
  async getWebsiteBasicInfo(
    websiteId: number,
  ): Promise<{
    name: string;
    domain: string;
    platform: string;
    seo_start: string | null;
    seo_end: string | null;
    seo_only: boolean;
  } | null> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(
        `
        SELECT name, domain, platform, seo_start, seo_end, seo_only
        FROM websites
        WHERE id = ?
      `,
        [websiteId],
      );

      if (rows.length === 0) {
        return null;
      }

      return {
        name: rows[0]!.name,
        domain: rows[0]!.domain,
        platform: rows[0]!.platform,
        seo_start: rows[0]!.seo_start || null,
        seo_end: rows[0]!.seo_end || null,
        seo_only: Boolean(rows[0]!.seo_only),
      };
    } catch (error) {
      log.error('client-management', 'Error fetching website basic info:', error);
      throw error;
    }
  }

  /**
   * Update website basic info
   */
  async updateWebsiteBasicInfo(
    websiteId: number,
    data: Partial<CreateWebsiteRequest>,
    userId?: number,
  ): Promise<void> {
    try {
      // Only written when the caller sent it, so a request without the field
      // leaves the flag alone instead of clearing it.
      const seoOnlySet = data.seo_only === undefined ? '' : ', seo_only = ?';
      const seoOnlyValue = data.seo_only === undefined ? [] : [data.seo_only ? 1 : 0];

      if (userId) {
        await argosPool.query(
          `
          UPDATE websites 
          SET name = ?, domain = ?, platform = ?${seoOnlySet}, last_modified_at = NOW(6), last_modified_by = ?
          WHERE id = ?
        `,
          [data.name, data.domain, data.platform, ...seoOnlyValue, userId, websiteId],
        );
      } else {
        await argosPool.query(
          `
          UPDATE websites 
          SET name = ?, domain = ?, platform = ?${seoOnlySet}, last_modified_at = NOW(6)
          WHERE id = ?
        `,
          [data.name, data.domain, data.platform, ...seoOnlyValue, websiteId],
        );
      }

      // The two ads steps move in or out of the checklist with this flag, so the
      // stored completion has to be recomputed — Basic Info is otherwise the one
      // save path that never touches it.
      if (data.seo_only !== undefined) {
        await baseClientManagementService.updateOnboardingCompletion(websiteId, userId);
      }

      // Update client's last_modified_by
      if (userId) {
        const [websiteRows] = await argosPool.query<RowDataPacket[]>(
          `
          SELECT c.record_id 
          FROM websites w
          JOIN clients c ON c.id = w.client_id
          WHERE w.id = ?
        `,
          [websiteId],
        );

        if (websiteRows.length > 0) {
          await baseClientManagementService.updateClientLastModified(
            websiteRows[0]!.record_id,
            userId,
          );
        }
      }
    } catch (error) {
      log.error('client-management', 'Error updating website basic info:', error);
      throw error;
    }
  }

  /**
   * Get onboarding status
   */
  async getOnboardingStatus(websiteId: number) {
    return baseClientManagementService.getOnboardingStatus(websiteId);
  }
}

export const clientService = new ClientService();
