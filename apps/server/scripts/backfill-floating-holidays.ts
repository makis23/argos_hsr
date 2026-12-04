// apps/server/scripts/backfill-floating-holidays.ts
//
// Classify paid-holiday time entries recorded BEFORE the floating-holiday
// engine existed, and record the floating ones against the HD-04 entitlement.
//
//   pnpm --filter @argos/server exec ts-node scripts/backfill-floating-holidays.ts
//   pnpm --filter @argos/server exec ts-node scripts/backfill-floating-holidays.ts --apply
//
// DRY RUN BY DEFAULT. Nothing is written without --apply.
//
// Deliberately does NOT load dotenv, for the reason verify-benefits-schema.ts
// gives: bootstrap only fills variables that are undefined, so a stale
// apps/server/.env would take precedence over Secret Manager.
//
// ---------------------------------------------------------------------------
// What it can and cannot do
// ---------------------------------------------------------------------------
// The hours a floating holiday delivers come from the stored ROUNDED trailing
// weekly average of that week (HD-05), which lives in `benefit_weekly_tier`.
// The submission hook only started writing tier rows when it shipped, so most
// historical weeks have none — and for those weeks the hours are genuinely
// unknown rather than defaultable. Guessing 8 would hand out hours nobody
// earned; guessing 4 would short someone.
//
// So this backfills the weeks that HAVE a tier row and reports the rest as
// skipped. It is safe to re-run: `uq_bfu_profile_date` makes an existing row a
// no-op, so once the accrual backfill has produced the missing tier rows,
// running this again picks up exactly the weeks it could not do before.

import { SecretManagerServiceClient } from '@google-cloud/secret-manager';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { BenefitHolidayPolicy, LocalDate } from '@argos/types';

const APPLY = process.argv.includes('--apply');

