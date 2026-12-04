// apps/client/src/modules/shared/WebsiteSelector.tsx
import React, { useEffect, useState } from 'react';
import type { FilterScope, FilterWebsiteOption } from '@argos/types';
import { Combobox, FormField } from '@/components/ui';
import type { DropdownOption } from '@/components/ui';
import { useBaseFilters } from '@/contexts/BaseFiltersContext';
import env from '@/config/env';
import { scopeQueryString } from './filterScope';

interface WebsiteSelectorProps {
  /** Applied to the wrapper (label + field). */
  className?: string;
  /** With onChange, the selector is controlled; otherwise it reads and writes BaseFiltersContext. */
  value?: string;
  onChange?: (websiteId: string) => void;
  /** The client whose websites to list; falls back to the shared selection when empty. */
  clientId?: string;
  /** Never offer "All Websites". */
  disableAllOption?: boolean;
  /**
   * With `disableAllOption`, pick the first website instead of leaving the field
   * empty when the client has several. For screens that cannot show anything
   * until one specific site is chosen.
   */
  autoSelectFirst?: boolean;
  /** Locks the field; with client 'ALL' it shows (and selects) "All Websites". */
  disabled?: boolean;
  /** Narrows the list on the server (data source, websites without services). */
  scope?: FilterScope;
  /** Field label; `null` hides it (the field is then named "Website" for screen readers). */
  label?: React.ReactNode;
  placeholder?: string;
  invalid?: boolean;
  id?: string;
  /** Shown when the current value isn't in the loaded list, so it is never blanked. */
  selectedLabel?: string;
  /** Names the field inside the trigger ("Website: …"), for a row with no visible labels. */
  triggerPrefix?: string;
  /** Called with the full selected website (null for "All Websites"), alongside onChange / the context update. */
  onSelectOption?: (option: FilterWebsiteOption | null) => void;
  /** Called with the loaded list, e.g. to show the current website's name elsewhere. */
  onOptionsLoaded?: (websites: FilterWebsiteOption[]) => void;
}

const ALL_WEBSITES: DropdownOption = { value: 'ALL', label: 'All Websites' };

/** The shared, searchable website picker for the selected client. */
const WebsiteSelector: React.FC<WebsiteSelectorProps> = ({
  className = '',
  value,
  onChange,
  clientId: propClientId,
  disableAllOption = false,
  autoSelectFirst = false,
  disabled: propDisabled = false,
  scope,
  label = 'Website',
  placeholder = 'Select a website',
  invalid = false,
  id,
  selectedLabel,
  triggerPrefix,
  onSelectOption,
  onOptionsLoaded,
}) => {
  const { state, dispatch } = useBaseFilters();
  const [websites, setWebsites] = useState<FilterWebsiteOption[]>([]);
  // Which client + scope `websites` was loaded for, so stale lists never drive auto-selection.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isControlled = value !== undefined && onChange !== undefined;
  const activeClientId = propClientId || state.clientId;
  const activeWebsiteId = isControlled ? value : state.websiteId;
  // A disabled field under "All Clients" can only mean "All Websites"; nothing to fetch.
  const allOnly = propDisabled && activeClientId === 'ALL';

  const query = scopeQueryString(scope);
  const requestKey = `${activeClientId}${query}`;

  // Load the client's websites whenever the client or scope changes.
  useEffect(() => {
    if (!activeClientId || allOnly) {
      setWebsites([]);
      setLoadedFor(null);
      setIsLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    const fetchWebsites = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const response = await fetch(`${env.API_URL}/api/shared/filters/clients/${activeClientId}/websites${query}`, {
          credentials: 'include',
        });

        if (!response.ok) {
          throw new Error('Failed to fetch websites');
        }

        const data = await response.json();
        if (data.success) {
          if (cancelled) return;
          setWebsites(Array.isArray(data.data) ? data.data : []);
          setLoadedFor(`${activeClientId}${query}`);
        } else {
          throw new Error(data.error || 'Invalid website data format');
        }
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'An error occurred');
        console.error('Error fetching websites:', err);
        setWebsites([]);
        setLoadedFor(null);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    fetchWebsites();
    return () => {
      cancelled = true;
    };
  }, [activeClientId, allOnly, query]);

  // Shared-state mode keeps the selection valid: cleared with no client, "All Websites" under
  // a locked "All Clients", and otherwise the only website, or "All Websites" when there are several.
  useEffect(() => {
    if (isControlled) return;
    if (!activeClientId) {
      if (state.websiteId) dispatch({ type: 'SET_WEBSITE', payload: '' });
      return;
    }
    if (allOnly) {
      if (state.websiteId !== 'ALL') dispatch({ type: 'SET_WEBSITE', payload: 'ALL' });
      return;
    }
    if (loadedFor !== requestKey || activeWebsiteId) return;
    const [only] = websites;
    if (websites.length === 1 && only) {
      dispatch({ type: 'SET_WEBSITE', payload: only.id });
    } else if (websites.length > 1 && !disableAllOption) {
      dispatch({ type: 'SET_WEBSITE', payload: 'ALL' });
    } else if (websites.length > 1 && disableAllOption && autoSelectFirst) {
      dispatch({ type: 'SET_WEBSITE', payload: websites[0]!.id });
    }
  }, [isControlled, activeClientId, allOnly, state.websiteId, activeWebsiteId, loadedFor, requestKey, websites, disableAllOption, autoSelectFirst, dispatch]);

  useEffect(() => {
    onOptionsLoaded?.(websites);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the list is what matters, not the callback's identity
  }, [websites]);

  const websiteOptions: DropdownOption[] = websites.map((website) => ({ value: website.id, label: website.name }));
  const options: DropdownOption[] = allOnly
    ? [ALL_WEBSITES]
    : disableAllOption || websiteOptions.length <= 1
      ? websiteOptions
      : [ALL_WEBSITES, ...websiteOptions];

  const handleWebsiteChange = (newWebsiteId: string) => {
    if (isControlled) {
      onChange(newWebsiteId);
    } else {
      dispatch({ type: 'SET_WEBSITE', payload: newWebsiteId });
    }
    onSelectOption?.(websites.find((website) => website.id === newWebsiteId) ?? null);
  };

  const shownPlaceholder = isLoading
    ? 'Loading websites...'
    : error
      ? 'Error loading websites'
      : activeClientId && !allOnly && loadedFor === requestKey && websites.length === 0
        ? 'No websites available'
        : placeholder;

  return (
    <FormField
      label={label}
      htmlFor={id}
      error={error && !propDisabled ? error : undefined}
      className={className}
    >
      {(field) => (
        <Combobox
          id={field.id}
          aria-label={label === null ? 'Website' : undefined}
          aria-describedby={field.describedBy}
          options={options}
          value={activeWebsiteId || ''}
          onChange={handleWebsiteChange}
          selectedLabel={selectedLabel}
          triggerPrefix={triggerPrefix}
          placeholder={shownPlaceholder}
          searchPlaceholder="Search websites..."
          emptyMessage="No websites found"
          loading={isLoading}
          disabled={propDisabled || !activeClientId}
          invalid={invalid}
        />
      )}
    </FormField>
  );
};

export default WebsiteSelector;
