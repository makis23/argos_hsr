// apps/server/src/modules/time/services/paymentPrep.ts
import type { RowDataPacket } from 'mysql2/promise';
import type {
  BenefitPaymentRail, LocalDate, PaymentBatchSummary, PaymentPrepWeekTotal, ReportRow, ReportSummary,
  TimesheetWeekStatus,
} from '@argos/types';
import { argosPool } from '../../../config/database';
import { ENTRY_FROM } from './entryReads';
import { MAX_REPORT_ROWS } from './reportFilters';
import { COLUMN_SQL, ReportTooLargeError } from './reporting';

/** The requested batch does not exist. The controller turns this into a 404. */
export class PaymentBatchNotFoundError extends Error {
  constructor(batchId: number) {
    super(`Payment batch ${batchId} does not exist`);
    this.name = 'PaymentBatchNotFoundError';
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Every payment batch, newest first — the payment-prep view's picker.
 *
 * ONE round trip. `payment_batch` deliberably stores no totals (parent spec
 * §3.3), so hours and cost are summed from `payment_batch_week` here: one
 * source of truth rather than two that can disagree. The LEFT JOIN keeps a
 * batch with no weeks visible as a zero-week batch rather than hiding it,
 * because a batch that locked nothing is a fact worth seeing.
 *
 * `generated_at_utc` is formatted as an explicit UTC string in SQL, not left
 * as a DATETIME for the driver to parse in the Node process's local zone.
 */
export async function listPaymentBatches(): Promise<PaymentBatchSummary[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT pb.id AS id,
              DATE_FORMAT(pb.period_start, '%Y-%m-%d') AS period_start,
              DATE_FORMAT(pb.period_end, '%Y-%m-%d') AS period_end,
              DATE_FORMAT(pb.generated_at_utc, '%Y-%m-%dT%H:%i:%sZ') AS generated_at_iso,
              COUNT(pbw.timesheet_week_id) AS week_count,
              COALESCE(SUM(pbw.hours), 0) AS hours,
              COALESCE(SUM(pbw.cost_amount), 0) AS cost_amount
         FROM payment_batch pb
         LEFT JOIN payment_batch_week pbw ON pbw.batch_id = pb.id
        GROUP BY pb.id, pb.period_start, pb.period_end, pb.generated_at_utc
        ORDER BY pb.id DESC`,
    );

    return rows.map((row) => ({
      id: Number(row.id),
      periodStart: String(row.period_start) as LocalDate,
      periodEnd: String(row.period_end) as LocalDate,
      generatedAtUtc: String(row.generated_at_iso),
      weekCount: Number(row.week_count),
      // DECIMAL arithmetic comes back as a string over the driver.
      hours: Number(row.hours),
      costAmount: Number(row.cost_amount),
    }));
  } finally {
    connection.release();
  }
}

/**
 * One payment batch, as paid and as it stands now (design D2 and D2a).
 *
 * TWO round trips:
 *
 * 1. The batch's weeks, with `hours` and `cost_amount` READ FROM
 *    `payment_batch_week`. Those columns were frozen at lock time by
 *    `paymentBatches.ts`, and they — not a fresh sum — are what the batch
 *    actually paid. Re-aggregating from `time_entry` is precisely how a week
 *    reopened and edited after payment would report today's numbers as though
 *    they had been paid.
 * 2. The entry detail rows for those exact (profile, week) pairs, because
 *    EX-02's column set is entry-grain. The pairs go in as a row-constructor
 *    `IN ((?,?),(?,?),…)` built from round trip 1's OWN result — never from
 *    caller input — so this stays one round trip regardless of how many weeks
 *    the batch holds, and reads no week outside it.
 *
 * The entry-derived total is reported BESIDE the stored one, never instead of
 * it. When they disagree the week changed after payment: the week is flagged
 * `divergedSincePayment`, both numbers stay visible, and neither is quietly
 * corrected to match the other. Phase 3's risk table asks for exactly that —
 * surface the divergence rather than hide it — and it is the only reason this
 * report is worth more than a spreadsheet.
 *
 * A week can appear in TWO batches: `payment_batch_week`'s primary key is
 * `(batch_id, timesheet_week_id)`, so nothing prevents it (see
 * `WeekOutstandingRow.previouslyLockedInBatch`). This function is scoped to
 * one `batch_id`, so it reports what THIS batch paid and is unaffected.
 */
export async function runPaymentPrepReport(
  batchId: number,
  columns: string[],
): Promise<{ rows: ReportRow[]; summary: ReportSummary; paymentWeeks: PaymentPrepWeekTotal[] }> {
  const specs = columns.map((name) => {
    const spec = COLUMN_SQL[name];
    if (!spec) {
      throw new Error(`runPaymentPrepReport: no SQL is defined for the column '${name}'`);
    }
    return { name, spec };
  });

  // Whether cost is in play is DERIVED from the granted column list, never
  // passed in beside it. `columns` is the permission decision, already made by
  // `exportColumnsFor` before any row is read (parent spec §2.2), and a second
  // parameter saying the same thing is a second thing that can disagree with
  // it — which is how a summary comes to carry cost totals for a caller who
  // was granted no cost columns. Same reasoning as `runEntryReport`.
  const includeCost = columns.includes('labor_cost');

  const connection = await argosPool.getConnection();
  try {
    // Round trip 1 — the stored, frozen figures. `tp.display_name` is identity,
    // not role: every role and rate in the detail rows comes from
    // `te.*_snapshot` (§2.3 principle 3).
    const [weekRows] = await connection.execute<RowDataPacket[]>(
      `SELECT pbw.timesheet_week_id AS timesheet_week_id,
              pbw.submission_version_at_lock AS submission_version_at_lock,
              pbw.hours AS paid_hours,
              pbw.cost_amount AS paid_cost_amount,
              tw.profile_id AS profile_id,
              DATE_FORMAT(tw.week_start_date, '%Y-%m-%d') AS week_start,
              tw.status AS status,
              tw.submission_version AS submission_version,
              tp.display_name AS display_name,
              tp.payment_rail AS payment_rail
         FROM payment_batch_week pbw
         JOIN timesheet_week tw ON tw.id = pbw.timesheet_week_id
         JOIN time_profile tp ON tp.id = tw.profile_id
        WHERE pbw.batch_id = ?
        ORDER BY tp.display_name, tw.week_start_date`,
      [batchId],
    );

    if (weekRows.length === 0) {
      // Distinguish "no such batch" from "a batch that locked nothing": the
      // first is a bad request, the second is a real if unusual state.
      const [batchRows] = await connection.execute<RowDataPacket[]>(
        'SELECT id FROM payment_batch WHERE id = ?',
        [batchId],
      );
      if (batchRows.length === 0) throw new PaymentBatchNotFoundError(batchId);
      return {
        rows: [],
        summary: {
          rowCount: 0, totalHours: 0, billableHours: 0,
          totalLaborCost: includeCost ? 0 : null,
          totalBillableAmount: includeCost ? 0 : null,
          byClient: [],
        },
        paymentWeeks: [],
      };
    }

    const paymentWeeks: PaymentPrepWeekTotal[] = weekRows.map((row) => ({
      timesheetWeekId: Number(row.timesheet_week_id),
      profileId: Number(row.profile_id),
      displayName: String(row.display_name),
      weekStart: String(row.week_start) as LocalDate,
      submissionVersionAtLock: Number(row.submission_version_at_lock),
      currentSubmissionVersion: Number(row.submission_version),
      currentStatus: String(row.status) as TimesheetWeekStatus,
      paidHours: Number(row.paid_hours),
      // Gated on `includeCost`, derived from the granted `columns` — the same
      // gate the detail rows obey. Absent, never 0, when the caller was not
      // granted cost columns: see `PaymentPrepWeekTotal.paidCostAmount`'s doc
      // comment.
      paidCostAmount: includeCost ? Number(row.paid_cost_amount) : undefined,
      // Filled in from round trip 2 below.
      currentHours: 0,
      currentCostAmount: includeCost ? 0 : undefined,
      divergedSincePayment: false,
      paymentRail: (row.payment_rail as BenefitPaymentRail | null) ?? null,
    }));

    // Round trip 2 — the entry detail. The pair list is built from round trip
    // 1's result, so the placeholders are ours and the values are parameters.
    const pairPlaceholders = paymentWeeks.map(() => '(?, ?)').join(', ');
    const pairParams: (string | number)[] = [];
    for (const week of paymentWeeks) {
      pairParams.push(week.profileId, week.weekStart);
    }

    const selected = [
      ...specs.map((entry) => entry.spec.sql),
      'te.minutes AS _minutes',
      'te.effective_billable AS _billable',
      'te.client_record_id AS _client_record_id',
      'c.name AS _client_name',
      'te.profile_id AS _profile_id',
      "DATE_FORMAT(DATE_SUB(te.local_work_date, INTERVAL WEEKDAY(te.local_work_date) DAY),"
        + " '%Y-%m-%d') AS _week_start",
      ...(includeCost
        ? [
          // Kept RAW (no /60, no ROUND) so it can be summed per week and per
          // report before any rounding happens — see the accumulation below.
          'te.minutes * te.cost_rate_snapshot AS _raw_cost_numerator',
          'ROUND(IF(te.effective_billable, te.minutes * te.billable_rate_snapshot / 60, 0), 2)'
            + ' AS _billable_amount']
        : []),
    ];

    const [entryRows] = await connection.execute<RowDataPacket[]>(
      `SELECT ${selected.join(', ')}
         ${ENTRY_FROM}
        WHERE (te.profile_id,
               DATE_SUB(te.local_work_date, INTERVAL WEEKDAY(te.local_work_date) DAY))
              IN (${pairPlaceholders})
        ORDER BY te.local_work_date, tp.display_name, te.id
        LIMIT ${MAX_REPORT_ROWS + 1}`,
      pairParams,
    );

    // Design D4: entry-grain reads refuse above the cap rather than truncate.
    // Bounded in practice by a pay period, but the same refusal-not-truncation
    // rule applies here as everywhere else — a silently truncated CSV in a
    // payroll-adjacent report is the worst failure available.
    if (entryRows.length > MAX_REPORT_ROWS) {
      throw new ReportTooLargeError(
        `This batch covers more than ${MAX_REPORT_ROWS.toLocaleString('en-US')} entries. `
        + 'The export is refused rather than truncated, so a partial file cannot be '
        + 'mistaken for a complete one.',
      );
    }

    const weekByKey = new Map<string, PaymentPrepWeekTotal>();
    for (const week of paymentWeeks) {
      weekByKey.set(`${week.profileId}|${week.weekStart}`, week);
    }

    const rows: ReportRow[] = [];
    let totalMinutes = 0;
    let billableMinutes = 0;
    // Accumulated RAW and rounded once at the end, deliberately matching
    // `createPaymentBatch`'s `SUM(te.minutes * te.cost_rate_snapshot) / 60`
    // rounded once in JS. Rounding each entry first and summing the rounded
    // values differs by cents from arithmetic order alone, and this figure is
    // compared against the frozen `cost_amount` that path wrote — so a batch
    // nobody touched would display two different dollar amounts side by side
    // and read as "changed after payment". Same rule `entryRowMappers.ts`'s
    // `money` helper documents.
    let totalRawCostNumerator = 0;
    let totalBillableAmount = 0;
    const currentMinutesByWeek = new Map<string, number>();
    const currentRawCostNumeratorByWeek = new Map<string, number>();

    for (const row of entryRows) {
      const reportRow: ReportRow = {};
      for (const entry of specs) {
        reportRow[entry.name] = entry.spec.map(row);
      }
      rows.push(reportRow);

      const minutes = Number(row._minutes);
      totalMinutes += minutes;
      if (Number(row._billable) === 1) billableMinutes += minutes;
      const rawCostNumerator = includeCost ? Number(row._raw_cost_numerator) : 0;
      totalRawCostNumerator += rawCostNumerator;
      totalBillableAmount += includeCost ? Number(row._billable_amount) : 0;

      const weekKey = `${Number(row._profile_id)}|${String(row._week_start)}`;
      currentMinutesByWeek.set(weekKey, (currentMinutesByWeek.get(weekKey) ?? 0) + minutes);
      currentRawCostNumeratorByWeek.set(
        weekKey,
        (currentRawCostNumeratorByWeek.get(weekKey) ?? 0) + rawCostNumerator,
      );
    }

    for (const [weekKey, minutes] of currentMinutesByWeek) {
      const week = weekByKey.get(weekKey);
      if (!week) continue;
      week.currentHours = round2(minutes / 60);
      // Divide by 60 and round ONCE — see the comment on
      // `totalRawCostNumerator` above for why this must match the lock path.
      // Absent, never 0, when cost is withheld — same reasoning as
      // `paidCostAmount` above.
      week.currentCostAmount = includeCost
        ? Math.round(((currentRawCostNumeratorByWeek.get(weekKey) ?? 0) / 60) * 100) / 100
        : undefined;
    }

    for (const week of paymentWeeks) {
      // Either signal is enough. The version is the reliable one — a reopen
      // and resubmit increments it — and the hours comparison catches a week
      // whose total moved without the version doing so. The cost comparison
      // is trustworthy only because currentCostAmount is now computed with
      // the SAME accumulate-raw-then-round-once arithmetic as the frozen
      // paidCostAmount (see above) — if either rounding path changes, this
      // flag can start firing (or stop firing) spuriously. Skipped entirely
      // when cost is withheld: both fields are `undefined` rather than 0, so
      // comparing them would either be a type error or compare two absences —
      // neither is a meaningful divergence signal for a caller with no cost
      // access, which is why the comparison is gated on `includeCost` first.
      week.divergedSincePayment = week.currentSubmissionVersion > week.submissionVersionAtLock
        || week.currentHours !== week.paidHours
        || (includeCost && week.currentCostAmount !== week.paidCostAmount);
    }

    return {
      rows,
      summary: {
        rowCount: rows.length,
        totalHours: round2(totalMinutes / 60),
        billableHours: round2(billableMinutes / 60),
        totalLaborCost: includeCost
          ? Math.round((totalRawCostNumerator / 60) * 100) / 100
          : null,
        totalBillableAmount: includeCost ? round2(totalBillableAmount) : null,
        byClient: [],
      },
      paymentWeeks,
    };
  } finally {
    connection.release();
  }
}
