// apps/client/src/modules/clients/client-forecasts/components/ForecastFilterBar.tsx
import ClientSelector from '../../../shared/ClientSelector';
import DateRangeSelector from '../../../shared/DateRangeSelector';
import { labelClass, selectClass } from '../../../time/shared/timeStyles';
import type { FilterScope, ForecastFilters } from '@argos/types';

/** Every client, every status — the same list `options.clients` carried. */
const ALL_CLIENTS_SCOPE: FilterScope = { status: 'all' };

/** ClientSelector's "All Clients" value, which the filters store as null. */
const ALL_CLIENTS = 'ALL';


interface ForecastFilterBarProps {
  filters: ForecastFilters;
  onChange: (filters: ForecastFilters) => void;
  services: string[];
}

export default function ForecastFilterBar({
  filters, onChange, services,
}: ForecastFilterBarProps) {

  return (
    <div className="flex flex-wrap items-end gap-4">
      <div className="w-64">
        <ClientSelector
          id="forecast-client"
          label="Client"
          scope={ALL_CLIENTS_SCOPE}
          valueKey="match_id"
          showAllOption
          value={filters.clientRecordId === null ? ALL_CLIENTS : String(filters.clientRecordId)}
          onChange={(recordId) => onChange({
            ...filters,
            clientRecordId: recordId === ALL_CLIENTS ? null : Number(recordId),
          })}
        />
      </div>

      <DateRangeSelector
        value={{ startDate: filters.startDate, endDate: filters.endDate }}
        onChange={({ startDate, endDate }) => onChange({ ...filters, startDate, endDate })}
      />

      <div>
        <label className={labelClass}>Service</label>
        <select
          className={selectClass}
          value={filters.service ?? ''}
          onChange={(event) => onChange({
            ...filters,
            service: event.target.value === '' ? null : event.target.value,
          })}
        >
          <option value="">Any service</option>
          {services.map((service) => (
            <option key={service} value={service}>{service}</option>
          ))}
        </select>
      </div>

      <div>
        <label className={labelClass}>Client status</label>
        <select
          className={selectClass}
          value={filters.status}
          onChange={(event) => onChange({
            ...filters,
            status: event.target.value as ForecastFilters['status'],
          })}
        >
          <option value="Active">Active</option>
          <option value="Inactive">Inactive</option>
          <option value="Any">Any</option>
        </select>
      </div>

      <label className="flex items-center gap-2 pb-2.5 text-sm text-gray-700 dark:text-gray-300">
        <input
          type="checkbox"
          checked={filters.showSuperseded}
          onChange={(event) => onChange({ ...filters, showSuperseded: event.target.checked })}
          className="focus:outline-none focus:ring-2 focus:ring-[#346ED9] dark:focus:ring-[#4A88FB]"
        />
        Show superseded loads
      </label>
    </div>
  );
}
