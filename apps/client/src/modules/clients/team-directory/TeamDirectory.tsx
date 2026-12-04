// apps/client/src/modules/clients/team-directory/TeamDirectory.tsx
import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  TeamDirectoryResponse,
  SemServiceStatus,
  BinaryServiceStatus,
  TeamAssignableUser,
  TeamRole,
  UpdateTeamAssignmentResult,
  FlatSite,
  WebsiteRoleHolder,
} from '@argos/types';
import env from '@/config/env';
import { usePermissions } from '@/hooks/usePermissions';
import { ChevronsUpDown, ArrowUp, ArrowDown } from 'lucide-react';
import { FilterKey, FilterState, DEFAULT_FILTERS, flattenDirectory, applyFilters } from './filters';
import FilterBar from './components/FilterBar';
import AssignmentCell from './components/AssignmentCell';
import HoldersCell from './components/HoldersCell';

// ─── API ──────────────────────────────────────────────────────────────────────

async function fetchTeamDirectory(): Promise<TeamDirectoryResponse> {
  const res = await fetch(`${env.API_URL}/api/clients/team-directory`, {
    credentials: 'include'
  });
  if (!res.ok) throw new Error('Failed to fetch team directory');
  const result = await res.json();
  if (!result.success) throw new Error(result.error || 'Failed to fetch team directory');
  return result.data;
}

async function fetchAssignableUsers(): Promise<TeamAssignableUser[]> {
  const res = await fetch(`${env.API_URL}/api/clients/team-directory/assignable-users`, {
    credentials: 'include'
  });
  if (!res.ok) throw new Error('Failed to fetch assignable users');
  const result = await res.json();
  if (!result.success) throw new Error(result.error || 'Failed to fetch assignable users');
  return result.data;
}

/** Replace every holder of one role on a site (multi-holder plan). Resolves with the stored holders. */
async function saveHolders(
  siteId: number,
  role: TeamRole,
  holders: Array<{ slackId: string; splitPct?: number }>,
  effectiveFrom: string
): Promise<WebsiteRoleHolder[]> {
  const res = await fetch(`${env.API_URL}/api/clients/team-directory/sites/${siteId}/roles/${role}`, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ holders, effectiveFrom }),
  });
  const result = await res.json().catch(() => null);
  if (!res.ok || !result?.success) throw new Error(result?.error || 'Failed to save');
  return result.data;
}

async function saveAssignment(
  siteId: number,
  role: TeamRole,
  slackId: string | null
): Promise<UpdateTeamAssignmentResult> {
  const res = await fetch(
    `${env.API_URL}/api/clients/team-directory/sites/${siteId}/assignment`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      // Only Product Data Analyst still uses this single-person call; it keeps no history and so
      // takes no effective date. Roles with history go through saveHolders.
      body: JSON.stringify({ role, slackId })
    }
  );
  const result = await res.json().catch(() => null);
  if (!res.ok || !result?.success) {
    throw new Error(result?.error || 'Failed to save assignment');
  }
  return result.data;
}

// ─── Date formatting ─────────────────────────────────────────────────────────

function formatDisplayDate(dateStr: string): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const d = new Date(year!, month! - 1, day!);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

// ─── Status config ────────────────────────────────────────────────────────────

type AnyStatus = SemServiceStatus | BinaryServiceStatus;

const STATUS_COLOR: Record<string, string> = {
  active:   'bg-green-500',
  upcoming: 'bg-yellow-400',
  inactive: 'bg-red-500',
  none:     'bg-gray-300 dark:bg-gray-600',
};

const STATUS_LABEL: Record<string, string> = {
  active:   'Active',
  upcoming: 'Upcoming',
  inactive: 'Ended',
  none:     'Never Active',
};

const STATUS_DATE_PREFIX: Record<string, string> = {
  active:   'Started',
  upcoming: 'Starts',
  inactive: 'Ended',
};

const STATUS_SORT_ORDER: Record<string, number> = {
  active: 0, upcoming: 1, inactive: 2, none: 3,
};

// ─── Dot indicator ────────────────────────────────────────────────────────────

