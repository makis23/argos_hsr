// apps/server/src/modules/time/services/reportFilters.test.ts
import { describe, it, expect } from 'vitest';
import {
  MAX_CSV_RANGE_DAYS,
  MAX_CSV_REPORT_ROWS,
  MAX_RANGE_DAYS,
  MAX_REPORT_ROWS,
  maxReportRangeDays,
  rangeSpanDays,
  reportRowCap,
  buildEntryWhere,
  VIEW_PREDICATE,
} from './reportFilters';

describe('rangeSpanDays', () => {
  it('counts a single day as zero span', () => {
    expect(rangeSpanDays('2026-08-03', '2026-08-03')).toBe(0);
  });

  it('counts whole days between two dates', () => {
    expect(rangeSpanDays('2026-08-03', '2026-08-10')).toBe(7);
  });

  it('crosses a month boundary correctly', () => {
    expect(rangeSpanDays('2026-07-30', '2026-08-02')).toBe(3);
  });

  it('is unaffected by a DST transition, because the substrate is UTC', () => {
    // US DST ends 2026-11-01. A local-time subtraction would give 366.958…
    expect(rangeSpanDays('2026-10-25', '2026-11-08')).toBe(14);
  });

  it('caps a rolling year plus a week', () => {
    expect(MAX_RANGE_DAYS).toBe(371);
  });
});

describe('MAX_REPORT_ROWS', () => {
  it('is the on-screen cap, not the CSV cap', () => {
    expect(MAX_REPORT_ROWS).toBe(25_000);
    expect(MAX_CSV_REPORT_ROWS).toBeGreaterThan(38_799);
    expect(MAX_CSV_REPORT_ROWS).toBe(100_000);
  });
});

describe('MAX_CSV_RANGE_DAYS', () => {
  it('covers the two-year Harvest import without opening a decade', () => {
    expect(MAX_CSV_RANGE_DAYS).toBeGreaterThan(MAX_RANGE_DAYS);
    expect(MAX_CSV_RANGE_DAYS).toBe(800);
    expect(rangeSpanDays('2025-01-01', '2026-08-24')).toBeLessThanOrEqual(MAX_CSV_RANGE_DAYS);
    expect(rangeSpanDays('2025-01-01', '2026-08-24')).toBeGreaterThan(MAX_RANGE_DAYS);
  });
});

describe('screen vs CSV gates (#832)', () => {
  const harvestSpan = { from: '2025-01-01' as const, to: '2026-08-24' as const };

  it('rejects the two-year import span on screen and accepts it for CSV', () => {
    const span = rangeSpanDays(harvestSpan.from, harvestSpan.to);
    expect(span).toBeGreaterThan(maxReportRangeDays(false));
    expect(span).toBeLessThanOrEqual(maxReportRangeDays(true));
  });

  it('keeps the screen row cap below the import and the CSV cap above it', () => {
    expect(reportRowCap(false)).toBe(MAX_REPORT_ROWS);
    expect(reportRowCap(true)).toBe(MAX_CSV_REPORT_ROWS);
    expect(reportRowCap(false)).toBeLessThan(38_799);
    expect(reportRowCap(true)).toBeGreaterThan(38_799);
  });
});

describe('buildEntryWhere', () => {
  const base = { from: '2026-08-03' as const, to: '2026-08-09' as const };

  it('always filters the date range, and always by parameter', () => {
    const where = buildEntryWhere(base);
    expect(where.sql).toBe('te.local_work_date BETWEEN ? AND ?');
    expect(where.params).toEqual(['2026-08-03', '2026-08-09']);
  });

  it('adds one fragment and one param per optional filter', () => {
    const where = buildEntryWhere({ ...base, profileId: 4 });
    expect(where.sql).toBe('te.local_work_date BETWEEN ? AND ? AND te.profile_id = ?');
    expect(where.params).toEqual(['2026-08-03', '2026-08-09', 4]);
  });

  it('filters role against the SNAPSHOT, never the profile (AC-13)', () => {
    const where = buildEntryWhere({ ...base, role: 'Analyst' });
    expect(where.sql).toContain('te.role_snapshot = ?');
    expect(where.sql).not.toContain('tp.');
    expect(where.params).toContain('Analyst');
  });

  it('filters billability on the effective (post-override) value', () => {
    const where = buildEntryWhere({ ...base, billable: true });
    expect(where.sql).toContain('te.effective_billable = ?');
    expect(where.params).toEqual(['2026-08-03', '2026-08-09', 1]);
  });

  it('treats billable:false as a real filter, not as absent', () => {
    const where = buildEntryWhere({ ...base, billable: false });
    expect(where.sql).toContain('te.effective_billable = ?');
    expect(where.params).toEqual(['2026-08-03', '2026-08-09', 0]);
  });

  it('composes every filter, in a stable order', () => {
    const where = buildEntryWhere({
      ...base,
      profileId: 4,
      role: 'Analyst',
      clientRecordId: 12,
      categoryId: 3,
      billable: true,
    });
    expect(where.sql).toBe(
      'te.local_work_date BETWEEN ? AND ? AND te.profile_id = ?' +
        ' AND te.role_snapshot = ? AND te.client_record_id = ?' +
        ' AND te.category_id = ? AND te.effective_billable = ?',
    );
    expect(where.params).toEqual(['2026-08-03', '2026-08-09', 4, 'Analyst', 12, 3, 1]);
  });

  it('never places a filter VALUE into the SQL string', () => {
    const where = buildEntryWhere({
      ...base,
      role: "Analyst' OR 1=1 --",
      profileId: 4,
    });
    expect(where.sql).not.toContain('1=1');
    expect(where.sql).not.toContain('Analyst');
    expect(where.sql).not.toContain('4');
    expect(where.params).toContain("Analyst' OR 1=1 --");
  });

  it('ignores includeCost and batchId, which are not row filters', () => {
    const where = buildEntryWhere({ ...base, includeCost: true, batchId: 7 });
    expect(where.sql).toBe('te.local_work_date BETWEEN ? AND ?');
    expect(where.params).toEqual(['2026-08-03', '2026-08-09']);
  });
});

describe('VIEW_PREDICATE', () => {
  it('restricts paid-leave to leave categories', () => {
    expect(VIEW_PREDICATE['paid-leave']).toBe("tc.category_type = 'leave'");
  });

  it('adds nothing to team-time or client-labor', () => {
    expect(VIEW_PREDICATE['team-time']).toBeNull();
    expect(VIEW_PREDICATE['client-labor']).toBeNull();
  });

  it('has an entry for every view, so a new view cannot silently default', () => {
    expect(Object.keys(VIEW_PREDICATE).sort()).toEqual([
      'client-forecast',
      'client-labor',
      'paid-leave',
      'payment-prep',
      'submission-status',
      'team-time',
      'utilization',
    ]);
  });
});
