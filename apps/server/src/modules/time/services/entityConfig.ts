// apps/server/src/modules/time/services/entityConfig.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { EntityConfigEntry, EntityType } from '@argos/types';
import { argosPool } from '../../../config/database';
import { defaultBillableFor } from './billability';
import { ConflictError, NotFoundError, isDuplicateKeyError } from './writeErrors';
import { writeAuditEvent } from './auditWriter';

/**
 * Every client with its billability default.
 *
 * LEFT JOIN, not INNER: a client with no config row must still appear, flagged
 * unconfigured, or a newly added client would be invisible in the admin screen
 * and silently default to billable at entry time.
 */
export async function listEntityConfig(): Promise<EntityConfigEntry[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT c.record_id, c.name, c.status, c.entity_type,
              tec.default_billable,
              EXISTS (
                SELECT 1 FROM time_audit_event tae
                 WHERE tae.record_type = 'time_entity_config'
                   AND tae.record_id = c.record_id
                   AND tae.action = 'entity_config.autocreate'
              ) AS auto_created
         FROM clients c
         LEFT JOIN time_entity_config tec ON tec.client_record_id = c.record_id
        ORDER BY c.name`,
    );

    return rows.map((row) => {
      const entityType = String(row.entity_type) as EntityType;
      return {
        clientRecordId: Number(row.record_id),
        // Null is preserved rather than collapsed to '', so the screen can
        // render a placeholder the way it does for a null status instead of
        // showing an unlabelled blank row.
        clientName: row.name === null ? null : String(row.name),
        clientStatus: row.status === null ? null : String(row.status),
        entityType,
        // An explicitly configured row always wins. When there is none, the
        // billability is DERIVED from entity_type via defaultBillableFor —
        // external is billable, internal and lab are not — and `configured:
        // false` tells the screen the value is derived rather than decided.
        //
        // This derivation exists ONLY so that a client added since the seeder
        // last ran still renders. Spec §3.2 seeds time_entity_config with a row
        // for every client precisely so there is "deliberately no 'missing row
        // means billable' rule to get wrong". Phase 2's entry write path must
        // NOT reuse this fallback: an entry against an unconfigured client must
        // either fail or cause a config row to be created, never silently
        // derive a billability that nobody chose.
        defaultBillable: row.default_billable === null
          ? defaultBillableFor(entityType)
          : Boolean(row.default_billable),
        configured: row.default_billable !== null,
        autoCreated: Boolean(row.auto_created),
      };
    });
  } finally {
    connection.release();
  }
}

/**
 * The internal StatBid entity, or null when none exists.
 *
 * `clients` has no unique key on `entity_type`, so "the StatBid row" has to be
 * resolved rather than assumed. Exactly one row is the only good answer:
 * zero means BA-12 (create the StatBid client) has not been done, and two or
 * more means a second internal entity was added without deciding which one
 * paid leave belongs to. Neither is a silent pick — `resolveEntityForCategory`
 * turns null into a message naming the fix, and ambiguity throws here.
 *
 * Returns null rather than throwing on zero rows so the caller can decide
 * whether it matters: a module entry does not need this at all, and resolving
 * it unconditionally would make every entry pay for a query only leave uses.
 */
export async function resolveInternalEntity(
  connection: PoolConnection,
): Promise<number | null> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT record_id FROM clients WHERE entity_type = 'internal'`,
  );

  if (rows.length === 0) return null;
  if (rows.length > 1) {
    throw new ConflictError(
      `${rows.length} clients are marked as the internal entity, so paid leave cannot be `
        + 'assigned unambiguously. An admin must leave exactly one row with entity_type = internal.',
    );
  }
  return Number(rows[0]!.record_id);
}

/**
 * An entity's default billability, creating the config row if it is missing.
 *
 * `listEntityConfig` above DERIVES a value for a client with no config row so
 * the admin screen can still render it, and warns that the write path must not
 * reuse that fallback. This is the write path's answer: it creates the row, so
 * the value becomes a decision of record rather than a derivation nobody made
 * (§13 decision 28, and decision 2's "no default rule exists").
 *
 * The insert is attributed to the actor and audited under its own action,
 * `entity_config.autocreate`, because `time_entity_config` has no column
 * distinguishing an admin's choice from an entry's side effect — the audit
 * trail is the only place that distinction can live, which is why the Setup
 * screen surfaces these rows as needing review.
 *
 * A concurrent creator's duplicate-key error re-reads instead of failing, so
 * the audit event appears exactly once: only the transaction that really
 * created the row writes it.
 */
export async function resolveEntityBillability(
  connection: PoolConnection,
  clientRecordId: number,
  actorUserId: number,
): Promise<boolean> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT c.entity_type, tec.default_billable
       FROM clients c
       LEFT JOIN time_entity_config tec ON tec.client_record_id = c.record_id
      WHERE c.record_id = ?`,
    [clientRecordId],
  );

  const row = rows[0];
  if (!row) throw new NotFoundError(`no client with record_id ${clientRecordId}`);

  if (row.default_billable !== null) return Boolean(row.default_billable);

  const entityType = String(row.entity_type) as EntityType;
  const derived = defaultBillableFor(entityType);

  try {
    await connection.execute(
      `INSERT INTO time_entity_config (client_record_id, default_billable, updated_by)
       VALUES (?, ?, ?)`,
      [clientRecordId, derived ? 1 : 0, actorUserId],
    );
  } catch (insertError) {
    // fk_tec_client is satisfied — the client row was just read — so the only
    // constraint this INSERT can violate is the primary key, which means
    // another transaction created the row first. Its value wins.
    if (!isDuplicateKeyError(insertError)) throw insertError;

    // FOR UPDATE, not a plain SELECT: this transaction's REPEATABLE READ
    // snapshot was established by the LEFT JOIN read above, before the
    // concurrent transaction that won the race committed its INSERT. A plain
    // read would still be looking at that earlier snapshot and would find no
    // row, defeating the recovery it exists to perform. FOR UPDATE reads the
    // latest committed version instead, so it actually sees the winner's row.
    const [reread] = await connection.execute<RowDataPacket[]>(
      `SELECT default_billable FROM time_entity_config WHERE client_record_id = ? FOR UPDATE`,
      [clientRecordId],
    );
    const rereadRow = reread[0];
    if (!rereadRow) {
      // Genuinely impossible now: FOR UPDATE reads the latest committed row,
      // and a committed INSERT is what raised ER_DUP_ENTRY in the first
      // place. If this fires, the row was deleted between the insert
      // conflict and this read, which nothing in this module ever does.
      throw new Error('time_entity_config row vanished after a duplicate-key insert');
    }
    return Boolean(rereadRow.default_billable);
  }

  await writeAuditEvent(connection, {
    actorUserId,
    action: 'entity_config.autocreate',
    recordType: 'time_entity_config',
    recordId: clientRecordId,
    priorValue: null,
    newValue: { clientRecordId, defaultBillable: derived, entityType, source: 'entry-write' },
    reason: null,
  });

  return derived;
}
