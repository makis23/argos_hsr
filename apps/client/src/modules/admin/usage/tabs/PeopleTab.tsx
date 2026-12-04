// apps/client/src/modules/admin/usage/tabs/PeopleTab.tsx
//
// The day is the primary unit here, and a day opens into the work sessions
// inside it. Both levels are fetched when they are first opened rather than
// up front, because the session grouping reads a person's raw intervals.

import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type {
  UsageDateRange,
  UsagePersonDay,
  UsagePersonSummary,
  UsageWorkSession,
} from '@argos/types';
import { useTheme } from '@/contexts/ThemeContext';
import Loading from '@/components/ui/Loading';
import { usageApi } from '../usageApi';
import { buildSeries, formatHours, formatMinutes, formatRelative } from '../usageTheme';
import { EmptyState, ErrorNote, ModuleBar, Panel, TableShell } from '../components/Primitives';

function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

function readableDate(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

const SessionList: React.FC<{ sessions: UsageWorkSession[] }> = ({ sessions }) => {
  if (sessions.length === 0) {
    return (
      <p className="py-2 pl-12 text-xs text-gray-500 dark:text-gray-400">
        No work session long enough to record.
      </p>
    );
  }
  return (
    <ul className="space-y-2 py-2 pl-12">
      {sessions.map((session) => (
        <li key={session.startedAt} className="text-xs">
          <div className="text-gray-700 dark:text-gray-200">
            <span className="tabular-nums">
              {clockTime(session.startedAt)} – {clockTime(session.endedAt)}
            </span>
            <span className="ml-2 text-gray-500 dark:text-gray-400">
              {formatMinutes(session.activeMinutes)} active
            </span>
          </div>
          <div className="mt-0.5 text-gray-500 dark:text-gray-400">
            {session.features
              .map((f) => `${f.featureName} ${formatMinutes(f.minutes)}`)
              .join(' · ')}
          </div>
        </li>
      ))}
    </ul>
  );
};

const DayRow: React.FC<{ userId: number; day: UsagePersonDay }> = ({ userId, day }) => {
  const [open, setOpen] = useState(false);
  const [sessions, setSessions] = useState<UsageWorkSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || sessions !== null) return;
    let cancelled = false;
    usageApi
      .personDaySessions(userId, day.date)
      .then((result) => {
        if (!cancelled) setSessions(result);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [open, sessions, userId, day.date]);

  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 py-1.5 pl-8 pr-4 text-left text-xs hover:bg-gray-50 dark:hover:bg-gray-800"
        aria-expanded={open}
      >
        {open ? (
          <ChevronDown className="h-3 w-3 shrink-0 text-gray-400" />
        ) : (
          <ChevronRight className="h-3 w-3 shrink-0 text-gray-400" />
        )}
        <span className="w-24 shrink-0 text-gray-700 dark:text-gray-200">
          {readableDate(day.date)}
        </span>
        <span className="w-20 shrink-0 tabular-nums text-gray-900 dark:text-gray-100">
          {formatMinutes(day.activeMinutes)}
        </span>
        <span className="truncate text-gray-500 dark:text-gray-400">
          {day.modules.map((m) => `${m.moduleName} ${formatMinutes(m.minutes)}`).join(' · ')}
        </span>
      </button>
      {open && error && (
        <p className="py-2 pl-12 text-xs text-red-600 dark:text-red-400">{error}</p>
      )}
      {open && !error && sessions === null && (
        <p className="py-2 pl-12 text-xs text-gray-500 dark:text-gray-400">Loading…</p>
      )}
      {open && sessions !== null && <SessionList sessions={sessions} />}
    </li>
  );
};

