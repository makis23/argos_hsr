// apps/client/src/modules/time/profiles/TimeProfiles.tsx
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type {
  AssignableUser,
  ProfileWithRate,
  ProfileRateView,
  TimeProfile,
  TimeProfileRate,
  TimeSetupPayload,
  SortAccessor,
} from '@argos/types';
import {
  AlertCircle, Check, ChevronDown, ChevronRight, Lock, Pencil, Plus, Users, X,
} from 'lucide-react';
import { getJson, sendJson } from '../apiClient';
import RateHistory from './RateHistory';
import {
  inputClass, labelClass, linkButtonClass, primaryButtonClass, secondaryButtonClass, selectClass,
} from '../shared/timeStyles';
import SortableHeader from '../shared/SortableHeader';
import { useTableSort } from '../shared/useTableSort';

/** Table cell padding, local because `timeStyles` carries no table tokens. */
const cell = 'px-3 py-2 text-sm text-gray-700 dark:text-gray-300';
const checkboxClass = 'focus:outline-none focus:ring-2 focus:ring-[#346ED9] dark:focus:ring-[#4A88FB]';
/** The one button here with no `timeStyles` equivalent — a larger primary used
 *  by the new-profile form. Kept local, but raised to the same 44px-friendly
 *  height as the shared set so it does not stand out beside them. */
const primaryButtonLgClass = 'inline-flex items-center gap-1 rounded bg-[#346ED9] px-3 py-2.5 text-sm text-white '
  + 'disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-[#346ED9] focus:ring-offset-1 '
  + 'dark:bg-[#4A88FB] dark:focus:ring-[#4A88FB]';

/** Today, in browser-local time, formatted 'YYYY-MM-DD'. Built from local
 *  components rather than `toISOString()` for the same reason the server's
 *  `localToday.ts` is — the UTC-instant string shifts the calendar date back
 *  a day in any positive-UTC-offset timezone. This is a display hint only;
 *  it never feeds the rate lookup itself. */
function todayLocal(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatRate(effectiveRate: ProfileRateView | null): string {
  if (effectiveRate === null) return 'No rate yet';
  const hasCost = 'costRate' in effectiveRate && 'billableRate' in effectiveRate;
  if (!hasCost) return `${effectiveRate.roleName} (cost hidden)`;
  return `${effectiveRate.roleName} — $${effectiveRate.costRate!.toFixed(2)} cost / `
    + `$${effectiveRate.billableRate!.toFixed(2)} bill`;
}

/**
 * The hint shown under "No rate yet" naming the earliest future-dated rate,
 * so a launch rate dated at go-live doesn't read as a failed save (rates are
 * effective from go-live only — the lookup semantics are unchanged; this only
 * explains the null result). A convenience only: if this caller cannot view
 * rates, or the request fails, it renders nothing rather than an error.
 */
function NoRateHint({ profileId }: { profileId: number }) {
  const [effectiveFrom, setEffectiveFrom] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const today = todayLocal();
    getJson<TimeProfileRate[]>(`/admin/profiles/${profileId}/rates`)
      .then((rates) => {
        if (cancelled) return;
        const future = rates.filter((r) => r.effectiveFrom > today);
        const earliest = future.reduce<TimeProfileRate | null>(
          (soonest, r) => (soonest === null || r.effectiveFrom < soonest.effectiveFrom ? r : soonest),
          null,
        );
        if (earliest) setEffectiveFrom(earliest.effectiveFrom);
      })
      .catch(() => { /* hint only — nothing to show on failure */ });
    return () => { cancelled = true; };
  }, [profileId]);

  if (effectiveFrom === null) return null;
  return (
    <div className="mt-1 text-xs text-amber-700 dark:text-amber-400">
      A rate is scheduled to take effect {effectiveFrom}.
    </div>
  );
}