async function loadSecrets(): Promise<void> {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const secretName =
    nodeEnv === 'production' ? 'argosCredentials' : 'ArgosCredentialsDevelopment';

  const client = new SecretManagerServiceClient();
  const [version] = await client.accessSecretVersion({
    name: `projects/${process.env.GCP_PROJECT_ID || 'argos-31415'}/secrets/${secretName}/versions/latest`,
  });
  const payload = version.payload?.data?.toString();
  if (!payload) throw new Error(`Secret "${secretName}" returned empty payload`);

  for (const [key, value] of Object.entries(JSON.parse(payload) as Record<string, string>)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
  console.log(`Loaded credentials from Secret Manager (${secretName}, ${nodeEnv}).`);
}

interface HolidayEntry {
  profileId: number;
  displayName: string;
  timeEntryId: number;
  localWorkDate: LocalDate;
  weekStartDate: LocalDate;
}

async function main(): Promise<void> {
  await loadSecrets();
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { argosPool } = require('../src/config/database') as typeof import('../src/config/database');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const floating = require('../src/modules/benefits/services/floatingHolidays') as
    typeof import('../src/modules/benefits/services/floatingHolidays');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const repo = require('../src/modules/benefits/services/floatingRepo') as
    typeof import('../src/modules/benefits/services/floatingRepo');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const mappers = require('../src/modules/benefits/services/policyMappers') as
    typeof import('../src/modules/benefits/services/policyMappers');

  const connection: PoolConnection = await argosPool.getConnection();
  try {
    const [entryRows] = await connection.execute<RowDataPacket[]>(
      `SELECT te.id, te.profile_id, tp.display_name,
              DATE_FORMAT(te.local_work_date, '%Y-%m-%d') AS local_work_date,
              DATE_FORMAT(DATE_SUB(te.local_work_date,
                          INTERVAL WEEKDAY(te.local_work_date) DAY), '%Y-%m-%d') AS week_start
         FROM time_entry te
         JOIN time_category tc ON tc.id = te.category_id
         JOIN time_profile tp ON tp.id = te.profile_id
        WHERE tc.code = 'paid_holiday'
        ORDER BY te.profile_id, te.local_work_date, te.id`,
    );

    const entries: HolidayEntry[] = entryRows.map((row) => ({
      profileId: Number(row.profile_id),
      displayName: String(row.display_name),
      timeEntryId: Number(row.id),
      localWorkDate: String(row.local_work_date) as LocalDate,
      weekStartDate: String(row.week_start) as LocalDate,
    }));

    console.log(`\n${entries.length} paid_holiday entries found.`);
    if (entries.length === 0) return;

    const dates = entries.map((e) => e.localWorkDate).sort();
    const companyHolidayDates = await repo.readCompanyHolidayDates(
      connection,
      dates[0] as LocalDate,
      dates[dates.length - 1] as LocalDate,
    );
    console.log(`${companyHolidayDates.size} company holiday dates on the calendar in range.`);

    // The stored rounded average per member-week, and the holiday policy of
    // the version that governed that week.
    const [tierRows] = await connection.execute<RowDataPacket[]>(
      `SELECT bwt.profile_id,
              DATE_FORMAT(bwt.week_start_date, '%Y-%m-%d') AS week_start,
              bwt.trailing_avg_rounded,
              bpv.holiday_eligibility_min_avg, bpv.hours_band_boundary,
              bpv.floating_hours_at_or_above_boundary, bpv.floating_hours_below_boundary
         FROM benefit_weekly_tier bwt
         JOIN benefit_policy_version bpv ON bpv.id = bwt.policy_version_id`,
    );

    const tiers = new Map<string, { average: number; policy: BenefitHolidayPolicy }>();
    for (const row of tierRows) {
      tiers.set(`${row.profile_id}:${row.week_start}`, {
        average: Number(row.trailing_avg_rounded),
        policy: mappers.toHolidayPolicy(row),
      });
    }

    let company = 0;
    let skippedNoTier = 0;
    let ineligible = 0;
    const toWrite = new Map<number, ReturnType<typeof floating.planFloatingUsage>>();

    for (const entry of entries) {
      if (companyHolidayDates.has(entry.localWorkDate)) {
        company += 1;
        continue;
      }

      const tier = tiers.get(`${entry.profileId}:${entry.weekStartDate}`);
      if (tier === undefined) {
        skippedNoTier += 1;
        continue;
      }

      const planned = floating.planFloatingUsage({
        entries: [{ localWorkDate: entry.localWorkDate, timeEntryId: entry.timeEntryId }],
        companyHolidayDates,
        roundedTrailingAverage: tier.average,
        policy: tier.policy,
      });

      if (planned.length === 0) {
        // Below the HD-03 minimum: no holiday pay, and no entitlement spent.
        ineligible += 1;
        continue;
      }

      const existing = toWrite.get(entry.profileId) ?? [];
      existing.push(...planned);
      toWrite.set(entry.profileId, existing);
    }

    const plannedTotal = [...toWrite.values()].reduce((n, rows) => n + rows.length, 0);

    console.log('\n== classification');
    console.log(`   ${String(company).padStart(4)}  company holiday, no entitlement spent`);
    console.log(`   ${String(plannedTotal).padStart(4)}  floating, ready to record`);
    console.log(`   ${String(ineligible).padStart(4)}  below the HD-03 eligibility minimum`);
    console.log(`   ${String(skippedNoTier).padStart(4)}  skipped: no weekly tier, so the hours are unknown`);

    if (plannedTotal > 0) {
      console.log('\n== floating holidays to record');
      const names = new Map(entries.map((e) => [e.profileId, e.displayName]));
      for (const [profileId, rows] of toWrite) {
        const detail = rows.map((r) => `${r.usedDate} (${r.hours}h)`).join(', ');
        console.log(`   ${String(names.get(profileId)).padEnd(22)} ${rows.length}  ${detail}`);
      }
    }

    if (!APPLY) {
      console.log('\nDRY RUN. Nothing written. Re-run with --apply to record these.');
      return;
    }

    let written = 0;
    await connection.beginTransaction();
    try {
      for (const [profileId, rows] of toWrite) {
        written += await repo.writeFloatingUsage(connection, profileId, rows);
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    }

    console.log(`\nWrote ${written} floating usage rows (${plannedTotal - written} already present).`);
  } finally {
    connection.release();
    await argosPool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
