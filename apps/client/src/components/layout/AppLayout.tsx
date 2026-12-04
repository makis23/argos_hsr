// apps/client/src/components/layout/AppLayout.tsx
import React from 'react';
import { Outlet } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { MobileTopBar } from './MobileTopBar';
import { MobileDrawer } from './MobileDrawer';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

export const AppLayout = () => {
  const [sidebarOpen, setSidebarOpen] = React.useState(true);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = React.useState(false);

  // Titles every route below this layout off the module registry, so a new
  // feature gets a tab title from its sidebar name with no extra wiring.
  useDocumentTitle();

  return (
    <div className="h-screen flex flex-col bg-ui-background dark:bg-ui-background-dark transition-colors duration-200">
      {/* Header removed as requested */}

      {/* Below md only. Collapses to nothing at md and above, where the desktop
          sidebar is the anchor instead. */}
      <MobileTopBar onOpenDrawer={() => setIsMobileDrawerOpen(true)} />

      <div className="flex-1 flex overflow-hidden">
        {/* Hidden below md by a wrapper rather than a class on the sidebar
            itself: Sidebar is shared, and its own markup and desktop behaviour
            are deliberately left untouched. */}
        <div className="hidden md:flex">
          <Sidebar
            isOpen={sidebarOpen}
            toggleSidebar={() => setSidebarOpen(!sidebarOpen)}
          />
        </div>

        <div className="flex-1 flex flex-col overflow-hidden bg-ui-background dark:bg-ui-background-dark relative">
          <main className="flex-1 overflow-auto">
            <div className="container mx-auto px-md py-lg-2">
              <Outlet />
            </div>
          </main>
        </div>
      </div>

      {/* Always mounted so it can slide both ways; hidden off-screen and
          inert while closed, and md:hidden so desktop never sees it. */}
      <MobileDrawer
        isOpen={isMobileDrawerOpen}
        onClose={() => setIsMobileDrawerOpen(false)}
      />
    </div>
  );
};