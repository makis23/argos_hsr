// apps/server/src/modules/time/services/seed/entityConfigSeed.ts
import type { EntityType } from '@argos/types';
import { defaultBillableFor } from '../billability';

/**
 * Build the `time_entity_config` upsert: one row per client.
 *
 * Every client is seeded, including inactive ones, so an entry against a
 * historically inactive client still resolves a default rather than falling
 * through to a rule that does not exist.
 *
 * The `ON DUPLICATE KEY UPDATE` clause deliberately does not touch
 * `default_billable` — it assigns the key to itself, which is the idiomatic
 * MySQL no-op. Re-running therefore inserts rows for new clients without
 * reverting a billability an admin has changed.
 */
export function buildEntityConfigUpsert(
  clients: Array<{ recordId: number; entityType: EntityType }>,
): { sql: string; params: (string | number)[] } {
  if (clients.length === 0) {
    throw new Error('no clients to seed');
  }

  const values = clients.map(() => '(?, ?)').join(',\n         ');
  const params: (string | number)[] = [];

  for (const client of clients) {
    params.push(client.recordId, defaultBillableFor(client.entityType) ? 1 : 0);
  }

  const sql = `
    INSERT INTO time_entity_config (client_record_id, default_billable)
    VALUES ${values}
    ON DUPLICATE KEY UPDATE
      client_record_id = VALUES(client_record_id)
  `;

  return { sql, params };
}
