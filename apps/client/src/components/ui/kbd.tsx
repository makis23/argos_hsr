// apps/client/src/components/ui/kbd.tsx
import React from 'react';
import { cn } from '@/lib/utils';

/** The shortcut as it is shown: the command glyph on Mac, spelled out elsewhere. */
export const MOD_KEY_LABEL =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
    ? '⌘K'
    : 'Ctrl K';

/**
 * A key-cap badge — the shortcut hint beside a control ("⌘K", "Esc").
 *
 * Not a Badge: Badge carries status meaning (error/warning/success) and its own
 * icon slot, while this is a typographic key cap. It renders a <kbd>, so screen
 * readers announce it as keyboard input rather than as a label.
 */
export const Kbd: React.FC<{ children: React.ReactNode; className?: string }> = ({
  children,
  className,
}) => (
  <kbd
    className={cn(
      'inline-flex shrink-0 items-center justify-center rounded px-[5px] py-[1px]',
      'border border-divider bg-container-grey',
      'font-sans text-body-xs leading-[1.4] text-text-caption',
      'select-none',
      className,
    )}
  >
    {children}
  </kbd>
);
