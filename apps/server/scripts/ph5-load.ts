// apps/server/scripts/ph5-load.ts
//
// Phase 5 stages 2 and 3 — load a Harvest export into `time_import_row` and
// classify it (design §6).
//
// The two stages are merged deliberately. Classification is a pure function of
// the row and the rule set (`classifyRow`), so it needs no database round trip
// of its own; splitting it would mean a second pass over ~19,000 rows to write
// a column the first pass already knows. Re-running the load re-classifies,
// which is the reversibility the separate stage existed to provide.
//
// IDEMPOTENT. Keyed on `uq_tir_fingerprint_row (source_fingerprint,
// source_row_number)`: re-running the same file inserts nothing. Nothing is
// deleted and no DDL is issued.
//
// Run:  cd apps/server && npx tsx scripts/ph5-load.ts <label> <csv-path> [--commit]

import { readFileSync } from 'node:fs';
import { SecretManagerServiceClient } from '@google-cloud/secret-manager';
import { parseHarvestCsv } from '../src/modules/time/services/import/parseHarvest';
import { fingerprintRow } from '../src/modules/time/services/import/fingerprint';
import { classifyRow } from '../src/modules/time/services/import/classify';
import { deriveBillable, defaultBillableFor } from '../src/modules/time/services/billability';
import type { EntityType, HarvestRow, ImportRule, TimeCategoryType } from '@argos/types';

const args = process.argv.slice(2).filter((a) => a !== '--commit');
const COMMIT = process.argv.includes('--commit');
// Defaulted to '' rather than left `string | undefined`: the guard below
// exits, but TypeScript does not carry that narrowing into `main()`, so
// declaring them as `string` here is what keeps the call sites honest without
// a non-null assertion.
const LABEL: string = args[0] ?? '';
const CSV: string = args[1] ?? '';

if (LABEL === '' || CSV === '') {
  console.error('Usage: npx tsx scripts/ph5-load.ts <label> <csv-path> [--commit]');
  process.exit(1);
}
if (LABEL.length > 64) {
  console.error('label must be 64 characters or fewer (import_label is varchar(64))');
  process.exit(1);
}

/** How many rows go into one multi-row INSERT. Latency here is round-trip
 *  count, not query cost: one insert per row would be ~19,000 round trips at
 *  roughly 200ms each, which is over an hour for a single file. */
