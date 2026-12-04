// apps/server/scripts/verify-time-schema.ts
//
// Read-only verification of the time-tracking schema. Changes nothing.
//
//   pnpm --filter @argos/server exec ts-node scripts/verify-time-schema.ts
//
// Checks the things that fail silently: a table that did not get created, a
// foreign key that was skipped, a column that came out the wrong type. Exits
// non-zero if anything is wrong, so it can gate later work.

import 'dotenv/config';

import type { RowDataPacket } from 'mysql2/promise';
// Imported after 'dotenv/config' on purpose — src/config/env.ts validates the
// whole environment the moment it is loaded.
import { argosPool } from '../src/config/database';

/** Tables the schema script creates, with the column count each should have. */
const EXPECTED_TABLES: Record<string, number> = {
  time_category: 8,
  time_entity_config: 4,
  time_profile: 9,
  time_profile_rate: 9,
  time_entry: 23,
  time_timer: 7,
  timesheet_week: 10,
  payment_batch: 5,
  payment_batch_week: 5,
  time_audit_event: 9,
  time_import_row: 27,
  time_import_rule: 8,
  time_import_client_map: 2,
};

/** Foreign keys that must exist: constraint name -> child.column => parent.column */
const EXPECTED_FKS: Record<string, string> = {
  fk_tec_client: 'time_entity_config.client_record_id => clients.record_id',
  fk_tec_updated_by: 'time_entity_config.updated_by => user.id',
  fk_tp_user: 'time_profile.user_id => user.id',
  fk_tpr_profile: 'time_profile_rate.profile_id => time_profile.id',
  fk_tpr_created_by: 'time_profile_rate.created_by => user.id',
  fk_te_profile: 'time_entry.profile_id => time_profile.id',
  fk_te_client: 'time_entry.client_record_id => clients.record_id',
  fk_te_category: 'time_entry.category_id => time_category.id',
  fk_te_override_by: 'time_entry.billability_override_by => user.id',
  fk_te_created_by: 'time_entry.created_by => user.id',
  fk_tt_profile: 'time_timer.profile_id => time_profile.id',
  fk_tt_client: 'time_timer.client_record_id => clients.record_id',
  fk_tt_category: 'time_timer.category_id => time_category.id',
  fk_tt_target_entry: 'time_timer.target_entry_id => time_entry.id',
  fk_tw_profile: 'timesheet_week.profile_id => time_profile.id',
  fk_tw_locked_by: 'timesheet_week.payment_locked_by => user.id',
  fk_pb_generated_by: 'payment_batch.generated_by => user.id',
  fk_pbw_batch: 'payment_batch_week.batch_id => payment_batch.id',
  fk_pbw_week: 'payment_batch_week.timesheet_week_id => timesheet_week.id',
  fk_tae_actor: 'time_audit_event.actor_user_id => user.id',
  fk_tir_suggested: 'time_import_row.suggested_category_id => time_category.id',
  fk_tir_final: 'time_import_row.final_category_id => time_category.id',
  fk_tir_resolved_by: 'time_import_row.resolved_by => user.id',
  fk_tirule_cat: 'time_import_rule.category_id => time_category.id',
  fk_ticm_client: 'time_import_client_map.client_record_id => clients.record_id',
};

/** Column types that carry a design decision, so a silent change matters. */
const EXPECTED_COLUMNS: Array<[string, string, string]> = [
  ['time_entry', 'client_record_id', 'int'],
  ['time_entry', 'minutes', 'smallint unsigned'],
  ['time_entry', 'local_work_date', 'date'],
  ['time_entry', 'created_by', 'int'],
  // bigint, matching time_entry.id — an int here cannot carry the foreign key
  // at all, which is how the first attempt at this column was caught.
  ['time_timer', 'target_entry_id', 'bigint'],
  ['time_entity_config', 'client_record_id', 'int'],
  ['time_profile', 'user_id', 'int'],
  ['time_audit_event', 'prior_value', 'json'],
  ['timesheet_week', 'status', "enum('submitted','resubmission_required','payment_locked')"],
  ['clients', 'entity_type', "enum('external','internal','lab')"],
];

/** Unique keys the design relies on for correctness. */
const EXPECTED_UNIQUE: Array<[string, string, string[]]> = [
  ['time_category', 'uq_time_category_code', ['code']],
  ['time_profile', 'uq_time_profile_user', ['user_id']],
  ['time_profile_rate', 'uq_tpr_profile_from', ['profile_id', 'effective_from']],
  ['time_entry', 'uq_te_source_fingerprint', ['source_fingerprint']],
  ['timesheet_week', 'uq_tw_profile_week', ['profile_id', 'week_start_date']],
  ['time_import_row', 'uq_tir_fingerprint_row', ['source_fingerprint', 'source_row_number']],
  ['time_import_rule', 'uq_tirule_rule', ['scope', 'legacy_project', 'legacy_task']],
];

const problems: string[] = [];
const ok = (m: string) => console.log('  ok    ' + m);
const bad = (m: string) => { problems.push(m); console.log('  FAIL  ' + m); };

/** First row of a result set. Throws rather than returning undefined, since
 *  every query below is expected to produce at least one row. */
function first<T extends RowDataPacket>(rows: T[], what: string): T {
  const row = rows[0];
  if (!row) throw new Error(`no rows returned for ${what}`);
  return row;
}

