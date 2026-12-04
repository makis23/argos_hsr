// apps/client/src/components/layout/Sidebar.tsx
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import ReactDOM from 'react-dom';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { usePermissions } from '@/hooks/usePermissions';
import { useAuth } from '@/hooks/useAuth';
import {
  ChevronDown,
  Moon,
  HelpCircle,
  PanelLeft,
  LogOut,
  ArrowDownAZ,
  Wrench,
} from 'lucide-react';
import { useModuleRegistry } from '@/contexts/ModuleRegistryContext';
import { useTheme } from '@/contexts/ThemeContext';
import moduleRegistry from '@/config/moduleLoader';
import { ModulesConfig, SidebarSortMode } from '@argos/types';
import env from '@/config/env';
import { cn } from '@/lib/utils';
import { scrollbarThinClasses } from '@/components/ui/styles';
import {
  CommandPalette,
  CommandPaletteTrigger,
  useCommandPalette,
  type CommandItem,
} from '@/components/ui';
import {
  buildSidebarTree,
  buildSuggestions,
  flattenSearchItems,
} from './sidebarTree';

interface SidebarProps {
  isOpen: boolean;
  toggleSidebar: () => void;
}

const SORT_STORAGE_KEY = 'argos:sidebar-sort';

const SORT_CYCLE: SidebarSortMode[] = ['default', 'sections', 'all'];

const NEXT_SORT_MODE: Record<SidebarSortMode, SidebarSortMode> = {
  default: 'sections',
  sections: 'all',
  all: 'default',
};

const SORT_LABELS: Record<SidebarSortMode, string> = {
  default: 'Default order · click to sort within sections',
  sections: 'Sorted A–Z within sections · click to sort everything',
  all: 'Sorted A–Z everywhere · click for default order',
};

const readStoredSortMode = (): SidebarSortMode => {
  try {
    const stored = window.localStorage.getItem(SORT_STORAGE_KEY);
    return SORT_CYCLE.includes(stored as SidebarSortMode)
      ? (stored as SidebarSortMode)
      : 'default';
  } catch {
    // Private browsing and blocked site data both throw here; the default order
    // is always a safe answer.
    return 'default';
  }
};

/**
 * Pages visited this session, most recent first.
 *
 * Module scope, not storage: the palette's suggestions are meant to reset on
 * every load, so this is deliberately lost on refresh.
 */
const visitedIds: string[] = [];

const recordVisit = (id: string) => {
  const at = visitedIds.indexOf(id);
  if (at !== -1) visitedIds.splice(at, 1);
  visitedIds.unshift(id);
  visitedIds.length = Math.min(visitedIds.length, 12);
};

/** Collapsed popovers open just past the collapsed sidebar's 68px edge. */
const POPOVER_LEFT = '73px';

const PopoverPortal = ({ children }: { children: React.ReactNode }) => {
  return ReactDOM.createPortal(children, document.body);
};

