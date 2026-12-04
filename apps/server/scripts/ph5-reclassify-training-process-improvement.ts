// apps/server/scripts/ph5-reclassify-training-process-improvement.ts
//
// One-time corrective backfill (2026-08-27).
//
// `training` and `process_improvement` are new `time_category` rows (see
// `../src/modules/time/services/categories.ts`). Before they existed, five
// Harvest (legacy_project, legacy_task) combos that were genuinely Training
// or Process Improvement work were migrated onto the nearest existing
// category instead (`unclassified_legacy` or `team_success`) — recorded in
// `docs/superpowers/specs/time-tracking-reconciliation/PH5-combo-decisions-completed.csv`,
// which this script's COMBOS list mirrors and which has itself been
// corrected to name the new codes.
//
// This script carries that correction into the database, per combo:
//   1. time_import_rule  — the scope='any' rule the decision seeded
//   2. time_entry         — already-promoted entries from those staged rows
//   3. time_import_row    — the staged rows themselves (suggested + final)
//
// IDEMPOTENT. Every UPDATE is guarded by "still at the OLD category", so
// re-running touches nothing on the second pass. Never touches minutes,
// dates, profile, or client — category_id only — so daily/weekly totals are
// unaffected and there is no double-counting risk. Never touches a staged
// row with classification_status = 'resolved': that status means a human
// resolved that specific row by hand, and this script must not overwrite a
// human decision — those are reported as skipped, for manual review. No
// DDL, no deletes, one transaction per combo (all three tables move
// together or not at all).
//
// Run:  cd apps/server && npx tsx scripts/ph5-reclassify-training-process-improvement.ts [--commit]
// Without --commit it reports exactly what it WOULD change and writes nothing.

import { SecretManagerServiceClient } from '@google-cloud/secret-manager';

const COMMIT = process.argv.includes('--commit');

interface Combo {
  project: string;
  task: string;
  fromCode: string;
  toCode: string;
}