export default function TimeProfiles() {
  const [access, setAccess] = useState<'checking' | 'denied' | 'granted'>('checking');
  const [profiles, setProfiles] = useState<ProfileWithRate[]>([]);
  const [users, setUsers] = useState<AssignableUser[]>([]);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  function reload() {
    setLoading(true);
    setLoadError(null);
    getJson<ProfileWithRate[]>('/admin/profiles')
      .then((data) => setProfiles(data))
      .catch((err) => setLoadError(err instanceof Error ? err.message : 'Failed to load profiles'))
      .finally(() => setLoading(false));
  }

  // The profile screen is admin-only start to finish. Rather than let a
  // team member's request 403 and render as an error card, the same
  // server-supplied `canManage` flag TimeSetup.tsx uses (from /setup) is
  // checked first, so the UI never infers permission from a failed write.
  useEffect(() => {
    let cancelled = false;
    getJson<TimeSetupPayload>('/setup')
      .then((payload) => {
        if (cancelled) return;
        setAccess(payload.canManage ? 'granted' : 'denied');
        if (!payload.canManage) setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setAccess('denied');
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (access !== 'granted') return;
    reload();
    getJson<AssignableUser[]>('/admin/assignable-users')
      .then((data) => setUsers(data))
      .catch((err) => setUsersError(err instanceof Error ? err.message : 'Failed to load users'));
  }, [access]);

  const linkedUserIds = useMemo(
    () => new Set(profiles.map((p) => p.profile.userId).filter((id): id is number => id !== null)),
    [profiles],
  );

  const usersById = useMemo(() => {
    const map = new Map<number, AssignableUser>();
    users.forEach((u) => map.set(u.id, u));
    return map;
  }, [users]);

  function userLabel(userId: number | null): string {
    if (userId === null) return '— (no linked user)';
    const user = usersById.get(userId);
    if (!user) return `User #${userId}`;
    return user.name && user.name.trim() !== '' ? user.name : user.email;
  }

  // Sorted on the same text the cell shows, so "Linked user" orders by the
  // name a person is reading rather than by the underlying id — including the
  // "— (no linked user)" placeholder, which `userLabel` returns for a null
  // link and which therefore sorts as its own group rather than as a blank.
  const accessors: Record<string, SortAccessor<ProfileWithRate>> = {
    displayName: ({ profile }) => profile.displayName,
    userId: ({ profile }) => userLabel(profile.userId),
    timezone: ({ profile }) => profile.timezone,
    isPaidHourly: ({ profile }) => profile.isPaidHourly,
    isActive: ({ profile }) => profile.isActive,
    trackingStartDate: ({ profile }) => profile.trackingStartDate,
    // The cost rate the row displays. Undefined when this viewer may not see
    // cost, which the hook sorts last rather than as zero.
    effectiveRate: ({ effectiveRate }) => effectiveRate?.costRate ?? null,
  };
  const { sortedRows, sort, toggle } = useTableSort(profiles, accessors);

  if (access === 'checking') {
    return <div className="p-6 text-gray-600 dark:text-gray-300">Loading…</div>;
  }

  if (access === 'denied') {
    return (
      <div className="p-6">
        <div className="flex items-start gap-3 rounded-lg border border-gray-200 bg-gray-50 p-4
                        dark:border-gray-700 dark:bg-gray-800/50">
          <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#346ED9] dark:text-[#4A88FB]" />
          <div>
            <p className="font-medium text-gray-900 dark:text-gray-50">Time administrators only</p>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              This screen manages profiles and pay rates. If you need a change here, ask a time administrator.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (loading) {
    return <div className="p-6 text-gray-600 dark:text-gray-300">Loading…</div>;
  }

  if (loadError) {
    return (
      <div className="p-6">
        <div className="flex items-start gap-3 rounded-lg border border-red-300 bg-red-50 p-4
                        dark:border-red-800 dark:bg-red-950">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
          <div>
            <p className="font-medium text-red-800 dark:text-red-200">Could not load profiles</p>
            <p className="text-sm text-red-700 dark:text-red-300">{loadError}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 space-y-8">
      <header className="flex items-center gap-3">
        <Users className="h-6 w-6 text-[#346ED9] dark:text-[#4A88FB]" />
        <div>
          <h1 className="text-xl font-semibold text-gray-900 dark:text-gray-50">Profiles and rates</h1>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Who is tracked, at what timezone and rate. Cost and billable figures live only here —
            never in a spreadsheet.
          </p>
        </div>
      </header>

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
          Profiles ({profiles.length})
        </h2>
        {profiles.length === 0 ? (
          <p className="text-sm text-gray-600 dark:text-gray-400">No profiles yet. Create one below.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
            <table className="min-w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-800">
                <tr>
                  {/* The expand chevron's column and Actions carry no value to
                      order by, so both stay plain headers. */}
                  <th className={`${cell} font-medium text-gray-700 dark:text-gray-200`}> </th>
                  <SortableHeader
                    column="displayName"
                    label="Name"
                    sort={sort}
                    onToggle={toggle}
                    className={`${cell} font-medium text-gray-700 dark:text-gray-200`}
                  />
                  <SortableHeader
                    column="userId"
                    label="Linked user"
                    sort={sort}
                    onToggle={toggle}
                    className={`${cell} font-medium text-gray-700 dark:text-gray-200`}
                  />
                  <SortableHeader
                    column="timezone"
                    label="Timezone"
                    sort={sort}
                    onToggle={toggle}
                    className={`${cell} font-medium text-gray-700 dark:text-gray-200`}
                  />
                  <SortableHeader
                    column="isPaidHourly"
                    label="Hourly"
                    sort={sort}
                    onToggle={toggle}
                    className={`${cell} font-medium text-gray-700 dark:text-gray-200`}
                  />
                  <SortableHeader
                    column="isActive"
                    label="Active"
                    sort={sort}
                    onToggle={toggle}
                    className={`${cell} font-medium text-gray-700 dark:text-gray-200`}
                  />
                  <SortableHeader
                    column="trackingStartDate"
                    label="Tracking start"
                    sort={sort}
                    onToggle={toggle}
                    className={`${cell} font-medium text-gray-700 dark:text-gray-200`}
                  />
                  <SortableHeader
                    column="effectiveRate"
                    label="Current rate"
                    sort={sort}
                    onToggle={toggle}
                    className={`${cell} font-medium text-gray-700 dark:text-gray-200`}
                  />
                  <th className={`${cell} font-medium text-gray-700 dark:text-gray-200`}>Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-700 bg-white dark:bg-gray-900">
                {sortedRows.map(({ profile, effectiveRate }) => (
                  <ProfileRow
                    key={profile.id}
                    profile={profile}
                    effectiveRate={effectiveRate}
                    userLabelText={userLabel(profile.userId)}
                    users={users}
                    linkedUserIds={linkedUserIds}
                    expanded={expandedId === profile.id}
                    onToggleExpand={() => setExpandedId((cur) => (cur === profile.id ? null : profile.id))}
                    onSaved={(updated) => setProfiles((cur) => cur.map((p) => (
                      p.profile.id === updated.id ? { ...p, profile: updated } : p
                    )))}
                    onRatesChanged={reload}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
          New profile
        </h2>
        <NewProfileForm
          users={users}
          usersError={usersError}
          linkedUserIds={linkedUserIds}
          onCreated={(created) => setProfiles((cur) => [...cur, { profile: created, effectiveRate: null }])}
        />
      </section>
    </div>
  );
}

function ProfileRow({
  profile, effectiveRate, userLabelText, users, linkedUserIds,
  expanded, onToggleExpand, onSaved, onRatesChanged,
}: {
  profile: TimeProfile;
  effectiveRate: ProfileRateView | null;
  userLabelText: string;
  users: AssignableUser[];
  linkedUserIds: Set<number>;
  expanded: boolean;
  onToggleExpand: () => void;
  onSaved: (updated: TimeProfile) => void;
  onRatesChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [timezone, setTimezone] = useState(profile.timezone);
  const [isPaidHourly, setIsPaidHourly] = useState(profile.isPaidHourly);
  const [isActive, setIsActive] = useState(profile.isActive);
  const [trackingStartDate, setTrackingStartDate] = useState(profile.trackingStartDate ?? '');
  // Only ever offered for an UNLINKED profile, and only ever sent when the
  // admin actually picks someone. The server refuses a second `userId` on an
  // already-linked profile, so sending the current value back unchanged on
  // every unrelated edit would turn every save into a 409.
  const [userId, setUserId] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canLinkUser = profile.userId === null;

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const updated = await sendJson<TimeProfile>(`/admin/profiles/${profile.id}`, 'PATCH', {
        ...(canLinkUser && userId !== '' ? { userId: Number(userId) } : {}),
        displayName,
        timezone,
        isPaidHourly,
        isActive,
        trackingStartDate: trackingStartDate.trim() === '' ? null : trackingStartDate,
      });
      onSaved(updated);
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <tr className="border-t border-gray-200 dark:border-gray-700">
        <td className={cell}>
          <button
            type="button"
            onClick={onToggleExpand}
            className="rounded text-gray-500 hover:text-[#346ED9] focus:outline-none focus:ring-2
                       focus:ring-[#346ED9] dark:text-gray-400 dark:hover:text-[#4A88FB] dark:focus:ring-[#4A88FB]"
            aria-label={expanded ? 'Collapse rate history' : 'Expand rate history'}
          >
            {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
        </td>
        {editing ? (
          <>
            <td className={cell}>
              <input className={inputClass} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
            </td>
            <td className={cell}>
              {canLinkUser ? (
                <select className={inputClass} value={userId} onChange={(e) => setUserId(e.target.value)}>
                  <option value="">— No linked user —</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id} disabled={linkedUserIds.has(u.id)}>
                      {(u.name && u.name.trim() !== '' ? u.name : u.email)}
                      {linkedUserIds.has(u.id) ? ' (already has a profile)' : ''}
                    </option>
                  ))}
                </select>
              ) : (
                // Linking is first-assignment only: once a profile points at
                // an account, moving it would carry that person's whole
                // history — and its cost — to someone else. The server
                // enforces this; the cell just does not offer it.
                userLabelText
              )}
            </td>
            <td className={cell}>
              <input className={inputClass} value={timezone} onChange={(e) => setTimezone(e.target.value)} />
            </td>
            <td className={cell}>
              <input
                type="checkbox"
                className={checkboxClass}
                checked={isPaidHourly}
                onChange={(e) => setIsPaidHourly(e.target.checked)}
              />
            </td>
            <td className={cell}>
              <input
                type="checkbox"
                className={checkboxClass}
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
              />
            </td>
            <td className={cell}>
              <input
                type="date"
                className={inputClass}
                value={trackingStartDate}
                onChange={(e) => setTrackingStartDate(e.target.value)}
              />
            </td>
            <td className={cell}>
              {formatRate(effectiveRate)}
              {effectiveRate === null && <NoRateHint profileId={profile.id} />}
            </td>
            <td className={cell}>
              <div className="flex items-center gap-1">
                <button type="button" disabled={saving} onClick={() => { void save(); }} className={primaryButtonClass}>
                  <Check className="h-3.5 w-3.5" /> Save
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => { setEditing(false); setError(null); }}
                  className={secondaryButtonClass}
                >
                  <X className="h-3.5 w-3.5" /> Cancel
                </button>
              </div>
              {error && <div className="mt-1 text-xs text-red-700 dark:text-red-300">{error}</div>}
            </td>
          </>
        ) : (
          <>
            <td className={cell}>{profile.displayName}</td>
            <td className={cell}>{userLabelText}</td>
            <td className={cell}>{profile.timezone}</td>
            <td className={cell}>{profile.isPaidHourly ? 'Yes' : 'No'}</td>
            <td className={cell}>
              {profile.isActive
                ? 'Yes'
                : <span className="text-amber-700 dark:text-amber-400">No — retired</span>}
            </td>
            <td className={cell}>{profile.trackingStartDate ?? '—'}</td>
            <td className={cell}>
              {formatRate(effectiveRate)}
              {effectiveRate === null && <NoRateHint profileId={profile.id} />}
            </td>
            <td className={cell}>
              <button type="button" onClick={() => setEditing(true)} className={linkButtonClass}>
                <Pencil className="h-3.5 w-3.5" /> Edit
              </button>
            </td>
          </>
        )}
      </tr>
      {expanded && (
        <tr className="border-t border-gray-200 dark:border-gray-700">
          <td className="p-3" colSpan={9}>
            <RateHistory profileId={profile.id} onChanged={onRatesChanged} />
          </td>
        </tr>
      )}
    </>
  );
}

function NewProfileForm({
  users, usersError, linkedUserIds, onCreated,
}: {
  users: AssignableUser[];
  usersError: string | null;
  linkedUserIds: Set<number>;
  onCreated: (created: TimeProfile) => void;
}) {
  const [userId, setUserId] = useState<string>('');
  const [displayName, setDisplayName] = useState('');
  const [timezone, setTimezone] = useState(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York',
  );
  const [isPaidHourly, setIsPaidHourly] = useState(false);
  const [trackingStartDate, setTrackingStartDate] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function selectUser(nextUserId: string) {
    setUserId(nextUserId);
    if (nextUserId === '' || displayName.trim() !== '') return;
    const user = users.find((u) => String(u.id) === nextUserId);
    if (user) setDisplayName(user.name && user.name.trim() !== '' ? user.name : user.email);
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (displayName.trim() === '') {
      setError('Display name is required');
      return;
    }
    setCreating(true);
    try {
      const created = await sendJson<TimeProfile>('/admin/profiles', 'POST', {
        userId: userId === '' ? null : Number(userId),
        displayName: displayName.trim(),
        timezone,
        isPaidHourly,
        trackingStartDate: trackingStartDate.trim() === '' ? null : trackingStartDate,
      });
      onCreated(created);
      setUserId('');
      setDisplayName('');
      setIsPaidHourly(false);
      setTrackingStartDate('');
    } catch (err) {
      // A 409 here means that user already has a profile.
      setError(err instanceof Error ? err.message : 'Create failed');
    } finally {
      setCreating(false);
    }
  }

  return (
    <form
      onSubmit={(e) => { void create(e); }}
      className="space-y-3 rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-900"
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label className={labelClass}>Argos user</label>
          <select className={`${selectClass} w-full`} value={userId} onChange={(e) => selectUser(e.target.value)}>
            <option value="">— No linked user (departed staff) —</option>
            {users.map((u) => (
              <option key={u.id} value={u.id} disabled={linkedUserIds.has(u.id)}>
                {(u.name && u.name.trim() !== '' ? u.name : u.email)}
                {linkedUserIds.has(u.id) ? ' (already has a profile)' : ''}
              </option>
            ))}
          </select>
          {usersError && <p className="mt-1 text-xs text-red-700 dark:text-red-300">{usersError}</p>}
        </div>
        <div>
          <label className={labelClass}>Display name</label>
          <input className={inputClass} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </div>
        <div>
          <label className={labelClass}>Timezone (IANA)</label>
          <input className={inputClass} value={timezone} onChange={(e) => setTimezone(e.target.value)} />
        </div>
        <div>
          <label className={labelClass}>Tracking start date (optional)</label>
          <input
            type="date"
            className={inputClass}
            value={trackingStartDate}
            onChange={(e) => setTrackingStartDate(e.target.value)}
          />
        </div>
        <div className="flex items-end">
          <label className="inline-flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
            <input
              type="checkbox"
              className={checkboxClass}
              checked={isPaidHourly}
              onChange={(e) => setIsPaidHourly(e.target.checked)}
            />
            Paid hourly
          </label>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <button type="submit" disabled={creating} className={primaryButtonLgClass}>
          <Plus className="h-3.5 w-3.5" /> Create profile
        </button>
        {error && <span className="text-sm text-red-700 dark:text-red-300">{error}</span>}
      </div>
    </form>
  );
}
