// apps/server/scripts/verify-benefits-schema.ts
//
// Read-only verification of the Benefits Accrual schema. Changes nothing.
//
//   pnpm --filter @argos/server exec ts-node scripts/verify-benefits-schema.ts
//
// Deliberately does NOT load dotenv. bootstrap.ts only fills variables that are
// undefined, so a stale apps/server/.env would take precedence over Secret
// Manager and point this at the wrong account. Secrets are loaded first and
// config/database is imported dynamically afterwards, so the pool is built from
// the right credentials.
//
// Reports differences rather than assuming; a mismatch may be a deliberate
// change made during review, and this is here to surface it either way.

import { SecretManagerServiceClient } from '@google-cloud/secret-manager';
import type { RowDataPacket } from 'mysql2/promise';

/** Tables the schema script creates, with the column count each should have. */
const EXPECTED_TABLES: Record<string, number> = {
  benefit_policy_version: 15,
  benefit_policy_benefit: 7,
  benefit_policy_rate: 7,
  benefit_jurisdiction_floor: 8,
  benefit_weekly_tier: 13,
  // 36, not the 35 specified: Ruben added the accrual_key generated column.
  benefit_ledger_transaction: 36,
  benefit_negative_approval: 13,
  benefit_exclusion: 7,
  benefit_unpaid_loa_week: 7,
  benefit_separation: 13,
  benefit_cap_ack: 8,
  benefit_holiday_calendar: 7,
  benefit_floating_usage: 7,
  benefit_migration_leave: 12,
};

/** Statement 17 was explicitly strikeable pending the cascade decision. */
const OPTIONAL_TABLES: Record<string, number> = {
  benefit_cascade_queue: 11,
};

/** The two ALTERs: column => expected COLUMN_TYPE. */
const EXPECTED_ALTER_COLUMNS: [string, string, string][] = [
  ['time_profile', 'original_start_date', 'date'],
  ['time_profile', 'work_country', 'char(2)'],
  ['time_profile', 'work_region', 'varchar(64)'],
  ['time_profile', 'payment_rail', "enum('gusto','upwork','qbo')"],
  ['time_profile', 'coach_profile_id', 'int'],
  ['payment_batch', 'rail', "enum('gusto','upwork','qbo')"],
];

/** Column types that carry a design decision rather than a preference. */
const EXPECTED_COLUMNS: [string, string, string][] = [
  // AC-09: four decimal places, never a float.
  ['benefit_ledger_transaction', 'hours', 'decimal(12,4)'],
  ['benefit_ledger_transaction', 'gross_accrual_hours', 'decimal(12,4)'],
  ['benefit_ledger_transaction', 'cap_forfeited_hours', 'decimal(12,4)'],
  ['benefit_ledger_transaction', 'separation_forfeited_hours', 'decimal(12,4)'],
  ['benefit_ledger_transaction', 'applied_accrual_rate', 'decimal(6,4)'],
  ['benefit_weekly_tier', 'trailing_avg_unrounded', 'decimal(9,4)'],
  ['benefit_weekly_tier', 'trailing_avg_rounded', 'decimal(5,2)'],
  // CP-06: No Cap is a nullable maximum plus a flag, never a placeholder.
  ['benefit_policy_benefit', 'max_balance_hours', 'decimal(10,2)'],
  ['benefit_policy_rate', 'accrual_rate', 'decimal(6,4)'],
];

/** Unique keys that enforce a requirement. */
const EXPECTED_UNIQUE: [string, string, string[]][] = [
  // AC-03 / LG-06: a balance replays in exactly one order and a double-post
  // is a database error rather than a reconciliation discovery.
  [
    'benefit_ledger_transaction',
    'uq_blt_sequence',
    ['profile_id', 'category_id', 'week_start_date', 'intra_week_sequence'],
  ],
  ['benefit_weekly_tier', 'uq_bwt_profile_week', ['profile_id', 'week_start_date']],
  ['benefit_policy_version', 'uq_bpv_effective_from', ['effective_from']],
  ['benefit_migration_leave', 'uq_bml_fingerprint_row', ['source_fingerprint', 'source_row_number']],
  // Added during review. The generated accrual_key is NULL on every non-accrual
  // row and NULLs do not collide, so this permits exactly one accrual per
  // team member, benefit type and week (AC-08) while leaving usage and
  // adjustments unconstrained. uq_blt_sequence alone did not close this: two
  // accrual rows with different sequence numbers would both have been accepted,
  // which is the double-post CO-05 forbids by requiring corrections to arrive
  // as system adjustments instead.
  ['benefit_ledger_transaction', 'uq_blt_accrual', ['accrual_key']],
];

