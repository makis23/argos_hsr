// apps/client/src/modules/time/daily/DailyLog.tsx
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CalendarEventView,
  DayEntriesView,
  EntityConfigEntry,
  EntryView,
  RecentCombo,
  TimeCategory,
  TimerView,
  TimesheetWeekStatus,
  EntryFormPrefill,
} from '@argos/types';
import { Link } from 'react-router-dom';
import {
  AlertCircle, ArrowRight, CalendarDays, ChevronLeft, ChevronRight, Clock, Send,
} from 'lucide-react';
import { getJson, sendJson } from '../apiClient';
import { loadSetup } from './setupCache';
import DayPicker from './DayPicker';
import TimezonePrompt from './TimezonePrompt';
import EntryForm from './EntryForm';
import EntryRow from '../shared/EntryRow';
import TimerBar from './TimerBar';
import BillabilityOverrideDialog from './BillabilityOverrideDialog';
import CalendarPanel from './CalendarPanel';
import { cardClass, secondaryButtonClass } from '../shared/timeStyles';
import DeclinedApprovalNotice from '../benefits/DeclinedApprovalNotice';
import MyBenefitsStrip from '../benefits/MyBenefitsStrip';
import PaceStrip from './PaceStrip';

/** A LocalDate shifted by whole days, using UTC purely as a calendar substrate
 *  so the arithmetic cannot be shifted by a DST transition. The same reason
 *  `services/weeks.ts` anchors to UTC. */
function shiftDate(localDate: string, days: number): string {
  const [y, m, d] = localDate.split('-').map(Number);
  const shifted = new Date(Date.UTC(y!, m! - 1, d! + days));
  return shifted.toISOString().slice(0, 10);
}

/**
 * Monday of the week containing `localDate`.
 *
 * Duplicated from `weekly/WeeklyView.tsx` rather than imported from it, for the
 * reason that file's own copy of `shiftDate` already states: the module boundary
 * runs between `daily/` and `weekly/`, and each screen stays free to change its
 * own date handling. It must agree exactly with the server's `weekStartFor`
 * (`services/weeks.ts`), because `GET /weeks/:weekStart` rejects any date that
 * is not the Monday it would itself have computed rather than snapping to the
 * containing week.
 */
function mondayOf(localDate: string): string {
  const [y, m, d] = localDate.split('-').map(Number);
  const date = new Date(Date.UTC(y!, m! - 1, d!));
  // getUTCDay: 0 = Sunday. Shift so 0 = Monday.
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return shiftDate(localDate, -daysSinceMonday);
}

/** A LocalDate as a short human label. Built from the string's own components
 *  and anchored at UTC noon, never parsed as an instant -- the hazard
 *  `DayPicker` documents at length. */
function formatDayLabel(localDate: string): string {
  const [y, m, d] = localDate.split('-').map(Number);
  if (!y || !m || !d) return localDate;
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
  });
}

/**
 * The call to action that leaves this screen for the Weekly Review.
 *
 * Declared here rather than added to `shared/timeStyles.ts`: that file is
 * imported by every feature folder in this module, and this is the only screen
 * with a button of this shape. Outlined rather than solid so it does not compete
 * with the form's own primary Save/Add button a few rows below it.
 */
const reviewLinkClass = 'inline-flex items-center gap-1.5 rounded border border-[#346ED9] px-3 py-2.5 '
  + 'text-sm font-medium text-[#346ED9] hover:bg-blue-50 focus:outline-none focus:ring-2 '
  + 'focus:ring-[#346ED9] dark:border-[#4A88FB] dark:text-[#4A88FB] dark:hover:bg-blue-950 '
  + 'dark:focus:ring-[#4A88FB]';

/**
 * The week's state as a line the member reads on their way past.
 *
 * A deliberate duplicate of the tone-and-wording table in
 * `weekly/WeekStatusBanner.tsx` rather than an import of it: the module boundary
 * runs between `daily/` and `weekly/`, which is why `shiftDate` and `mondayOf`
 * are duplicated across the same line, and this screen's version is one short
 * sentence sized to sit beside a button where the other is a full banner. The
 * COLOURS are the shared part and are kept identical on purpose — a member
 * should not have to learn that amber means one thing here and another there.
 */
