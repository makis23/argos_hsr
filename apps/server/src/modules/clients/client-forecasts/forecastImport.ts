// apps/server/src/modules/clients/client-forecasts/forecastImport.ts
import { parse } from 'csv-parse/sync';
import type { ParsedForecastRow, ParsedForecast } from '@argos/types';

/**
 * Parse the owner's monthly invoice-forecast spreadsheet (design §6).
 *
 * NOTHING is interpreted here — no client resolution, no proration, no
 * writing. Exactly the division `parseHarvest.ts` draws: this file turns a
 * spreadsheet into typed rows and stops, so the parsing is testable against a
 * string fixture with no database and no session.
 */



/**
 * Rows above the header that are aggregates, not clients, plus the one row
 * BELOW the header that is a projection rather than a real client. Compared
 * case-insensitively on the trimmed first cell.
 */
const NON_CLIENT_NAMES = new Set(['new business estimates']);

/**
 * Cells that mean "no forecast", not "a forecast of zero".
 *
 * `$0.00` is included deliberately. In this sheet a zeroed month means the
 * service ended, and importing it as a real 0 would make the client's
 * `cost_to_invoice_pct` divide by zero rather than read as unknown. A
 * genuinely-zero month is indistinguishable from an ended one in the source,
 * so the safer reading wins.
 */
const SKIP_CELLS = new Set(['', '$0.00', '$0', '0', '#n/a', '#div/0!', '#ref!', '#value!', '-']);

const MONTH_NAMES = [
  'jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec',
];

/** 'Jul 2026' -> '2026-07-01'. Returns null for any header that is not a month,
 *  which is how the leading metadata columns are skipped. */
function monthColumnKey(header: string): string | null {
  const match = /^([A-Za-z]{3})[a-z]*\s+(\d{4})$/.exec(header.trim());
  if (!match) return null;
  const index = MONTH_NAMES.indexOf(match[1]!.toLowerCase());
  if (index === -1) return null;
  return `${match[2]}-${String(index + 1).padStart(2, '0')}-01`;
}

/** Strips `$`, thousands separators, spaces and a parenthesised negative. */
function parseAmount(raw: string): number | null {
  const negative = /^\(.*\)$/.test(raw.trim());
  const cleaned = raw.replace(/[$,\s()]/g, '');
  if (cleaned === '') return null;
  const value = Number(cleaned);
  if (!Number.isFinite(value)) return null;
  return negative ? -value : value;
}

export function parseForecastCsv(csv: string): ParsedForecast {
  const records: string[][] = parse(csv, {
    bom: true, relaxColumnCount: true, skipEmptyLines: true,
  });

  // The real header is the row whose first cell is exactly 'Client'. Several
  // summary rows precede it, and they have an empty first cell, so this is
  // unambiguous — and it is why the parser does not take a row offset.
  const headerIndex = records.findIndex(
    (row) => (row[0] ?? '').trim().toLowerCase() === 'client',
  );
  if (headerIndex === -1) {
    throw new Error(
      "Forecast sheet: no header row found (expected a row whose first cell is 'Client')",
    );
  }
  const header = records[headerIndex]!;

  const serviceIndex = header.findIndex(
    (cell) => (cell ?? '').trim().toLowerCase() === 'service',
  );
  if (serviceIndex === -1) {
    throw new Error("Forecast sheet: header has no 'Service' column");
  }

  // Optional: forecasts are per website (plan D10), but a sheet without the column still parses,
  // and resolveRows decides whether a blank Website ID is acceptable for that client.
  const websiteIndex = header.findIndex(
    (cell) => (cell ?? '').trim().toLowerCase() === 'website id',
  );
  // Optional too: the finance sheet names websites rather than numbering them, and writes
  // 'Multiple' for a service billed across the client's websites. resolveRows matches the name.
  const websiteNameIndex = header.findIndex(
    (cell) => (cell ?? '').trim().toLowerCase() === 'website',
  );

  // Months are located by NAME. Reading them by position would silently shift
  // every figure by a month if a column were ever inserted.
  const monthColumns: { index: number; key: string; label: string }[] = [];
  header.forEach((cell, index) => {
    const key = monthColumnKey(cell ?? '');
    if (key !== null) monthColumns.push({ index, key, label: (cell ?? '').trim() });
  });
  if (monthColumns.length === 0) {
    throw new Error("Forecast sheet: header has no month columns (expected e.g. 'Jul 2026')");
  }

  const rows: ParsedForecastRow[] = [];

  for (const record of records.slice(headerIndex + 1)) {
    const sheetName = (record[0] ?? '').trim();
    if (sheetName === '') continue;
    if (NON_CLIENT_NAMES.has(sheetName.toLowerCase())) continue;

    const service = (record[serviceIndex] ?? '').trim();
    // A row with no service carries no forecast this table can key. Skipped
    // rather than thrown: the sheet has trailing spacer rows.
    if (service === '') continue;
    // `time_client_forecast.service` is VARCHAR(64). Left unchecked, a longer
    // value would fail at INSERT time as a MySQL "Data too long" error, which
    // surfaces as a 500 instead of the 400 every other malformed-input case
    // here gets. The message names the client, the offending value and its
    // length so the cell is findable in the spreadsheet.
    if (service.length > 64) {
      throw new Error(
        `Forecast sheet: ${sheetName} / ${service}: `
        + `service name is too long (${service.length} characters, max 64)`,
      );
    }

    const rawWebsite = websiteIndex === -1 ? '' : (record[websiteIndex] ?? '').trim();
    if (rawWebsite !== '' && !/^[1-9][0-9]*$/.test(rawWebsite)) {
      throw new Error(
        `Forecast sheet: ${sheetName} / ${service}: `
        + `Website ID is not a whole number (got ${JSON.stringify(rawWebsite)})`,
      );
    }
    const websiteId = rawWebsite === '' ? null : Number(rawWebsite);
    const rawWebsiteName = websiteNameIndex === -1 ? '' : (record[websiteNameIndex] ?? '').trim();
    const websiteName = rawWebsiteName === '' ? null : rawWebsiteName;

    for (const column of monthColumns) {
      const raw = (record[column.index] ?? '').trim();
      if (SKIP_CELLS.has(raw.toLowerCase())) continue;

      const amount = parseAmount(raw);
      // A non-empty, non-skippable cell that will not parse is FATAL, the same
      // judgement `parseHarvest`'s `requiredHours` makes: in a load of
      // financial figures a silently zeroed cell is far worse than a refused
      // load. The message names the client, service and month column so the
      // cell is findable in the spreadsheet.
      if (amount === null) {
        throw new Error(
          `Forecast sheet: ${sheetName} / ${service} / ${column.label}: `
          + `amount is not a number (got ${JSON.stringify(raw)})`,
        );
      }

      rows.push({ sheetName, service, websiteId, websiteName, month: column.key, amount });
    }
  }

  const monthsCovered = [...new Set(rows.map((row) => row.month))].sort();
  return { rows, monthsCovered };
}