/** Mirrors the five corrected rows in PH5-combo-decisions-completed.csv. */
const COMBOS: Combo[] = [
  {
    project: 'Focus Time (for deep, uninterrupted work on a project or task)',
    task: 'Process Improvement',
    fromCode: 'unclassified_legacy',
    toCode: 'process_improvement',
  },
  {
    project: 'Operations (team management, support, coordination)',
    task: 'Training',
    fromCode: 'team_success',
    toCode: 'training',
  },
  {
    project: 'Operations (team management, support, coordination)',
    task: 'Process Improvement',
    fromCode: 'unclassified_legacy',
    toCode: 'process_improvement',
  },
  {
    project: 'Focus Time (for deep, uninterrupted work on a project or task)',
    task: 'Training',
    fromCode: 'team_success',
    toCode: 'training',
  },
  {
    project: 'Shopify Implementation & Maintenance',
    task: 'Training',
    fromCode: 'team_success',
    toCode: 'training',
  },
];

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

  console.log(COMMIT
    ? '=== COMMIT MODE — writing to production ==='
    : '=== DRY RUN — no writes ===');

  try {
    const [catRows] = await conn.query('SELECT id, code FROM time_category');
    const catId = new Map<string, number>();
    for (const r of catRows as Array<{ id: number; code: string }>) catId.set(r.code, r.id);

    const missing = ['training', 'process_improvement'].filter((code) => !catId.has(code));
    if (missing.length > 0) {
      throw new Error(
        `time_category has no row for: ${missing.join(', ')}. `
        + 'Run scripts/seed-time-foundation.ts --commit first (categories.ts already carries the seed).',
      );
    }

    let totalRuleRows = 0;
    let totalStagedRows = 0;
    let totalEntryRows = 0;
    let totalEntryMinutes = 0;
    let totalSkippedResolved = 0;

    for (const combo of COMBOS) {
      const fromId = catId.get(combo.fromCode);
      const toId = catId.get(combo.toCode);
      if (fromId === undefined || toId === undefined) {
        throw new Error(`unknown category code in COMBOS: ${combo.fromCode} / ${combo.toCode}`);
      }

      console.log(`\n${combo.project} / ${combo.task}  (${combo.fromCode} -> ${combo.toCode})`);

      const [ruleRows] = await conn.query(
        `SELECT id FROM time_import_rule
          WHERE scope = 'any' AND legacy_project = ? AND legacy_task = ? AND category_id = ?`,
        [combo.project, combo.task, fromId],
      );
      const ruleCount = (ruleRows as unknown[]).length;

      const [stagedRows] = await conn.query(
        `SELECT COUNT(*) AS n, COALESCE(SUM(src_hours), 0) AS hours,
                SUM(classification_status = 'resolved') AS resolved
           FROM time_import_row
          WHERE src_project = ? AND src_task = ? AND final_category_id = ?`,
        [combo.project, combo.task, fromId],
      );
      const staged = (stagedRows as any[])[0];
      const stagedResolved = Number(staged.resolved ?? 0);
      const stagedToMove = Number(staged.n) - stagedResolved;

      const [entryRows] = await conn.query(
        `SELECT COUNT(*) AS n, COALESCE(SUM(te.minutes), 0) AS minutes
           FROM time_entry te
           JOIN time_import_row r ON r.promoted_entry_id = te.id
          WHERE r.src_project = ? AND r.src_task = ? AND r.classification_status <> 'resolved'
            AND te.source_system = 'harvest' AND te.category_id = ?`,
        [combo.project, combo.task, fromId],
      );
      const entries = (entryRows as any[])[0];

      console.log(`  import rule            : ${ruleCount} row(s) to repoint`);
      console.log(`  staged rows             : ${stagedToMove} to move (${Number(staged.hours).toFixed(2)}h staged total), `
        + `${stagedResolved} resolved-by-hand — SKIPPED, review manually`);
      console.log(`  already-promoted entries: ${entries.n} to recategorize (${(Number(entries.minutes) / 60).toFixed(2)}h)`);

      totalRuleRows += ruleCount;
      totalStagedRows += stagedToMove;
      totalEntryRows += Number(entries.n);
      totalEntryMinutes += Number(entries.minutes);
      totalSkippedResolved += stagedResolved;

      if (!COMMIT) continue;

      await conn.beginTransaction();
      try {
        await conn.execute(
          `UPDATE time_import_rule SET category_id = ?
            WHERE scope = 'any' AND legacy_project = ? AND legacy_task = ? AND category_id = ?`,
          [toId, combo.project, combo.task, fromId],
        );

        await conn.execute(
          `UPDATE time_entry te
             JOIN time_import_row r ON r.promoted_entry_id = te.id
              SET te.category_id = ?
            WHERE r.src_project = ? AND r.src_task = ? AND r.classification_status <> 'resolved'
              AND te.source_system = 'harvest' AND te.category_id = ?`,
          [toId, combo.project, combo.task, fromId],
        );

        await conn.execute(
          `UPDATE time_import_row
              SET final_category_id = ?, suggested_category_id = ?
            WHERE src_project = ? AND src_task = ? AND classification_status <> 'resolved'
              AND final_category_id = ?`,
          [toId, toId, combo.project, combo.task, fromId],
        );

        await conn.commit();
        console.log('  written.');
      } catch (error) {
        await conn.rollback();
        throw error;
      }
    }

    console.log('\n--- TOTAL ---');
    console.log(`import rules to repoint       : ${totalRuleRows}`);
    console.log(`staged rows to move            : ${totalStagedRows}`);
    console.log(`resolved-by-hand, SKIPPED       : ${totalSkippedResolved} (review these manually — never auto-touched)`);
    console.log(`already-promoted entries moved : ${totalEntryRows}  (${(totalEntryMinutes / 60).toFixed(2)}h)`);
    console.log(COMMIT
      ? '\nWritten. Minutes, dates, profiles and clients were untouched — only category_id moved, so daily/weekly totals are unchanged.'
      : '\nDry run only. Re-run with --commit to write.');
  } finally {
    await conn.end();
  }
}

main().catch((error: unknown) => {
  console.error('FAILED:', error instanceof Error ? error.message : error);
  process.exit(1);
});