function weekCalloutFor(status: TimesheetWeekStatus): { tone: string; message: string } {
  switch (status) {
    case 'open':
      return {
        tone: 'border-amber-300 bg-amber-50 text-amber-900 '
          + 'dark:border-amber-600 dark:bg-amber-950 dark:text-amber-100',
        message: 'This week is not submitted yet.',
      };
    case 'resubmission_required':
      return {
        tone: 'border-red-300 bg-red-50 text-red-900 '
          + 'dark:border-red-600 dark:bg-red-950 dark:text-red-100',
        message: 'This week needs resubmitting.',
      };
    case 'submitted':
      return {
        tone: 'border-green-300 bg-green-50 text-green-900 '
          + 'dark:border-green-600 dark:bg-green-950 dark:text-green-100',
        message: 'This week is submitted.',
      };
    case 'payment_locked':
      return {
        tone: 'border-gray-300 bg-gray-50 text-gray-800 '
          + 'dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200',
        message: 'This week is locked for payment.',
      };
  }
}

/**
 * TS-06 as this screen may safely anticipate it: a write into a SUBMITTED week
 * moves that week to `resubmission_required`.
 *
 * Not a guess — it is `services/weekTouchRules.ts`'s own decision, and every
 * entry create, edit and delete runs it. Applied ONLY where the response cannot
 * report the new status itself: a DELETE has no body, and an entry that moved to
 * another week reports THAT week's status rather than the one on screen. Every
 * other path takes the server's own value, which is why this is the exception
 * and not the rule.
 */
function afterTouch(status: TimesheetWeekStatus): TimesheetWeekStatus {
  return status === 'submitted' ? 'resubmission_required' : status;
}

