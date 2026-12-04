// apps/client/src/modules/sem/weekly-recap/sections/ControlChartSection.tsx
import React from 'react';
import { ControlChartResult } from '@argos/types';
import ControlChartPanel from '../components/ControlChartPanel';
import MethodologyNotes from '../components/MethodologyNotes';
import { SectionRenderProps } from './types';

const ControlChartSection: React.FC<SectionRenderProps> = ({
  section, meta, notes, websiteId, clientId, onReload,
}) => (
  <>
    <ControlChartPanel
      result={section.data as ControlChartResult | null}
      websiteId={websiteId}
      clientId={clientId}
      // The week the displayed chart actually represents, not the live derived weekStart —
      // the backfill control must never write history through a week the chart on screen
      // does not depict.
      weekStart={meta.weekStart}
      onBackfilled={onReload}
    />
    <MethodologyNotes notes={notes} section="control-chart" />
  </>
);

export default ControlChartSection;
