// apps/server/scripts/ph5-promote.ts
//
// Phase 5 stage 4 — promote staged rows into `time_entry` (design §6).
//
// THIS IS THE IRREVERSIBLE STAGE. There is one database and it is production,
// and `DELETE` is forbidden, so there is no undo. Run the dry run, read it,
// and only then pass --commit.
//
// IDEMPOTENT. Every entry carries a deterministic `source_fingerprint`
// (design D1) and the column is UNIQUE, so re-running inserts nothing. No DDL,
// no deletes, and NO `timesheet_week` rows (design D6 — imported history must
// generate no outstanding submission task).
//
// Run:  cd apps/server && npx tsx scripts/ph5-promote.ts [--commit]

import { createHash } from 'node:crypto';
import { SecretManagerServiceClient } from '@google-cloud/secret-manager';
import { resolveRateFor } from '../src/modules/time/services/rates';
import { mapRateRow } from '../src/modules/time/services/rowMappers';
import { deriveBillable, defaultBillableFor } from '../src/modules/time/services/billability';
import type { EntityType, LocalDate, TimeCategoryType } from '@argos/types';

const COMMIT = process.argv.includes('--commit');
const BATCH = 400;

/**
 * The entry's identity (design D1).
 *
 * `base` is the staged row's `source_fingerprint` — `fingerprintRow`'s hash of
 * the Harvest row's own fields. `occurrence` distinguishes rows that are
 * genuinely identical, of which this export legitimately contains 134: Harvest
 * really does hold several half-hour feed-management entries for the same
 * client on the same day with no note (parent spec §8.6), and they are real
 * work that must not collapse into one.
 *
 * The occurrence index — NOT the file's row number — is what makes this stable
 * across re-exports. Row numbers shift the moment Harvest exports more rows,
 * which would change every fingerprint after the first insertion and
 * double-count the year. How many identical rows exist does not shift.
 */
function entryFingerprint(base: string, occurrence: number): string {
  return createHash('sha256').update(`${base}#${occurrence}`, 'utf8').digest('hex');
}

/**
 * The identity of a NETTED group (owner decision, 2026-08-22).
 *
 * 18 Harvest rows carry negative hours — internal StatBid corrections that
 * reverse earlier time. `time_entry.minutes` is SMALLINT UNSIGNED and cannot
 * hold them, so each affected (profile, date, client, task) group collapses to
 * a single entry holding the group's net. Derived from the group key rather
 * than from any one row's hash, so it is stable if the group's rows change.
 */