const EXPECTED_FKS: Record<string, string> = {
  fk_tp_coach: 'time_profile.coach_profile_id => time_profile.id',
  fk_bpb_version: 'benefit_policy_benefit.policy_version_id => benefit_policy_version.id',
  fk_bpb_category: 'benefit_policy_benefit.category_id => time_category.id',
  fk_bpr_version: 'benefit_policy_rate.policy_version_id => benefit_policy_version.id',
  fk_bwt_profile: 'benefit_weekly_tier.profile_id => time_profile.id',
  fk_blt_profile: 'benefit_ledger_transaction.profile_id => time_profile.id',
  fk_blt_category: 'benefit_ledger_transaction.category_id => time_category.id',
  fk_blt_week: 'benefit_ledger_transaction.source_timesheet_week_id => timesheet_week.id',
  fk_blt_entry: 'benefit_ledger_transaction.source_time_entry_id => time_entry.id',
  fk_blt_reverses: 'benefit_ledger_transaction.reverses_txn_id => benefit_ledger_transaction.id',
  fk_bna_txn: 'benefit_negative_approval.ledger_txn_id => benefit_ledger_transaction.id',
  fk_bsep_profile: 'benefit_separation.profile_id => time_profile.id',
};

let failures = 0;
const ok = (m: string) => console.log(`  ok    ${m}`);
const bad = (m: string) => {
  failures += 1;
  console.log(`  DIFF  ${m}`);
};
const note = (m: string) => console.log(`  note  ${m}`);

