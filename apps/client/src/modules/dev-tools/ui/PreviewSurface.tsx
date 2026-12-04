// apps/client/src/modules/dev-tools/ui/PreviewSurface.tsx
import React, { createContext, useContext, useState } from 'react';
import { cn } from '@/lib/utils';

type PreviewMode = 'both' | 'light' | 'dark';

const PreviewModeContext = createContext<{ mode: PreviewMode; setMode: (mode: PreviewMode) => void }>({
  mode: 'both',
  setMode: () => {},
});

/** Holds the showcase-wide choice of which theme(s) every preview renders in. */
export const PreviewModeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [mode, setMode] = useState<PreviewMode>('both');
  return <PreviewModeContext.Provider value={{ mode, setMode }}>{children}</PreviewModeContext.Provider>;
};

export const usePreviewMode = () => useContext(PreviewModeContext);

interface PreviewSurfaceProps {
  children: React.ReactNode;
  /** Let the example fill the surface (tables, charts) instead of centering it. */
  fill?: boolean;
}

/**
 * The stage a live example renders on. Each panel carries the `light` or `dark` class,
 * which re-scopes the token variables, so the same example shows both themes whatever
 * the app theme is. Pop-ups (menus, tooltips, dialogs) open in a portal and follow the
 * app theme instead.
 */
const PreviewSurface: React.FC<PreviewSurfaceProps> = ({ children, fill = false }) => {
  const { mode } = usePreviewMode();
  const themes = mode === 'both' ? (['light', 'dark'] as const) : [mode];

  return (
    <div className={cn('grid gap-md-2', mode === 'both' && !fill && 'xl:grid-cols-2')}>
      {themes.map((theme) => (
        <div
          key={theme}
          className={cn(
            theme,
            'relative rounded-lg border border-border bg-ui-background p-xl text-text-primary',
            !fill && 'flex min-h-[140px] flex-wrap items-center justify-center gap-md-2',
          )}
        >
          {mode === 'both' && (
            <span className="absolute right-sm top-xs text-[11px] font-medium uppercase tracking-[0.04em] text-text-caption">{theme}</span>
          )}
          {children}
        </div>
      ))}
    </div>
  );
};

export default PreviewSurface;
