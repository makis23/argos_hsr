// packages/types/src/routing/index.ts
import { ComponentType } from 'react';

// Define a feature within a module
export interface FeatureConfig {
  name: string;                   // Display name for sidebar
  path: string;                   // Path segment (added to module's base path)
  component: ComponentType<any>;  // React component to render
  requiresAdmin?: boolean;        // Does this feature require admin permissions?
  icon?: string;                  // Icon identifier (optional)
  disabled?: boolean;             // Whether this feature is disabled/hidden
  /**
   * Routed, but not listed in the sidebar — for a detail page reached from a
   * row rather than from navigation. `disabled` would drop the route too.
   */
  hiddenInSidebar?: boolean;
}

// Define a module with its features
export interface ModulesConfig {
  title: string;                  // Display name for sidebar section
  slug: string;                   // Module slug for permissions & URL paths
  icon: ComponentType<any>;       // Icon component for sidebar
  basePath: string;               // Base path segment for all features
  features: FeatureConfig[];      // Features within this module
}

// How the sidebar orders its sections and the features inside them
//   'default'  - registry order, as the modules registered themselves
//   'sections' - features inside each section sorted A-Z
//   'all'      - sections and their features both sorted A-Z
export type SidebarSortMode = 'default' | 'sections' | 'all';

// Module registry to automatically collect all module configurations
class ModuleRegistry {
  private modules: ModulesConfig[] = [];

  register(module: ModulesConfig): void {
    this.modules.push(module);
  }

  getModules(): ModulesConfig[] {
    return [...this.modules];
  }
}

// Create and export a singleton instance
export const moduleRegistry = new ModuleRegistry();