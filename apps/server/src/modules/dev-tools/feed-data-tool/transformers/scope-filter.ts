// apps/server/src/modules/dev-tools/feed-data-tool/transformers/scope-filter.ts

// §3.8 runtime behavior: a transformer applies to an export when its
// export_scope is the JSON string "all" or a JSON array containing the
// export's ID. Malformed / NULL scopes are treated as "all" (the column
// default) so a bad value never silently disables a transformer.


import type { ScopedTransformerLike } from '@argos/types';

export function transformerAppliesToExport(
  transformer: ScopedTransformerLike,
  exportId: number
): boolean {
  const raw = transformer.export_scope;
  if (raw === undefined || raw === null) return true;

  let scope: unknown = raw;
  if (typeof raw === 'string') {
    try {
      scope = JSON.parse(raw);
    } catch {
      // Raw non-JSON string (e.g. the literal all) — treat as "all".
      return true;
    }
  }

  if (scope === 'all') return true;
  if (Array.isArray(scope)) {
    return scope.map(Number).includes(exportId);
  }
  return true;
}

export function filterTransformersByExportScope<T extends ScopedTransformerLike>(
  transformers: T[],
  exportId: number
): T[] {
  return transformers.filter(t => transformerAppliesToExport(t, exportId));
}