async function loadSecrets(): Promise<void> {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const projectId = process.env.GCP_PROJECT_ID || 'argos-31415';
  const secretName =
    nodeEnv === 'production' ? 'argosCredentials' : 'ArgosCredentialsDevelopment';

  const client = new SecretManagerServiceClient();
  const [version] = await client.accessSecretVersion({
    name: `projects/${projectId}/secrets/${secretName}/versions/latest`,
  });
  const payload = version.payload?.data?.toString();
  if (!payload) throw new Error(`Secret "${secretName}" returned empty payload`);

  for (const [key, value] of Object.entries(JSON.parse(payload) as Record<string, string>)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
  console.log(`Loaded credentials from Secret Manager (${secretName}, ${nodeEnv}).`);
}

async function main(): Promise<void> {
  await loadSecrets();
  // require rather than import(): this must resolve AFTER loadSecrets, and a
  // deferred CJS require is what gives that ordering under ts-node.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { argosPool } = require('../src/config/database') as typeof import('../src/config/database');

  const connection = await argosPool.getConnection();
  try {
    const [dbRows] = await connection.query<RowDataPacket[]>('SELECT DATABASE() AS db');
    const db = dbRows[0]?.db as string;
    console.log(`\nSchema: ${db}`);

    console.log('\n=== tables ===');
    const [tables] = await connection.execute<RowDataPacket[]>(
      `SELECT t.TABLE_NAME, t.ENGINE, t.TABLE_COLLATION,
              (SELECT COUNT(*) FROM information_schema.COLUMNS c
                WHERE c.TABLE_SCHEMA = t.TABLE_SCHEMA AND c.TABLE_NAME = t.TABLE_NAME) AS cols
         FROM information_schema.TABLES t
        WHERE t.TABLE_SCHEMA = ? AND t.TABLE_NAME LIKE 'benefit\\_%'`,
      [db],
    );
    const found = new Map(tables.map((t) => [t.TABLE_NAME as string, t]));

    for (const [name, expectedCols] of Object.entries(EXPECTED_TABLES)) {
      const t = found.get(name);
      if (!t) {
        bad(`${name} — table missing`);
        continue;
      }
      if (t.cols !== expectedCols) bad(`${name} — ${t.cols} columns, expected ${expectedCols}`);
      else if (t.ENGINE !== 'InnoDB') bad(`${name} — engine ${t.ENGINE}, expected InnoDB`);
      else if (t.TABLE_COLLATION !== 'utf8mb4_unicode_ci') bad(`${name} — collation ${t.TABLE_COLLATION}`);
      else ok(`${name} (${t.cols} cols, ${t.ENGINE})`);
    }

    for (const [name, expectedCols] of Object.entries(OPTIONAL_TABLES)) {
      const t = found.get(name);
      if (!t) note(`${name} — absent; statement 17 was strikeable, so this may be deliberate`);
      else if (t.cols !== expectedCols) bad(`${name} — ${t.cols} columns, expected ${expectedCols}`);
      else ok(`${name} (${t.cols} cols, ${t.ENGINE})`);
    }

    const unexpected = [...found.keys()].filter(
      (n) => !(n in EXPECTED_TABLES) && !(n in OPTIONAL_TABLES),
    );
    for (const n of unexpected) note(`${n} — present but not in the specified set`);

    console.log('\n=== columns added to shared tables ===');
    for (const [table, column, expectedType] of EXPECTED_ALTER_COLUMNS) {
      const [rows] = await connection.execute<RowDataPacket[]>(
        `SELECT COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
        [db, table, column],
      );
      const row = rows[0];
      if (!row) bad(`${table}.${column} — missing`);
      else if (row.COLUMN_TYPE !== expectedType) {
        bad(`${table}.${column} — ${row.COLUMN_TYPE}, expected ${expectedType}`);
      } else if (row.IS_NULLABLE !== 'YES') {
        bad(`${table}.${column} — NOT NULL; every added column was specified nullable`);
      } else ok(`${table}.${column} ${row.COLUMN_TYPE} NULL`);
    }

    console.log('\n=== column types carrying a design decision ===');
    for (const [table, column, expectedType] of EXPECTED_COLUMNS) {
      const [rows] = await connection.execute<RowDataPacket[]>(
        `SELECT COLUMN_TYPE FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
        [db, table, column],
      );
      const row = rows[0];
      if (!row) bad(`${table}.${column} — missing`);
      else if (row.COLUMN_TYPE !== expectedType) {
        bad(`${table}.${column} — ${row.COLUMN_TYPE}, expected ${expectedType}`);
      } else ok(`${table}.${column} ${expectedType}`);
    }

    console.log('\n=== foreign keys ===');
    const [fks] = await connection.execute<RowDataPacket[]>(
      `SELECT CONSTRAINT_NAME, TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
         FROM information_schema.KEY_COLUMN_USAGE
        WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME IS NOT NULL
          AND (TABLE_NAME LIKE 'benefit\\_%' OR CONSTRAINT_NAME = 'fk_tp_coach')`,
      [db],
    );
    const fkMap = new Map(
      fks.map((f) => [
        f.CONSTRAINT_NAME as string,
        `${f.TABLE_NAME}.${f.COLUMN_NAME} => ${f.REFERENCED_TABLE_NAME}.${f.REFERENCED_COLUMN_NAME}`,
      ]),
    );
    for (const [name, expected] of Object.entries(EXPECTED_FKS)) {
      const actual = fkMap.get(name);
      if (!actual) bad(`${name} — missing`);
      else if (actual !== expected) bad(`${name} — ${actual}, expected ${expected}`);
      else ok(`${name}  ${actual}`);
    }
    console.log(`  note  ${fkMap.size} benefits-related foreign keys present in total`);

    // Referential actions, which KEY_COLUMN_USAGE does not carry.
    //
    // Checked because one of them is load-bearing rather than incidental:
    // fk_bfu_entry must CASCADE, or a team member cannot delete a paid-holiday
    // entry once it has been recorded as floating usage. It shipped as the
    // RESTRICT default and was corrected on 2026-09-08; asserting the rule here
    // is what stops a re-apply of the schema file quietly undoing it.
    //
    // fk_blt_entry must NOT cascade. It points at the same table, and cascading
    // it would delete rows from an append-only ledger when a timesheet entry is
    // removed. Stating both expectations makes the asymmetry deliberate.
    const [rules] = await connection.execute<RowDataPacket[]>(
      `SELECT CONSTRAINT_NAME, DELETE_RULE
         FROM information_schema.REFERENTIAL_CONSTRAINTS
        WHERE CONSTRAINT_SCHEMA = ?`,
      [db],
    );
    const ruleByName = new Map(
      rules.map((r) => [r.CONSTRAINT_NAME as string, String(r.DELETE_RULE)]),
    );

    const EXPECTED_DELETE_RULES: Record<string, string> = {
      fk_bfu_entry: 'CASCADE',
      fk_blt_entry: 'NO ACTION',
    };

    for (const [name, expected] of Object.entries(EXPECTED_DELETE_RULES)) {
      const actual = ruleByName.get(name);
      if (actual === undefined) bad(`${name} — no referential constraint found`);
      // MySQL reports both RESTRICT and an omitted clause as NO ACTION.
      else if (actual !== expected) bad(`${name} ON DELETE ${actual}, expected ${expected}`);
      else ok(`${name} ON DELETE ${actual}`);
    }

    console.log('\n=== unique keys that enforce a requirement ===');
    for (const [table, indexName, expectedCols] of EXPECTED_UNIQUE) {
      const [rows] = await connection.execute<RowDataPacket[]>(
        `SELECT COLUMN_NAME, NON_UNIQUE FROM information_schema.STATISTICS
          WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ?
          ORDER BY SEQ_IN_INDEX`,
        [db, table, indexName],
      );
      const head = rows[0];
      if (!head) {
        bad(`${table}.${indexName} — missing`);
        continue;
      }
      if (head.NON_UNIQUE !== 0) {
        bad(`${table}.${indexName} — not unique`);
        continue;
      }
      const cols = rows.map((r) => r.COLUMN_NAME as string);
      if (cols.join(',') !== expectedCols.join(',')) {
        bad(`${table}.${indexName} — (${cols.join(', ')}), expected (${expectedCols.join(', ')})`);
      } else ok(`${table}.${indexName} (${cols.join(', ')})`);
    }

    console.log('\n=== CHECK constraints (need MySQL 8.0.16+ to be enforced) ===');
    const [version] = await connection.query<RowDataPacket[]>('SELECT VERSION() AS v');
    console.log(`  note  server version ${version[0]?.v}`);
    const [checks] = await connection.execute<RowDataPacket[]>(
      `SELECT CONSTRAINT_NAME FROM information_schema.CHECK_CONSTRAINTS
        WHERE CONSTRAINT_SCHEMA = ? AND (CONSTRAINT_NAME LIKE 'chk\\_b%' OR CONSTRAINT_NAME = 'chk_tp_coach_not_self')`,
      [db],
    );
    if (checks.length === 0) {
      bad('no chk_ constraints found — every CHECK in the script is decorative');
    } else {
      ok(`${checks.length} CHECK constraints enforced`);
      const names = checks.map((c) => c.CONSTRAINT_NAME as string);
      for (const critical of ['chk_bpb_cap', 'chk_blt_accrual', 'chk_blt_reason', 'chk_bpv_monday']) {
        if (names.includes(critical)) ok(`  ${critical}`);
        else bad(`  ${critical} — missing`);
      }
    }

    console.log('\n=== seed data ===');
    const [versions] = await connection.query<RowDataPacket[]>(
      `SELECT id, effective_from, eligibility_worked_hours, eligibility_tenure_months,
              trailing_window_weeks, hours_band_boundary, approaching_max_proportion,
              holiday_eligibility_min_avg, floating_entitlement_count,
              floating_hours_at_or_above_boundary, floating_hours_below_boundary
         FROM benefit_policy_version ORDER BY effective_from`,
    );
    if (versions.length === 0) {
      note('no policy version seeded yet — the seed file is a separate run');
    } else {
      for (const v of versions) {
        console.log(
          `  note  version ${v.id} from ${String(v.effective_from).slice(0, 10)}: ` +
            `${v.eligibility_worked_hours}h + ${v.eligibility_tenure_months}mo, ` +
            `window ${v.trailing_window_weeks}, boundary ${v.hours_band_boundary}, ` +
            `notice ${v.approaching_max_proportion}, holiday min ${v.holiday_eligibility_min_avg}, ` +
            `floating ${v.floating_entitlement_count} @ ${v.floating_hours_at_or_above_boundary}/${v.floating_hours_below_boundary}`,
        );
      }

      const [benefits] = await connection.query<RowDataPacket[]>(
        `SELECT tc.code, bpb.is_no_cap, bpb.max_balance_hours, bpb.is_exempt_from_eligibility,
                bpb.is_paid_at_termination, bpb.rehire_reinstate_months
           FROM benefit_policy_benefit bpb
           JOIN time_category tc ON tc.id = bpb.category_id
          ORDER BY tc.code`,
      );
      if (benefits.length !== 4) bad(`${benefits.length} per-benefit rows, expected 4`);
      else ok('4 per-benefit rows');
      for (const b of benefits) {
        console.log(
          `  note  ${b.code}: max ${b.is_no_cap ? 'No Cap' : b.max_balance_hours}, ` +
            `exempt ${b.is_exempt_from_eligibility}, payout ${b.is_paid_at_termination}, ` +
            `reinstate ${b.rehire_reinstate_months}mo`,
        );
      }

      const [rateCount] = await connection.query<RowDataPacket[]>(
        'SELECT COUNT(*) AS n FROM benefit_policy_rate',
      );
      const n = Number(rateCount[0]?.n);
      if (n !== 16) bad(`${n} rate rows, expected 16`);
      else ok('16 rate rows');

      // The S&S floor that made v0.2 flatten the table in the first place.
      const [lowSick] = await connection.query<RowDataPacket[]>(
        `SELECT bpr.hours_band, bpr.accrual_rate
           FROM benefit_policy_rate bpr
           JOIN time_category tc ON tc.id = bpr.category_id
          WHERE tc.code = 'safe_sick' AND bpr.accrual_rate < 0.0250`,
      );
      if (lowSick.length > 0) bad(`${lowSick.length} S&S rate(s) below the WA minimum of 0.0250`);
      else ok('every S&S rate clears the WA minimum of one hour per forty worked');

      // No policy row may reference a non-leave category, or paid_holiday.
      const [wrongCategory] = await connection.query<RowDataPacket[]>(
        `SELECT tc.code FROM benefit_policy_benefit bpb
           JOIN time_category tc ON tc.id = bpb.category_id
          WHERE tc.category_type <> 'leave' OR tc.code = 'paid_holiday'
          UNION ALL
         SELECT tc.code FROM benefit_policy_rate bpr
           JOIN time_category tc ON tc.id = bpr.category_id
          WHERE tc.category_type <> 'leave' OR tc.code = 'paid_holiday'`,
      );
      if (wrongCategory.length > 0) {
        bad(`${wrongCategory.length} policy row(s) reference a non-accruing category`);
      } else ok('no policy row references a non-leave category or paid_holiday');

      // Overlapping tenure bands are not preventable by the unique key.
      const [overlaps] = await connection.query<RowDataPacket[]>(
        `SELECT tc.code, a.hours_band, COUNT(*) AS n
           FROM benefit_policy_rate a
           JOIN benefit_policy_rate b
             ON a.policy_version_id = b.policy_version_id
            AND a.category_id = b.category_id
            AND a.hours_band = b.hours_band
            AND a.id <> b.id
            AND a.tenure_from_months < IFNULL(b.tenure_to_months, 32767)
            AND b.tenure_from_months < IFNULL(a.tenure_to_months, 32767)
           JOIN time_category tc ON tc.id = a.category_id
          GROUP BY tc.code, a.hours_band`,
      );
      if (overlaps.length > 0) {
        bad(`overlapping tenure bands in ${overlaps.length} benefit/band combination(s)`);
      } else ok('no overlapping tenure bands');
    }

    console.log('\n=== ledger is empty, as expected before cutover ===');
    const [ledger] = await connection.query<RowDataPacket[]>(
      'SELECT COUNT(*) AS n FROM benefit_ledger_transaction',
    );
    note(`benefit_ledger_transaction holds ${ledger[0]?.n} rows`);
  } finally {
    connection.release();
    await argosPool.end();
  }

  console.log(
    failures === 0
      ? '\nAll checks passed.'
      : `\n${failures} difference(s) from the specified schema. See DIFF lines above.`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error('\nVerification could not run:', error instanceof Error ? error.message : error);
  process.exit(2);
});