const BATCH = 500;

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

  console.log(COMMIT ? `=== COMMIT MODE — writing to production (label ${LABEL}) ===` : '=== DRY RUN — no writes ===');

  try {
    // ---- reference data, read once -------------------------------------------
    const [ruleRows] = await conn.query(
      `SELECT r.id, r.scope, r.legacy_project, r.legacy_task, c.code AS category_code,
              r.confidence, r.rule_summary, r.is_active
         FROM time_import_rule r LEFT JOIN time_category c ON c.id = r.category_id`,
    );
    const rules: ImportRule[] = (ruleRows as any[]).map((r) => ({
      id: r.id, scope: r.scope, legacyProject: r.legacy_project, legacyTask: r.legacy_task,
      categoryCode: r.category_code, confidence: r.confidence,
      ruleSummary: r.rule_summary, isActive: Boolean(r.is_active),
    }));

    const [catRows] = await conn.query('SELECT id, code, category_type FROM time_category');
    const catByCode = new Map<string, { id: number; type: TimeCategoryType }>();
    for (const c of catRows as Array<{ id: number; code: string; category_type: string }>) {
      catByCode.set(c.code, { id: c.id, type: c.category_type as TimeCategoryType });
    }

    const [clientRows] = await conn.query('SELECT record_id, name, entity_type FROM clients');
    const clientByName = new Map<string, { id: number; entity: EntityType }>();
    for (const c of clientRows as Array<{ record_id: number; name: string | null; entity_type: string }>) {
      if (c.name) clientByName.set(c.name.trim().toLowerCase(), { id: c.record_id, entity: c.entity_type as EntityType });
    }
    const entityById = new Map<number, EntityType>();
    for (const c of clientRows as Array<{ record_id: number; entity_type: string }>) {
      entityById.set(c.record_id, c.entity_type as EntityType);
    }

    const [mapRows] = await conn.query('SELECT harvest_client_name, client_record_id FROM time_import_client_map');
    const clientMap = new Map<string, number>();
    for (const m of mapRows as Array<{ harvest_client_name: string; client_record_id: number }>) {
      clientMap.set(m.harvest_client_name.trim().toLowerCase(), m.client_record_id);
    }

    const [profRows] = await conn.query('SELECT id, display_name FROM time_profile');
    const profileByName = new Map<string, number>();
    for (const p of profRows as Array<{ id: number; display_name: string }>) {
      profileByName.set(p.display_name.trim().toLowerCase(), p.id);
    }

    const [existing] = await conn.query(
      'SELECT source_fingerprint, source_row_number FROM time_import_row WHERE import_label = ?',
      [LABEL],
    );
    const already = new Set(
      (existing as Array<{ source_fingerprint: string; source_row_number: number }>)
        .map((r) => `${r.source_fingerprint}:${r.source_row_number}`),
    );

    // ---- build ----------------------------------------------------------------
    const parsed: HarvestRow[] = parseHarvestCsv(readFileSync(CSV, 'utf8'));
    const values: unknown[][] = [];
    const problems: string[] = [];
    const statusCount = new Map<string, number>();
    let diagnostics = 0;
    let skipped = 0;
    let hours = 0;

    parsed.forEach((row, index) => {
      const rowNumber = index + 1;                       // 1-based, matching the file
      const fingerprint = fingerprintRow(row);
      if (already.has(`${fingerprint}:${rowNumber}`)) { skipped += 1; return; }

      const result = classifyRow(row, rules);
      statusCount.set(result.status, (statusCount.get(result.status) ?? 0) + 1);

      const cat = result.categoryCode === null ? undefined : catByCode.get(result.categoryCode);
      if (result.status === 'auto' && cat === undefined) {
        problems.push(`row ${rowNumber}: rule matched category "${result.categoryCode}" which is not in time_category`);
      }

      const clientKey = row.client.trim().toLowerCase();
      const clientRecordId = clientByName.get(clientKey)?.id ?? clientMap.get(clientKey) ?? null;
      if (clientRecordId === null) problems.push(`row ${rowNumber}: no client mapping for "${row.client}"`);

      const person = `${row.firstName} ${row.lastName}`.trim();
      const profileId = profileByName.get(person.toLowerCase()) ?? null;
      if (profileId === null) problems.push(`row ${rowNumber}: no time_profile for "${person}"`);

      // BL-06: record where Harvest's own Billable? disagrees with what Argos
      // would derive today, so the disagreement stays visible instead of being
      // silently resolved one way or the other at promotion.
      let diagnostic = 0;
      if (cat !== undefined && clientRecordId !== null) {
        const entity = entityById.get(clientRecordId);
        if (entity !== undefined) {
          const derived = deriveBillable(cat.type, defaultBillableFor(entity));
          if (derived !== row.billable) { diagnostic = 1; diagnostics += 1; }
        }
      }

      hours += row.hours;
      values.push([
        LABEL, fingerprint, rowNumber, row.date, row.client,
        row.project, row.task, row.notes, row.hours, row.billable ? 1 : 0,
        row.firstName, row.lastName, row.roles, row.billableRate, row.costRate,
        cat?.id ?? null, cat?.id ?? null, result.status, result.matchedRuleId,
        profileId, clientRecordId, diagnostic,
      ]);
    });

    console.log(`\nfile rows          ${parsed.length}`);
    console.log(`already staged     ${skipped}`);
    console.log(`to insert          ${values.length}  (${hours.toFixed(2)} h)`);
    for (const [s, n] of [...statusCount].sort((a, b) => b[1] - a[1])) {
      console.log(`  ${s.padEnd(10)} ${String(n).padStart(6)}`);
    }
    console.log(`billability diagnostics flagged: ${diagnostics}`);

    if (problems.length > 0) {
      // Refuse the whole load rather than stage a partially-resolvable set:
      // promotion would refuse anyway (design I3), and finding out now is
      // cheaper than finding out after 19,000 rows are staged.
      console.error(`\nREFUSING — ${problems.length} unresolved rows. First 20:`);
      for (const p of problems.slice(0, 20)) console.error(`  ${p}`);
      process.exit(1);
    }

    if (!COMMIT) { console.log('\nDry run only. Re-run with --commit to write.'); return; }
    if (values.length === 0) { console.log('\nNothing to insert.'); return; }

    const columns = `(import_label, source_fingerprint, source_row_number, src_date, src_client,
        src_project, src_task, src_notes, src_hours, src_billable,
        src_first_name, src_last_name, src_roles, src_billable_rate, src_cost_rate,
        suggested_category_id, final_category_id, classification_status, matched_rule_id,
        resolved_profile_id, resolved_client_record_id, billability_diagnostic)`;
    const placeholders = `(${new Array(22).fill('?').join(', ')})`;

    let written = 0;
    for (let i = 0; i < values.length; i += BATCH) {
      const chunk = values.slice(i, i + BATCH);
      await conn.query(
        `INSERT INTO time_import_row ${columns} VALUES ${new Array(chunk.length).fill(placeholders).join(', ')}`,
        chunk.flat(),
      );
      written += chunk.length;
      process.stdout.write(`\r  written ${written}/${values.length}`);
    }
    console.log(`\nWritten ${written} rows under label "${LABEL}".`);
  } finally {
    await conn.end();
  }
}

main().catch((error: unknown) => {
  console.error('FAILED:', error instanceof Error ? error.message : error);
  process.exit(1);
});
