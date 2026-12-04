// apps/server/src/modules/shared/filters/service.ts
import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2';
import type {
  FilterClientOption,
  FilterClientWithWebsites,
  FilterScope,
  FilterWebsiteOption,
} from '@argos/types';
import { log } from '../../../utils/log';

// Websites with active Ads (an open google_accounts row) or active SEO.
const ACTIVE_SERVICES = `(
  (ga.start_date IS NOT NULL AND ga.end_date IS NULL)
  OR (w.seo_start IS NOT NULL AND w.seo_end IS NULL)
)`;
const HAS_GA4 = `(w.ga4 IS NOT NULL AND w.ga4 <> '')`;

/** The website conditions a scope asks for, as SQL over `websites w LEFT JOIN google_accounts ga`. */
function websiteConditions(scope: FilterScope): string[] {
  const conditions: string[] = [];
  if ((scope.websites ?? 'services') === 'services') conditions.push(ACTIVE_SERVICES);
  if (scope.requires === 'ga4') conditions.push(HAS_GA4);
  return conditions;
}

class FiltersService {
  /**
   * Clients with their websites nested, for a picker that selects both at once.
   * One round trip instead of one call per client.
   *
   * Only clients that have at least one website are returned: a client with none
   * cannot be picked here, because every row is a client/website pair. The
   * caller is told how many were dropped so the omission is never silent.
   *
   * This never touches the issue tables — counts are the calling module's own
   * business, supplied separately.
   */
  async getClientsWithWebsites(
    scope: FilterScope = {},
  ): Promise<{ clients: FilterClientWithWebsites[]; excluded: { noWebsites: number } }> {
    const clients = await this.getClients(scope);
    if (!clients.length) return { clients: [], excluded: { noWebsites: 0 } };

    const conn = await argosPool.getConnection();
    try {
      // websites.client_id joins clients.id — not record_id.
      const ids = clients.map((c) => c.id);
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT w.id, w.name, w.client_id
           FROM websites w
          WHERE w.client_id IN (${ids.map(() => '?').join(', ')})
          ORDER BY w.name`,
        ids,
      );

      const byClient = new Map<string, { id: string; name: string }[]>();
      for (const row of rows) {
        const key = String(row.client_id);
        const list = byClient.get(key) ?? [];
        list.push({ id: String(row.id), name: row.name as string });
        byClient.set(key, list);
      }

      const withWebsites = clients
        .map((client) => ({ ...client, websites: byClient.get(client.id) ?? [] }))
        .filter((client) => client.websites.length > 0);

      return {
        clients: withWebsites,
        excluded: { noWebsites: clients.length - withWebsites.length },
      };
    } finally {
      conn.release();
    }
  }

  /**
   * Clients for the shared client filter. With the default scope: every Active client.
   * `requires` keeps only clients that have at least one website matching the scope.
   */
  async getClients(scope: FilterScope = {}): Promise<FilterClientOption[]> {
    try {
      const where: string[] = [];
      const params: unknown[] = [];
      if ((scope.status ?? 'active') === 'active') where.push(`c.status = 'Active'`);
      if (scope.entityTypes?.length) {
        where.push(`c.entity_type IN (${scope.entityTypes.map(() => '?').join(', ')})`);
        params.push(...scope.entityTypes);
      }
      if (scope.requires) {
        where.push(`EXISTS (
          SELECT 1 FROM websites w
          LEFT JOIN google_accounts ga ON ga.site_id = w.id
          WHERE w.client_id = c.id AND ${websiteConditions(scope).join(' AND ')}
        )`);
      }

      const [rows] = await argosPool.query<RowDataPacket[]>(
        `SELECT c.id, c.record_id AS match_id, c.name, c.status, c.entity_type
           FROM argos.clients c
          ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
          ORDER BY c.name`,
        params,
      );

      return rows.map((row) => ({
        id: row.id.toString(),
        name: row.name,
        match_id: row.match_id,
        status: row.status,
        entityType: row.entity_type,
      }));
    } catch (error) {
      log.error('filters', 'Error fetching clients from clients:', error);
      throw error;
    }
  }

  /**
   * Websites of one client for the shared website filter. With the default scope: websites
   * with active Ads (open google_accounts row) or active SEO.
   */
  async getClientWebsites(clientId: string, scope: FilterScope = {}): Promise<FilterWebsiteOption[]> {
    try {
      const [clientRows] = await argosPool.query<RowDataPacket[]>(`SELECT id FROM clients WHERE id = ?`, [clientId]);
      if (clientRows.length === 0) {
        throw new Error(`No client found with id: ${clientId}`);
      }
      const id = clientRows[0]!.id;

      const conditions = websiteConditions(scope);
      const [rows] = await argosPool.query<RowDataPacket[]>(
        `SELECT DISTINCT w.id, w.name
           FROM websites w
           LEFT JOIN google_accounts ga ON ga.site_id = w.id
          WHERE w.client_id = ?
            ${conditions.map((c) => `AND ${c}`).join(' ')}
          ORDER BY w.name`,
        [id],
      );

      return rows.map((row) => ({
        id: row.id.toString(),
        name: row.name,
      }));
    } catch (error) {
      log.error('filters', 'Error fetching client websites from websites:', error);
      throw error;
    }
  }
}

export const filtersService = new FiltersService();