async function main(): Promise<void> {
  const connection = await argosPool.getConnection();
  try {
    const meta = first(
      (await connection.query<RowDataPacket[]>(
        'SELECT DATABASE() db, CURRENT_USER() cu, VERSION() v',
      ))[0],
      'connection metadata',
    );
    console.log(`database=${meta.db}  as=${meta.cu}  mysql=${meta.v}`);
    const db = meta.db as string;

    console.log('\n=== tables and column counts ===');
    const [tables] = await connection.execute<RowDataPacket[]>(
      `SELECT TABLE_NAME, (SELECT COUNT(*) FROM information_schema.COLUMNS c
                             WHERE c.TABLE_SCHEMA = t.TABLE_SCHEMA AND c.TABLE_NAME = t.TABLE_NAME) cols,
              ENGINE, TABLE_COLLATION
         FROM information_schema.TABLES t
        WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN (${Object.keys(EXPECTED_TABLES).map(() => '?').join(',')})`,
      [db, ...Object.keys(EXPECTED_TABLES)],
    );
    const found = new Map(tables.map((t) => [t.TABLE_NAME as string, t]));
    for (const [name, expectedCols] of Object.entries(EXPECTED_TABLES)) {
      const t = found.get(name);
      if (!t) { bad(`${name} — table missing`); continue; }
      if (t.cols !== expectedCols) bad(`${name} — ${t.cols} columns, expected ${expectedCols}`);
      else if (t.ENGINE !== 'InnoDB') bad(`${name} — engine ${t.ENGINE}, expected InnoDB`);
      else if (t.TABLE_COLLATION !== 'utf8mb4_unicode_ci') bad(`${name} — collation ${t.TABLE_COLLATION}`);
      else ok(`${name} (${t.cols} cols, ${t.ENGINE}, ${t.TABLE_COLLATION})`);
    }

    console.log('\n=== foreign keys ===');
    const [fks] = await connection.execute<RowDataPacket[]>(
      `SELECT CONSTRAINT_NAME, TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
         FROM information_schema.KEY_COLUMN_USAGE
        WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME IS NOT NULL
          AND CONSTRAINT_NAME LIKE 'fk\\_%'`,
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

    console.log('\n=== column types that carry a design decision ===');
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

    console.log('\n=== unique keys ===');
    for (const [table, indexName, expectedCols] of EXPECTED_UNIQUE) {
      const [rows] = await connection.execute<RowDataPacket[]>(
        `SELECT COLUMN_NAME, NON_UNIQUE FROM information_schema.STATISTICS
          WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ?
          ORDER BY SEQ_IN_INDEX`,
        [db, table, indexName],
      );
      const head = rows[0];
      if (!head) { bad(`${table}.${indexName} — missing`); continue; }
      if (head.NON_UNIQUE !== 0) { bad(`${table}.${indexName} — not unique`); continue; }
      const cols = rows.map((r) => r.COLUMN_NAME as string);
      if (cols.join(',') !== expectedCols.join(',')) {
        bad(`${table}.${indexName} — (${cols.join(', ')}), expected (${expectedCols.join(', ')})`);
      } else ok(`${table}.${indexName} (${cols.join(', ')})`);
    }

    console.log('\n=== entity_type reclassification is intentional, not accidental ===');
    // The ALTER that added clients.entity_type defaulted every row to
    // 'external'. Two rows have since been deliberately reclassified:
    // StatBid (internal) and Poolaroo (lab). This check pins those two
    // known reclassifications and treats the rest of the distribution as
    // informational — the point is that no row's meaning changes by
    // accident, so a third unexpected non-'external' row is worth
    // surfacing, not that the count of such rows is fixed at zero.
    const counts = first(
      (await connection.query<RowDataPacket[]>(
        `SELECT (SELECT COUNT(*) FROM clients) clients,
                (SELECT COUNT(*) FROM user) users,
                (SELECT entity_type FROM clients WHERE record_id = 323) statbid_type,
                (SELECT entity_type FROM clients WHERE record_id = 179) poolaroo_type,
                (SELECT COUNT(*) FROM clients WHERE entity_type = 'external') external,
                (SELECT COUNT(*) FROM clients WHERE entity_type = 'internal') internal,
                (SELECT COUNT(*) FROM clients WHERE entity_type = 'lab') lab`,
      ))[0],
      'row counts',
    );
    if (counts.statbid_type !== 'internal') {
      bad(`clients record_id=323 (StatBid) — entity_type='${counts.statbid_type}', expected 'internal'`);
    } else ok(`clients record_id=323 (StatBid) entity_type='internal'`);
    if (counts.poolaroo_type !== 'lab') {
      bad(`clients record_id=179 (Poolaroo) — entity_type='${counts.poolaroo_type}', expected 'lab'`);
    } else ok(`clients record_id=179 (Poolaroo) entity_type='lab'`);
    // entity_type is an enum('external','internal','lab'), so these three
    // counts always sum to counts.clients; the interesting question is
    // whether more than the two known rows were reclassified.
    const unexpectedReclassified = counts.internal + counts.lab - 2;
    if (unexpectedReclassified > 0) {
      bad(`clients — ${unexpectedReclassified} row(s) reclassified beyond the two known cases (StatBid, Poolaroo); confirm this is intentional`);
    }
    ok(`clients ${counts.clients} rows — entity_type distribution: external=${counts.external}, internal=${counts.internal}, lab=${counts.lab}`);
    ok(`user ${counts.users} rows`);

    console.log('\n' + '='.repeat(70));
    if (problems.length) {
      console.log(`SCHEMA VERIFICATION FAILED — ${problems.length} problem(s):`);
      problems.forEach((p) => console.log('  - ' + p));
    } else {
      console.log('SCHEMA VERIFICATION PASSED — nothing was modified by this script');
    }
    console.log('='.repeat(70));
  } finally {
    connection.release();
    await argosPool.end();
  }

  if (problems.length) process.exit(1);
}

main().catch((error) => {
  console.error('Verification failed to run:', error);
  process.exit(1);
});