const PersonRow: React.FC<{
  person: UsagePersonSummary;
  range: UsageDateRange;
  colorFor: (slug: string) => string;
}> = ({ person, range, colorFor }) => {
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState<UsagePersonDay[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Collapsing and reopening after a range change must not show stale days.
    setDays(null);
  }, [range]);

  useEffect(() => {
    if (!open || days !== null) return;
    let cancelled = false;
    usageApi
      .personDetail(person.userId, range)
      .then((result) => {
        if (!cancelled) setDays(result.days);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [open, days, person.userId, range]);

  const totalMinutes = person.modules.reduce((sum, m) => sum + m.minutes, 0);

  return (
    <>
      <tr className="text-gray-700 dark:text-gray-200">
        <td className="px-4 py-2">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="flex items-center gap-2 text-left"
            aria-expanded={open}
          >
            {open ? (
              <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
            ) : (
              <ChevronRight className="h-4 w-4 shrink-0 text-gray-400" />
            )}
            <span>{person.name || person.email}</span>
          </button>
        </td>
        <td className="px-4 py-2 text-gray-500 dark:text-gray-400">
          {formatRelative(person.lastActiveAt)}
        </td>
        <td className="px-4 py-2 text-right tabular-nums">{formatHours(person.activeHours)}</td>
        <td className="px-4 py-2">
          <div className="w-40">
            <ModuleBar
              slices={person.modules.map((m) => ({
                label: m.moduleName,
                minutes: m.minutes,
                color: colorFor(m.moduleSlug ?? ''),
              }))}
              totalMinutes={totalMinutes}
            />
          </div>
        </td>
        <td className="px-4 py-2 text-xs text-gray-500 dark:text-gray-400">
          {person.modules.map((m) => m.moduleName).join(', ') || '—'}
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={5} className="bg-gray-50 p-0 dark:bg-gray-950">
            {error && <p className="px-4 py-2 text-xs text-red-600 dark:text-red-400">{error}</p>}
            {!error && days === null && (
              <p className="px-4 py-2 text-xs text-gray-500 dark:text-gray-400">Loading…</p>
            )}
            {days !== null && days.length === 0 && (
              <p className="px-4 py-2 text-xs text-gray-500 dark:text-gray-400">
                No recorded days in this range.
              </p>
            )}
            {days !== null && days.length > 0 && (
              <ul className="divide-y divide-gray-100 dark:divide-gray-800">
                {days.map((day) => (
                  <DayRow key={day.date} userId={person.userId} day={day} />
                ))}
              </ul>
            )}
          </td>
        </tr>
      )}
    </>
  );
};

export const PeopleTab: React.FC<{ range: UsageDateRange }> = ({ range }) => {
  const { theme } = useTheme();
  const [people, setPeople] = useState<UsagePersonSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    usageApi
      .people(range)
      .then((result) => {
        if (!cancelled) setPeople(result);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [range]);

  const colorFor = useMemo(() => {
    const slugs = (people ?? []).flatMap((p) => p.modules.map((m) => m.moduleSlug ?? ''));
    const names = Object.fromEntries(
      (people ?? []).flatMap((p) => p.modules.map((m) => [m.moduleSlug ?? '', m.moduleName])),
    );
    return buildSeries(slugs, names, theme === 'dark').colorFor;
  }, [people, theme]);

  if (loading) return <Loading />;
  if (error) return <ErrorNote message={error} />;
  if (!people || people.length === 0) {
    return (
      <Panel>
        <EmptyState>Nobody has recorded activity in this range.</EmptyState>
      </Panel>
    );
  }

  return (
    <Panel title="Active time by person" subtitle="Open a person for their days, then a day for its work sessions.">
      <TableShell
        headers={
          <>
            <th className="px-4 py-2 font-medium">Person</th>
            <th className="px-4 py-2 font-medium">Last active</th>
            <th className="px-4 py-2 text-right font-medium">Hours</th>
            <th className="px-4 py-2 font-medium">Split</th>
            <th className="px-4 py-2 font-medium">Modules</th>
          </>
        }
      >
        {people.map((person) => (
          <PersonRow
            key={person.userId}
            person={person}
            range={range}
            colorFor={colorFor}
          />
        ))}
      </TableShell>
    </Panel>
  );
};

export default PeopleTab;
