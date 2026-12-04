// apps/client/src/modules/sem/weekly-recap/sections/types.ts
import { RecapSectionRequest, RecapSectionResult, WeeklyRecapPayload } from '@argos/types';

export interface SectionRenderProps<R extends RecapSectionResult = RecapSectionResult> {
  section: R;
  meta: WeeklyRecapPayload['meta'];
  notes: WeeklyRecapPayload['notes'];
  /** The current base-filter selection, needed by sections with their own controls. */
  websiteId: string;
  clientId: string;
  /** Rebuild the whole recap. Used by the control chart's backfill control. */
  onReload: () => void;
}

export interface OptionsEditorProps {
  request: RecapSectionRequest;
  onChange: (next: RecapSectionRequest) => void;
}