function Dot({ status, date }: { status: AnyStatus; date?: string | null }) {
  const label = STATUS_LABEL[status] ?? status;
  const prefix = date ? STATUS_DATE_PREFIX[status] : null;
  const tooltip = prefix && date
    ? `${label} · ${prefix} ${formatDisplayDate(date)}`
    : label;
  return (
    <span
      className={`inline-block w-2.5 h-2.5 rounded-full flex-shrink-0 ${STATUS_COLOR[status] ?? STATUS_COLOR.none}`}
      title={tooltip}
    />
  );
}

// ─── Sorting ──────────────────────────────────────────────────────────────────

type SortKey =
  | 'clientName'
  | 'siteName'
  | 'csm'
  | 'seoAnalyst'
  | 'seoSpecialist'
  | 'semAnalyst'
  | 'semSpecialist'
  | 'productDataAnalyst'
  | 'seoStatus'
  | 'semGoogleStatus'
  | 'semMicrosoftStatus'
  | 'productDataStatus';

type SortDir = 'asc' | 'desc';
type SortState = { key: SortKey; dir: SortDir };

const STATUS_SORT_KEYS: SortKey[] = [
  'seoStatus', 'semGoogleStatus', 'semMicrosoftStatus', 'productDataStatus',
];

function sortRows(rows: FlatSite[], { key, dir }: SortState): FlatSite[] {
  return [...rows].sort((a, b) => {
    if (STATUS_SORT_KEYS.includes(key)) {
      const diff =
        (STATUS_SORT_ORDER[String(a[key])] ?? 99) - (STATUS_SORT_ORDER[String(b[key])] ?? 99);
      if (diff !== 0) return dir === 'asc' ? diff : -diff;
      return a.clientName.localeCompare(b.clientName);
    }
    const aVal = a[key] as string | null;
    const bVal = b[key] as string | null;
    // Unassigned/blank always sorts last, in both directions.
    if (!aVal && !bVal) return 0;
    if (!aVal) return 1;
    if (!bVal) return -1;
    const cmp = aVal.localeCompare(bVal);
    return dir === 'asc' ? cmp : -cmp;
  });
}

// ─── Column header ────────────────────────────────────────────────────────────

function SortTh({
  label, col, sort, onSort, className = '',
}: {
  label: string;
  col: SortKey;
  sort: SortState;
  onSort: (col: SortKey) => void;
  className?: string;
}) {
  const isActive = sort.key === col;
  return (
    <th
      className={`px-3 py-2 text-xs font-semibold text-gray-500 dark:text-gray-400 cursor-pointer select-none hover:text-gray-700 dark:hover:text-gray-200 whitespace-nowrap ${className}`}
      onClick={() => onSort(col)}
    >
      <span className="inline-flex items-center gap-1">
        {label}
        {isActive
          ? sort.dir === 'asc'
            ? <ArrowUp className="w-3 h-3" />
            : <ArrowDown className="w-3 h-3" />
          : <ChevronsUpDown className="w-3 h-3 opacity-30" />
        }
      </span>
    </th>
  );
}

function TableHeader({ sort, onSort }: { sort: SortState; onSort: (c: SortKey) => void }) {
  const th = (label: string, col: SortKey, cls?: string) => (
    <SortTh key={col} label={label} col={col} sort={sort} onSort={onSort} className={cls} />
  );
  return (
    <thead className="sticky top-0 z-10">
      <tr className="border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900">
        {th('Client', 'clientName', 'text-left w-36')}
        {th('Site', 'siteName', 'text-left w-48')}
        {th('CSM', 'csm', 'text-left')}
        {th('SEO Analyst', 'seoAnalyst', 'text-left')}
        {th('SEO Specialist', 'seoSpecialist', 'text-left')}
        {th('SEM Analyst', 'semAnalyst', 'text-left')}
        {th('SEM Specialist', 'semSpecialist', 'text-left')}
        {th('PD Analyst', 'productDataAnalyst', 'text-left')}
        {th('SEO', 'seoStatus', 'text-center')}
        {th('Google', 'semGoogleStatus', 'text-center')}
        {th('Microsoft', 'semMicrosoftStatus', 'text-center')}
        {th('PD', 'productDataStatus', 'text-center')}
      </tr>
    </thead>
  );
}