export const Sidebar: React.FC<SidebarProps> = ({ isOpen, toggleSidebar }) => {
  const { user } = useAuth();
  const {
    hasAccess: originalHasAccess,
    hasAdmin: originalHasAdmin,
    loading: permissionsLoading,
  } = usePermissions();
  const { modules, isLoading: modulesLoading } = useModuleRegistry();
  const { theme, toggleTheme } = useTheme();

  // Everything starts collapsed, including after a fresh login; a section
  // holding the current route opens as you land on it (the effect below).
  const [expandedSections, setExpandedSections] = useState<Set<string>>(() => new Set());
  const [activePopover, setActivePopover] = useState<{ id: string; top: number } | null>(null);
  const [visibleModules, setVisibleModules] = useState<ModulesConfig[]>([]);
  const [sortMode, setSortMode] = useState<SidebarSortMode>(readStoredSortMode);
  const navigate = useNavigate();
  const sidebarRef = useRef<HTMLDivElement>(null);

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

  const hasAccess = useCallback(
    (moduleId: number) => originalHasAccess(moduleId),
    [originalHasAccess],
  );

  const hasAdmin = useCallback(
    (moduleId: number) => originalHasAdmin(moduleId),
    [originalHasAdmin],
  );

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      const isPopover = (target as Element).closest('.sidebar-popover');

      if (sidebarRef.current && !sidebarRef.current.contains(target) && !isPopover) {
        setActivePopover(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (modulesLoading || permissionsLoading || !modules.length) return;

    const getModuleIdBySlug = (slug: string): number | undefined => {
      const module = modules.find((m) => m.slug === slug);
      return module?.id;
    };

    const allModules = moduleRegistry.getModules();

    const filtered = allModules
      .filter((moduleConfig) => {
        const moduleId = getModuleIdBySlug(moduleConfig.slug);
        return moduleId !== undefined && hasAccess(moduleId);
      })
      .map((moduleConfig) => ({
        ...moduleConfig,
        features: moduleConfig.features.filter((feature) => {
          if (feature.disabled) return false;
          // Routed, but reached from a row rather than from navigation.
          if (feature.hiddenInSidebar) return false;

          // `hasAdmin`, not `hasAccess`. The module was already filtered on
          // access two lines above, so asking the same question again always
          // answered yes and an admin-only feature was shown to everyone who
          // could see the module at all — which is how a team member reached a
          // page whose only content was a notice telling them they could not
          // use it.
          if (feature.requiresAdmin) {
            const moduleId = getModuleIdBySlug(moduleConfig.slug);
            return moduleId !== undefined && hasAdmin(moduleId);
          }

          return true;
        }),
      }))
      .filter((moduleConfig) => moduleConfig.features.length > 0);

    setVisibleModules((prev) => {
      const prevString = JSON.stringify(prev);
      const newString = JSON.stringify(filtered);
      return prevString === newString ? prev : filtered;
    });
  }, [modules, modulesLoading, permissionsLoading, hasAccess, hasAdmin]);

  const cycleSortMode = () => {
    setSortMode((prev) => {
      const next = NEXT_SORT_MODE[prev];
      try {
        window.localStorage.setItem(SORT_STORAGE_KEY, next);
      } catch {
        // Storage is a convenience here; the toggle still works for this session.
      }
      return next;
    });
  };

  const sections = useMemo(
    () => buildSidebarTree(visibleModules, sortMode),
    [visibleModules, sortMode],
  );

  // Search ------------------------------------------------------------------
  const { open: paletteOpen, setOpen: setPaletteOpen } = useCommandPalette();
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const location = useLocation();

  const searchItems = useMemo(() => flattenSearchItems(sections), [sections]);

  // Suggestions are read when the palette opens, so they reflect the pages
  // visited up to that moment.
  const suggestions = useMemo(
    () => (paletteOpen ? buildSuggestions(searchItems, visitedIds) : []),
    [paletteOpen, searchItems],
  );

  useEffect(() => {
    const match = searchItems.find((item) => item.id === location.pathname);
    if (match) recordVisit(match.id);
  }, [location.pathname, searchItems]);

  // Open whichever section holds the route you just landed on — including the
  // Tools sub-group and Tools itself, so a nested page is actually visible.
  useEffect(() => {
    const holder = sections.flatMap((section) =>
      section.kind === 'module'
        ? [{ keys: [section.module.title], module: section.module }]
        : section.children.map((child) => ({
            keys: [section.title, `${section.title}/${child.title}`],
            module: child,
          })),
    ).find(({ module }) =>
      module.features.some((f) => `${module.basePath}${f.path}` === location.pathname),
    );
    if (!holder) return;
    setExpandedSections((prev) => {
      if (holder.keys.every((key) => prev.has(key))) return prev;
      const next = new Set(prev);
      holder.keys.forEach((key) => next.add(key));
      return next;
    });
  }, [location.pathname, sections]);

  const handleSearchSelect = useCallback(
    (item: CommandItem) => {
      recordVisit(item.id);
      navigate(item.id);
    },
    [navigate],
  );

  const handleSectionClick = (title: string, event: React.MouseEvent) => {
    if (isOpen) {
      setExpandedSections((prev) => {
        const next = new Set(prev);
        if (next.has(title)) next.delete(title);
        else next.add(title);
        return next;
      });
    } else {
      if (activePopover?.id === title) {
        setActivePopover(null);
      } else {
        const rect = event.currentTarget.getBoundingClientRect();
        setActivePopover({ id: title, top: rect.top });
      }
    }
  };

  /**
   * One module row: its header, the accordion of its features, and — when the
   * sidebar is collapsed — the floating popover.
   *
   * Nesting is not its business: the Tools group indents its whole children
   * container, so a sub-group and its features move together and each level
   * sits exactly one step further in than its parent.
   */
  const renderModule = (module: ModulesConfig, sectionKey: string, nested = false) => {
    const expanded = expandedSections.has(sectionKey);
    const popoverOpen = activePopover?.id === sectionKey;
    // A closed section still reads as current when it holds the route you're on.
    const holdsRoute = module.features.some(
      (f) => location.pathname === `${module.basePath}${f.path}`,
    );
    const active = !expanded && holdsRoute;

    return (
      <div key={sectionKey} className="flex w-full flex-col gap-[2px]">
        {nested ? (
          // A Tools sub-group: a level-1 row with no icon, expanding in place.
          <button
            onClick={(e) => handleSectionClick(sectionKey, e)}
            aria-expanded={expanded}
            className={cn(
              'flex h-[38px] w-full shrink-0 items-center gap-xs rounded-[12px] pl-[39px] pr-md-2',
              'transition-colors hover:bg-ui-hover',
              'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary',
            )}
          >
            <span className="truncate text-body-sm text-text-subtitle">{module.title}</span>
            <ChevronDown
              className={cn(
                'ml-auto h-3.5 w-3.5 shrink-0 text-text-caption transition-transform duration-150',
                expanded ? 'rotate-0' : '-rotate-90',
              )}
              strokeWidth={2}
            />
          </button>
        ) : (
          <button
            onClick={(e) => handleSectionClick(sectionKey, e)}
            aria-expanded={isOpen ? expanded : undefined}
            title={!isOpen ? module.title : ''}
            className={cn(
              'flex h-[38px] shrink-0 items-center rounded-[12px] transition-colors',
              isOpen ? 'w-full gap-md px-md-2' : 'mx-auto w-[38px] justify-center',
              active || popoverOpen ? 'bg-ui-hover' : 'hover:bg-ui-hover',
              'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary',
            )}
          >
            {/* The icon stays grey in every state; the label carries the active weight. */}
            <module.icon
              className="h-[17px] w-[17px] shrink-0 text-text-subtitle"
              strokeWidth={1.9}
            />
            <span
              className={cn(
                'overflow-hidden whitespace-nowrap text-left text-body-sm',
                'transition-[max-width,opacity] duration-200 ease-out',
                isOpen ? 'max-w-[150px] opacity-100' : 'max-w-0 opacity-0',
                active ? 'text-text-primary' : 'text-text-subtitle',
              )}
            >
              {module.title}
            </span>
            {isOpen && (
              <ChevronDown
                className={cn(
                  'ml-auto h-3.5 w-3.5 shrink-0 text-text-caption transition-transform duration-150',
                  expanded ? 'rotate-0' : '-rotate-90',
                )}
                strokeWidth={2}
              />
            )}
          </button>
        )}

        {/* Items: one indent step further in than the row above them. */}
        {isOpen && expanded && (
          <div className="flex flex-col gap-[2px]">
            {module.features.map((feature) => (
              <NavLink
                key={feature.name}
                to={`${module.basePath}${feature.path}`}
                className={({ isActive }) =>
                  cn(
                    'flex h-[38px] shrink-0 items-center gap-xs rounded-[12px] pr-md-2',
                    nested ? 'pl-[55px]' : 'pl-[39px]',
                    'text-body-sm transition-colors hover:bg-ui-hover',
                    isActive ? 'bg-ui-hover text-text-primary' : 'text-text-subtitle',
                  )
                }
              >
                <span className="truncate">{feature.name}</span>
              </NavLink>
            ))}
          </div>
        )}

        {/* COLLAPSED MODE: Floating Popover via Portal */}
        {!isOpen && popoverOpen && (
          <PopoverPortal>
            <div
              className="sidebar-popover absolute z-[9999] w-[240px] p-4 border border-divider"
              style={{ ...popoverStyle, top: activePopover.top, left: POPOVER_LEFT, position: 'fixed' }}
            >
              <div className="flex items-center gap-3 mb-4 pb-2 border-b border-divider">
                <div className="p-1.5 bg-ui-hover rounded-md">
                  <module.icon className="h-[17px] w-[17px] text-text-subtitle" strokeWidth={1.9} />
                </div>
                <span className="text-body-md font-semibold text-text-primary">{module.title}</span>
              </div>

              <div className="flex flex-col gap-[2px]">
                {module.features.map((feature) => (
                  <NavLink
                    key={feature.name}
                    to={`${module.basePath}${feature.path}`}
                    onClick={() => setActivePopover(null)}
                    className={({ isActive }) =>
                      cn(
                        'flex h-[38px] items-center rounded-[12px] px-md-2 text-body-sm transition-colors hover:bg-ui-hover',
                        isActive ? 'bg-ui-hover text-text-primary' : 'text-text-subtitle',
                      )
                    }
                  >
                    {feature.name}
                  </NavLink>
                ))}
              </div>
            </div>
          </PopoverPortal>
        )}
      </div>
    );
  };

  const popoverStyle = {
    fontFamily: 'DM Sans, sans-serif',
    boxShadow: '0px 10px 40.3px rgba(0, 0, 0, 0.05)',
    borderRadius: '16px',
    backgroundColor: theme === 'dark' ? '#1f2937' : 'white',
  };

  if (permissionsLoading || modulesLoading) {
    return (
      <div
        className={`h-full bg-container-white border-r border-border ${isOpen ? 'w-[240px] p-md-2' : 'w-[68px] p-md-2'}`}
      >
        <div className="animate-pulse space-y-8 mt-4">
          <div
            className={`h-8 bg-button-disabled rounded ${isOpen ? 'w-32' : 'w-full'}`}
          ></div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={sidebarRef}
      className={`
        ${isOpen ? 'w-[240px] px-md-2' : 'w-[68px] px-0'} 
        transition-[width,padding] duration-200 ease-out 
        bg-container-white 
        flex flex-col h-full 
        border-r border-border 
        pt-[18px] pb-[22px]
        relative z-40
      `}
    >
      {/* Brand & Toggle Section */}
      <div
        className={`flex shrink-0 transition-[margin] duration-200 ease-out mb-xxxl ${isOpen ? 'flex-row items-center justify-between' : 'flex-col items-center justify-center gap-md-2'}`}
      >
        <div className="flex items-center cursor-pointer" onClick={() => navigate('/')}>
          <img
            src={
              !isOpen
                ? '/images/Logo.svg'
                : theme === 'dark'
                  ? '/images/Logo + Text (DM).svg'
                  : '/images/Logo+Text.svg'
            }
            alt="StatBid Logo"
            className="h-[23px] w-auto flex-shrink-0" 
          />
        </div>

        <div className={`flex items-center ${isOpen ? 'flex-row gap-1' : 'flex-col gap-6'}`}>
          <button
            onClick={cycleSortMode}
            title={SORT_LABELS[sortMode]}
            aria-label={SORT_LABELS[sortMode]}
            className={`
              transition-colors p-1 rounded-md
              ${
                sortMode === 'default'
                  ? 'text-icon-control hover:text-brand-primary'
                  : 'text-brand-primary'
              }
              ${sortMode === 'all' ? 'bg-button-primary-soft' : ''}
            `}
          >
            <ArrowDownAZ className="w-5 h-5" strokeWidth={1.5} />
          </button>

          <button
            onClick={toggleSidebar}
            className={`text-icon-control hover:text-brand-primary transition-colors p-1 rounded-md ${!isOpen ? 'bg-button-disabled' : ''}`}
          >
            <PanelLeft className="w-5 h-5" strokeWidth={1.5} />
          </button>
        </div>
      </div>

      {/* Search — a trigger only; the palette does the searching */}
      <div className={`mb-[18px] flex ${isOpen ? '' : 'justify-center'}`}>
        <CommandPaletteTrigger
          ref={searchTriggerRef}
          collapsed={!isOpen}
          onOpen={() => setPaletteOpen(true)}
        />
      </div>
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        anchorRef={searchTriggerRef}
        items={searchItems}
        suggestions={suggestions}
        onSelect={handleSearchSelect}
      />

      {/* Navigation Menu */}
      {/* A visible scrollbar: with every section expanded the list outgrows the
          screen, and a hidden one leaves the lower items unreachable. */}
      <nav className={cn('flex-1 min-h-0 flex flex-col gap-[2px] overflow-y-auto overflow-x-visible', scrollbarThinClasses)}>
        {sections.map((section) => {
          // Collapsed, the group's chrome has nowhere to go, so its modules show
          // as their own icon rows with the popovers they have always had.
          if (section.kind === 'group' && !isOpen)
            return section.children.map((child) => renderModule(child, child.title));

          if (section.kind === 'module')
            return renderModule(section.module, section.module.title);

          const groupKey = section.title;
          const groupOpen = expandedSections.has(groupKey);

          return (
            <div key={groupKey} className="flex w-full flex-col gap-[2px]">
              <button
                onClick={(e) => handleSectionClick(groupKey, e)}
                aria-expanded={groupOpen}
                className={cn(
                  'flex h-[38px] w-full shrink-0 items-center gap-md rounded-[12px] px-md-2',
                  'transition-colors hover:bg-ui-hover',
                  'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary',
                )}
              >
                <Wrench className="h-[17px] w-[17px] shrink-0 text-text-subtitle" strokeWidth={1.9} />
                <span className="truncate text-left text-body-sm text-text-subtitle">
                  {section.title}
                </span>
                <ChevronDown
                  className={cn(
                    'ml-auto h-3.5 w-3.5 shrink-0 text-text-caption transition-transform duration-150',
                    groupOpen ? 'rotate-0' : '-rotate-90',
                  )}
                  strokeWidth={2}
                />
              </button>

              {/* Sub-groups: one level further in, each toggling on its own */}
              {groupOpen && (
                <div className="flex flex-col gap-[2px]">
                  {section.children.map((child) =>
                    renderModule(child, `${groupKey}/${child.title}`, true),
                  )}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* Footer: User Profile, Theme, Docs */}
      <div className="mt-auto flex shrink-0 flex-col gap-[2px] pt-md-2 border-t border-divider relative">
        {/* User Profile Section */}
        <div className="relative">
          <div
            className={`flex items-center cursor-pointer group hover:bg-gray-100 dark:hover:bg-gray-800 transition-all rounded-lg p-2 ${isOpen ? 'gap-3' : 'justify-center'}`}
            onClick={(e) => {
              if (!isOpen) {
                const rect = e.currentTarget.getBoundingClientRect();
                setActivePopover(
                  activePopover?.id === 'UserProfile'
                    ? null
                    : { id: 'UserProfile', top: rect.top - 120 },
                );
              }
            }}
          >
            <img
              src={
                user?.profilePicture ||
                `https://ui-avatars.com/api/?name=${user?.name || 'User'}&background=random`
              }
              alt="Profile"
              className="w-8 h-8 rounded-full border border-gray-200 dark:border-gray-700"
            />

            {isOpen && (
              <div className="flex-1 overflow-hidden">
                <p className="text-sm font-medium text-gray-900 dark:text-white truncate">
                  {user?.name}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{user?.email}</p>
              </div>
            )}

            {isOpen && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleLogout();
                }}
                className="text-gray-400 hover:text-red-500 transition-colors"
                title="Sign Out"
              >
                <LogOut className="w-5 h-5" />
              </button>
            )}
          </div>

          {/* User Profile Popover (Collapsed Only) */}
          {!isOpen && activePopover?.id === 'UserProfile' && (
            <PopoverPortal>
              <div
                className="sidebar-popover absolute z-[9999] w-[240px] p-4 border border-[#E1E2E6] dark:border-gray-700"
                style={{
                  ...popoverStyle,
                  top: activePopover.top,
                  left: POPOVER_LEFT,
                  position: 'fixed',
                }}
              >
                <div className="flex items-center gap-3 mb-4 pb-4 border-b border-[#E1E2E6] dark:border-gray-700">
                  <img
                    src={
                      user?.profilePicture ||
                      `https://ui-avatars.com/api/?name=${user?.name || 'User'}&background=random`
                    }
                    alt="Profile"
                    className="w-10 h-10 rounded-full"
                  />
                  <div className="overflow-hidden">
                    <p className="text-sm font-bold text-[#081645] dark:text-white truncate">
                      {user?.name}
                    </p>
                    <p className="text-xs text-[#5A6071] dark:text-gray-400 truncate">
                      {user?.email}
                    </p>
                  </div>
                </div>
                <button
                  onClick={handleLogout}
                  className="w-full flex items-center gap-2 px-3 py-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors text-sm font-medium"
                >
                  <LogOut className="w-4 h-4" />
                  Sign Out
                </button>
              </div>
            </PopoverPortal>
          )}
        </div>

        {/* Documentation Link */}
        <a
          href="https://statbid.atlassian.net/wiki/spaces/sb/pages/197754893/Argos"
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            'flex h-[38px] shrink-0 items-center rounded-[12px] transition-colors hover:bg-ui-hover',
            isOpen ? 'w-full gap-md px-md-2' : 'mx-auto w-[38px] justify-center',
          )}
          title="Documentation"
        >
          <HelpCircle className="h-[17px] w-[17px] shrink-0 text-text-subtitle" strokeWidth={1.9} />
          <span
            className={cn(
              'overflow-hidden whitespace-nowrap text-body-sm text-text-subtitle',
              'transition-[max-width,opacity] duration-200 ease-out',
              isOpen ? 'max-w-[150px] opacity-100' : 'max-w-0 opacity-0',
            )}
          >
            Documentation
          </span>
        </a>

        {/* Dark Mode Toggle */}
        <button
          onClick={toggleTheme}
          className={cn(
            'flex h-[38px] shrink-0 items-center rounded-[12px] transition-colors hover:bg-ui-hover',
            isOpen ? 'w-full gap-md px-md-2' : 'mx-auto w-[38px] justify-center',
          )}
          title="Toggle Theme"
        >
          <Moon className="h-[17px] w-[17px] shrink-0 text-text-subtitle" strokeWidth={1.9} />
          <span
            className={cn(
              'overflow-hidden whitespace-nowrap text-body-sm text-text-subtitle',
              'transition-[max-width,opacity] duration-200 ease-out',
              isOpen ? 'max-w-[150px] opacity-100' : 'max-w-0 opacity-0',
            )}
          >
            {theme === 'dark' ? 'Disable Dark Mode' : 'Enable Dark Mode'}
          </span>
        </button>
      </div>
    </div>
  );
};
