// apps/client/src/components/layout/sidebarTree.ts
import { ModulesConfig, SidebarSortMode } from '@argos/types';
import type { CommandItem } from '@/components/ui';

/**
 * The modules that live under the "Tools" group instead of at the top level.
 *
 * Grouping is presentation only: each of these is still its own registered
 * module with its own routes and permissions, exactly as before.
 */
export const TOOL_SLUGS = ['sem', 'seo', 'product-data', 'dev-tools'] as const;

export const TOOLS_TITLE = 'Tools';

/** A top-level row: either a module on its own, or the Tools group. */
type SidebarSection =
  | { kind: 'module'; module: ModulesConfig }
  | { kind: 'group'; title: string; children: ModulesConfig[] };

const byName = (a: string, b: string) => a.localeCompare(b);

const sortFeatures = (module: ModulesConfig): ModulesConfig => ({
  ...module,
  features: [...module.features].sort((a, b) => byName(a.name, b.name)),
});

/**
 * Split the flat registry into top-level modules and the Tools group, then
 * apply the sort mode.
 *
 * Each level sorts independently and the group's boundary is never crossed:
 * under 'all', Tools sorts among the top-level rows as a single entry and its
 * sub-groups sort among themselves, so a tool never escapes into the top level.
 */
export function buildSidebarTree(
  modules: ModulesConfig[],
  mode: SidebarSortMode,
): SidebarSection[] {
  const tools: ModulesConfig[] = [];
  const sections: SidebarSection[] = [];
  let toolsSlot = -1;

  modules.forEach((module) => {
    if ((TOOL_SLUGS as readonly string[]).includes(module.slug)) {
      // The group takes the position of the first tool module that registered.
      if (toolsSlot === -1) {
        toolsSlot = sections.length;
        sections.push({ kind: 'group', title: TOOLS_TITLE, children: tools });
      }
      tools.push(module);
      return;
    }
    sections.push({ kind: 'module', module });
  });

  if (mode === 'default') return sections;

  const sorted = sections.map<SidebarSection>((section) =>
    section.kind === 'module'
      ? { kind: 'module', module: sortFeatures(section.module) }
      : { ...section, children: section.children.map(sortFeatures) },
  );

  if (mode !== 'all') return sorted;

  return sorted
    .map<SidebarSection>((section) =>
      section.kind === 'group'
        ? { ...section, children: [...section.children].sort((a, b) => byName(a.title, b.title)) }
        : section,
    )
    .sort((a, b) =>
      byName(a.kind === 'module' ? a.module.title : a.title, b.kind === 'module' ? b.module.title : b.title),
    );
}

/** Every reachable screen, in the order the sidebar shows it. */
export function flattenSearchItems(sections: SidebarSection[]): CommandItem[] {
  const items: CommandItem[] = [];

  const push = (module: ModulesConfig, trail: string) =>
    module.features.forEach((feature) =>
      items.push({
        id: `${module.basePath}${feature.path}`,
        name: feature.name,
        path: trail,
      }),
    );

  sections.forEach((section) => {
    if (section.kind === 'module') push(section.module, section.module.title);
    else section.children.forEach((child) => push(child, `${section.title} › ${child.title}`));
  });

  return items;
}

/** Shown while the query is empty: where you've been, then a fixed shortlist. */
export const DEFAULT_SUGGESTIONS = ['Dashboard', 'All Issues', 'Storefront Issues', 'Reports'];

export function buildSuggestions(
  items: CommandItem[],
  visitedIds: string[],
  limit = 6,
): CommandItem[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const picked: CommandItem[] = [];
  const seen = new Set<string>();

  const add = (item?: CommandItem) => {
    if (!item || seen.has(item.id) || picked.length >= limit) return;
    seen.add(item.id);
    picked.push(item);
  };

  visitedIds.forEach((id) => add(byId.get(id)));
  DEFAULT_SUGGESTIONS.forEach((name) =>
    add(items.find((item) => item.name.toLowerCase() === name.toLowerCase())),
  );

  return picked;
}
