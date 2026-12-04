// apps/server/src/modules/time/services/categories.ts
import type { TimeCategory, TimeCategorySeed } from '@argos/types';


/** Category codes referenced elsewhere in the codebase, named rather than inlined. */
export const UNCLASSIFIED_LEGACY_CODE = 'unclassified_legacy';

export const TIME_CATEGORY_SEED: readonly TimeCategorySeed[] = [
  // ---- Inputs -----------------------------------------------------------
  {
    code: 'business_development',
    displayName: 'Business Development',
    categoryType: 'module',
    systemArea: 'Inputs',
    isSelectable: true,
    displayOrder: 10,
  },
  {
    code: 'team_success',
    displayName: 'Team Success',
    categoryType: 'module',
    systemArea: 'Inputs',
    isSelectable: true,
    displayOrder: 20,
  },
  {
    code: 'finance_accounting',
    displayName: 'Finance & Accounting',
    categoryType: 'module',
    systemArea: 'Inputs',
    isSelectable: true,
    displayOrder: 30,
  },
  {
    code: 'technology',
    displayName: 'Technology',
    categoryType: 'module',
    systemArea: 'Inputs',
    isSelectable: true,
    displayOrder: 40,
  },
  {
    code: 'rnd',
    displayName: 'R&D',
    categoryType: 'module',
    systemArea: 'Inputs',
    isSelectable: true,
    displayOrder: 50,
  },
  {
    code: 'product_development',
    displayName: 'Product Development',
    categoryType: 'module',
    systemArea: 'Inputs',
    isSelectable: true,
    displayOrder: 60,
  },

  // ---- Core service offering --------------------------------------------
  {
    code: 'client_onboarding',
    displayName: 'Client Onboarding',
    categoryType: 'module',
    systemArea: 'Core service',
    isSelectable: true,
    displayOrder: 70,
  },
  {
    code: 'seo_module',
    displayName: 'SEO Module',
    categoryType: 'module',
    systemArea: 'Core service',
    isSelectable: true,
    displayOrder: 80,
  },
  {
    code: 'sem_module',
    displayName: 'SEM Module',
    categoryType: 'module',
    systemArea: 'Core service',
    isSelectable: true,
    displayOrder: 90,
  },
  {
    code: 'product_data_management',
    displayName: 'Product Data Management',
    categoryType: 'module',
    systemArea: 'Core service',
    isSelectable: true,
    displayOrder: 100,
  },
  {
    code: 'ecommerce_operations',
    displayName: 'E-commerce Operations',
    categoryType: 'module',
    systemArea: 'Core service',
    isSelectable: true,
    displayOrder: 110,
  },
  {
    code: 'client_offboarding',
    displayName: 'Client Offboarding',
    categoryType: 'module',
    systemArea: 'Core service',
    isSelectable: true,
    displayOrder: 120,
  },
  {
    code: 'client_success_management',
    displayName: 'Client Success Management',
    categoryType: 'module',
    systemArea: 'Core service',
    isSelectable: true,
    displayOrder: 130,
  },

  // ---- Internal capability development -----------------------------------
  {
    code: 'training',
    displayName: 'Training',
    categoryType: 'module',
    systemArea: 'Inputs',
    isSelectable: true,
    displayOrder: 140,
  },
  {
    code: 'process_improvement',
    displayName: 'Process Improvement',
    categoryType: 'module',
    systemArea: 'Inputs',
    isSelectable: true,
    displayOrder: 150,
  },

  // ---- Paid leave -------------------------------------------------------
  {
    code: 'pto',
    displayName: 'Paid Time Off (PTO)',
    categoryType: 'leave',
    systemArea: 'Paid leave',
    isSelectable: true,
    displayOrder: 200,
  },
  {
    code: 'safe_sick',
    displayName: 'Safe & Sick Time (S&S)',
    categoryType: 'leave',
    systemArea: 'Paid leave',
    isSelectable: true,
    displayOrder: 210,
  },
  {
    code: 'mhd',
    displayName: 'Mental Health Day (MHD)',
    categoryType: 'leave',
    systemArea: 'Paid leave',
    isSelectable: true,
    displayOrder: 220,
  },
  {
    code: 'paid_holiday',
    displayName: 'Paid Holiday',
    categoryType: 'leave',
    systemArea: 'Paid leave',
    isSelectable: true,
    displayOrder: 230,
  },
  {
    code: 'vpto',
    displayName: 'Volunteer Paid Time Off (VPTO)',
    categoryType: 'leave',
    systemArea: 'Paid leave',
    isSelectable: true,
    displayOrder: 240,
  },

  // ---- Migration only ---------------------------------------------------
  {
    // Reportable, but never offered for new time (HM-09, AC-15). The write
    // path enforces this server-side; hiding it from the dropdown is not
    // sufficient on its own.
    code: UNCLASSIFIED_LEGACY_CODE,
    displayName: 'Unclassified Legacy',
    categoryType: 'legacy',
    systemArea: null,
    isSelectable: false,
    displayOrder: 900,
  },
];

/** The seed row for a code, or undefined when the code is unknown. */
export function findCategorySeed(code: string): TimeCategorySeed | undefined {
  return TIME_CATEGORY_SEED.find((category) => category.code === code);
}

/** Codes a team member may choose for new time. Excludes migration-only categories. */
export function selectableCategoryCodes(): string[] {
  return TIME_CATEGORY_SEED.filter((c) => c.isSelectable).map((c) => c.code);
}
