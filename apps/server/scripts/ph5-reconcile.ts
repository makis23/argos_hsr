// apps/server/scripts/ph5-reconcile.ts
//
// Phase 5 stage 5 — reconciliation (design §6). READ-ONLY: every statement is
// a SELECT. Run it before promotion and read the output; a discrepancy is far
// cheaper to investigate while the rows are still only staged.
//
// Run:  cd apps/server && npx tsx scripts/ph5-reconcile.ts [label ...]

import { SecretManagerServiceClient } from '@google-cloud/secret-manager';

const LABELS = process.argv.slice(2).length > 0
  ? process.argv.slice(2)
  : ['harvest-2026', 'harvest-2025'];

/** What each export actually contained, measured from the file with
 *  `parseHarvestCsv`. Staged totals must match these exactly. */
const EXPECTED: Record<string, { rows: number; hours: number; file: string }> = {
  'harvest-2026': { rows: 18030, hours: 26915.32, file: 'harvest_time_report_from2026-01-01to2026-12-31 (1).csv' },
  'harvest-2025': { rows: 20804, hours: 29001.48, file: 'harvest_time_report_from2025-01-01to2025-12-31.csv' },
};

async function loadSecrets(): Promise<void> {
  const client = new SecretManagerServiceClient();
  const [version] = await client.accessSecretVersion({
    name: 'projects/argos-31415/secrets/ArgosCredentialsDevelopment/versions/latest',
  });
  const payload = version.payload?.data?.toString();
  if (!payload) throw new Error('Secret Manager returned an empty payload');
  for (const [k, v] of Object.entries(JSON.parse(payload) as Record<string, string>)) {
    if (process.env[k] === undefined) process.env[k] = v;
  }
}

function line(): void { console.log('-'.repeat(78)); }

