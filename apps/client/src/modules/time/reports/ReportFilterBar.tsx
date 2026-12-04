// apps/client/src/modules/time/reports/ReportFilterBar.tsx
import type {
  ReportFilterOptions, ReportView, ComboOption, ReportFilterState, FilterScope,
} from '@argos/types';
import ClientSelector from '@/modules/shared/ClientSelector';
import DateRangeSelector from '@/modules/shared/DateRangeSelector';
import ComboSelect from '../shared/ComboSelect';
import { labelClass, selectClass } from '../shared/timeStyles';

/**
 * `ComboSelect` takes a non-null number and has no "clear" affordance, because
 * on the entry form every field is required. A filter needs an explicit "any",
 * so it is passed as a synthetic option rather than by widening that
 * component's contract — every real id in this module is a positive integer,
 * so 0 cannot collide with one.
 */
const ANY = 0;

/** Every client whatever its status: inactive clients hold most of the imported
 *  history. Narrowed on the client side to those with time (see below). */
const ALL_CLIENTS_SCOPE: FilterScope = { status: 'all' };

/** ClientSelector's "All Clients" value, which this screen stores as null. */
const ALL_CLIENTS = 'ALL';

interface ReportFilterBarProps {
  view: ReportView;
  filters: ReportFilterState;
  onChange: (next: ReportFilterState) => void;
  options: ReportFilterOptions | null;
}

/**
 * The one filter bar all six views share (parent spec §6.1).
 *
 * Dates use the SHARED `DateRangeSelector` — the same control every other
 * Argos module uses, with its presets and calendar — rather than two bare date
 * inputs. `BaseFiltersProvider` is mounted globally in `App.tsx`, so it needs
 * no extra plumbing, and it is driven here in controlled mode so the report's
 * range stays this screen's own state.
 *
 * The client picker is the shared `ClientSelector`, keyed on `record_id`
 * (`valueKey="match_id"`) with every status in scope: 17 of the 47 clients
 * carrying imported history are inactive and hold 54% of its hours, so an
 * active-only list would hide most of the data. It is then narrowed to the
 * clients `filter-options` reports as having time, so it never offers a client
 * that would match nothing.
 *
 * Which inputs appear depends on the view, and the rule is that a control is
 * never shown where the server would ignore it: utilization and submission-status are profile-and-week
 * shaped, so client and category do nothing there, and client-forecast is
 * client-grain and aggregates over the whole range, so member, role, client,
 * category and billable all do nothing there.
 */
