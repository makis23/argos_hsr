// apps/server/src/modules/time/services/qboBills.ts
import type { RowDataPacket } from 'mysql2/promise';
import type { QboBillBatch, QboBillMember } from '@argos/types';
import { argosPool } from '../../../config/database';
import { cell } from './csv';
import { PaymentBatchNotFoundError } from './paymentPrep';

/**
 * QuickBooks Online's bills-import header, verbatim. The asterisks mark the
 * fields QBO requires, and the importer maps columns by these exact names.
 */
const QBO_HEADER = [
  '*Bill Number', '*Vendor', 'Mailing Address', 'Terms', '*Bill Date', 'Due Date',
  'Location', 'Memo', '*Type', 'Category/Account', 'Product/Service', 'Quantity', 'Rate',
  'Description', 'Amount', 'Billable', 'Customer/Project', 'Tax Rate', 'Class',
] as const;

/**
 * The zone a batch's bill date is read in. Payroll runs on Pacific time — every
 * time profile is America/Los_Angeles — and batch 3, generated 00:41 UTC on
 * 2026-09-30, was billed as 09/29/2026.
 */
const BILL_DATE_ZONE = 'America/Los_Angeles';

/** '2026-08-31' → '8/31/2026', the unpadded form the memo and description use. */
function shortDate(localDate: string): string {
  const [y, m, d] = localDate.split('-').map(Number);
  return `${m}/${d}/${y}`;
}

/** An instant's calendar date in `BILL_DATE_ZONE`, as QBO's MM/DD/YYYY. */
function billDate(isoUtc: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: BILL_DATE_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(isoUtc));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('month')}/${get('day')}/${get('year')}`;
}

/**
 * The bills file for one batch: one bill per member, in the order given.
 *
 * Pure, so the exact text QBO receives can be checked without a database. No
 * BOM, unlike `toCsv`: QBO's importer matches the first header by name, and a
 * BOM ahead of `*Bill Number` risks it not being recognised.
 */
export function formatQboBills(batch: QboBillBatch, members: QboBillMember[]): string {
  const range = `${shortDate(batch.periodStart)}-${shortDate(batch.periodEnd)}`;
  const date = billDate(batch.generatedAtUtc);

  const lines = [QBO_HEADER.map((name) => cell(name)).join(',')];
  members.forEach((member, index) => {
    const row: Record<string, string | number> = {
      '*Bill Number': `PP${batch.id}-${String(index + 1).padStart(2, '0')}`,
      '*Vendor': member.displayName,
      Terms: 'Due on receipt',
      '*Bill Date': date,
      'Due Date': date,
      Memo: `Payment prep batch ${batch.id}: ${range}`,
      '*Type': 'Category Details',
      'Category/Account': 'Payroll Expenses:Contractors',
      Description: `Contract labor ${range} (${member.hours.toFixed(2)} hrs)`,
      Amount: member.amount,
    };
    lines.push(QBO_HEADER.map((name) => cell(row[name] ?? null)).join(','));
  });
  return `${lines.join('\r\n')}\r\n`;
}

/**
 * One batch's QBO bills: every member whose payment rail is `qbo`, with the
 * hours and amount the batch LOCKED — `payment_batch_week`'s frozen figures,
 * never a fresh sum from `time_entry` (same reasoning as
 * `runPaymentPrepReport`). A week edited after payment is flagged on the
 * payment-prep screen; it does not change what this file bills.
 *
 * ONE round trip. The rail filter sits in the inner join's ON clause so a
 * batch with no QBO members still returns its own row (with a NULL member)
 * and can be told apart from a batch that does not exist.
 *
 * A member whose locked amount is zero gets no bill: QBO refuses a bill with
 * nothing on it, and there is nothing to pay.
 */
export async function buildQboBillsCsv(batchId: number): Promise<string> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT pb.id AS id,
              DATE_FORMAT(pb.period_start, '%Y-%m-%d') AS period_start,
              DATE_FORMAT(pb.period_end, '%Y-%m-%d') AS period_end,
              DATE_FORMAT(pb.generated_at_utc, '%Y-%m-%dT%H:%i:%sZ') AS generated_at_iso,
              tp.id AS profile_id,
              tp.display_name AS display_name,
              SUM(pbw.hours) AS hours,
              SUM(pbw.cost_amount) AS amount
         FROM payment_batch pb
         LEFT JOIN (payment_batch_week pbw
                    JOIN timesheet_week tw ON tw.id = pbw.timesheet_week_id
                    JOIN time_profile tp ON tp.id = tw.profile_id AND tp.payment_rail = 'qbo')
           ON pbw.batch_id = pb.id
        WHERE pb.id = ?
        GROUP BY pb.id, pb.period_start, pb.period_end, pb.generated_at_utc,
                 tp.id, tp.display_name
        ORDER BY tp.display_name`,
      [batchId],
    );
    if (rows.length === 0) throw new PaymentBatchNotFoundError(batchId);

    const first = rows[0]!;
    const batch: QboBillBatch = {
      id: Number(first.id),
      periodStart: String(first.period_start),
      periodEnd: String(first.period_end),
      generatedAtUtc: String(first.generated_at_iso),
    };
    // DECIMAL sums come back as strings over the driver.
    const members: QboBillMember[] = rows
      .filter((row) => row.profile_id !== null && Number(row.amount) > 0)
      .map((row) => ({
        displayName: String(row.display_name),
        hours: Number(row.hours),
        amount: Number(row.amount),
      }));
    return formatQboBills(batch, members);
  } finally {
    connection.release();
  }
}
