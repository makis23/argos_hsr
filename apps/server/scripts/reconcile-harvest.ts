// apps/server/scripts/reconcile-harvest.ts
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ImportRule } from '@argos/types';
import { parseHarvestCsv } from '../src/modules/time/services/import/parseHarvest';
import { fingerprintRow } from '../src/modules/time/services/import/fingerprint';
import { classifyRow } from '../src/modules/time/services/import/classify';

const csvPath = process.argv[2];
if (!csvPath) {
  console.error('Usage: ts-node scripts/reconcile-harvest.ts <path-to-harvest-export.csv>');
  process.exit(1);
}

const rules: ImportRule[] = JSON.parse(
  readFileSync(resolve(__dirname, 'harvest-rules-seed.json'), 'utf8'),
);

const rows = parseHarvestCsv(readFileSync(csvPath, 'utf8'));

const counts = { auto: 0, review: 0, unmapped: 0, resolved: 0 };
const hours = { auto: 0, review: 0, unmapped: 0, resolved: 0 };
const fingerprints = new Set<string>();
const unmappedCombos = new Map<string, { entries: number; hours: number }>();

for (const row of rows) {
  fingerprints.add(fingerprintRow(row));

  const { status } = classifyRow(row, rules);
  counts[status] += 1;
  hours[status] += row.hours;

  if (status === 'unmapped') {
    const key = `${row.project} | ${row.task}`;
    const existing = unmappedCombos.get(key) ?? { entries: 0, hours: 0 };
    unmappedCombos.set(key, {
      entries: existing.entries + 1,
      hours: existing.hours + row.hours,
    });
  }
}

const totalHours = rows.reduce((sum, r) => sum + r.hours, 0);

console.log(`Rows parsed:          ${rows.length}`);
console.log(`Distinct fingerprints: ${fingerprints.size}`);
console.log(`Total hours:          ${totalHours.toFixed(2)}`);
console.log('');
for (const status of ['auto', 'review', 'unmapped'] as const) {
  const share = ((100 * counts[status]) / rows.length).toFixed(1);
  console.log(
    `${status.padEnd(9)} ${String(counts[status]).padStart(6)} entries (${share.padStart(5)}%)  ${hours[status].toFixed(1).padStart(9)} hours`,
  );
}

console.log('\nUnmapped combos, largest first:');
[...unmappedCombos.entries()]
  .sort((a, b) => b[1].hours - a[1].hours)
  .slice(0, 40)
  .forEach(([combo, stat]) =>
    console.log(`  ${stat.entries.toString().padStart(4)}  ${stat.hours.toFixed(1).padStart(7)}h  ${combo}`),
  );

const duplicates = rows.length - fingerprints.size;
if (duplicates > 0) {
  console.warn(`\nWARNING: ${duplicates} rows share a fingerprint with another row.`);
  console.warn('Identical date, person, client, project, task, hours, and note.');
  console.warn('The UNIQUE constraint would reject these on load — investigate before importing.');
}
