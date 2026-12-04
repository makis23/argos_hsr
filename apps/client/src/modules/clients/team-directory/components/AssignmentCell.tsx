// apps/client/src/modules/clients/team-directory/components/AssignmentCell.tsx
import { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { TeamAssignableUser, TeamRole } from '@argos/types';
import { Check, ChevronDown, Loader2, AlertCircle } from 'lucide-react';

interface Props {
  role: TeamRole;
  name: string | null;
  slackId: string | null;
  users: TeamAssignableUser[];
  editable: boolean;
  onSave: (slackId: string | null) => Promise<void>;
}

const DROPDOWN_WIDTH = 240;
const DROPDOWN_MAX_HEIGHT = 280;

export default function AssignmentCell({ role, name, slackId, users, editable, onSave }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [coords, setCoords] = useState({ top: 0, left: 0 });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const position = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const left = Math.min(rect.left, window.innerWidth - DROPDOWN_WIDTH - 8);
    const spaceBelow = window.innerHeight - rect.bottom;
    const top =
      spaceBelow < DROPDOWN_MAX_HEIGHT && rect.top > spaceBelow
        ? Math.max(8, rect.top - Math.min(DROPDOWN_MAX_HEIGHT, rect.top - 8))
        : rect.bottom + 4;
    setCoords({ top, left: Math.max(8, left) });
  }, []);

  useLayoutEffect(() => {
    if (open) position();
  }, [open, position]);

  useEffect(() => {
    if (!open) return;

    // The table scrolls, so reposition (rather than reparent) while open.
    const onScrollOrResize = () => position();
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);

    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);

    searchRef.current?.focus();

    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, position]);

  // Clear the transient "saved" check mark.
  useEffect(() => {
    if (!savedAt) return;
    const timer = window.setTimeout(() => setSavedAt(0), 2000);
    return () => window.clearTimeout(timer);
  }, [savedAt]);

  if (!editable) {
    return (
      <td className="px-3 py-1.5 text-xs text-gray-700 dark:text-gray-300 whitespace-nowrap">
        {name ?? '--'}
      </td>
    );
  }

  const handleSelect = async (nextSlackId: string | null) => {
    setOpen(false);
    setQuery('');
    if (nextSlackId === slackId) return;

    setSaving(true);
    setError(null);
    try {
      await onSave(nextSlackId);
      setSavedAt(Date.now());
    } catch (e: any) {
      setError(e?.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const normalizedQuery = query.trim().toLowerCase();
  const filteredUsers = normalizedQuery
    ? users.filter(user => user.name.toLowerCase().includes(normalizedQuery))
    : users;

  return (
    <td className="px-3 py-1.5 text-xs whitespace-nowrap">
      <button
        ref={triggerRef}
        onClick={() => setOpen(v => !v)}
        disabled={saving}
        title={error ?? 'Click to reassign'}
        className={`group inline-flex items-center gap-1 rounded px-1.5 py-0.5 -mx-1.5 max-w-full text-left transition-colors hover:bg-gray-100 dark:hover:bg-gray-700/60 focus:outline-none focus:ring-2 focus:ring-brand-primary/40 ${
          error ? 'text-red-600 dark:text-red-400' : 'text-gray-700 dark:text-gray-300'
        }`}
      >
        <span className="truncate">{name ?? '--'}</span>
        {saving ? (
          <Loader2 className="w-3 h-3 animate-spin flex-shrink-0 text-gray-400" />
        ) : error ? (
          <AlertCircle className="w-3 h-3 flex-shrink-0" />
        ) : savedAt ? (
          <Check className="w-3 h-3 flex-shrink-0 text-green-500" />
        ) : (
          <ChevronDown className="w-3 h-3 flex-shrink-0 opacity-0 group-hover:opacity-40 transition-opacity" />
        )}
      </button>

      {open &&
        createPortal(
          <div
            ref={panelRef}
            style={{ top: coords.top, left: coords.left, width: DROPDOWN_WIDTH }}
            className="fixed z-50 rounded-md border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-lg"
          >
            <div className="p-2 border-b border-gray-100 dark:border-gray-800">
              <input
                ref={searchRef}
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Search people..."
                className="w-full rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-2 py-1 text-xs text-gray-800 dark:text-gray-200 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-brand-primary/40"
              />
            </div>

            <div className="max-h-56 overflow-auto py-1">
              <button
                onClick={() => handleSelect(null)}
                className="w-full text-left px-3 py-1.5 text-xs text-gray-500 dark:text-gray-400 italic hover:bg-gray-100 dark:hover:bg-gray-800"
              >
                Unassigned
                {role === 'productDataAnalyst' && (
                  <span className="block not-italic text-[10px] text-gray-400 dark:text-gray-500">
                    also turns the PD status dot grey
                  </span>
                )}
              </button>

              {filteredUsers.map(user => (
                <button
                  key={user.slackId}
                  onClick={() => handleSelect(user.slackId)}
                  className={`w-full text-left px-3 py-1.5 text-xs hover:bg-gray-100 dark:hover:bg-gray-800 flex items-center justify-between gap-2 ${
                    user.slackId === slackId
                      ? 'text-brand-primary font-medium'
                      : 'text-gray-700 dark:text-gray-300'
                  }`}
                >
                  <span className="truncate">{user.name}</span>
                  {user.slackId === slackId && <Check className="w-3 h-3 flex-shrink-0" />}
                </button>
              ))}

              {filteredUsers.length === 0 && (
                <div className="px-3 py-2 text-xs text-gray-400 dark:text-gray-500">
                  No matching people
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </td>
  );
}
