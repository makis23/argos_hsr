// apps/server/src/modules/time/services/reporting.test.ts
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RowDataPacket } from 'mysql2/promise';

vi.mock('../../../config/database', () => ({
  argosPool: {
    getConnection: vi.fn(),
  },
}));

import { argosPool } from '../../../config/database';
import { MAX_CSV_REPORT_ROWS, MAX_REPORT_ROWS, reportRowCap } from './reportFilters';
import { ReportTooLargeError, runEntryReport } from './reporting';

const filters = { from: '2025-01-01' as const, to: '2026-08-24' as const };
const columns = ['local_work_date'];

function fakeRows(count: number): RowDataPacket[] {
  return Array.from({ length: count }, () => ({
    local_work_date: '2025-06-01',
    _minutes: 60,
    _billable: 1,
    _client_record_id: 1,
    _client_name: 'Acme',
  })) as RowDataPacket[];
}

function mockPoolRows(rows: RowDataPacket[]): {
  execute: ReturnType<typeof vi.fn>;
  release: ReturnType<typeof vi.fn>;
} {
  const execute = vi.fn().mockResolvedValue([rows]);
  const release = vi.fn();
  vi.mocked(argosPool.getConnection).mockResolvedValue({
    execute,
    release,
  } as never);
  return { execute, release };
}

describe('runEntryReport row caps (#832)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uses LIMIT screenCap+1 by default and refuses one row over the screen cap', async () => {
    const { execute, release } = mockPoolRows(fakeRows(MAX_REPORT_ROWS + 1));

    await expect(runEntryReport('team-time', columns, filters)).rejects.toMatchObject({
      name: 'ReportTooLargeError',
      message: expect.stringMatching(/too large to show on screen.*Export CSV/i),
    });

    const sql = String(execute.mock.calls[0]?.[0]);
    expect(sql).toContain(`LIMIT ${MAX_REPORT_ROWS + 1}`);
    expect(sql).not.toContain(`LIMIT ${MAX_CSV_REPORT_ROWS + 1}`);
    expect(release).toHaveBeenCalledOnce();
  });

  it('accepts a Harvest-sized result under the CSV row cap', async () => {
    // Past the screen cap, under the CSV cap — the case #832 exists for.
    const harvestSized = 38_799;
    expect(harvestSized).toBeGreaterThan(reportRowCap(false));
    expect(harvestSized).toBeLessThanOrEqual(reportRowCap(true));

    const { execute, release } = mockPoolRows(fakeRows(harvestSized));
    const result = await runEntryReport('team-time', columns, filters, reportRowCap(true));

    const sql = String(execute.mock.calls[0]?.[0]);
    expect(sql).toContain(`LIMIT ${MAX_CSV_REPORT_ROWS + 1}`);
    expect(result.rows).toHaveLength(harvestSized);
    expect(release).toHaveBeenCalledOnce();
  });

  it('still refuses when the CSV cap is exceeded', async () => {
    const { execute, release } = mockPoolRows(fakeRows(MAX_CSV_REPORT_ROWS + 1));

    await expect(
      runEntryReport('team-time', columns, filters, reportRowCap(true)),
    ).rejects.toMatchObject({
      name: 'ReportTooLargeError',
      message: expect.stringMatching(/CSV export covers more than 100,000/),
    });

    const sql = String(execute.mock.calls[0]?.[0]);
    expect(sql).toContain(`LIMIT ${MAX_CSV_REPORT_ROWS + 1}`);
    expect(release).toHaveBeenCalledOnce();
  });
});
