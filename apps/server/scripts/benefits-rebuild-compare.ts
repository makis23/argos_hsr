// apps/server/scripts/benefits-rebuild-compare.ts
//
// Compare the rebuilt ledger against a pre-rebuild dump.
//
//   pnpm --filter @argos/server exec ts-node scripts/benefits-rebuild-compare.ts \
//     --dump=C:/Users/imper/argos/ledger-dump-2026-09-11
//
// READ ONLY. Writes nothing.
//
// WHY THIS EXISTS SEPARATELY. The rebuild reports its own before-and-after,
// but it captures "before" from whatever the ledger held when it started — and
// if an earlier attempt already cleared the tables, that is the half-finished
// state rather than the real one. The dump taken before the first delete is
// the only honest baseline, so the comparison that decides whether this ships
// reads from there.
//
// The output is per person and per benefit, not a total. A rebuild that leaves
// the roster summing to the same number while moving two people's balances in
// opposite directions is not a success, and a total would hide it.
//
// Balances are broken down by transaction type on both sides, because the
// interesting question is never "did it change" but "which part changed":
// adjustments falling to zero is the goal, accrual rising is the EQ-03 weeks
// that never posted, and usage moving is the substitution path reassigning
// leave once PTO carries a real balance.

import { SecretManagerServiceClient } from '@google-cloud/secret-manager';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import * as fs from 'fs';
import * as path from 'path';

const DUMP_DIR = process.argv
  .find((a) => a.startsWith('--dump='))?.slice('--dump='.length);

/** Types grouped for the breakdown. Everything else lands in `other`. */
const GROUPS: Record<string, string> = {
  opening_balance: 'opening',
  accrual: 'accrual',
  usage: 'usage',
  substituted_usage: 'usage',
  system_adjustment: 'adjust',
  manual_adjustment: 'adjust',
  reversal: 'other',
  rehire: 'other',
  termination_settlement: 'other',
};

const COLUMNS = ['opening', 'accrual', 'usage', 'adjust', 'other'] as const;
type Bucket = Record<string, number>;

const empty = (): Bucket => ({ opening: 0, accrual: 0, usage: 0, adjust: 0, other: 0, total: 0 });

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
  for (const [k, v] of Object.entries(JSON.parse(payload) as Record<string, string>)) {
    if (process.env[k] === undefined) process.env[k] = v;
  }
}

const n2 = (v: number) => v.toFixed(2).padStart(9);

