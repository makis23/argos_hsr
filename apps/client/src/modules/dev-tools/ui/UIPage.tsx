// apps/client/src/modules/dev-tools/ui/UIPage.tsx
import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { cn } from '@/lib/utils';
import CoverHeader from './CoverHeader';
import ShowcaseGrid from './ShowcaseGrid';
import { PreviewModeProvider, usePreviewMode } from './PreviewSurface';
import { SHOWCASE_ENTRIES } from './registry';

/**
 * The component showcase. The grid and each component's page are switched with the
 * `component` query-string param (?component=buttons): a bookmarkable URL per component
 * without registering a route for each one.
 */
const ShowcaseBody: React.FC = () => {
  const [searchParams] = useSearchParams();
  const { mode } = usePreviewMode();
  const active = SHOWCASE_ENTRIES.find((entry) => entry.id === searchParams.get('component'));

  if (!active) return <ShowcaseGrid />;
  // A component page is reading material, held to half the screen; showing both themes
  // side by side needs the full width.
  return (
    <div className={cn('w-full', mode === 'both' ? 'max-w-[1280px]' : 'lg:w-1/2')}>
      <active.Page />
    </div>
  );
};

const UIPage: React.FC = () => (
  <PreviewModeProvider>
    <div className="min-h-screen bg-ui-background p-8">
      <CoverHeader />
      <ShowcaseBody />
    </div>
  </PreviewModeProvider>
);

export default UIPage;
