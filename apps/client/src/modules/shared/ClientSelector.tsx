// apps/client/src/modules/shared/ClientSelector.tsx
import React, { useEffect, useRef, useState } from 'react';
import type { FilterClientOption, FilterScope } from '@argos/types';
import { Combobox, FormField } from '@/components/ui';
import type { DropdownOption, DropdownOptionGroup } from '@/components/ui';
import { useBaseFilters } from '@/contexts/BaseFiltersContext';
import env from '@/config/env';
import { scopeQueryString } from './filterScope';

interface ClientSelectorProps {
  /** Applied to the wrapper (label + field). */
  className?: string;
  /** With onChange, the selector is controlled; otherwise it reads and writes BaseFiltersContext. */
  value?: string;
  onChange?: (clientId: string) => void;
  /** Adds "All Clients" (value 'ALL') at the top. */
  showAllOption?: boolean;
  disabled?: boolean;
  /** Narrows the list on the server (status, entity types, data source, websites). */
  scope?: FilterScope;
  /** Which field is the value: clients.id (default) or clients.record_id (`match_id`), which time tracking and forecasts store. */
  valueKey?: 'id' | 'match_id';
  /** Client-side narrowing after the fetch, for module-specific rules. */
  filter?: (client: FilterClientOption) => boolean;
  /** Field label; `null` hides it (the field is then named "Client" for screen readers). */
  label?: React.ReactNode;
  placeholder?: string;
  invalid?: boolean;
  id?: string;
  /** Shown when the current value isn't in the loaded list, so it is never blanked. */
  selectedLabel?: string;
  /** Names the field inside the trigger ("Client: …"), for a row with no visible labels. */
  triggerPrefix?: string;
  /** Called with the full selected client (null for "All Clients"), alongside onChange / the context update. */
  onSelectOption?: (option: FilterClientOption | null) => void;
  /** Values (per `valueKey`) listed first under a "Recent" heading, e.g. the clients a user logged time to lately. */
  pinned?: string[];
  /** Values (per `valueKey`) listed above everything under a "My clients" heading, e.g. the clients a user holds a role on. */
  assigned?: string[];
  /** Called with the loaded list (after `filter`), e.g. to resolve a stored name to its id. */
  onOptionsLoaded?: (clients: FilterClientOption[]) => void;
}

const ALL_CLIENTS: DropdownOption = { value: 'ALL', label: 'All Clients' };

/** The shared, searchable client picker every module uses. */
const ClientSelector: React.FC<ClientSelectorProps> = ({
  className = '',
  value,
  onChange,
  showAllOption = false,
  disabled = false,
  scope,
  valueKey = 'id',
  filter,
  label = 'Client',
  placeholder = 'Select a client',
  invalid = false,
  id,
  selectedLabel,
  triggerPrefix,
  onSelectOption,
  onOptionsLoaded,
  pinned,
  assigned,
}) => {
  const { state, dispatch } = useBaseFilters();
  const [clients, setClients] = useState<FilterClientOption[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isControlled = value !== undefined && onChange !== undefined;
  const activeClientId = isControlled ? value : state.clientId;

  // A string key, so a scope object rebuilt on every render doesn't refetch.
  const query = scopeQueryString(scope);

  useEffect(() => {
    let cancelled = false;
    const fetchClients = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const response = await fetch(`${env.API_URL}/api/shared/filters/clients${query}`, {
          credentials: 'include',
        });

        if (!response.ok) {
          throw new Error('Failed to fetch clients');
        }

        const data = await response.json();
        if (data.success && Array.isArray(data.data)) {
          if (!cancelled) setClients(data.data);
        } else {
          throw new Error('Invalid client data format');
        }
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'An error occurred');
        console.error('Error fetching clients:', err);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    fetchClients();
    return () => {
      cancelled = true;
    };
  }, [query]);

  const keyOf = (client: FilterClientOption) => (valueKey === 'match_id' ? String(client.match_id) : client.id);
  const visibleClients = filter ? clients.filter(filter) : clients;

  // Ref, so an inline callback doesn't re-fire on every render; fires once per loaded list.
  const onOptionsLoadedRef = useRef(onOptionsLoaded);
  onOptionsLoadedRef.current = onOptionsLoaded;
  useEffect(() => {
    if (clients.length) onOptionsLoadedRef.current?.(filter ? clients.filter(filter) : clients);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `filter` is often inline; the list is what matters
  }, [clients]);

  const clientOptions: DropdownOption[] = visibleClients.map((client) => ({ value: keyOf(client), label: client.name }));
  const allOptions = showAllOption ? [ALL_CLIENTS, ...clientOptions] : clientOptions;
  const optionsFor = (keys: string[] | undefined, skip: Set<string>) => (keys ?? [])
    .filter((key) => !skip.has(key))
    .map((key) => clientOptions.find((option) => option.value === key))
    .filter((option): option is DropdownOption => option !== undefined);
  const mine = optionsFor(assigned, new Set());
  // A client already under "My clients" is not repeated under "Recent".
  const recent = optionsFor(pinned, new Set(mine.map((option) => option.value)));
  const groups: DropdownOptionGroup[] = [
    ...(mine.length ? [{ label: 'My clients', options: mine }] : []),
    ...(recent.length ? [{ label: 'Recent', options: recent }] : []),
  ];
  const options: DropdownOption[] | DropdownOptionGroup[] = groups.length
    ? [...groups, { label: 'All clients', options: allOptions }]
    : allOptions;

  const handleClientSelect = (clientId: string) => {
    if (isControlled) {
      onChange(clientId);
    } else {
      dispatch({ type: 'SET_CLIENT', payload: clientId });
    }
    onSelectOption?.(visibleClients.find((client) => keyOf(client) === clientId) ?? null);
  };

  return (
    <FormField label={label} htmlFor={id} error={error ?? undefined} className={className}>
      {(field) => (
        <Combobox
          id={field.id}
          aria-label={label === null ? 'Client' : undefined}
          aria-describedby={field.describedBy}
          options={options}
          value={activeClientId}
          onChange={handleClientSelect}
          selectedLabel={selectedLabel}
          triggerPrefix={triggerPrefix}
          placeholder={isLoading ? 'Loading...' : placeholder}
          searchPlaceholder="Search clients..."
          emptyMessage={error ? 'Could not load clients' : 'No clients found'}
          loading={isLoading}
          disabled={disabled}
          invalid={invalid}
        />
      )}
    </FormField>
  );
};

export default ClientSelector;