function formatTotal(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export default function DailyLog() {
  const [day, setDay] = useState<DayEntriesView | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [categories, setCategories] = useState<TimeCategory[]>([]);
  const [entities, setEntities] = useState<EntityConfigEntry[]>([]);
  const [recents, setRecents] = useState<RecentCombo[]>([]);
  const [timer, setTimer] = useState<TimerView | null>(null);
  const [canOverride, setCanOverride] = useState(false);
  const [profileTimezone, setProfileTimezone] = useState<string | null>(null);
  const [editing, setEditing] = useState<EntryView | null>(null);
  const [overriding, setOverriding] = useState<EntryView | null>(null);
  const [error, setError] = useState<string | null>(null);
  /**
   * A moved entry, kept only long enough to say where it went.
   *
   * Without this the row simply vanishes from the list: a move is the one edit
   * whose result is invisible on the screen that performed it. Carries the
   * destination date so the member can follow it in one click.
   */
  const [moved, setMoved] = useState<{ localWorkDate: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  /**
   * Today in the MEMBER's timezone, as the server last reported it.
   *
   * There is no field on `DayEntriesView` that says what today is, and the
   * browser's own today can disagree with the member's (ME-02) — so this is
   * taken from the one request that asks the server for today rather than
   * naming a date: a `loadDay(null)`, which is the first load and the reload
   * after a timezone change. That is enough to tell whether the day on screen
   * is today, which is the only thing the "Return to today" link needs to know.
   */
  const [today, setToday] = useState<string | null>(null);
  const [prefill, setPrefill] = useState<EntryFormPrefill | null>(null);
  /** Clients the member holds a role on in the viewed day's month, reported by PaceStrip (R4.6, R4.8). */
  const [myClientIds, setMyClientIds] = useState<number[] | undefined>(undefined);

  /**
   * The date currently on screen, mirrored into a ref.
   *
   * `refresh` below must reload the day the member is actually looking at. Reading
   * `date` state there instead captures whatever it held when that callback was
   * created, which is how navigating to a previous day used to snap straight back
   * to today: the navigation set the new date, and the refresh that followed
   * reloaded the old one over the top of it.
   */
  const dateRef = useRef<string | null>(null);

  /**
   * The profile id the last response reported, mirrored into a ref.
   *
   * Sent back on every later request so the server does not have to look it up
   * again. Latency here is round-trip COUNT, not query cost — `SELECT 1` measures
   * the same ~200ms as the heaviest read through the Cloud SQL proxy — and with
   * both the profile and the date supplied, `GET /entries` answers in a single
   * query instead of two.
   */
  const profileIdRef = useRef<number | null>(null);

  /** The day, plus whatever else changed with it. `date` is null on the first
   *  load so the server answers with today in the MEMBER's timezone (ME-02) —
   *  the browser's own today can disagree with it. */
  const loadDay = useCallback(async (forDate: string | null) => {
    // No date on the very first call, so the server answers with today in the
    // MEMBER's timezone (ME-02) — the browser's own today can disagree with it.
    // Afterwards both the date and the profile id are echoed back, which lets the
    // server skip its own profile lookup and serve the request in one query.
    const params = new URLSearchParams();
    if (forDate !== null) params.set('date', forDate);
    if (forDate !== null && profileIdRef.current !== null) {
      params.set('profileId', String(profileIdRef.current));
    }
    const query = params.toString();

    const loaded = await getJson<DayEntriesView>(`/entries${query === '' ? '' : `?${query}`}`);
    setDay(loaded);
    // Scoped to the day it was raised on: "moved to Friday" makes no sense
    // sitting above Friday, or above any other day the member navigates to.
    setMoved(null);
    setDate(loaded.localWorkDate);
    dateRef.current = loaded.localWorkDate;
    profileIdRef.current = loaded.profileId;
    // Only this call shape asked the server for today; every other one named a
    // date, and the answer to a named date says nothing about which day it is.
    if (forDate === null) setToday(loaded.localWorkDate);
  }, []);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        // The setup payload supplies both dropdowns' full lists and tells us
        // whether this caller may override billability.
        const [setup, loadedTimer, loadedRecents] = await Promise.all([
          loadSetup(),
          getJson<TimerView | null>('/timer'),
          getJson<RecentCombo[]>('/entries/recents'),
        ]);
        if (cancelled) return;
        setCategories(setup.categories);
        setEntities(setup.entities);
        setCanOverride(setup.canOverrideBillability);
        setProfileTimezone(setup.ownTimezone);
        setTimer(loadedTimer);
        setRecents(loadedRecents);
        await loadDay(null);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [loadDay]);

  /**
   * Reload what the mutation could have changed.
   *
   * `withRecents` exists because only a CREATE can change the pinned recent
   * combinations — they are the member's most-used client-and-category pairs over
   * 30 days, so editing an entry's duration or note, deleting one, or starting a
   * timer cannot move them. Refetching them anyway cost two round trips on every
   * such action for a list that had not changed.
   */
  /**
   * A row the member has submitted that the server has not answered for yet.
   *
   * Declared locally rather than in `@argos/types` because it never crosses the
   * wire: it exists only between the click and the response. It carries only what
   * the CLIENT legitimately knows -- the entity, the category, the duration and
   * the note. It cannot carry a rate snapshot, a derived billability or a week
   * status, because only the server resolves those, and inventing plausible
   * values for them is precisely how an optimistic UI starts lying.
   */
  interface PendingEntry {
    key: number;
    clientName: string;
    categoryName: string;
    minutes: number;
    note: string | null;
  }

  const [pending, setPending] = useState<PendingEntry[]>([]);

  /**
   * Fold a write's own response into the day already on screen.
   *
   * The write endpoints return the entry they just wrote -- `POST` the created
   * one, `PATCH` the updated one -- so reloading the whole day afterwards asked
   * the server a question it had just answered. Every request in this deployment
   * carries ~556ms of fixed middleware cost before its handler runs: a session
   * read, a user deserialization and a permission lookup, each a round trip to
   * us-west2. A redundant request is not a rounding error.
   *
   * This is authoritative, not optimistic: the values spliced in are the
   * server's, not the client's guess at them.
   */
  const applyEntry = useCallback((saved: EntryView) => {
    setDay((current) => {
      if (current === null) return current;

      // An edit can move an entry to another date, in which case it belongs to a
      // day we are not looking at and must leave this list rather than be
      // updated in place.
      const belongsHere = saved.localWorkDate === current.localWorkDate;
      const without = current.entries.filter((entry) => entry.id !== saved.id);
      const entries = belongsHere
        ? [...without, saved].sort((a, b) => a.id - b.id)
        : without;

      const totalMinutes = entries.reduce((sum, entry) => sum + entry.minutes, 0);
      return {
        ...current,
        entries,
        totalMinutes,
        exceedsDailyCap: totalMinutes > 24 * 60,
        // The write's own response carries the week status as the server left it,
        // AFTER `touchWeek` ran — so an edit that flipped a submitted week to
        // `resubmission_required` says so with no second request. An entry that
        // has MOVED away reports its DESTINATION week's status, which is not the
        // one on screen; the displayed week was touched too, so its own rule is
        // applied to it directly instead.
        weekStatus: belongsHere ? saved.weekStatus : afterTouch(current.weekStatus),
      };
    });
  }, []);

  const removeEntry = useCallback((entryId: number) => {
    setDay((current) => {
      if (current === null) return current;
      const entries = current.entries.filter((entry) => entry.id !== entryId);
      const totalMinutes = entries.reduce((sum, entry) => sum + entry.minutes, 0);
      return {
        ...current,
        entries,
        totalMinutes,
        exceedsDailyCap: totalMinutes > 24 * 60,
        // `DELETE /entries/:id` answers with no body, so there is no server value
        // to take here — the one rule the client may apply itself.
        weekStatus: afterTouch(current.weekStatus),
      };
    });
  }, []);

  /** Recent combinations, refreshed in the BACKGROUND. Only a create can
   *  introduce a new client-and-category pair, and the member should not wait for
   *  the pinned shortcuts to catch up before seeing their own entry. */
  const refreshRecentsInBackground = useCallback(() => {
    getJson<RecentCombo[]>('/entries/recents')
      .then(setRecents)
      // Deliberately swallowed: the shortcuts are a convenience, and reporting a
      // failure to refresh them as an error on a save that succeeded would be
      // actively misleading.
      .catch(() => undefined);
  }, []);

  /**
   * A full reload of the displayed day.
   *
   * Only two callers left, and both need it. A timer stop writes one entry per
   * local date it spanned and the client cannot know how many or which, so there
   * is nothing to splice. The override dialog issues its own request and reports
   * completion without a payload. Every other mutation now folds its own response
   * in through `applyEntry` instead of asking the server again.
   */
  const refresh = useCallback(async (withRecents: boolean) => {
    if (!withRecents) {
      await loadDay(dateRef.current);
      return;
    }
    const [loadedRecents] = await Promise.all([
      getJson<RecentCombo[]>('/entries/recents'),
      loadDay(dateRef.current),
    ]);
    setRecents(loadedRecents);
  }, [loadDay]);

  function goto(days: number) {
    if (busy || date === null) return;
    const next = shiftDate(date, days);
    // Deliberately NOT via `run()`: that path is for mutations, and its refresh
    // would reload the day we just left. Recent combinations are independent of
    // the displayed date — the server derives its own window from the profile's
    // today — so navigation has nothing else to refetch.
    setBusy(true);
    setError(null);
    loadDay(next)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load that day'))
      .finally(() => setBusy(false));
  }

  // Includes rows still in flight: excluding them would show a total that
  // disagrees with the rows visible directly beneath it.
  const total = useMemo(
    () => (day?.totalMinutes ?? 0) + pending.reduce((sum, row) => sum + row.minutes, 0),
    [day, pending],
  );

  if (loading) {
    return <p className="p-4 text-sm text-gray-500 dark:text-gray-400">Loading…</p>;
  }

  // A member with no time profile, an inactive profile, or no rate on the date
  // all arrive here as a message naming the fix, which is more useful than an
  // empty list that looks like a working screen with nothing in it.
  if (day === null) {
    return (
      <div className="m-4 flex items-start gap-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
        <span>{error ?? 'Your daily log could not be loaded.'}</span>
      </div>
    );
  }

  return (
    <div className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Clock className="h-5 w-5 text-[#346ED9] dark:text-[#4A88FB]" />
          <h1 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Daily Log</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Same vertical metrics as the button beside it — `border`, `px-3`,
              `py-2.5` and `text-sm` on both — so the two read as one control
              rather than as a label that has drifted next to a button. */}
          <span
            className={'inline-flex items-center rounded border px-3 py-2.5 text-sm font-medium '
              + weekCalloutFor(day.weekStatus).tone}
          >
            {weekCalloutFor(day.weekStatus).message}
          </span>

          {/* Carries the week of the day ON SCREEN, not the current week: a member
              reviewing a back-dated day means that day's week, and the Weekly
              Review falls back to today's only when it is given nothing. */}
          <Link to={`/time/weekly?week=${mondayOf(day.localWorkDate)}`} className={reviewLinkClass}>
            <Send className="h-4 w-4" />
            Review &amp; Submit Week
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>

      <DeclinedApprovalNotice weekStart={mondayOf(day.localWorkDate)} />

      {/* MV-01 and MV-03 in short form. Balances belong where leave is
          entered: the projected figure moves as soon as an entry is saved,
          which is the question §14 exists to stop people asking. */}
      <MyBenefitsStrip />

      <TimezonePrompt
        profileTimezone={profileTimezone}
        onUpdated={(timezone) => {
          setProfileTimezone(timezone);
          // The default date is today in the member's zone, which has just moved,
          // so reload without a date and let the server answer afresh. Anything
          // already written keeps the local date it was recorded under.
          dateRef.current = null;
          setBusy(true);
          loadDay(null)
            .catch((err) => setError(err instanceof Error ? err.message : 'Failed to reload'))
            .finally(() => setBusy(false));
        }}
      />

      <TimerBar
        timer={timer}
        busy={busy}
        // Recents ARE refetched here: a stop writes one entry per local date it
        // spanned, any of which can be a client-and-category pair the member has
        // not used before. Start and discard cannot change them, but this one
        // callback serves all three and a stop is infrequent enough that telling
        // them apart is not worth the branch.
        onChanged={async (next) => { setTimer(next); await refresh(true); }}
        onError={setError}
      />

      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 space-y-3">
          <div className={`${cardClass} p-3`}>
            {/* Below md the total drops beneath the controls rather than
                competing with them for a 375px line; from md the original
                single-row, space-between layout is unchanged. */}
            <div className="mb-3 flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
              <div className="flex flex-wrap items-center gap-1">
                <button type="button" onClick={() => goto(-1)} disabled={busy} className={secondaryButtonClass} title="Previous day">
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <DayPicker
                  value={day.localWorkDate}
                  disabled={busy}
                  onChange={(next) => {
                    // Same path as the arrows, and deliberately not via `run()`: that
                    // is the mutation path, and its refresh would reload the day we
                    // just left.
                    if (busy) return;
                    setBusy(true);
                    setError(null);
                    loadDay(next)
                      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load that day'))
                      .finally(() => setBusy(false));
                  }}
                />
                <button type="button" onClick={() => goto(1)} disabled={busy} className={secondaryButtonClass} title="Next day">
                  <ChevronRight className="h-4 w-4" />
                </button>
                {/* Only when there is somewhere to return FROM. A control that
                    reloads the day already on screen is noise, and the member
                    who has not navigated away never sees it.
                    `today` is null until the first load answers, which is the
                    same moment `day` exists — so this cannot flash on mount. */}
                {today !== null && day.localWorkDate !== today && (
                  <button
                    type="button"
                    onClick={() => {
                      // Deliberately `null`, not the `today` we are holding: the
                      // server names today in the member's zone, and asking it
                      // again is what keeps this correct across midnight. Same
                      // path as the arrows, and deliberately not via `run()` —
                      // that is the mutation path, and its refresh would reload
                      // the day we just left.
                      if (busy) return;
                      setBusy(true);
                      setError(null);
                      loadDay(null)
                        .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load today'))
                        .finally(() => setBusy(false));
                    }}
                    disabled={busy}
                    className={'ml-1 rounded px-1 py-0.5 text-sm font-medium text-[#346ED9] underline '
                      + 'hover:text-[#2A58AE] disabled:opacity-50 disabled:no-underline '
                      + 'focus:outline-none focus:ring-2 focus:ring-[#346ED9] '
                      + 'dark:text-[#4A88FB] dark:hover:text-[#7BA8FC] dark:focus:ring-[#4A88FB]'}
                  >
                    Return to today
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setCalendarOpen((open) => !open)}
                  className={secondaryButtonClass}
                  title={calendarOpen ? 'Hide calendar' : 'Show calendar'}
                  aria-pressed={calendarOpen}
                >
                  <CalendarDays className="h-4 w-4" />
                  Calendar
                </button>
              </div>

              <div className="text-left md:text-right">
                <span className="text-sm text-gray-500 dark:text-gray-400">Total </span>
                <span className="text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
                  {formatTotal(total)}
                </span>
                {/* Derived at read time, never stored. Only a timer stop can produce
                    this — a manual entry over the cap is rejected outright. */}
                {day.exceedsDailyCap && (
                  <p className="text-xs text-amber-700 dark:text-amber-300">Over 24 hours — flagged for review</p>
                )}
              </div>
            </div>

            <PaceStrip
              month={date === null ? null : `${date.slice(0, 7)}-01`}
              refreshKey={total}
              onClientIds={setMyClientIds}
            />

            <EntryForm
              myClientIds={myClientIds}
              categories={categories}
              entities={entities}
              recents={recents}
              editing={editing}
              busy={busy}
              canStartTimer={timer === null}
              prefill={prefill}
              onCancelEdit={() => setEditing(null)}
              onSubmit={(values) => {
                if (busy) return;
                const target = editing;
                setError(null);

                if (target === null) {
                  // The row appears before the request is sent. A create costs ~556ms
                  // of fixed middleware plus eleven database round trips, and there is
                  // no reason to watch an empty list for three seconds to learn that
                  // what you typed was accepted.
                  const key = Date.now();
                  const entity = entities.find((e) => e.clientRecordId === values.clientRecordId);
                  const category = categories.find((c) => c.id === values.categoryId);
                  setPending((current) => [...current, {
                    key,
                    clientName: entity?.clientName ?? `Client ${values.clientRecordId}`,
                    categoryName: category?.displayName ?? 'Selected module',
                    minutes: values.minutes,
                    note: values.note,
                  }]);

                  sendJson<EntryView>('/entries', 'POST', { ...values, localWorkDate: day.localWorkDate })
                    .then((saved) => {
                      applyEntry(saved);
                      refreshRecentsInBackground();
                    })
                    .catch((err) => setError(err instanceof Error ? err.message : 'Could not save that entry'))
                    // Removed either way: on success the server's own row has replaced
                    // it, and on failure it must not linger looking saved.
                    .finally(() => setPending((current) => current.filter((row) => row.key !== key)));
                  return;
                }

                // An edit shows its new values at once and restores the previous ones
                // if the write is refused -- a cap breach and a locked week both do.
                const previous = target;
                applyEntry({ ...target, ...values, note: values.note });
                setEditing(null);
                sendJson<EntryView>(`/entries/${target.id}`, 'PATCH', values)
                  .then((saved) => {
                    applyEntry(saved);
                    // `applyEntry` drops a row whose date left this day, so a move
                    // is otherwise a silent disappearance. Said plainly instead.
                    setMoved(saved.localWorkDate === day.localWorkDate
                      ? null
                      : { localWorkDate: saved.localWorkDate });
                  })
                  .catch((err) => {
                    applyEntry(previous);
                    setError(err instanceof Error ? err.message : 'Could not save that change');
                  });
              }}
              onStartTimer={(values) => {
                if (busy) return;
                setError(null);
                setBusy(true);
                // No day reload: starting a timer writes no entry, so nothing in the
                // list below can have changed. The old code went through the shared
                // mutation path and refetched the whole day for nothing.
                sendJson<TimerView>('/timer/start', 'POST', values)
                  .then((started) => {
                    setTimer(started);
                    // The edit is closed on an APPENDING start only. The form's
                    // fields now belong to the running timer, and leaving it
                    // open would invite the member to Save a duration the
                    // timer is about to add to. An ordinary start never had an
                    // edit open in the first place.
                    if (started.targetEntryId !== null) setEditing(null);
                  })
                  .catch((err) => setError(err instanceof Error ? err.message : 'Could not start the timer'))
                  .finally(() => setBusy(false));
              }}
            />
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded border border-red-300 bg-red-50 p-2 text-sm text-red-800 dark:border-red-700 dark:bg-red-950 dark:text-red-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {moved && (
            <div className="flex flex-wrap items-center gap-2 rounded border border-blue-300 bg-blue-50 p-2 text-sm text-blue-900 dark:border-blue-700 dark:bg-blue-950 dark:text-blue-200">
              <CalendarDays className="h-4 w-4 shrink-0" />
              <span>Entry moved to {formatDayLabel(moved.localWorkDate)}.</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (busy) return;
                  setBusy(true);
                  setError(null);
                  loadDay(moved.localWorkDate)
                    .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load that day'))
                    .finally(() => setBusy(false));
                }}
                className={'font-medium underline underline-offset-2 disabled:opacity-50 '
                  + 'focus:outline-none focus:ring-2 focus:ring-[#346ED9] dark:focus:ring-[#4A88FB]'}
              >
                Go to that day
              </button>
            </div>
          )}

          <div className={cardClass}>
            {/* Rows still in flight, rendered above the saved ones. They deliberately
                show no billable badge and no cost: those are the server's to decide,
                and a placeholder would be a guess presented as fact. */}
            {pending.map((row) => (
              <div
                key={row.key}
                className="flex flex-wrap items-center gap-2 border-b border-gray-100 px-3 py-2 opacity-60 last:border-b-0 dark:border-gray-800"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-medium text-gray-900 dark:text-gray-100">{row.clientName}</span>
                    <span className="text-gray-400">·</span>
                    <span className="text-sm text-gray-700 dark:text-gray-300">{row.categoryName}</span>
                    <span className="inline-flex items-center rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600 dark:bg-gray-800 dark:text-gray-400">
                      Saving…
                    </span>
                  </div>
                  {row.note && (
                    <p className="mt-0.5 line-clamp-3 whitespace-pre-line break-words text-xs text-gray-500 dark:text-gray-400">{row.note}</p>
                  )}
                </div>
                <span className="w-20 text-right text-sm tabular-nums text-gray-900 dark:text-gray-100">
                  {formatTotal(row.minutes)}
                </span>
              </div>
            ))}

            {day.entries.length === 0 && pending.length === 0
              ? (
                <p className="p-4 text-sm text-gray-500 dark:text-gray-400">
                  No time recorded on this day yet.
                </p>
              )
              : day.entries.map((entry) => (
                <EntryRow
                  key={entry.id}
                  entry={entry}
                  canOverride={canOverride}
                  busy={busy}
                  timerRunning={timer?.targetEntryId === entry.id}
                  onEdit={setEditing}
                  onOverride={setOverriding}
                  onDelete={(target) => {
                    if (busy) return;
                    setError(null);
                    if (editing?.id === target.id) setEditing(null);
                    // Removed on click and put back if the server refuses, which it
                    // does for a payment-locked week or someone else's entry.
                    removeEntry(target.id);
                    sendJson(`/entries/${target.id}`, 'DELETE')
                      .catch((err) => {
                        applyEntry(target);
                        setError(err instanceof Error ? err.message : 'Could not delete that entry');
                      });
                  }}
                />
              ))}
          </div>
        </div>

        {calendarOpen && (
          <CalendarPanel
            localDate={day.localWorkDate}
            timezone={profileTimezone}
            onImport={(event: CalendarEventView) => {
              // Clear any edit in progress: importing a calendar event switches
              // the form back to "add" mode rather than overwriting the entry
              // being edited.
              setEditing(null);
              setPrefill({
                clientRecordId: event.suggestedClientRecordId,
                categoryId: event.suggestedCategoryId,
                minutes: event.minutes,
                note: event.title,
              });
            }}
            onClose={() => setCalendarOpen(false)}
          />
        )}
      </div>

      {overriding && (
        <BillabilityOverrideDialog
          entry={overriding}
          onClose={() => setOverriding(null)}
          // No recents refetch: an override changes an entry's billability, never
          // which client and category it is against.
          onDone={async () => { setOverriding(null); await refresh(false); }}
        />
      )}
    </div>
  );
}
