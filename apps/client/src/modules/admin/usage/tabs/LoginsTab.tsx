// apps/client/src/modules/admin/usage/tabs/LoginsTab.tsx
//
// What survives of the Session Monitor. A login is a seven-day cookie, which
// is why nothing here is presented as a measure of use — but revoking one is
// still a real administrative need.

import React, { useCallback, useEffect, useState } from 'react';
import type { UsageLogin } from '@argos/types';
import Loading from '@/components/ui/Loading';
import { usageApi } from '../usageApi';
import { formatRelative } from '../usageTheme';
import { EmptyState, ErrorNote, Panel, TableShell } from '../components/Primitives';

export const LoginsTab: React.FC = () => {
  const [logins, setLogins] = useState<UsageLogin[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [revoking, setRevoking] = useState<number | null>(null);
  const [confirming, setConfirming] = useState<number | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    usageApi
      .logins()
      .then(setLogins)
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(load, [load]);

  const revoke = async (sessionId: number): Promise<void> => {
    setRevoking(sessionId);
    setError(null);
    try {
      await usageApi.revokeLogin(sessionId);
      setLogins((current) => (current ?? []).filter((l) => l.id !== sessionId));
      setConfirming(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRevoking(null);
    }
  };

  if (loading) return <Loading />;

  return (
    <div className="space-y-4">
      {error && <ErrorNote message={error} />}
      <Panel
        title="Open logins"
        subtitle="A login lasts seven days. It is not a measure of use — see the other tabs for that."
      >
        {!logins || logins.length === 0 ? (
          <EmptyState>No open logins.</EmptyState>
        ) : (
          <TableShell
            headers={
              <>
                <th className="px-4 py-2 font-medium">Person</th>
                <th className="px-4 py-2 font-medium">Signed in</th>
                <th className="px-4 py-2 font-medium">Expires</th>
                <th className="px-4 py-2 text-right font-medium">Action</th>
              </>
            }
          >
            {logins.map((login) => (
              <tr key={login.id} className="text-gray-700 dark:text-gray-200">
                <td className="px-4 py-2">
                  <div>{login.name || login.email}</div>
                  {login.name && (
                    <div className="text-xs text-gray-500 dark:text-gray-400">{login.email}</div>
                  )}
                </td>
                <td className="px-4 py-2 text-gray-500 dark:text-gray-400">
                  {formatRelative(login.createdAt)}
                </td>
                <td className="px-4 py-2 tabular-nums text-gray-500 dark:text-gray-400">
                  {login.expiresAt ? login.expiresAt.slice(0, 10) : '—'}
                </td>
                <td className="px-4 py-2 text-right">
                  {confirming === login.id ? (
                    <span className="inline-flex items-center gap-2">
                      <span className="text-xs text-gray-500 dark:text-gray-400">
                        Sign this person out?
                      </span>
                      <button
                        type="button"
                        onClick={() => void revoke(login.id)}
                        disabled={revoking === login.id}
                        className="rounded border border-red-300 px-2 py-1 text-xs text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950"
                      >
                        {revoking === login.id ? 'Revoking…' : 'Revoke'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirming(null)}
                        className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-800"
                      >
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirming(login.id)}
                      className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-800"
                    >
                      Revoke
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </TableShell>
        )}
      </Panel>
    </div>
  );
};

export default LoginsTab;
