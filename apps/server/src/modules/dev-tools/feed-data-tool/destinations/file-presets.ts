// apps/server/src/modules/dev-tools/feed-data-tool/destinations/file-presets.ts

import type { FileColumnMappingEntry, FileMappingPreset } from '@argos/types';
import { GMC_PRODUCT_FIELDS } from '../exports.service';
import { suggestAttributeMapping } from '../attribute-mapping-suggest';

/** Starting columns for a file export. Add a preset here and in FILE_MAPPING_PRESETS. */
export function seedFileColumns(
  preset: FileMappingPreset,
  availableFields: string[]
): FileColumnMappingEntry[] {
  switch (preset) {
    case 'gmc_default': {
      const matched = new Map(
        suggestAttributeMapping(availableFields).map(m => [m.gmcField, m.internalField])
      );
      return GMC_PRODUCT_FIELDS
        .filter(f => f.required || matched.has(f.field))
        .map(f => {
          const internalField = matched.get(f.field);
          return internalField ? { header: f.field, internalField } : { header: f.field, staticValue: '' };
        });
    }
    case 'free_form':
    default:
      return [];
  }
}
