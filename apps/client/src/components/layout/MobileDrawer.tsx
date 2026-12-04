// apps/client/src/components/layout/MobileDrawer.tsx
import React, { useCallback, useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { ChevronDown, ChevronRight, LogOut, Moon, X } from 'lucide-react';
import { usePermissions } from '@/hooks/usePermissions';
import { useAuth } from '@/hooks/useAuth';
import { useModuleRegistry } from '@/contexts/ModuleRegistryContext';
import { useTheme } from '@/contexts/ThemeContext';
import moduleRegistry from '@/config/moduleLoader';
import { ModulesConfig } from '@argos/types';
import env from '@/config/env';

interface MobileDrawerProps {
  isOpen: boolean;
  onClose: () => void;
}

/**
 * The mobile-only navigation drawer.
 *
 * Covers the viewport outright rather than sitting over a dimmed backdrop, so
 * there is nothing behind it to see and nothing behind it to mis-tap.
 *
 * Always mounted, and shown or hidden by translating itself off-screen. A
 * conditional mount cannot animate: the element would first appear already at
 * `translate-x-0`, with no closed state to travel from, and would vanish
 * outright on close instead of sliding back. `pointer-events-none` while closed
 * keeps the off-screen element from intercepting anything.
 */
export const MobileDrawer: React.FC<MobileDrawerProps> = ({ isOpen, onClose }) => {
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const {
    hasAccess: originalHasAccess,
    hasAdmin: originalHasAdmin,
    loading: permissionsLoading,
  } = usePermissions();
  const { modules, isLoading: modulesLoading } = useModuleRegistry();
  const { pathname } = useLocation();

  const [visibleModules, setVisibleModules] = useState<ModulesConfig[]>([]);
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set());

  const logoSrc = theme === 'dark' ? '/images/Logo + Text (DM).svg' : '/images/Logo+Text.svg';

  const hasAccess = useCallback(
    (moduleId: number) => originalHasAccess(moduleId),
    [originalHasAccess],
  );

  const hasAdmin = useCallback(
    (moduleId: number) => originalHasAdmin(moduleId),
    [originalHasAdmin],
  );

  const handleLogout = async () => {
    try {
      const response = await fetch(`${env.API_URL}/auth/logout`, {
        method: 'GET',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
      if (response.ok) {
        window.location.href = '/login';
      } else {
        throw new Error('Logout failed');
      }
    } catch (error) {
      console.error('Logout error:', error);
    }
  };

  /**
   * The modules this member may actually reach.
   *
   * Same filter the desktop sidebar applies: a module the member has no access
   * to is dropped entirely, a disabled feature is dropped from the module, and
   * a module left with no features drops out too. Offering a link here that the
   * sidebar would have hidden is how a member finds a 403 by tapping.
   */
  useEffect(() => {
    if (modulesLoading || permissionsLoading || !modules.length) return;

    const getModuleIdBySlug = (slug: string): number | undefined =>
      modules.find((m) => m.slug === slug)?.id;

    const filtered = moduleRegistry
      .getModules()
      .filter((moduleConfig) => {
        const moduleId = getModuleIdBySlug(moduleConfig.slug);
        return moduleId !== undefined && hasAccess(moduleId);
      })
      .map((moduleConfig) => ({
        ...moduleConfig,
        features: moduleConfig.features.filter((feature) => {
          if (feature.disabled) return false;
          // Detail screens are reached from a row, never from navigation: their
          // paths carry a parameter, so a nav row would link to a literal
          // ":fingerprint". Sidebar.tsx filters the same flag.
          if (feature.hiddenInSidebar) return false;

          // `hasAdmin`, not `hasAccess` — the same fix as `Sidebar.tsx`, and
          // for the same reason. The two filters must stay in step: a feature
          // hidden from one navigation and shown in the other is worse than
          // either behaviour on its own.
          if (feature.requiresAdmin) {
            const moduleId = getModuleIdBySlug(moduleConfig.slug);
            return moduleId !== undefined && hasAdmin(moduleId);
          }

          return true;
        }),
      }))
      .filter((moduleConfig) => moduleConfig.features.length > 0);

    setVisibleModules((prev) =>
      JSON.stringify(prev) === JSON.stringify(filtered) ? prev : filtered,
    );
  }, [modules, modulesLoading, permissionsLoading, hasAccess, hasAdmin]);

  /**
   * Open the section holding the current page each time the drawer appears.
   *
   * With eight modules and dozens of features, a drawer that opens fully
   * collapsed makes a member hunt for where they already are. Keyed on `isOpen`
   * so reopening re-anchors rather than restoring whatever was last poked at.
   */
  useEffect(() => {
    if (!isOpen) return;
    const active = moduleRegistry
      .getModules()
      .find((module) =>
        module.features.some((feature) => `${module.basePath}${feature.path}` === pathname),
      );
    setExpandedSections(active === undefined ? new Set() : new Set([active.title]));
  }, [isOpen, pathname]);

  const toggleSection = (title: string) => {
    setExpandedSections((prev) => {
      const next = new Set(prev);
      if (next.has(title)) next.delete(title);
      else next.add(title);
      return next;
    });
  };

  return (
    <div
      aria-hidden={!isOpen}
      className={`
        md:hidden fixed inset-0 z-50 flex flex-col
        bg-[#F7F7F7] dark:bg-ui-sidebar-dark
        transition-transform duration-300
        ${isOpen ? 'translate-x-0' : '-translate-x-full pointer-events-none'}
      `}
    >
      {/* Header: logo and close, mirroring the top bar it replaced on screen. */}
      <div className="flex h-14 shrink-0 items-center justify-between px-4 border-b border-[#E2E5ED] dark:border-border-dark">
        <img src={logoSrc} alt="StatBid" className="h-[21px] w-auto" />
        <button
          type="button"
          onClick={onClose}
          aria-label="Close navigation menu"
          className="
            -mr-2 flex h-11 w-11 items-center justify-center rounded-md
            text-[#737C8C] transition-colors
            hover:text-brand-primary dark:hover:text-white
            focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary
          "
        >
          <X className="h-6 w-6" strokeWidth={1.5} />
        </button>
      </div>

      {/* Navigation. The only scrolling region — the header and profile stay put. */}
      <nav className="flex-1 overflow-y-auto px-3 py-3">
        {visibleModules.map((module) => {
          const isExpanded = expandedSections.has(module.title);

          return (
            <div key={module.title} className="mb-1">
              <button
                type="button"
                onClick={() => toggleSection(module.title)}
                aria-expanded={isExpanded}
                className="
                  flex w-full items-center justify-between gap-3 rounded-lg p-3
                  transition-colors hover:bg-white dark:hover:bg-gray-800
                  focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary
                "
              >
                <span className="flex items-center gap-3 overflow-hidden">
                  <module.icon
                    className={`h-5 w-5 shrink-0 transition-colors ${
                      isExpanded ? 'text-brand-primary' : 'text-[#737C8C]'
                    }`}
                    strokeWidth={1.5}
                  />
                  <span className="truncate font-inter text-sm font-medium text-[#58657D] dark:text-[#A1A9B8]">
                    {module.title}
                  </span>
                </span>
                <span className="shrink-0 text-[#737C8C]">
                  {isExpanded ? (
                    <ChevronDown className="h-4 w-4" />
                  ) : (
                    <ChevronRight className="h-4 w-4" />
                  )}
                </span>
              </button>

              {isExpanded && (
                <div className="mt-1">
                  {module.features.map((feature) => (
                    <NavLink
                      key={feature.name}
                      to={`${module.basePath}${feature.path}`}
                      onClick={onClose}
                      className={({ isActive }) =>
                        `relative ml-[34px] mb-1 flex items-center rounded-md px-3 py-3 font-inter text-[13px] transition-colors ${
                          isActive
                            ? 'text-[#010307] dark:text-white bg-[#FFFFFF] dark:bg-[#33435C] font-medium shadow-sm border-l-[3px] border-brand-primary pl-[9px]'
                            : 'text-[#737C8C] hover:text-[#010307] dark:hover:text-white'
                        }`
                      }
                    >
                      {feature.name}
                    </NavLink>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* Profile, pinned to the bottom as it is on the desktop sidebar. */}
      <div className="shrink-0 border-t border-[#E2E5ED] dark:border-border-dark px-4 py-3">
        <div className="flex items-center gap-3">
          <img
            src={
              user?.profilePicture ||
              `https://ui-avatars.com/api/?name=${user?.name || 'User'}&background=random`
            }
            alt="Profile"
            className="h-9 w-9 shrink-0 rounded-full border border-gray-200 dark:border-gray-700"
          />

          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-gray-900 dark:text-white">
              {user?.name}
            </p>
            <p className="truncate text-xs text-gray-500 dark:text-gray-400">{user?.email}</p>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            aria-label="Sign out"
            title="Sign Out"
            className="
              -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-md
              text-gray-400 transition-colors hover:text-red-500
              focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary
            "
          >
            <LogOut className="h-5 w-5" />
          </button>
        </div>

        {/* The desktop sidebar carries this in its own footer, and below md that
            sidebar is hidden outright — so without it here there is no way to
            change theme on a phone at all. Same `toggleTheme` and the same
            label wording, so the two surfaces agree. */}
        <button
          type="button"
          onClick={toggleTheme}
          className="
            mt-1 flex w-full items-center gap-3 rounded-lg px-2 py-3
            transition-colors hover:bg-gray-100 dark:hover:bg-gray-800
            focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary
          "
        >
          <Moon className="h-5 w-5 shrink-0 text-[#737C8C]" strokeWidth={1.5} />
          <span className="font-inter text-sm font-medium text-[#58657D] dark:text-[#A1A9B8]">
            {theme === 'dark' ? 'Disable Dark Mode' : 'Enable Dark Mode'}
          </span>
        </button>
      </div>
    </div>
  );
};

export default MobileDrawer;
