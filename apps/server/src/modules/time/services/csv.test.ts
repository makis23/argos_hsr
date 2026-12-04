// apps/server/src/modules/time/services/csv.test.ts
import { describe, it, expect } from 'vitest';
import { toCsv } from './csv';

const BOM = '\uFEFF';

describe('toCsv', () => {
  it('writes the header row from the column list, in order', () => {
    const csv = toCsv(['team_member', 'duration_hours'], []);
    expect(csv).toBe(`${BOM}team_member,duration_hours\r\n`);
  });

  it('writes one line per row, reading cells by column name', () => {
    const csv = toCsv(['team_member', 'duration_hours'], [
      { team_member: 'Saira', duration_hours: 1.5 },
      { team_member: 'Andrew', duration_hours: 8 },
    ]);
    expect(csv).toBe(
      `${BOM}team_member,duration_hours\r\nSaira,1.5\r\nAndrew,8\r\n`,
    );
  });

  it('quotes a cell containing a comma, and does not quote one without', () => {
    const csv = toCsv(['note'], [{ note: 'Reviewed ads, then paused two' }]);
    expect(csv).toBe(`${BOM}note\r\n"Reviewed ads, then paused two"\r\n`);
  });

  it('doubles an embedded quote and wraps the cell', () => {
    const csv = toCsv(['note'], [{ note: 'Client said "no"' }]);
    expect(csv).toBe(`${BOM}note\r\n"Client said ""no"""\r\n`);
  });

  it('quotes a cell containing a newline so the row stays one record', () => {
    const csv = toCsv(['note'], [{ note: 'line one\nline two' }]);
    expect(csv).toBe(`${BOM}note\r\n"line one\nline two"\r\n`);
  });

  it('writes an empty field for null, distinct from the string "null"', () => {
    const csv = toCsv(['client_name'], [{ client_name: null }]);
    expect(csv).toBe(`${BOM}client_name\r\n\r\n`);
  });

  it('writes a column the row does not carry as an empty field', () => {
    // A row missing a column is a caller bug, but an exception here would fail
    // the whole export over one absent cell.
    const csv = toCsv(['a', 'b'], [{ a: 'x' }]);
    expect(csv).toBe(`${BOM}a,b\r\nx,\r\n`);
  });

  it('keeps false and 0 as themselves rather than as empty', () => {
    const csv = toCsv(['billable', 'hours'], [{ billable: false, hours: 0 }]);
    expect(csv).toBe(`${BOM}billable,hours\r\nfalse,0\r\n`);
  });

  it('neutralises a cell that Excel would read as a formula', () => {
    const csv = toCsv(['note'], [{ note: '=SUM(A1:A9)' }]);
    expect(csv).toBe(`${BOM}note\r\n'=SUM(A1:A9)\r\n`);
  });

  it('leaves a leading hyphen alone so ordinary text is not mangled', () => {
    const csv = toCsv(['note'], [{ note: '-- handover notes' }]);
    expect(csv).toBe(`${BOM}note\r\n-- handover notes\r\n`);
  });

  it('starts with a UTF-8 BOM so Excel reads accented names correctly', () => {
    const csv = toCsv(['client_name'], [{ client_name: 'Café Ltd' }]);
    expect(csv.startsWith(BOM)).toBe(true);
    expect(csv).toContain('Café Ltd');
  });
});
