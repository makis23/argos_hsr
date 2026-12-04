// apps/server/src/modules/time/services/audit.test.ts
import { describe, it, expect } from 'vitest';
import type { TimeAuditEventInput } from '@argos/types';
import { buildAuditInsert } from './audit';

const base: TimeAuditEventInput = {
  actorUserId: 5,
  action: 'category.update',
  recordType: 'time_category',
  recordId: 7,
  priorValue: { displayName: 'Old' },
  newValue: { displayName: 'New' },
  reason: null,
};

describe('buildAuditInsert', () => {
  it('parameterises every value', () => {
    const { sql, params } = buildAuditInsert(base);
    expect(sql).toContain('INSERT INTO time_audit_event');
    expect((sql.match(/\?/g) ?? []).length).toBe(params.length);
    expect(sql).not.toContain('category.update');
    expect(sql).not.toContain('Old');
  });

  it('serialises prior and new value as JSON strings', () => {
    const { params } = buildAuditInsert(base);
    expect(params).toContain(JSON.stringify({ displayName: 'Old' }));
    expect(params).toContain(JSON.stringify({ displayName: 'New' }));
  });

  it('passes a null prior value through as null, not the string "null"', () => {
    const { params } = buildAuditInsert({ ...base, action: 'category.create', priorValue: null });
    expect(params).toContain(null);
    expect(params).not.toContain('null');
  });

  it('passes a null new value through for a delete', () => {
    const { params } = buildAuditInsert({
      ...base, action: 'rate.delete', newValue: null, reason: 'superseded before any entry',
    });
    expect(params[5]).toBeNull();          // newValue's slot
    expect(params).not.toContain('null');  // never the string form
  });

  it('stamps occurred_at_utc in SQL rather than from the app clock', () => {
    const { sql } = buildAuditInsert(base);
    expect(sql).toContain('UTC_TIMESTAMP()');
  });

  it('rejects a reason longer than the column', () => {
    expect(() => buildAuditInsert({ ...base, reason: 'x'.repeat(501) }))
      .toThrow(/reason/);
  });

  it('accepts a reason at exactly the column length', () => {
    expect(() => buildAuditInsert({ ...base, reason: 'x'.repeat(500) })).not.toThrow();
  });
});
