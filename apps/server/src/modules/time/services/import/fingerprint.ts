// apps/server/src/modules/time/services/import/fingerprint.ts
import { createHash } from 'node:crypto';
import type { HarvestRow } from '@argos/types';

/** A separator that cannot occur in Harvest text, so field boundaries are unambiguous. */
const FIELD_SEPARATOR = '';

/**
 * Deterministic identity for a Harvest row (HM-06).
 *
 * Stored UNIQUE on the staging table so re-running the load is a no-op rather
 * than a duplication. Rates are excluded deliberately: correcting a rate in
 * Harvest and re-exporting should update the row, not create a second one.
 */
export function fingerprintRow(row: HarvestRow): string {
  const identity = [
    row.date,
    row.client,
    row.project,
    row.task,
    row.notes,
    row.hours.toFixed(2),
    row.firstName,
    row.lastName,
  ].join(FIELD_SEPARATOR);

  return createHash('sha256').update(identity, 'utf8').digest('hex');
}
