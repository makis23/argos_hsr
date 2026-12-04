// apps/client/src/modules/issue-center/IssueCenterScope.tsx
import React, { createContext, useContext, useMemo, useState } from 'react';
import { useBaseFilters } from '@/contexts/BaseFiltersContext';
import type { ClientWebsitePair } from '@argos/types';
import { ALL_CLIENTS } from '@/modules/shared/ClientWebsiteSelector';

/**
 * Issue Center's "All Clients" mode, kept out of BaseFiltersContext on purpose.
 *
 * The shared context has never carried `clientId === 'ALL'` — the two screens
 * that offer an All Clients option both drive it from their own local state.
 * Forty-six screens read the shared selection and several guard on truthiness
 * (`if (!state.clientId)`), so an 'ALL' written there would be treated as a real
 * client id and follow the reader out of Issue Center through localStorage.
 *
 * So the mode lives here. Picking a specific website still writes the real
 * client and website into the shared context, which keeps every other screen in
 * step; picking All Clients only changes what Issue Center asks for.
 */
interface Scope {
  /** True when the reader is looking across every website. */
  allClients: boolean;
  /** The website to scope queries by, or undefined under All Clients. */
  websiteId: string | undefined;
  /** What the selector shows: `ALL` or `clientId:websiteId`. */
  value: string;
  /** "Client · website" for the selected pair, or null under All Clients. */
  websiteLabel: string | null;
  selectAll: () => void;
  selectPair: (pair: ClientWebsitePair) => void;
}

const ScopeContext = createContext<Scope | null>(null);

// Each screen mounts its own provider, so the mode is persisted for the tab
// rather than held in one place: navigating between Issue Center screens keeps
// All Clients selected. sessionStorage, not localStorage — it belongs to this
// visit, not to the browser forever.
const MODE_KEY = 'argos-issue-center-all-clients';
const LABEL_KEY = 'argos-issue-center-scope-label';

const read = (key: string): string | null => {
  try {
    return sessionStorage.getItem(key);
  } catch {
    // Private windows and blocked site data throw; the default is fine.
    return null;
  }
};

const write = (key: string, value: string | null) => {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // Not being able to remember the mode is not worth failing a render over.
  }
};

export const IssueCenterScopeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { state, dispatch } = useBaseFilters();
  // Remembered from the selection, so a screen can name the site without
  // re-fetching the client list to look it up. Stored with the website it names:
  // another screen can change the shared website, and the label must not
  // outlive it.
  const [label, setLabelState] = useState<{ websiteId: string; text: string } | null>(() => {
    try {
      return JSON.parse(read(LABEL_KEY) ?? 'null');
    } catch {
      return null;
    }
  });
  const setLabel = (next: { websiteId: string; text: string }) => {
    setLabelState(next);
    write(LABEL_KEY, JSON.stringify(next));
  };
  // Default to All Clients, so Issue Center opens on everything rather than on
  // whatever website another screen happened to leave selected.
  const [allClients, setAllClientsState] = useState(() => read(MODE_KEY) !== 'false');
  const setAllClients = (next: boolean) => {
    setAllClientsState(next);
    write(MODE_KEY, String(next));
  };

  const scope = useMemo<Scope>(
    () => ({
      allClients,
      websiteId: allClients ? undefined : state.websiteId || undefined,
      value: allClients ? ALL_CLIENTS : `${state.clientId}:${state.websiteId}`,
      websiteLabel:
        !allClients && label?.websiteId === state.websiteId ? label.text : null,
      selectAll: () => setAllClients(true),
      selectPair: (pair) => {
        setAllClients(false);
        setLabel({ websiteId: pair.websiteId, text: `${pair.clientName} · ${pair.websiteName}` });
        // SET_CLIENT clears the website, so the website is set after it.
        dispatch({ type: 'SET_CLIENT', payload: pair.clientId });
        dispatch({ type: 'SET_WEBSITE', payload: pair.websiteId });
      },
    }),
    [allClients, label, state.clientId, state.websiteId, dispatch],
  );

  return <ScopeContext.Provider value={scope}>{children}</ScopeContext.Provider>;
};

export function useIssueCenterScope(): Scope {
  const scope = useContext(ScopeContext);
  if (!scope) throw new Error('useIssueCenterScope must be used inside IssueCenterScopeProvider');
  return scope;
}

/** Wraps a screen so every Issue Center page shares one scope. */
export function withIssueCenterScope<P extends object>(
  Screen: React.ComponentType<P>,
): React.FC<P> {
  const Wrapped: React.FC<P> = (props) => (
    <IssueCenterScopeProvider>
      <Screen {...props} />
    </IssueCenterScopeProvider>
  );
  Wrapped.displayName = `withIssueCenterScope(${Screen.displayName ?? Screen.name})`;
  return Wrapped;
}