export default function ReportFilterBar({
  view, filters, onChange, options,
}: ReportFilterBarProps) {
  const set = <K extends keyof ReportFilterState>(
    key: K, value: ReportFilterState[K],
  ) => onChange({ ...filters, [key]: value });

  // Client and category only bite on the entry-grain views. Utilization filters
  // profile and role; submission status filters profile. client-forecast is
  // client-grain and aggregates over the whole range, so a client or category
  // filter would reduce it to a single row.
  const showEntryScoped = view !== 'utilization' && view !== 'submission-status'
    && view !== 'client-forecast';
  // Role reaches utilization too — requirements §8 lists it among that view's
  // filters, and the server applies it per week-row. client-forecast has no
  // per-role breakdown, so role does nothing there.
  const showRole = view !== 'submission-status' && view !== 'client-forecast';
  // client-forecast aggregates per client over the whole range, so a single
  // member's filter is meaningless there too. The length check is only a guard
  // against an empty roster — it is NOT a permission gate: `members` now comes
  // back for every caller who may view time, because `team-time` already shows
  // a plain member every name in the company.
  const showMember = (options?.members.length ?? 0) > 0
    && view !== 'client-forecast';

  const clientsWithTime = new Set((options?.clients ?? []).map((c) => c.clientRecordId));
  const selectedClient = filters.clientRecordId === null
    ? undefined
    : options?.clients.find((c) => c.clientRecordId === filters.clientRecordId);

  const categoryOptions: ComboOption[] = [
    { id: ANY, label: 'Any category' },
    ...(options?.categories ?? []).map((c) => ({
      id: c.id,
      label: c.displayName,
      ...(c.categoryType === 'module' ? {} : { sublabel: c.categoryType }),
    })),
  ];

  const memberOptions: ComboOption[] = [
    { id: ANY, label: 'Any team member' },
    ...(options?.members ?? []).map((m) => ({
      id: m.profileId,
      label: m.displayName,
      ...(m.isActive ? {} : { sublabel: 'inactive' }),
    })),
  ];

  return (
    <div className="flex flex-wrap items-end gap-3 px-3 py-2">
      <div className="w-full md:w-auto md:min-w-64">
        <span className={labelClass}>Date range</span>
        <DateRangeSelector
          value={{ startDate: filters.from, endDate: filters.to }}
          onChange={({ startDate, endDate }) => onChange({
            ...filters, from: startDate, to: endDate,
          })}
        />
      </div>

      {showMember && (
        <div className="w-full md:w-auto md:min-w-56">
          <ComboSelect
            label="Team member"
            options={memberOptions}
            recentIds={[]}
            value={filters.profileId ?? ANY}
            onChange={(id) => set('profileId', id === ANY ? null : id)}
            placeholder="Any team member"
          />
        </div>
      )}

      {showRole && (
        <label className="w-full md:w-auto md:min-w-48">
          {/* Matched against `role_snapshot`, never the member's current role
              (§6.3, AC-13). The options are the DISTINCT snapshot values that
              actually exist, so the filter cannot offer a value that matches
              nothing — and being a dropdown rather than free text, it needs no
              debounce. */}
          <span className={labelClass}>Role</span>
          <select
            className={`${selectClass} w-full`}
            value={filters.role}
            onChange={(event) => set('role', event.target.value)}
          >
            <option value="">Any role</option>
            {(options?.roles ?? []).map((role) => (
              <option key={role} value={role}>{role}</option>
            ))}
          </select>
        </label>
      )}

      {showEntryScoped && (
        <>
          <div className="w-full md:w-auto md:min-w-56">
            <ClientSelector
              id="report-client"
              label="Client"
              scope={ALL_CLIENTS_SCOPE}
              valueKey="match_id"
              filter={(client) => clientsWithTime.has(client.match_id)}
              showAllOption
              value={filters.clientRecordId === null ? ALL_CLIENTS : String(filters.clientRecordId)}
              onChange={(recordId) => set('clientRecordId', recordId === ALL_CLIENTS ? null : Number(recordId))}
              selectedLabel={selectedClient?.clientName ?? (filters.clientRecordId === null
                ? undefined
                : `Client ${filters.clientRecordId}`)}
              placeholder="Any client"
            />
          </div>

          <div className="w-full md:w-auto md:min-w-56">
            <ComboSelect
              label="Category"
              options={categoryOptions}
              recentIds={[]}
              value={filters.categoryId ?? ANY}
              onChange={(id) => set('categoryId', id === ANY ? null : id)}
              placeholder="Any category"
            />
          </div>

          <label className="w-full md:w-auto md:min-w-40">
            <span className={labelClass}>Billable</span>
            <select
              className={`${selectClass} w-full`}
              value={filters.billable}
              onChange={(event) => set(
                'billable', event.target.value as ReportFilterState['billable'],
              )}
            >
              <option value="">Any</option>
              <option value="true">Billable only</option>
              <option value="false">Nonbillable only</option>
            </select>
          </label>
        </>
      )}

      {view === 'paid-leave' && options?.capabilities.canViewCost === true && (
        <label className="flex items-center gap-2 pb-2 text-sm text-gray-700 dark:text-gray-300">
          <input
            type="checkbox"
            checked={filters.includeCost}
            className="rounded border-gray-300 text-[#346ED9] focus:ring-[#346ED9]
                       dark:border-gray-600 dark:text-[#4A88FB] dark:focus:ring-[#4A88FB]"
            onChange={(event) => set('includeCost', event.target.checked)}
          />
          Include cost columns
        </label>
      )}
    </div>
  );
}
