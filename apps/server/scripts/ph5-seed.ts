// apps/server/scripts/ph5-seed.ts
//
// Phase 5 stage 1 — seed the three prerequisite sets (design §6):
//   time_import_rule        the 38 workbook rules + the owner's 105 combo decisions
//   time_import_client_map  11 Harvest client names -> clients.record_id
//   time_profile            14 inactive profiles for departed staff
//
// IDEMPOTENT. Every insert is guarded by an existence check, so re-running is
// a no-op. Nothing is deleted and no DDL is issued.
//
// Run:  cd apps/server && npx tsx scripts/ph5-seed.ts [--commit]
// Without --commit it reports exactly what it WOULD write and touches nothing.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SecretManagerServiceClient } from '@google-cloud/secret-manager';
import type { ImportRule } from '@argos/types';

const COMMIT = process.argv.includes('--commit');
const DOCS = resolve(__dirname, '../../../docs/superpowers/specs/time-tracking-reconciliation');

/** Minimal RFC4180 reader. Handles quoted fields containing commas and quotes;
 *  these worksheets have no embedded newlines. */
function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const fields: string[] = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const c = line[i];
      if (quoted) {
        if (c === '"') {
          if (line[i + 1] === '"') { cur += '"'; i += 1; } else quoted = false;
        } else cur += c;
      } else if (c === '"') quoted = true;
      else if (c === ',') { fields.push(cur); cur = ''; }
      else cur += c;
    }
    fields.push(cur);
    out.push(fields);
  }
  return out;
}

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
  // `require` rather than `await import`: the extensionless path resolution
  // this project uses does not survive a dynamic import here.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const mysql = require('mysql2/promise');
  const conn = await mysql.createConnection({
    host: process.env.ARGOS_DB_HOST ?? '127.0.0.1',
    port: Number(process.env.ARGOS_DB_PORT ?? 3307),
    user: process.env.ARGOS_DB_USER,
    password: process.env.ARGOS_DB_PASSWORD,
    database: process.env.ARGOS_DB_NAME,
  });

  console.log(COMMIT ? '=== COMMIT MODE — writing to production ===' : '=== DRY RUN — no writes ===\n');

  try {
    // ---- category code -> id -------------------------------------------------
    const [catRows] = await conn.query('SELECT id, code FROM time_category');
    const categoryId = new Map<string, number>();
    for (const r of catRows as Array<{ id: number; code: string }>) categoryId.set(r.code, r.id);

    // ---- rules ---------------------------------------------------------------
    const workbook = JSON.parse(
      readFileSync(resolve(__dirname, 'harvest-rules-seed.json'), 'utf8'),
    ) as ImportRule[];

    const decisions = parseCsv(readFileSync(`${DOCS}/PH5-combo-decisions-completed.csv`, 'utf8'));
    decisions.shift();

    // The owner's decision supersedes the workbook. classifyRow prefers a
    // scope-specific rule over an 'any' rule, so a workbook rule covering the
    // same project/task would beat the decision and — being medium/low
    // confidence — keep the row in review forever. Those workbook rules are
    // therefore seeded INACTIVE rather than omitted, so the supersession is
    // visible in the table rather than implied by an absence.
    const decided = new Set(decisions.map((d) => `${d[0]}${d[1]}`));

    interface SeedRule {
      scope: string; project: string; task: string;
      categoryId: number | null; confidence: string; summary: string; isActive: boolean;
    }
    const rules: SeedRule[] = [];

    let superseded = 0;
    for (const r of workbook) {
      const isSuperseded = decided.has(`${r.legacyProject}${r.legacyTask}`);
      if (isSuperseded) superseded += 1;
      rules.push({
        scope: r.scope,
        project: r.legacyProject,
        task: r.legacyTask,
        categoryId: r.categoryCode === null ? null : categoryId.get(r.categoryCode) ?? null,
        confidence: r.confidence,
        summary: isSuperseded
          ? `SUPERSEDED by the owner's Phase 5 combo decision. ${r.ruleSummary ?? ''}`.trim()
          : r.ruleSummary ?? '',
        isActive: !isSuperseded && r.isActive,
      });
    }

    const missingCategory: string[] = [];
    for (const d of decisions) {
      const [project, task, code] = d;
      const id = categoryId.get(code!);
      if (id === undefined) { missingCategory.push(`${project} / ${task} -> ${code}`); continue; }
      rules.push({
        scope: 'any',
        project: project!,
        task: task!,
        categoryId: id,
        confidence: 'high',
        summary: "Owner's Phase 5 combo decision, 2026-08-22.",
        isActive: true,
      });
    }
    if (missingCategory.length > 0) {
      throw new Error(`unknown category codes:\n  ${missingCategory.join('\n  ')}`);
    }

    const [existingRules] = await conn.query(
      'SELECT scope, legacy_project, legacy_task FROM time_import_rule',
    );
    const haveRule = new Set(
      (existingRules as Array<{ scope: string; legacy_project: string; legacy_task: string }>)
        .map((r) => `${r.scope}${r.legacy_project}${r.legacy_task}`),
    );

    let ruleInsert = 0;
    let ruleSkip = 0;
    for (const r of rules) {
      const key = `${r.scope}${r.project}${r.task}`;
      if (haveRule.has(key)) { ruleSkip += 1; continue; }
      haveRule.add(key);
      if (COMMIT) {
        await conn.execute(
          `INSERT INTO time_import_rule
             (scope, legacy_project, legacy_task, category_id, confidence, rule_summary, is_active)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [r.scope, r.project, r.task, r.categoryId, r.confidence, r.summary.slice(0, 500), r.isActive ? 1 : 0],
        );
      }
      ruleInsert += 1;
    }
    console.log(`rules       : ${ruleInsert} to insert, ${ruleSkip} already present`);
    console.log(`              (${superseded} workbook rules seeded INACTIVE, superseded by a decision)`);

    // ---- client map ----------------------------------------------------------
    const clientRows = parseCsv(readFileSync(`${DOCS}/PH5-client-mappings.csv`, 'utf8'));
    clientRows.shift();
    const [existingMap] = await conn.query('SELECT harvest_client_name FROM time_import_client_map');
    const haveMap = new Set(
      (existingMap as Array<{ harvest_client_name: string }>).map((r) => r.harvest_client_name),
    );

    let mapInsert = 0;
    let mapSkip = 0;
    for (const row of clientRows) {
      const harvestName = row[0]!;
      const recordId = Number(row[8]);          // YOUR_argos_record_id
      if (!Number.isInteger(recordId) || recordId <= 0) {
        throw new Error(`client mapping has no record id: ${harvestName}`);
      }
      if (haveMap.has(harvestName)) { mapSkip += 1; continue; }
      if (COMMIT) {
        await conn.execute(
          'INSERT INTO time_import_client_map (harvest_client_name, client_record_id) VALUES (?, ?)',
          [harvestName, recordId],
        );
      }
      mapInsert += 1;
    }
    console.log(`client map  : ${mapInsert} to insert, ${mapSkip} already present`);

    // ---- profiles ------------------------------------------------------------
    const peopleRows = parseCsv(readFileSync(`${DOCS}/PH5-people-mappings.csv`, 'utf8'));
    peopleRows.shift();
    const [existingProfiles] = await conn.query('SELECT display_name, user_id FROM time_profile');
    const haveProfile = new Set(
      (existingProfiles as Array<{ display_name: string }>).map((r) => r.display_name.toLowerCase()),
    );
    const haveUser = new Set(
      (existingProfiles as Array<{ user_id: number | null }>)
        .map((r) => r.user_id).filter((u): u is number => u !== null),
    );

    let profInsert = 0;
    let profSkip = 0;
    for (const row of peopleRows) {
      const name = row[0]!;
      const firstEntry = row[4]!;                          // first_entry
      const recommendedUserId = row[8]!.trim();            // RECOMMENDED_user_id
      const userId = recommendedUserId === '' ? null : Number(recommendedUserId);

      if (haveProfile.has(name.toLowerCase())) { profSkip += 1; continue; }
      if (userId !== null && haveUser.has(userId)) {
        // uq_time_profile_user is UNIQUE, so this would fail loudly anyway.
        // Refusing here names the person rather than surfacing a duplicate-key.
        throw new Error(`user_id ${userId} (${name}) already has a time_profile`);
      }
      if (COMMIT) {
        await conn.execute(
          `INSERT INTO time_profile
             (user_id, display_name, timezone, is_paid_hourly, is_active, tracking_start_date)
           VALUES (?, ?, ?, ?, ?, ?)`,
          // tracking_start_date is the person's FIRST Harvest entry, not the
          // 2026-08-01 the active profiles carry: Phase 4's utilization bounds
          // a profile's weeks by it, and a later date would exclude the very
          // history being imported. Safe here because listOutstandingWeeks
          // reads only is_active = 1, so these create no submission tasks.
          // is_paid_hourly = 0 because the export does not carry it and these
          // profiles must never be picked up by a future payment batch.
          [userId, name, 'America/Los_Angeles', 0, 0, firstEntry],
        );
      }
      if (userId !== null) haveUser.add(userId);
      haveProfile.add(name.toLowerCase());
      profInsert += 1;
    }
    console.log(`profiles    : ${profInsert} to insert, ${profSkip} already present`);

    if (!COMMIT) console.log('\nDry run only. Re-run with --commit to write.');
    else console.log('\nWritten.');
  } finally {
    await conn.end();
  }
}

main().catch((error: unknown) => {
  console.error('FAILED:', error instanceof Error ? error.message : error);
  process.exit(1);
});
