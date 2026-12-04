// apps/client/src/modules/dev-tools/feed-data-tool/utils/importColors.ts

/**
 * Shared color palette for distinguishing import sources across the feed-data-tool UI.
 * Used by DataViewPreview, AddTransformerModal field selects, FieldExecutionOrderModal,
 * ImportFieldMappingModal, and TokenInput field chips.
 *
 * Index assignment is stable per import: typically the import's position in the
 * collection's imports[] array. Pass that index to getImportColor(index).
 */

  
  import type { ImportColor } from '@argos/types';

export const IMPORT_COLORS: ImportColor[] = [
    {
      bg: 'bg-container-info-muted dark:bg-container-info-muted-dark',
      text: 'text-brand-primary dark:text-brand-primary-dark',
      border: 'border-brand-primary/30',
      dot: 'bg-brand-primary dark:bg-brand-primary-dark',
    },
    {
      bg: 'bg-container-success-muted dark:bg-container-success-muted-dark',
      text: 'text-brand-success dark:text-brand-success-dark',
      border: 'border-brand-success/30',
      dot: 'bg-brand-success dark:bg-brand-success-dark',
    },
    {
      bg: 'bg-container-warning-muted dark:bg-container-warning-muted-dark',
      text: 'text-brand-warning dark:text-brand-warning-dark',
      border: 'border-brand-warning/30',
      dot: 'bg-brand-warning dark:bg-brand-warning-dark',
    },
    {
      bg: 'bg-container-error-muted dark:bg-container-error-muted-dark',
      text: 'text-brand-error dark:text-brand-error-dark',
      border: 'border-brand-error/30',
      dot: 'bg-brand-error dark:bg-brand-error-dark',
    },
  ];
  
  export const getImportColor = (index: number): ImportColor =>
    IMPORT_COLORS[index % IMPORT_COLORS.length]!;