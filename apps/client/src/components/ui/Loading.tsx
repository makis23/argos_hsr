// apps/client/src/components/ui/Loading.tsx
import React from 'react';
import { Spinner } from './spinner';

/**
 * Full-screen loading state while the app or a module boots (fills the viewport).
 * Inside a page use Spinner or Skeleton.
 */
export const Loading: React.FC<{ label?: string }> = ({ label = 'Loading' }) => (
  <div className="flex min-h-screen flex-col items-center justify-center gap-lg-2 bg-ui-background">
    <img src="/images/Logo.svg" alt="" aria-hidden="true" className="h-8 w-auto" />
    <Spinner label={label} />
  </div>
);

export default Loading;