// ─── Site row ─────────────────────────────────────────────────────────────────

const ROLE_FIELDS: { role: TeamRole; label: string; nameKey: keyof FlatSite; slackKey: keyof FlatSite }[] = [
  { role: 'csm',                label: 'CSM',            nameKey: 'csm',                slackKey: 'csmSlackId' },
  { role: 'seoAnalyst',         label: 'SEO Analyst',    nameKey: 'seoAnalyst',         slackKey: 'seoAnalystSlackId' },
  { role: 'seoSpecialist',      label: 'SEO Specialist', nameKey: 'seoSpecialist',      slackKey: 'seoSpecialistSlackId' },
  { role: 'semAnalyst',         label: 'SEM Analyst',    nameKey: 'semAnalyst',         slackKey: 'semAnalystSlackId' },
  { role: 'semSpecialist',      label: 'SEM Specialist', nameKey: 'semSpecialist',      slackKey: 'semSpecialistSlackId' },
  { role: 'productDataAnalyst', label: 'PD Analyst',     nameKey: 'productDataAnalyst', slackKey: 'productDataAnalystSlackId' },
];

function SiteRow({
  site, users, canEdit, onAssign, onSaveHolders,
}: {
  site: FlatSite;
  users: TeamAssignableUser[];
  canEdit: boolean;
  onAssign: (siteId: number, role: TeamRole, slackId: string | null) => Promise<void>;
  onSaveHolders: (
    siteId: number, role: TeamRole, holders: Array<{ slackId: string; splitPct?: number }>, effectiveFrom: string
  ) => Promise<void>;
}) {
  return (
    <tr className="border-b border-gray-100 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800/50">
      <td className="pl-4 pr-2 py-1.5 text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">
        {site.clientName}
        {site.clientStatus === 'Former' && (
          <span className="ml-1.5 text-[10px] uppercase tracking-wide text-gray-400 dark:text-gray-500">
            former
          </span>
        )}
      </td>
      <td className="px-3 py-1.5">
        <div className="text-xs font-medium text-gray-800 dark:text-gray-200">{site.siteName}</div>
        <div className="text-xs text-gray-400 dark:text-gray-500">{site.siteDomain}</div>
      </td>

      {ROLE_FIELDS.map(({ role, label, nameKey, slackKey }) => (role === 'productDataAnalyst'
        ? (
          <AssignmentCell
            key={role}
            role={role}
            name={site[nameKey] as string | null}
            slackId={site[slackKey] as string | null}
            users={users}
            editable={canEdit}
            onSave={slackId => onAssign(site.siteId, role, slackId)}
          />
        )
        : (
          <HoldersCell
            key={role}
            roleLabel={label}
            siteName={site.siteName}
            holders={site.holders?.[role] ?? []}
            users={users}
            editable={canEdit}
            onSave={(holders, effectiveFrom) => onSaveHolders(site.siteId, role, holders, effectiveFrom)}
          />
        )))}

      <td className="px-3 py-1.5 text-center">
        <Dot status={site.seoStatus} date={site.seoDate} />
      </td>
      <td className="px-3 py-1.5 text-center">
        <Dot status={site.semGoogleStatus} date={site.semGoogleDate} />
      </td>
      <td className="px-3 py-1.5 text-center">
        <Dot status={site.semMicrosoftStatus} date={site.semMicrosoftDate} />
      </td>
      <td className="px-3 py-1.5 text-center">
        <Dot status={site.productDataStatus} />
      </td>
    </tr>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function TeamDirectory() {
  const [rows, setRows] = useState<FlatSite[] | null>(null);
  const [users, setUsers] = useState<TeamAssignableUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [sort, setSort] = useState<SortState>({ key: 'clientName', dir: 'asc' });

  const { hasAdmin, loading: permissionsLoading } = usePermissions();
  const canEdit = !permissionsLoading && hasAdmin('clients');

  useEffect(() => {
    fetchTeamDirectory()
      .then(data => setRows(flattenDirectory(data)))
      .catch(e => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  // Only admins can reassign, so only they need the people list.
  useEffect(() => {
    if (!canEdit) return;
    fetchAssignableUsers()
      .then(setUsers)
      .catch(e => console.error('Failed to load assignable users:', e));
  }, [canEdit]);

  const handleSort = useCallback((col: SortKey) => {
    setSort(prev =>
      prev.key === col
        ? { key: col, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key: col, dir: 'asc' }
    );
  }, []);

  const handleFilterChange = useCallback((key: FilterKey, value: string) => {
    setFilters(prev => ({ ...prev, [key]: value }));
  }, []);

  const handleAssign = useCallback(
    async (siteId: number, role: TeamRole, slackId: string | null) => {
      const result = await saveAssignment(siteId, role, slackId);
      // Server is the source of truth for the resolved display name.
      setRows(prev =>
        prev?.map(row => {
          if (row.siteId !== siteId) return row;
          const field = ROLE_FIELDS.find(f => f.role === role)!;
          const updated: FlatSite = {
            ...row,
            [field.nameKey]: result.name,
            [field.slackKey]: result.slackId,
          };
          // The PD dot is derived from whether a PD analyst is set.
          if (role === 'productDataAnalyst') {
            updated.productDataStatus = result.slackId ? 'active' : 'none';
          }
          return updated;
        }) ?? prev
      );
    },
    []
  );

  const handleSaveHolders = useCallback(
    async (siteId: number, role: TeamRole, holders: Array<{ slackId: string; splitPct?: number }>, effectiveFrom: string) => {
      const stored = await saveHolders(siteId, role, holders, effectiveFrom);
      const primary = stored.find(h => h.isPrimary) ?? null;
      const field = ROLE_FIELDS.find(f => f.role === role)!;
      // The single-name fields drive sorting and filters; they follow the primary.
      setRows(prev =>
        prev?.map(row => (row.siteId !== siteId ? row : {
          ...row,
          holders: { ...row.holders, [role]: stored },
          [field.nameKey]: primary?.name ?? null,
          [field.slackKey]: primary?.slackId ?? null,
        })) ?? prev
      );
    },
    []
  );

  const filteredRows = useMemo(
    () => (rows ? applyFilters(rows, filters) : []),
    [rows, filters]
  );

  const sortedRows = useMemo(() => sortRows(filteredRows, sort), [filteredRows, sort]);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-48 text-sm text-gray-400 dark:text-gray-500">
        Loading team directory...
      </div>
    );
  }

  if (error || !rows) {
    return (
      <div className="flex items-center justify-center h-48 text-sm text-red-500">
        {error || 'Failed to load team directory'}
      </div>
    );
  }

  return (
    <div className="p-4 space-y-4">
      <FilterBar
        rows={rows}
        filters={filters}
        onChange={handleFilterChange}
        onReset={() => setFilters(DEFAULT_FILTERS)}
        statusLabels={STATUS_LABEL}
        visibleCount={filteredRows.length}
        totalCount={rows.length}
      />

      <div className="flex items-center gap-4 text-xs text-gray-500 dark:text-gray-400">
        <span className="font-semibold">Status:</span>
        {(['active', 'upcoming', 'inactive', 'none'] as const).map(s => (
          <span key={s} className="flex items-center gap-1.5">
            <span className={`inline-block w-2.5 h-2.5 rounded-full ${STATUS_COLOR[s]}`} />
            {STATUS_LABEL[s]}
          </span>
        ))}
        {canEdit && (
          <span className="ml-auto text-text-caption">
            Click a role to change who holds it, their split and when it takes effect
          </span>
        )}
      </div>

      <div className="rounded-md border border-gray-200 dark:border-gray-700 overflow-auto max-h-[calc(100vh-260px)]">
        <table className="w-full border-collapse">
          <TableHeader sort={sort} onSort={handleSort} />
          <tbody>
            {sortedRows.map(site => (
              <SiteRow
                key={site.siteId}
                site={site}
                users={users}
                canEdit={canEdit}
                onAssign={handleAssign}
                onSaveHolders={handleSaveHolders}
              />
            ))}
            {sortedRows.length === 0 && (
              <tr>
                <td colSpan={12} className="px-4 py-8 text-center text-xs text-gray-400 dark:text-gray-500">
                  No sites match the current filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
