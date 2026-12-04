// apps/client/src/modules/dev-tools/ui/CoverHeader.tsx
import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui';
import ExampleTabs from './ExampleTabs';
import { usePreviewMode } from './PreviewSurface';
import { SHOWCASE_ENTRIES } from './registry';

const MODES = [
  { value: 'both', label: 'Both' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const;

/** Always-visible header: logo and title, the preview theme switch, and the way back to the grid. */
const CoverHeader: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { mode, setMode } = usePreviewMode();
  const onDetailPage = SHOWCASE_ENTRIES.some((entry) => entry.id === searchParams.get('component'));

  return (
    <div className="mb-md-2 flex flex-col items-start gap-md-2">
      <div className="flex w-full flex-wrap items-center justify-between gap-md-2">
        <div className="flex items-center gap-md-2">
          <img src="/images/Logo.svg" alt="StatBid logo" className="h-8 w-auto" />
          <div className="flex flex-col items-start">
            <span className="text-heading-md font-medium text-text-primary">StatBid Design System</span>
            <span className="text-body-sm text-text-subtitle">UI components for designing with the StatBid webapp</span>
          </div>
        </div>
        <div className="flex items-center gap-sm">
          <span className="text-body-xs text-text-caption">Previews</span>
          <ExampleTabs aria-label="Preview theme" options={[...MODES]} value={mode} onChange={setMode} />
        </div>
      </div>
      {onDetailPage && (
        <Button
          variant="link"
          leftIcon={<ArrowLeft className="h-4 w-4" />}
          onClick={() => setSearchParams({})}
          className="min-h-0 gap-1 py-0"
        >
          All components
        </Button>
      )}
    </div>
  );
};

export default CoverHeader;
