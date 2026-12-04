// apps/server/src/modules/time/services/seed/entityConfigSeed.test.ts
import { describe, it, expect } from 'vitest';
import { buildEntityConfigUpsert } from './entityConfigSeed';

// defaultBillableFor's own tests live in ../billability.test.ts, beside the rule.

describe('buildEntityConfigUpsert', () => {
  const clients = [
    { recordId: 168, entityType: 'external' as const },
    { recordId: 179, entityType: 'lab' as const },
    { recordId: 323, entityType: 'internal' as const },
  ];

  it('writes one row per client', () => {
    const { sql, params } = buildEntityConfigUpsert(clients);
    expect(sql.match(/\(\?, \?\)/g)).toHaveLength(3);
    expect(params).toHaveLength(6);
  });

  it('pairs each record id with its derived billability as 1/0', () => {
    const { params } = buildEntityConfigUpsert(clients);
    expect(params).toEqual([168, 1, 179, 0, 323, 0]);
  });

  it('does not overwrite a billability an admin has already set', () => {
    // BA-6 refinements are made through the admin screen. Re-running the
    // seeder must not silently revert them, so existing rows are left alone.
    const { sql } = buildEntityConfigUpsert(clients);
    expect(sql).toContain('ON DUPLICATE KEY UPDATE');
    expect(sql).toContain('client_record_id = VALUES(client_record_id)');
    expect(sql).not.toContain('default_billable = VALUES(default_billable)');
  });

  it('never interpolates a record id', () => {
    const { sql } = buildEntityConfigUpsert(clients);
    expect(sql).not.toContain('168');
  });

  it('throws on an empty client list rather than producing invalid SQL', () => {
    expect(() => buildEntityConfigUpsert([])).toThrow('no clients to seed');
  });
});
