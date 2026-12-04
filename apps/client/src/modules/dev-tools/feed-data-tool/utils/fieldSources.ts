// apps/client/src/modules/dev-tools/feed-data-tool/utils/fieldSources.ts

// ═════════════════════════════════════════════════════════════════════════════
// The map is now keyed by the clean unified
// field name — the canonical wire format everywhere post-materialize
// (transformer configs, materialized payloads, attribute mapping). A field can
// be fed by several imports after the merge, so each entry carries every
// contributing source; the top-level importId/importName/colorIndex mirror the
// first source for single-badge consumers.
// ═════════════════════════════════════════════════════════════════════════════


export type { FieldOrigin, FieldSource, FieldSourceMap } from '@argos/types';
import type { FieldOrigin, FieldSource, FieldSourceMap } from '@argos/types';

interface ImportLike {
  id: number;
  name: string;
}

/**
 * Field names are clean unified names. The legacy import_X_ strip is kept only
 * so transformer JSON exported before the migration still displays sanely in
 * the import-mapping modal.
 */
export const formatFieldNameRaw = (field: string | undefined | null): string => {
  if (!field) return 'unknown';
  const match = field.match(/^import_\d+_(.+)$/);
  if (match && match[1]) return match[1];
  return field;
};

/** Legacy helper: extract the import id from an old prefixed field name. */
export const extractImportId = (field: string | undefined | null): number | null => {
  if (!field) return null;
  const match = field.match(/^import_(\d+)_/);
  if (match && match[1]) return Number(match[1]);
  return null;
};

/**
 * Build a lookup keyed by the clean unified field name from the data view
 * config's column selections. `imports` ordering determines colorIndex
 * assignments and must be stable.
 */
export const buildFieldSourceMap = (
  imports: ImportLike[],
  selections: { importId: number; columns: string[] }[]
): FieldSourceMap => {
  const importMeta = new Map<number, { name: string; colorIndex: number }>();
  imports.forEach((imp, idx) => {
    importMeta.set(imp.id, { name: imp.name, colorIndex: idx });
  });

  const map: FieldSourceMap = {};

  for (const selection of selections) {
    const meta = importMeta.get(selection.importId);
    const origin: FieldOrigin = meta
      ? { importId: selection.importId, importName: meta.name, colorIndex: meta.colorIndex }
      : { importId: selection.importId, importName: `Import ${selection.importId}`, colorIndex: 0 };

    for (const field of selection.columns) {
      const existing = map[field];
      if (existing) {
        if (!existing.sources.some(s => s.importId === origin.importId)) {
          existing.sources.push(origin);
        }
        continue;
      }
      map[field] = {
        importId: origin.importId,
        importName: origin.importName,
        colorIndex: origin.colorIndex,
        rawName: field,
        sources: [origin],
      };
    }
  }

  return map;
};