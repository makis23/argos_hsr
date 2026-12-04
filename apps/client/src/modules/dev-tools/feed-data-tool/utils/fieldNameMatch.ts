// apps/client/src/modules/dev-tools/feed-data-tool/utils/fieldNameMatch.ts

/** Strip the `import_X_` prefix and return just the raw field name */
import type { FieldMatch, FieldLookups } from '@argos/types';

export const stripPrefix = (field: string): string => {
  const match = field.match(/^import_\d+_(.+)$/);
  return match?.[1] ?? field;
};

/**
 * Compare field names ignoring the punctuation that does not survive a round
 * trip through other feed tools. Argos keeps `:` and `?` in a Miva custom field
 * name; a Feedonomics export of the same field drops them.
 */
export const normalizeFieldName = (name: string): string =>
  stripPrefix(name).toLowerCase().replace(/[:?_\s]/g, '');



/**
 * Build the raw-name and normalized-name lookups once for a set of available
 * fields, so `resolveFieldMatch` can be called per source field without
 * rebuilding them each time.
 */
export const buildFieldLookups = (availableFields: string[]): FieldLookups => {
  const rawToAvailable = new Map<string, string[]>();
  const normToAvailable = new Map<string, string[]>();

  for (const af of availableFields) {
    const raw = stripPrefix(af);
    const rawExisting = rawToAvailable.get(raw) || [];
    rawExisting.push(af);
    rawToAvailable.set(raw, rawExisting);

    const norm = normalizeFieldName(af);
    const normExisting = normToAvailable.get(norm) || [];
    normExisting.push(af);
    normToAvailable.set(norm, normExisting);
  }

  return { rawToAvailable, normToAvailable };
};

/**
 * Resolve a single imported source field to a target field in the current
 * collection, trying three tiers in order:
 *
 * 1. Exact match against `availableFields` → that field, autoMatched true.
 * 2. Raw-name match (ignoring the `import_X_` prefix) via `rawToAvailable`:
 *    a single candidate auto-matches; multiple candidates is pre-existing,
 *    ambiguous behaviour — pick the first but flag it for review
 *    (autoMatched false), since the person migrating may still want to check.
 * 3. Normalized match (ignoring punctuation) via `normToAvailable`: a single
 *    candidate is pre-filled but never flagged auto-matched, so it sorts to the
 *    top for review. Normalization strips `_` outright, so `sale_price` and
 *    `saleprice` collapse together — and this tier runs for the native-CSV and
 *    JSON imports too, where presenting that as certain would silently change
 *    a flow the user previously resolved by hand. Zero or multiple candidates
 *    leaves the field unmatched (`''`, autoMatched false): two real fields
 *    differing only by punctuation is exactly the ambiguous case the importer
 *    must not resolve at all.
 */
export const resolveFieldMatch = (
  sourceField: string,
  availableFields: string[],
  lookups: FieldLookups
): FieldMatch => {
  if (availableFields.includes(sourceField)) {
    return { targetField: sourceField, autoMatched: true };
  }

  const rawName = stripPrefix(sourceField);
  const rawCandidates = lookups.rawToAvailable.get(rawName);
  if (rawCandidates && rawCandidates.length === 1) {
    return { targetField: rawCandidates[0]!, autoMatched: true };
  }
  if (rawCandidates && rawCandidates.length > 1) {
    // Ambiguous — pick first but mark as not auto-matched so user reviews
    return { targetField: rawCandidates[0]!, autoMatched: false };
  }

  const normCandidates = lookups.normToAvailable.get(normalizeFieldName(sourceField));
  if (normCandidates && normCandidates.length === 1) {
    // Pre-filled so nobody hand-picks fifty fields, but not claimed as certain.
    return { targetField: normCandidates[0]!, autoMatched: false };
  }

  // No match found, or an ambiguous normalized match — the person migrating
  // picks, rather than the importer guessing.
  return { targetField: '', autoMatched: false };
};