async function main(): Promise<void> {
  await loadSecrets();
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const mysql = require('mysql2/promise');
  const conn = await mysql.createConnection({
    host: process.env.ARGOS_DB_HOST ?? '127.0.0.1',
    port: Number(process.env.ARGOS_DB_PORT ?? 3307),
    user: process.env.ARGOS_DB_USER,
    password: process.env.ARGOS_DB_PASSWORD,
    database: process.env.ARGOS_DB_NAME,
  });

  try {
    console.log('PHASE 5 RECONCILIATION — staged data, nothing promoted\n');

    // ---- 1. totals per label, against what the file contained ----------------
    line();
    console.log('1. STAGED TOTALS vs THE EXPORT FILE');
    line();
    let allMatch = true;
    for (const label of LABELS) {
      const [rows] = await conn.execute(
        `SELECT COUNT(*) AS rows_staged,
                ROUND(SUM(src_hours), 2) AS hours_staged,
                COUNT(DISTINCT source_fingerprint) AS distinct_fingerprints,
                COUNT(DISTINCT resolved_profile_id) AS people,
                COUNT(DISTINCT resolved_client_record_id) AS clients,
                -- Formatted in SQL, not handed back as a DATE: mysql2 parses
                -- DATE as a local-midnight Date, which renders in the process's
                -- zone and can show the wrong calendar day.
                DATE_FORMAT(MIN(src_date), '%Y-%m-%d') AS earliest,
                DATE_FORMAT(MAX(src_date), '%Y-%m-%d') AS latest
           FROM time_import_row WHERE import_label = ?`, [label]);
      const r = (rows as any[])[0];
      const exp = EXPECTED[label];
      const rowsOk = exp ? Number(r.rows_staged) === exp.rows : null;
      const hoursOk = exp ? Math.abs(Number(r.hours_staged) - exp.hours) < 0.01 : null;
      if (rowsOk === false || hoursOk === false) allMatch = false;
      console.log(`\n  ${label}`);
      console.log(`    rows          ${String(r.rows_staged).padStart(8)}   expected ${String(exp?.rows ?? '?').padStart(8)}   ${rowsOk === null ? '' : rowsOk ? 'MATCH' : '*** MISMATCH ***'}`);
      console.log(`    hours         ${String(r.hours_staged).padStart(8)}   expected ${String(exp?.hours ?? '?').padStart(8)}   ${hoursOk === null ? '' : hoursOk ? 'MATCH' : '*** MISMATCH ***'}`);
      console.log(`    distinct fp   ${String(r.distinct_fingerprints).padStart(8)}   (gap from rows = legitimately repeated Harvest rows)`);
      console.log(`    people ${String(r.people).padStart(4)}   clients ${String(r.clients).padStart(4)}   ${r.earliest} .. ${r.latest}`);
    }

    // ---- 2. anything that would block promotion ------------------------------
    line();
    console.log('\n2. PROMOTION BLOCKERS (design I3 — all must be zero)');
    line();
    const [blockers] = await conn.query(
      `SELECT import_label,
              SUM(classification_status IN ('review','unmapped')) AS unclassified,
              SUM(final_category_id IS NULL)                      AS no_category,
              SUM(resolved_profile_id IS NULL)                    AS no_profile,
              SUM(resolved_client_record_id IS NULL)              AS no_client
         FROM time_import_row GROUP BY import_label`);
    for (const b of blockers as any[]) {
      const total = Number(b.unclassified) + Number(b.no_category) + Number(b.no_profile) + Number(b.no_client);
      console.log(`  ${String(b.import_label).padEnd(16)} unclassified ${String(b.unclassified).padStart(5)}   no category ${String(b.no_category).padStart(5)}`
        + `   no profile ${String(b.no_profile).padStart(5)}   no client ${String(b.no_client).padStart(5)}   ${total === 0 ? 'CLEAR' : '*** BLOCKED ***'}`);
    }

    // ---- 3. hours per person per year ----------------------------------------
    line();
    console.log('\n3. HOURS PER PERSON PER YEAR (check against Harvest)');
    line();
    const [people] = await conn.query(
      `SELECT tp.display_name, tp.is_active,
              ROUND(SUM(CASE WHEN r.import_label = 'harvest-2025' THEN r.src_hours ELSE 0 END), 2) AS h2025,
              ROUND(SUM(CASE WHEN r.import_label = 'harvest-2026' THEN r.src_hours ELSE 0 END), 2) AS h2026,
              ROUND(SUM(r.src_hours), 2) AS total
         FROM time_import_row r JOIN time_profile tp ON tp.id = r.resolved_profile_id
        GROUP BY tp.display_name, tp.is_active ORDER BY total DESC`);
    console.log('  ' + 'person'.padEnd(30) + '2025'.padStart(11) + '2026'.padStart(11) + 'total'.padStart(11) + '  status');
    for (const p of people as any[]) {
      console.log('  ' + String(p.display_name).slice(0, 29).padEnd(30)
        + String(p.h2025).padStart(11) + String(p.h2026).padStart(11) + String(p.total).padStart(11)
        + (p.is_active ? '  active' : '  inactive'));
    }

    // ---- 4. category distribution --------------------------------------------
    line();
    console.log('\n4. HOURS BY CATEGORY (what the reports will show)');
    line();
    const [cats] = await conn.query(
      `SELECT c.code, c.category_type, COUNT(*) AS rows_n, ROUND(SUM(r.src_hours), 2) AS hours
         FROM time_import_row r JOIN time_category c ON c.id = r.final_category_id
        GROUP BY c.code, c.category_type ORDER BY hours DESC`);
    for (const c of cats as any[]) {
      console.log(`  ${String(c.code).padEnd(28)} ${String(c.category_type).padEnd(9)} ${String(c.rows_n).padStart(6)} rows ${String(c.hours).padStart(11)} h`);
    }

    // ---- 5. things to be aware of, not errors --------------------------------
    line();
    console.log('\n5. DIAGNOSTICS (expected, not errors)');
    line();
    const [diag] = await conn.query(
      `SELECT SUM(billability_diagnostic) AS billability_disagreements,
              SUM(src_roles IS NULL OR src_roles = '') AS blank_roles,
              SUM(src_billable = 1 AND (src_billable_rate IS NULL OR src_billable_rate = 0)) AS billable_but_zero_rate,
              SUM(src_cost_rate IS NULL OR src_cost_rate = 0) AS missing_cost_rate
         FROM time_import_row`);
    const d = (diag as any[])[0];
    console.log(`  Harvest billable flag disagrees with Argos derivation : ${d.billability_disagreements}`);
    console.log(`    -> imported rows keep HARVEST's value (design D5); the flag records the disagreement (BL-06)`);
    console.log(`  blank Roles (role_snapshot falls back)                : ${d.blank_roles}`);
    console.log(`  Billable? = yes but zero billable rate               : ${d.billable_but_zero_rate}`);
    console.log(`  missing or zero cost rate                            : ${d.missing_cost_rate}`);

    line();
    console.log(`\nVERDICT: staged totals ${allMatch ? 'MATCH the export files.' : 'DO NOT MATCH — investigate before promoting.'}`);
    console.log('Nothing has been promoted. time_entry is untouched.');
  } finally {
    await conn.end();
  }
}

main().catch((error: unknown) => {
  console.error('FAILED:', error instanceof Error ? error.message : error);
  process.exit(1);
});