function netGroupFingerprint(key: string): string {
  return createHash('sha256').update(`netgroup:${key}`, 'utf8').digest('hex');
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

interface Staged {
  id: number; label: string; base: string; rowNumber: number;
  date: LocalDate; profileId: number; clientRecordId: number; categoryId: number;
  categoryType: TimeCategoryType; entity: EntityType;
  hours: number; billable: boolean; note: string | null; roles: string;
  costRate: number; billableRate: number; task: string;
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
    ? '=== COMMIT MODE — IRREVERSIBLE WRITE TO PRODUCTION ==='
    : '=== DRY RUN — no writes ===');

  try {
    // ---- read everything once -------------------------------------------------
    const [rows] = await conn.query(
      `SELECT r.id, r.import_label, r.source_fingerprint, r.source_row_number,
              DATE_FORMAT(r.src_date, '%Y-%m-%d') AS d,
              r.resolved_profile_id, r.resolved_client_record_id, r.final_category_id,
              tc.category_type, c.entity_type,
              r.src_hours, r.src_billable, r.src_notes, r.src_roles,
              r.src_cost_rate, r.src_billable_rate, r.src_task
         FROM time_import_row r
         JOIN time_category tc ON tc.id = r.final_category_id
         JOIN clients c ON c.record_id = r.resolved_client_record_id
        ORDER BY r.source_fingerprint, r.import_label, r.source_row_number`,
    );

    const staged: Staged[] = (rows as any[]).map((r) => ({
      id: Number(r.id), label: String(r.import_label), base: String(r.source_fingerprint),
      rowNumber: Number(r.source_row_number), date: String(r.d) as LocalDate,
      profileId: Number(r.resolved_profile_id), clientRecordId: Number(r.resolved_client_record_id),
      categoryId: Number(r.final_category_id), categoryType: String(r.category_type) as TimeCategoryType,
      entity: String(r.entity_type) as EntityType,
      hours: Number(r.src_hours), billable: Number(r.src_billable) === 1,
      note: r.src_notes === null ? null : String(r.src_notes),
      roles: r.src_roles === null ? '' : String(r.src_roles),
      costRate: Number(r.src_cost_rate), billableRate: Number(r.src_billable_rate),
      task: String(r.src_task ?? ''),
    }));
    console.log(`\nstaged rows: ${staged.length}`);

    // Rate history, for the design D5 role fallback.
    const [rateRows] = await conn.query(
      `SELECT id, profile_id, effective_from, role_name, expected_weekly_hours,
              cost_rate, billable_rate FROM time_profile_rate ORDER BY profile_id, effective_from`,
    );
    const ratesByProfile = new Map<number, ReturnType<typeof mapRateRow>[]>();
    for (const row of rateRows as any[]) {
      const rate = mapRateRow(row);
      const list = ratesByProfile.get(rate.profileId);
      if (list) list.push(rate); else ratesByProfile.set(rate.profileId, [rate]);
    }

    const [doneRows] = await conn.query(
      "SELECT source_fingerprint FROM time_entry WHERE source_system = 'harvest' AND source_fingerprint IS NOT NULL",
    );
    const alreadyPromoted = new Set(
      (doneRows as Array<{ source_fingerprint: string }>).map((r) => r.source_fingerprint),
    );
    console.log(`already promoted: ${alreadyPromoted.size}`);

    // ---- split into netted groups and ordinary rows ---------------------------
    const groupKey = (s: Staged) => `${s.profileId}|${s.date}|${s.clientRecordId}|${s.task}`;
    const negativeGroups = new Set(staged.filter((s) => s.hours < 0).map(groupKey));

    const netted = new Map<string, Staged[]>();
    const ordinary: Staged[] = [];
    for (const s of staged) {
      if (negativeGroups.has(groupKey(s))) {
        const list = netted.get(groupKey(s));
        if (list) list.push(s); else netted.set(groupKey(s), [s]);
      } else ordinary.push(s);
    }
    console.log(`netted groups: ${netted.size} (collapsing ${staged.length - ordinary.length} source rows)`);

    /** D5's role fallback: the export's Roles, else the rate row effective for
     *  that date, else the literal 'Unknown' — never an empty string, so an
     *  unlabelled role stays visible in the role breakdown. */
    const roleFor = (s: Staged): string => {
      if (s.roles.trim() !== '') return s.roles.trim().slice(0, 64);
      const rate = resolveRateFor(ratesByProfile.get(s.profileId) ?? [], s.date);
      return (rate?.roleName ?? 'Unknown').slice(0, 64);
    };

    const values: unknown[][] = [];
    const sourceIdsFor = new Map<string, number[]>();   // fingerprint -> staged row ids
    let roleFromExport = 0; let roleFromRate = 0; let roleUnknown = 0;
    let skipped = 0; let minutesTotal = 0;

    const push = (
      fingerprint: string, s: Staged, minutes: number, note: string | null, sourceIds: number[],
    ) => {
      if (alreadyPromoted.has(fingerprint)) { skipped += 1; return; }
      const derived = deriveBillable(s.categoryType, defaultBillableFor(s.entity));
      minutesTotal += minutes;
      const role = roleFor(s);
      if (s.roles.trim() !== '') roleFromExport += 1;
      else if (role === 'Unknown') roleUnknown += 1;
      else roleFromRate += 1;
      values.push([
        s.profileId, s.clientRecordId, s.categoryId, s.date, minutes, note,
        'import', role, s.costRate, s.billableRate,
        derived ? 1 : 0,
        // effective_billable is HARVEST's value, not the derived one (design
        // D5). Where they disagree, comparing the two columns is the BL-06
        // diagnostic — the disagreement is preserved, not resolved.
        s.billable ? 1 : 0,
        'harvest', fingerprint,
      ]);
      sourceIdsFor.set(fingerprint, sourceIds);
    };

    // Ordinary rows, with the occurrence index computed in the deterministic
    // order the SELECT imposed.
    const seen = new Map<string, number>();
    for (const s of ordinary) {
      const occurrence = (seen.get(s.base) ?? 0) + 1;
      seen.set(s.base, occurrence);
      push(entryFingerprint(s.base, occurrence), s, Math.round(s.hours * 60), s.note, [s.id]);
    }

    // Netted groups: one entry each, holding the group's net.
    for (const [key, group] of netted) {
      const net = group.reduce((sum, g) => sum + g.hours, 0);
      if (net < 0) throw new Error(`netted group ${key} nets negative (${net}) — cannot store`);
      const corrections = group.filter((g) => g.hours < 0);
      const notes = [...new Set(group.map((g) => (g.note ?? '').trim()).filter(Boolean))];
      const marker = `[Net of ${group.length} Harvest rows, including `
        + `${corrections.length} correction totalling ${corrections.reduce((s2, g) => s2 + g.hours, 0).toFixed(2)}h]`;
      const note = [marker, ...notes].join(' ').slice(0, 60000);
      // Every field except hours is uniform within these groups (verified
      // before promotion: no mixed category, rate, billability, role or label),
      // so the first row represents the group faithfully.
      push(netGroupFingerprint(key), group[0]!, Math.round(net * 60), note, group.map((g) => g.id));
    }

    console.log(`\nentries to insert : ${values.length}`);
    console.log(`  already present : ${skipped}`);
    console.log(`  hours           : ${(minutesTotal / 60).toFixed(2)}`);
    console.log(`  role from export: ${roleFromExport}`);
    console.log(`  role from rate  : ${roleFromRate}`);
    console.log(`  role 'Unknown'  : ${roleUnknown}`);
    console.log(`  distinct fingerprints: ${new Set(values.map((v) => v[13])).size}  <-- must equal entries`);
    if (new Set(values.map((v) => v[13])).size !== values.length) {
      throw new Error('fingerprint collision — refusing to promote');
    }

    if (!COMMIT) { console.log('\nDry run only. Re-run with --commit to write. IRREVERSIBLE.'); return; }
    if (values.length === 0) { console.log('\nNothing to insert.'); return; }

    const cols = `(profile_id, client_record_id, category_id, local_work_date, minutes, note,
        entry_method, role_snapshot, cost_rate_snapshot, billable_rate_snapshot,
        derived_billable, effective_billable, source_system, source_fingerprint)`;
    const ph = `(${new Array(14).fill('?').join(', ')})`;

    let written = 0;
    for (let i = 0; i < values.length; i += BATCH) {
      const chunk = values.slice(i, i + BATCH);
      await conn.query(
        `INSERT INTO time_entry ${cols} VALUES ${new Array(chunk.length).fill(ph).join(', ')}`,
        chunk.flat(),
      );
      written += chunk.length;
      process.stdout.write(`\r  inserted ${written}/${values.length}`);
    }
    console.log(`\nInserted ${written} entries.`);

    // ---- link staged rows to the entries they became --------------------------
    // Matched on the deterministic fingerprint rather than on auto-increment
    // ids, which are not safe to assume consecutive across a multi-row insert.
    const [madeRows] = await conn.query(
      "SELECT id, source_fingerprint FROM time_entry WHERE source_system = 'harvest'",
    );
    const entryIdByFingerprint = new Map<string, number>();
    for (const r of madeRows as Array<{ id: number; source_fingerprint: string }>) {
      entryIdByFingerprint.set(r.source_fingerprint, Number(r.id));
    }
    const links: Array<[number, number]> = [];
    for (const [fingerprint, ids] of sourceIdsFor) {
      const entryId = entryIdByFingerprint.get(fingerprint);
      if (entryId === undefined) continue;
      for (const id of ids) links.push([id, entryId]);
    }
    let linked = 0;
    for (let i = 0; i < links.length; i += BATCH) {
      const chunk = links.slice(i, i + BATCH);
      const cases = chunk.map(() => 'WHEN ? THEN ?').join(' ');
      await conn.query(
        `UPDATE time_import_row SET promoted_entry_id = CASE id ${cases} END
          WHERE id IN (${chunk.map(() => '?').join(', ')})`,
        [...chunk.flat(), ...chunk.map(([id]) => id)],
      );
      linked += chunk.length;
      process.stdout.write(`\r  linked ${linked}/${links.length}`);
    }
    console.log(`\nLinked ${linked} staged rows to their entries.`);
  } finally {
    await conn.end();
  }
}

main().catch((error: unknown) => {
  console.error('FAILED:', error instanceof Error ? error.message : error);
  process.exit(1);
});
