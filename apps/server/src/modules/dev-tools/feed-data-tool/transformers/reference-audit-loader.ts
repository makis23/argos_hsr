// apps/server/src/modules/dev-tools/feed-data-tool/transformers/reference-audit-loader.ts

/**
 * Gathers what the (pure) reference audit needs from the database.
 *
 * Lives beside the audit rather than on the service facade so the export
 * pipeline can log its run warning without importing the facade — the facade
 * already pulls in the export executor, which pulls in the pipeline.
 */

import type { TransformerReferenceIssue } from '@argos/types';
import { feedImportsService } from '../imports.service';
import { feedTransformersService } from '../transformers.service';
import { auditTransformerReferences } from './reference-audit';

export async function loadTransformerReferenceIssues(
  dataCollectionId: number
): Promise<TransformerReferenceIssue[]> {
  const [transformers, fieldOrder, imports] = await Promise.all([
    feedTransformersService.getTransformers(dataCollectionId),
    feedTransformersService.getFieldExecutionOrder(dataCollectionId),
    feedImportsService.getImports(dataCollectionId),
  ]);

  // Import columns split by whether real source data sits behind them.
  // A custom column is declared on the import but carries nothing — it is
  // initialized to '' at materialize time and filled only by rules, so it is
  // subject to the ordering check while a data-backed column is not.
  // Transformer targets are added by the audit itself.
  const sourceFields = new Set<string>();
  const customFields = new Set<string>();
  for (const imp of imports) {
    const columns = await feedImportsService.getImportColumnsDetailed(imp.id);
    for (const column of columns) {
      (column.isCustom ? customFields : sourceFields).add(column.internalField);
    }
  }

  // A field contributed as real data by any import counts as data-backed, even
  // if another import declares the same name as a custom column.
  for (const field of sourceFields) customFields.delete(field);

  return auditTransformerReferences({
    transformers,
    sourceFields: Array.from(sourceFields),
    customFields: Array.from(customFields),
    fieldOrder,
  });
}
