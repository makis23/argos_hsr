// apps/client/src/modules/sem/weekly-recap/sections/ProductPerformanceSection.tsx
import React from 'react';
import {
  ProductBreakdown, ProductPerformanceBlock,
  RecapSectionRequest, SecondaryProductBreakdown,
} from '@argos/types';
import BreakdownSelector from '../components/BreakdownSelector';
import MethodologyNotes from '../components/MethodologyNotes';
import ProductPerformanceTable from '../components/ProductPerformanceTable';
import { OptionsEditorProps, SectionRenderProps } from './types';

const ProductPerformanceSection: React.FC<SectionRenderProps> = ({ section, notes }) => {
  const data = section.data as ProductPerformanceBlock | null;
  if (!data) return null;
  return (
    <>
      {/* This section renders its own period line rather than a registry subtitle: only the
          section result carries periodStart/periodEnd, which the registry entry cannot see
          when building the card subtitle — so 'product-performance' has no subtitle there
          and prints the line itself here instead. */}
      <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 mb-md-2 font-inter">
        {`Trailing 4 weeks, ${data.periodStart} to ${data.periodEnd}.`}
      </p>
      <div className="space-y-md-2">
        {[data.primary, data.secondary].map((table) => table && (
          <ProductPerformanceTable
            key={table.dimension}
            title={table.dimension}
            rows={table.rows}
            total={table.total}
            // Badged only when Microsoft data is missing. A client that runs no Microsoft
            // advertising sees no badge — its tables are complete.
            googleOnly={table.microsoft === 'unavailable' || table.microsoft === 'no-values'}
          />
        ))}
      </div>
      <MethodologyNotes notes={notes} section="product-performance" />
    </>
  );
};

/** Shown beneath the section's checkbox, only while the section is selected. */
export const ProductPerformanceOptionsEditor: React.FC<OptionsEditorProps> = ({
  request, onChange,
}) => {
  if (request.id !== 'product-performance') return null;
  const { primaryBreakdown, secondaryBreakdown } = request.options;
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-md-2 mt-2">
      <BreakdownSelector
        label="Product breakdown"
        value={primaryBreakdown}
        onChange={(v) => onChange({
          id: 'product-performance',
          options: { primaryBreakdown: v as ProductBreakdown, secondaryBreakdown },
        })}
      />
      <BreakdownSelector
        label="Secondary breakdown"
        value={secondaryBreakdown}
        allowNone
        onChange={(v) => onChange({
          id: 'product-performance',
          options: { primaryBreakdown, secondaryBreakdown: v as SecondaryProductBreakdown },
        })}
      />
    </div>
  );
};

export default ProductPerformanceSection;
