// apps/server/src/modules/time/services/import/parseHarvest.test.ts
import { describe, it, expect } from 'vitest';
import type { HarvestRow } from '@argos/types';
import { parseHarvestCsv } from './parseHarvest';

/**
 * The parsed row at `index`, failing loudly when there isn't one.
 *
 * `noUncheckedIndexedAccess` makes a bare `rows[0]` possibly undefined, and
 * asserting on a property of undefined would report a confusing failure. This
 * turns a missing row into its own clear message.
 */
function rowAt(rows: HarvestRow[], index: number): HarvestRow {
  const row = rows[index];
  if (!row) throw new Error(`expected a parsed row at index ${index}, got ${rows.length} row(s)`);
  return row;
}

const HEADER =
  'Date,Client,Project,Project Code,Task,Notes,Hours,Billable?,Invoiced?,Approved?,' +
  'First Name,Last Name,Employee Id,Roles,Teams,Employee?,Billable Rate,Billable Amount,' +
  'Cost Rate,Cost Amount,Currency,External Reference URL';

// Two real rows from harvest_time_report_from2026-01-01to2026-12-31.csv.
const ROW_STATBID =
  '2026-01-01,StatBid,"Operations (team management, support, coordination)",,' +
  'Team Communication,"",4.0,No,No,No,Shilo,Jones,,Strategist,,Yes,0.0,0.0,100.0,400.0,' +
  'United States Dollar - USD,';

const ROW_BILLABLE =
  '2026-02-03,Dungarees,SEO,,SEO / Content,"Category page copy",1.5,Yes,No,No,' +
  'Alex,Rivera,,Specialist,,Yes,150.0,225.0,60.0,90.0,United States Dollar - USD,';

describe('parseHarvestCsv', () => {
  it('parses a row into typed fields', () => {
    const row = rowAt(parseHarvestCsv(`${HEADER}\n${ROW_STATBID}`), 0);
    expect(row.date).toBe('2026-01-01');
    expect(row.client).toBe('StatBid');
    expect(row.task).toBe('Team Communication');
    expect(row.hours).toBe(4);
    expect(row.firstName).toBe('Shilo');
    expect(row.roles).toBe('Strategist');
  });

  it('keeps commas inside quoted fields intact', () => {
    const row = rowAt(parseHarvestCsv(`${HEADER}\n${ROW_STATBID}`), 0);
    expect(row.project).toBe('Operations (team management, support, coordination)');
  });

  it('maps Billable? Yes and No onto a boolean', () => {
    const rows = parseHarvestCsv(`${HEADER}\n${ROW_STATBID}\n${ROW_BILLABLE}`);
    expect(rowAt(rows, 0).billable).toBe(false);
    expect(rowAt(rows, 1).billable).toBe(true);
  });

  it('represents an empty note as an empty string, not undefined', () => {
    const row = rowAt(parseHarvestCsv(`${HEADER}\n${ROW_STATBID}`), 0);
    expect(row.notes).toBe('');
  });

  it('parses decimal hours and rates as numbers', () => {
    const row = rowAt(parseHarvestCsv(`${HEADER}\n${ROW_STATBID}\n${ROW_BILLABLE}`), 1);
    expect(row.hours).toBe(1.5);
    expect(row.costRate).toBe(60);
    expect(row.billableRate).toBe(150);
  });

  it('returns an empty array for a header-only file', () => {
    expect(parseHarvestCsv(HEADER)).toEqual([]);
  });

  it('throws rather than importing zero hours when the Hours cell is blank', () => {
    const blankHours = ROW_STATBID.replace(',4.0,No,No,No,', ',,No,No,No,');
    expect(() => parseHarvestCsv(`${HEADER}\n${blankHours}`)).toThrow(
      /row 1: Hours is missing or not a number/,
    );
  });

  it('throws when the Hours cell is not a number', () => {
    const badHours = ROW_STATBID.replace(',4.0,No,No,No,', ',n/a,No,No,No,');
    expect(() => parseHarvestCsv(`${HEADER}\n${badHours}`)).toThrow(
      /Hours is missing or not a number/,
    );
  });

  it('names the offending row so a 17,542-row import can be corrected', () => {
    const badHours = ROW_BILLABLE.replace(',1.5,Yes,', ',,Yes,');
    expect(() => parseHarvestCsv(`${HEADER}\n${ROW_STATBID}\n${badHours}`)).toThrow(/row 2:/);
  });

  it('throws when a required column is missing', () => {
    expect(() => parseHarvestCsv('Date,Client\n2026-01-01,StatBid')).toThrow(
      /missing required column/i,
    );
  });

  it('rejects a header with Update Date as an exact match for Date', () => {
    const badHeader =
      'Update Date,Client,Project,Task,Notes,Hours,Billable?,First Name,Last Name';
    expect(() => parseHarvestCsv(badHeader)).toThrow(/missing required column: Date/i);
  });
});