async function main(): Promise<void> {
  if (DUMP_DIR === undefined) throw new Error('Pass --dump=<directory>');

  await loadSecrets();
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { argosPool } = require('../src/config/database');
  const c: PoolConnection = await argosPool.getConnection();

  try {
    const [cats] = await c.execute<RowDataPacket[]>(`SELECT id, code FROM time_category`);
    const codeById = new Map<number, string>();
    for (const r of cats) codeById.set(Number(r.id), String(r.code));

    const [people] = await c.execute<RowDataPacket[]>(
      `SELECT id, display_name, is_active FROM time_profile`,
    );
    const nameById = new Map<number, string>();
    const activeById = new Map<number, boolean>();
    for (const r of people) {
      nameById.set(Number(r.id), String(r.display_name));
      activeById.set(Number(r.id), Number(r.is_active) === 1);
    }

    // ---- before, from the dump ----
    const before = new Map<string, Bucket>();
    const dumped = JSON.parse(
      fs.readFileSync(path.join(DUMP_DIR, 'benefit_ledger_transaction.json'), 'utf8'),
    ) as Record<string, unknown>[];

    for (const row of dumped) {
      const key = `${row.profile_id}|${codeById.get(Number(row.category_id))}`;
      const b = before.get(key) ?? empty();
      const group = GROUPS[String(row.txn_type)] ?? 'other';
      const hours = Number(row.hours);
      b[group] += hours;
      b.total += hours;
      before.set(key, b);
    }

    // ---- after, from the database ----
    const after = new Map<string, Bucket>();
    const [rows] = await c.execute<RowDataPacket[]>(
      `SELECT profile_id, category_id, txn_type, SUM(hours) hours
         FROM benefit_ledger_transaction
        GROUP BY profile_id, category_id, txn_type`,
    );
    for (const row of rows) {
      const key = `${row.profile_id}|${codeById.get(Number(row.category_id))}`;
      const b = after.get(key) ?? empty();
      const group = GROUPS[String(row.txn_type)] ?? 'other';
      const hours = Number(row.hours);
      b[group] += hours;
      b.total += hours;
      after.set(key, b);
    }

    // ---- report ----
    const keys = [...new Set([...before.keys(), ...after.keys()])].sort((x, y) => {
      const nx = nameById.get(Number(x.split('|')[0])) ?? '';
      const ny = nameById.get(Number(y.split('|')[0])) ?? '';
      return nx === ny ? x.localeCompare(y) : nx.localeCompare(ny);
    });

    console.log('\n=== Balance changes, per person and benefit ===');
    console.log('  (blank line groups a person; only changed rows are listed)\n');
    console.log(`  ${'who / benefit'.padEnd(34)}${'opening'.padStart(9)}`
      + `${'accrual'.padStart(9)}${'usage'.padStart(9)}${'adjust'.padStart(9)}`
      + `${'other'.padStart(9)}${'TOTAL'.padStart(11)}`);

    let changed = 0;
    let unchanged = 0;
    let lastName = '';

    for (const key of keys) {
      const [pid, code] = key.split('|');
      const b = before.get(key) ?? empty();
      const a = after.get(key) ?? empty();
      const delta = a.total - b.total;

      // A ROW WHOSE TOTAL HELD STILL MATTERS IF ITS COMPOSITION MOVED. The
      // substitution path reassigns leave between benefits, and an accrual
      // that rose while usage fell by the same amount nets to nothing in the
      // total while meaning something quite different underneath. Listing only
      // changed totals hid twenty-four hours of usage on the first pass.
      const composition = COLUMNS.some((cn) => Math.abs(a[cn] - b[cn]) >= 0.005);

      if (Math.abs(delta) < 0.005 && !composition) {
        unchanged += 1;
        continue;
      }
      changed += 1;

      const name = nameById.get(Number(pid)) ?? `profile ${pid}`;
      const flag = activeById.get(Number(pid)) === false ? ' [inactive]' : '';
      if (name !== lastName) {
        console.log('');
        lastName = name;
      }

      const line = (label: string, x: Bucket) =>
        `  ${label.padEnd(34)}${COLUMNS.map((cn) => n2(x[cn])).join('')}${n2(x.total).padStart(11)}`;

      console.log(line(`${name}${flag} — ${code}`, b) + '   before');
      console.log(line('', a) + '   after');
      console.log(`  ${''.padEnd(34)}${''.padStart(45)}`
        + `${(delta > 0 ? '+' : '') + delta.toFixed(2)}`.padStart(11) + '   DELTA');
    }

    console.log(`\n  ${changed} balances changed, ${unchanged} unchanged`);

    // ---- composition, whole roster ----
    console.log('\n=== Composition, whole roster ===');
    const sum = (m: Map<string, Bucket>, g: string) =>
      [...m.values()].reduce((t, x) => t + x[g], 0);
    console.log(`  ${'group'.padEnd(12)}${'before'.padStart(13)}${'after'.padStart(13)}`);
    for (const g of COLUMNS) {
      console.log(`  ${g.padEnd(12)}${sum(before, g).toFixed(2).padStart(13)}`
        + `${sum(after, g).toFixed(2).padStart(13)}`);
    }
    console.log(`  ${'TOTAL'.padEnd(12)}${sum(before, 'total').toFixed(2).padStart(13)}`
      + `${sum(after, 'total').toFixed(2).padStart(13)}`);
  } finally {
    c.release();
  }

  process.exit(0);
}

main().catch((e) => {
  console.error('FAILED', e);
  process.exit(1);
});
