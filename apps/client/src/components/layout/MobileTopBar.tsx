// apps/client/src/components/layout/MobileTopBar.tsx
import React, { useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { Menu } from 'lucide-react';
import moduleRegistry from '@/config/moduleLoader';

interface MobileTopBarProps {
  onOpenDrawer: () => void;
}

/**
 * Routes that render inside AppLayout but are not registered in the module
 * registry, so they carry no `feature.name` to look up. Both are real
 * destinations a member can land on (`routes/index.tsx`), and neither would
 * otherwise have a title.
 */
const UNREGISTERED_ROUTE_NAMES: Record<string, string> = {
  '/': 'Dashboard',
  '/monday-tasks': 'Monday Tasks',
};

/**
 * A pathname with any trailing slash removed.
 *
 * `/sem/summary/` and `/sem/summary` are the same page, but only the latter is
 * what `basePath + path` produces, so an un-normalised compare would silently
 * miss. The root path is left alone — it IS its slash.
 */
function normalisePath(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

/**
 * The display name for the page currently on screen, or null if there isn't one.
 *
 * Read from the RAW registry rather than the sidebar's permission-filtered
 * `visibleModules`: a member can reach a route whose label the filter strips,
 * and showing a blank title on a page they are legitimately looking at is worse
 * than showing its name. The filter guards navigation, not labelling.
 */
function usePageName(): string | null {
  const { pathname } = useLocation();

  return useMemo(() => {
    const current = normalisePath(pathname);

    const unregistered = UNREGISTERED_ROUTE_NAMES[current];
    if (unregistered !== undefined) return unregistered;

    for (const module of moduleRegistry.getModules()) {
      for (const feature of module.features) {
        if (`${module.basePath}${feature.path}` === current) return feature.name;
      }
    }

    // Deliberately null rather than a guess: an invented title on an unknown
    // route would be a label presented as fact.
    return null;
  }, [pathname]);
}

/**
 * The mobile-only top bar.
 *
 * Below `md` this replaces the desktop sidebar's role as the visible anchor —
 * it names the current page and holds the only way into the navigation. At `md`
 * and above it collapses to nothing (`md:hidden`) and the desktop sidebar takes
 * over unchanged.
 */
export const MobileTopBar: React.FC<MobileTopBarProps> = ({ onOpenDrawer }) => {
  const pageName = usePageName();

  return (
    <header
      className="
        md:hidden
        flex w-full shrink-0 items-center gap-3 px-4 h-14
        bg-[#F7F7F7] dark:bg-ui-sidebar-dark
        border-b border-[#E2E5ED] dark:border-border-dark
      "
    >
      {/* Icon only, no wordmark — the same asset the desktop sidebar shows in
          its collapsed rail. It carries no light/dark variant, so unlike the
          logo-and-text pair it needs no theme branch. */}
      <img src="/images/Logo.svg" alt="StatBid" className="h-[23px] w-auto shrink-0" />

      {/* Divider and title travel together: a separator with nothing after it
          reads as a rendering fault rather than an intentionally empty title. */}
      {pageName !== null && (
        <>
          <span aria-hidden="true" className="h-5 w-px shrink-0 bg-[#E2E5ED] dark:bg-border-dark" />
          <h1 className="truncate font-inter text-sm font-medium text-[#58657D] dark:text-[#A1A9B8]">
            {pageName}
          </h1>
        </>
      )}

      <button
        type="button"
        onClick={onOpenDrawer}
        aria-label="Open navigation menu"
        className="
          ml-auto -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-md
          text-[#737C8C] transition-colors
          hover:text-brand-primary dark:hover:text-white
          focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary
        "
      >
        <Menu className="h-6 w-6" strokeWidth={1.5} />
      </button>
    </header>
  );
};

export default MobileTopBar;
