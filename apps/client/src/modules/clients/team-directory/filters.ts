// apps/client/src/modules/clients/team-directory/filters.ts
import { TeamDirectoryResponse, ClientTeamEntry, SiteTeamEntry, ClientStatus, FlatSite } from '@argos/types';



export const FILTER_KEYS = [
  'clientStatus',
  'clientName',
  'siteName',
  'csm',
  'seoAnalyst',
  'seoSpecialist',
  'semAnalyst',
  'semSpecialist',
  'productDataAnalyst',
  'seoStatus',
  'semGoogleStatus',
  'semMicrosoftStatus',
  'productDataStatus',
] as const;

export type FilterKey = (typeof FILTER_KEYS)[number];

/** '' means "All" for that column. */
export type FilterState = Record<FilterKey, string>;

/** Sentinel for rows where the role is empty — a real filterable value. */
export const UNASSIGNED = '__unassigned__';

const PERSON_KEYS: FilterKey[] = ['csm', 'seoAnalyst', 'seoSpecialist', 'semAnalyst', 'semSpecialist', 'productDataAnalyst'];

export const FILTER_LABELS: Record<FilterKey, string> = {
  clientStatus: 'Client Status',
  clientName: 'Client',
  siteName: 'Site',
  csm: 'CSM',
  seoAnalyst: 'SEO Analyst',
  seoSpecialist: 'SEO Specialist',
  semAnalyst: 'SEM Analyst',
  semSpecialist: 'SEM Specialist',
  productDataAnalyst: 'PD Analyst',
  seoStatus: 'SEO',
  semGoogleStatus: 'Google',
  semMicrosoftStatus: 'Microsoft',
  productDataStatus: 'PD',
};

export const DEFAULT_FILTERS: FilterState = {
  clientStatus: 'Active',
  clientName: '',
  siteName: '',
  csm: '',
  seoAnalyst: '',
  seoSpecialist: '',
  semAnalyst: '',
  semSpecialist: '',
  productDataAnalyst: '',
  seoStatus: '',
  semGoogleStatus: '',
  semMicrosoftStatus: '',
  productDataStatus: '',
};

/** Flatten the grouped API response into one row per site. */
export function flattenDirectory(data: TeamDirectoryResponse): FlatSite[] {
  const flattenGroup = (clients: ClientTeamEntry[], clientStatus: ClientStatus): FlatSite[] =>
    clients.flatMap(client =>
      client.sites.map(site => ({
        ...site,
        clientId: client.clientId,
        clientName: client.clientName,
        clientStatus,
      }))
    );

  return [
    ...flattenGroup(data.activeClients, 'Active'),
    ...flattenGroup(data.formerClients, 'Former'),
  ];
}

/** The value a given filter matches against for one row. */
function valueFor(row: FlatSite, key: FilterKey): string {
  if (PERSON_KEYS.includes(key)) {
    return (row[key] as string | null) ?? UNASSIGNED;
  }
  return String(row[key] ?? '');
}

function matches(row: FlatSite, filters: FilterState, ignoreKey?: FilterKey): boolean {
  return FILTER_KEYS.every(key => {
    if (key === ignoreKey) return true;
    const selected = filters[key];
    if (!selected) return true;
    return valueFor(row, key) === selected;
  });
}

export function applyFilters(rows: FlatSite[], filters: FilterState): FlatSite[] {
  return rows.filter(row => matches(row, filters));
}

/**
 * Options for one dropdown: the distinct values still reachable given every
 * OTHER active filter, so the dropdowns narrow each other without a filter
 * hiding its own alternatives. The currently selected value is always kept,
 * so a selection never vanishes from its own dropdown.
 */
export function optionsFor(rows: FlatSite[], filters: FilterState, key: FilterKey): string[] {
  const values = new Set<string>();
  for (const row of rows) {
    if (matches(row, filters, key)) values.add(valueFor(row, key));
  }
  if (filters[key]) values.add(filters[key]);
  return [...values].sort((a, b) => {
    if (a === UNASSIGNED) return 1;
    if (b === UNASSIGNED) return -1;
    return a.localeCompare(b);
  });
}

export function countActiveFilters(filters: FilterState): number {
  return FILTER_KEYS.filter(key => filters[key] !== DEFAULT_FILTERS[key]).length;
}
