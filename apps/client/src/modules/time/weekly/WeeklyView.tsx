// apps/client/src/modules/time/weekly/WeeklyView.tsx
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CalendarEventView,
  EntityConfigEntry,
  EntryView,
  TimeCategory,
  WeeklyEntryDraft,
  WeekView,
  ComboOption,
  FilterClientOption,
  FilterScope,
} from '@argos/types';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle, AlertTriangle, CalendarClock, CalendarDays, CheckCircle2,
  ChevronLeft, ChevronRight, Lock, Plus, Send, TrendingUp,
} from 'lucide-react';
import { getJson, sendJson } from '../apiClient';
import { loadSetup } from '../daily/setupCache';
import DayPicker from '../daily/DayPicker';
import BillabilityOverrideDialog from '../daily/BillabilityOverrideDialog';
import CalendarPanel from '../daily/CalendarPanel';
import ClientSelector from '@/modules/shared/ClientSelector';
import EntryRow from '../shared/EntryRow';
import ComboSelect from '../shared/ComboSelect';
import WeekTotals from './WeekTotals';
import WeekStatusBanner, { submitButtonLabel } from './WeekStatusBanner';
import {
  badgeClass, cardClass, inputClass, labelClass,
  primaryButtonClass, secondaryButtonClass, linkButtonClass,
} from '../shared/timeStyles';

/** A LocalDate shifted by whole days, using UTC purely as a calendar substrate
 *  so the arithmetic cannot be shifted by a DST transition. Copied from
 *  `daily/DailyLog.tsx` rather than imported from it — the module boundary
 *  runs through `daily/`, and this is small enough that duplicating it keeps
 *  each screen free to change its own date handling independently. */
/** Every client whatever its status: the internal StatBid entity is Inactive in
 *  `clients` and must still be offered, so the status rule lives in `isLoggable`. */
const ALL_CLIENTS_SCOPE: FilterScope = { status: 'all' };

/**
 * TE-04: the selector offers ACTIVE client records plus StatBid and Poolaroo.
 * An inactive external client stays out — its history remains reportable, but
 * new time should not be logged against it — while an internal or lab entity
 * is always available whatever its status, because internal work and paid
 * leave have to go somewhere. Identical to `daily/EntryForm.tsx`'s rule: the
 * two screens write to the same endpoint and must offer the same choices.
 */
const isLoggable = (client: FilterClientOption) =>
  client.entityType !== 'external' || client.status === 'Active';

function shiftDate(localDate: string, days: number): string {
  const [y, m, d] = localDate.split('-').map(Number);
  const shifted = new Date(Date.UTC(y!, m! - 1, d! + days));
  return shifted.toISOString().slice(0, 10);
}

/**
 * Monday of the week containing `localDate`, using the same UTC-anchored
 * arithmetic as the server's `weekStartFor` (`services/weeks.ts`) — the two
 * must agree exactly, because `GET /weeks/:weekStart` rejects any date that
 * is not the Monday it would itself have computed, rather than snapping to
 * the containing week.
 */
function mondayOf(localDate: string): string {
  const [y, m, d] = localDate.split('-').map(Number);
  const date = new Date(Date.UTC(y!, m! - 1, d!));
  // getUTCDay: 0 = Sunday. Shift so 0 = Monday.
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return shiftDate(localDate, -daysSinceMonday);
}

/** The browser's own local calendar date, used only to seed the very first
 *  week shown before the member has navigated anywhere. Unlike the Daily Log
 *  — which asks the server for "today" in the member's own timezone because
 *  it needs the exact day — a week boundary only moves for someone within a
 *  few hours of midnight on a Sunday/Monday edge, and every later navigation
 *  goes through `mondayOf`/`shiftDate`, which are exact. */
function todayLocalDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatTotal(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

/** Built from the string's own components, never parsed as an instant — same
 *  hazard `DayPicker.tsx` documents: `new Date('2026-08-18')` is read as UTC
 *  midnight, which renders as the previous day for anyone west of Greenwich. */
function formatDayLabel(localDate: string): string {
  const [y, m, d] = localDate.split('-').map(Number);
  if (!y || !m || !d) return localDate;
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
  });
}

/**
 * A submission timestamp for display.
 *
 * `submittedAtUtc` is a real UTC instant, formatted server-side as an ISO string
 * with an explicit `Z`, so `new Date(iso)` parses it correctly and rendering it in
 * the browser's own zone is what the member wants — they submitted it at a moment
 * in time, not on a calendar date. This is NOT the `YYYY-MM-DD` substrate that
 * must never be parsed this way; a LocalDate carries no zone and would shift.
 */
function formatSubmittedAt(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

/**
 * The `?week=` parameter, if it is one this screen can honour.
 *
 * Validated rather than trusted, and deliberately strict: `GET /weeks/:weekStart`
 * rejects any date that is not the Monday the server would itself have computed,
 * so a parameter naming a Wednesday is not silently snapped to its Monday — it is
 * refused here and the current week is shown instead. The shape is checked before
 * `mondayOf` sees it because that function's UTC arithmetic THROWS on a
 * malformed string (`toISOString` on an Invalid Date), and a hand-edited URL must
 * not be able to blank the screen.
 */
function parseWeekParam(raw: string | null): string | null {
  if (raw === null || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const [y, m, d] = raw.split('-').map(Number);
  const date = new Date(Date.UTC(y!, m! - 1, d!));
  // Rejects a well-shaped date that does not exist, e.g. 2026-02-31, which
  // JavaScript would otherwise roll forward into March without complaint.
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m! - 1 || date.getUTCDate() !== d) {
    return null;
  }
  return mondayOf(raw) === raw ? raw : null;
}

/** A blank form. Written as a factory rather than a shared constant so two open
 *  day forms can never end up holding the same object. */
function emptyDraft(): WeeklyEntryDraft {
  return { clientRecordId: null, categoryId: null, hours: '', minutes: '', note: '', error: null };
}

/** Hours and minutes as stored minutes. Mirrors `daily/EntryForm.tsx`'s own
 *  `toMinutes`, which also allows minutes above 59 — someone typing "0h 90m"
 *  means 90 minutes, and rejecting that is pedantry rather than validation.
 *  Duplicated rather than imported: the module boundary runs through `daily/`,
 *  the same reason `shiftDate` above is duplicated too. The server revalidates;
 *  the bound here only spares a round trip. */
function toMinutes(hours: string, minutes: string): number {
  const h = hours.trim() === '' ? 0 : Number(hours);
  const m = minutes.trim() === '' ? 0 : Number(minutes);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || m < 0) return NaN;
  return h * 60 + m;
}

/**
 * The draft's duration and selections as a payload, or an error message.
 *
 * Shared by the add and edit paths so the two cannot drift on what counts as a
 * valid entry — they post to endpoints with the same rules (`entryRules.ts`),
 * and having each screen path invent its own bounds is how a form starts
 * accepting something the server then rejects.
 */
function readDraft(draft: WeeklyEntryDraft):
{ ok: true; clientRecordId: number; categoryId: number; minutes: number; note: string | null }
  | { ok: false; error: string } {
  if (draft.clientRecordId === null) return { ok: false, error: 'Choose a client or entity' };
  if (draft.categoryId === null) return { ok: false, error: 'Choose a module or leave type' };

  const total = toMinutes(draft.hours, draft.minutes);
  if (!Number.isFinite(total)) return { ok: false, error: 'Enter hours and minutes as whole numbers' };
  if (total <= 0) return { ok: false, error: 'Enter a duration greater than zero' };
  // MAX_ENTRY_MINUTES in services/entryRules.ts.
  if (total > 1440) return { ok: false, error: 'A single entry cannot exceed 24 hours' };

  const trimmed = draft.note.trim();
  return {
    ok: true,
    clientRecordId: draft.clientRecordId,
    categoryId: draft.categoryId,
    minutes: total,
    note: trimmed === '' ? null : trimmed,
  };
}

/**
 * A provisional id for an entry that has been rendered but not yet saved.
 *
 * NEGATIVE, and a number rather than the `temp-${Date.now()}` string the brief
 * asked for, because `EntryView.id` is typed `number` and every consumer of it
 * — `EntryRow`'s key, the `editing?.id === entry.id` comparison, the PATCH and
 * DELETE URLs — is built on that. A string id would need `EntryView` widened to
 * `number | string` in `packages/types`, which four other screens share.
 * `time_entry.id` is an auto-increment bigint and therefore always positive, so
 * a negative id cannot collide with a real one, and `id < 0` is a reliable test
 * for "still in flight" anywhere it is needed.
 */
function provisionalId(): number {
  return -Date.now();
}

/** True while this row is a provisional one the server has not acknowledged.
 *  The negative id IS the marker — see `provisionalId` for why it is a negative
 *  number rather than a `temp-` string. */
function isInFlight(entry: EntryView): boolean {
  return entry.id < 0;
}

/** Recompute a day's and the week's totals after its entries changed, so the
 *  two headline numbers move with the optimistic row instead of lagging a
 *  round trip behind it. The three server-derived aggregates (`byClient`,
 *  `byCategory`, `exceptions`) are deliberately NOT recomputed here — see
 *  `reloadAfterMutation`. */
function withRecalculatedTotals(week: WeekView, days: WeekView['days']): WeekView {
  return {
    ...week,
    days,
    totalMinutes: days.reduce(
      (sum, day) => sum + day.entries.reduce((daySum, entry) => daySum + entry.minutes, 0),
      0,
    ),
  };
}

/** Insert an entry into its day, or replace it in place if it is already there.
 *  Sorted by id so a saved row lands where the optimistic one sat rather than
 *  jumping to the end of the list. */
function upsertEntry(week: WeekView, entry: EntryView): WeekView {
  const days = week.days.map((day) => {
    if (day.localDate !== entry.localWorkDate) {
      // The entry may have MOVED here from another day, so it is removed from
      // every other day rather than left duplicated.
      const without = day.entries.filter((existing) => existing.id !== entry.id);
      return without.length === day.entries.length
        ? day
        : { ...day, entries: without, totalMinutes: sumMinutes(without) };
    }
    const others = day.entries.filter((existing) => existing.id !== entry.id);
    const entries = [...others, entry].sort((a, b) => a.id - b.id);
    return { ...day, entries, totalMinutes: sumMinutes(entries) };
  });
  return withRecalculatedTotals(week, days);
}

/** Drop an entry from whichever day holds it. Used to roll back a failed add
 *  and to swap a provisional row out for the server's own. */
function removeEntryById(week: WeekView, entryId: number): WeekView {
  const days = week.days.map((day) => {
    const entries = day.entries.filter((entry) => entry.id !== entryId);
    return entries.length === day.entries.length
      ? day
      : { ...day, entries, totalMinutes: sumMinutes(entries) };
  });
  return withRecalculatedTotals(week, days);
}

function sumMinutes(entries: EntryView[]): number {
  return entries.reduce((sum, entry) => sum + entry.minutes, 0);
}

/**
 * A provisional `EntryView` built from what the member typed, for rendering
 * before the server has answered.
 *
 * The fields the form cannot know are filled from the values the server will
 * itself derive, and deliberately conservatively: `derivedBillable` and
 * `effectiveBillable` are taken from the entity's configured default, which is
 * what `resolveEntityBillability` will apply — but if that guess is wrong, the
 * real response replaces this row a moment later and corrects the badge.
 */
function provisionalEntry(params: {
  id: number;
  localWorkDate: string;
  clientRecordId: number;
  categoryId: number;
  minutes: number;
  note: string | null;
  week: WeekView;
  entities: EntityConfigEntry[];
  categories: TimeCategory[];
}): EntryView {
  const entity = params.entities.find((e) => e.clientRecordId === params.clientRecordId) ?? null;
  const category = params.categories.find((c) => c.id === params.categoryId) ?? null;
  const billable = entity?.defaultBillable ?? false;

  return {
    id: params.id,
    profileId: params.week.profileId,
    profileDisplayName: '',
    localWorkDate: params.localWorkDate,
    clientRecordId: params.clientRecordId,
    clientName: entity?.clientName ?? null,
    categoryId: params.categoryId,
    categoryDisplayName: category?.displayName ?? '',
    categoryType: category?.categoryType ?? 'module',
    minutes: params.minutes,
    note: params.note,
    entryMethod: 'manual',
    roleSnapshot: '',
    derivedBillable: billable,
    effectiveBillable: billable,
    isOverridden: false,
    weekStatus: params.week.status,
    // False while in flight: editing or deleting a row the server has not
    // acknowledged would send a request for an id that does not exist.
    canEdit: false,
    isLongEntry: params.minutes > 16 * 60,
  };
}

interface EntryFieldsProps {
  draft: WeeklyEntryDraft;
  /** Setup's client list, used only to name a selected client that has left the
   *  picker (an inactive external one on an existing entry). */
  entities: EntityConfigEntry[];
  categoryOptions: ComboOption[];
  /** Ids of `leave` categories, which pin the entity to StatBid (§13 decision 12). */
  leaveCategoryIds: Set<number>;
  /** The StatBid entity leave is recorded against, or null when none is configured. */
  internalClientRecordId: number | null;
  busy: boolean;
  /** Namespaces the `id`/`htmlFor` pairs, so several open day forms on one page
   *  do not all label the same element. */
  idPrefix: string;
  submitLabel: string;
  /** Disables the submit button alone, leaving the fields editable — used while
   *  this day already has a create in flight. */
  submitDisabled?: boolean;
  /** Explains the disabled submit button. A disabled control with no reason
   *  given reads as broken. */
  submitDisabledReason?: string;
  /** True while this form's own day has the calendar panel open, so the button
   *  can read as pressed and toggle back off. */
  calendarOpen: boolean;
  onChange: (next: WeeklyEntryDraft) => void;
  onSubmit: () => void;
  onCancel: () => void;
  onToggleCalendar: () => void;
}

/**
 * Size a note textarea to its content.
 *
 * The field starts one row high, matching the inputs beside it, and grows only
 * once the text actually wraps. `height = 'auto'` before the measurement is
 * what makes it SHRINK again as well as grow: `scrollHeight` never reports
 * less than the element's current height, so without the reset a field that
 * grew to three lines would stay three lines after the text was deleted.
 */
function autoSizeNote(element: HTMLTextAreaElement | null): void {
  if (element === null) return;
  element.style.height = 'auto';
  element.style.height = `${element.scrollHeight}px`;
}

/**
 * The client / module / duration / note fields, shared by the add form a day
 * row opens and the edit form an entry opens.
 *
 * One component for both so the two cannot drift apart: they collect the same
 * five values and post them to endpoints with the same validation, and the old
 * screen's separate minutes-only edit form is exactly what this replaces.
 *
 * The three inputs sit on ONE row from `md` up, in the Daily Log's order —
 * client, module, duration — and stack to full width below it, where a 375px
 * line cannot hold them side by side. Hours and minutes stay together on their
 * own line at every width: they are two halves of one value.
 */
function EntryFields({
  draft, entities, categoryOptions, leaveCategoryIds, internalClientRecordId,
  busy, idPrefix, submitLabel, submitDisabled = false, submitDisabledReason,
  calendarOpen, onChange, onSubmit, onCancel, onToggleCalendar,
}: EntryFieldsProps) {
  const leaveSelected = draft.categoryId !== null && leaveCategoryIds.has(draft.categoryId);
  const selectedClientName = draft.clientRecordId === null
    ? undefined
    : (entities.find((e) => e.clientRecordId === draft.clientRecordId)?.clientName
      ?? `Client ${draft.clientRecordId}`);

  /**
   * Selecting a paid-leave category pins the entity to StatBid. The SERVER
   * coerces this regardless of what is sent, so doing it here only makes the
   * coercion visible instead of surprising — the same rule `daily/EntryForm.tsx`
   * applies, kept identical so the two screens do not disagree about where a
   * member's leave went.
   */
  function chooseCategory(categoryId: number) {
    const isLeave = leaveCategoryIds.has(categoryId);
    onChange({
      ...draft,
      categoryId,
      clientRecordId: isLeave && internalClientRecordId !== null
        ? internalClientRecordId
        : draft.clientRecordId,
      error: null,
    });
  }

  return (
    <div className="space-y-2">
      {/* One row from `md`: client, module, duration — the Daily Log's order.
          The `auto` track lets the duration group size to its own two inputs
          rather than stretching to a third of the width. */}
      <div className="grid gap-2 md:grid-cols-[2fr_2fr_auto] md:items-end">
        <div>
          <ClientSelector
            id={`${idPrefix}-client`}
            label="Client / entity"
            scope={ALL_CLIENTS_SCOPE}
            valueKey="match_id"
            filter={isLoggable}
            value={draft.clientRecordId === null ? '' : String(draft.clientRecordId)}
            onChange={(recordId) => onChange({ ...draft, clientRecordId: Number(recordId), error: null })}
            selectedLabel={selectedClientName}
            disabled={busy || leaveSelected}
            placeholder="Select a client"
          />
          {leaveSelected && (
            <p className="mt-xxs text-body-xs text-text-subtitle">
              {internalClientRecordId === null ? 'StatBid not configured' : 'Leave → StatBid'}
            </p>
          )}
        </div>

        <ComboSelect
          label="Module / leave type"
          options={categoryOptions}
          recentIds={[]}
          value={draft.categoryId}
          onChange={chooseCategory}
          disabled={busy}
          placeholder="Select a module"
        />

        <div>
          <span className={labelClass}>Duration</span>
          <div className="flex items-center gap-1">
            <input
              aria-label="Hours"
              value={draft.hours}
              onChange={(event) => onChange({ ...draft, hours: event.target.value, error: null })}
              inputMode="numeric"
              placeholder="0"
              disabled={busy}
              className={`${inputClass} w-16 text-right`}
            />
            <span className="text-xs text-gray-500 dark:text-gray-400">h</span>
            <input
              aria-label="Minutes"
              value={draft.minutes}
              onChange={(event) => onChange({ ...draft, minutes: event.target.value, error: null })}
              inputMode="numeric"
              placeholder="0"
              disabled={busy}
              className={`${inputClass} w-16 text-right`}
            />
            <span className="text-xs text-gray-500 dark:text-gray-400">m</span>
          </div>
        </div>
      </div>

      <div>
        <label className={labelClass} htmlFor={`${idPrefix}-note`}>Note (optional)</label>
        {/* One row high to match the inputs above, growing only once the text
            wraps. `ref` sizes it on mount — the edit form opens with a note
            already in it — and `onInput` keeps it sized as it is typed.
            `resize-none` because the height is now managed, and a manual drag
            would be overwritten by the next keystroke. */}
        <textarea
          id={`${idPrefix}-note`}
          ref={autoSizeNote}
          rows={1}
          value={draft.note}
          onChange={(event) => onChange({ ...draft, note: event.target.value, error: null })}
          onInput={(event) => autoSizeNote(event.currentTarget)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              onSubmit();
            }
          }}
          disabled={busy}
          className={`${inputClass} resize-none overflow-hidden`}
        />
      </div>

      {/* `min-h-11` on every button here is 44px, which the shared classes do
          NOT reach on their own: `py-2.5` plus `text-sm`'s 20px line box is
          40px. `shared/EntryRow.tsx` makes the same correction on its icon
          controls for the same reason. */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onSubmit}
          disabled={busy || submitDisabled}
          className={`${primaryButtonClass} min-h-11`}
          {...(submitDisabled && submitDisabledReason ? { title: submitDisabledReason } : {})}
        >
          <Plus className="h-4 w-4" />
          {submitLabel}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className={`${secondaryButtonClass} min-h-11`}
        >
          Cancel
        </button>
        {/* `ml-auto` pushes it to the far right on one line, and is harmless
            once the row wraps on a narrow screen. */}
        <button
          type="button"
          onClick={onToggleCalendar}
          className={`${secondaryButtonClass} ml-auto min-h-11`}
          title={calendarOpen ? 'Hide calendar' : 'Show calendar'}
          aria-pressed={calendarOpen}
        >
          <CalendarDays className="h-4 w-4" />
          Calendar
        </button>
      </div>

      {submitDisabled && submitDisabledReason && (
        <p className="text-sm text-gray-600 dark:text-gray-400">{submitDisabledReason}</p>
      )}

      {draft.error && (
        <p className="text-sm text-red-600 dark:text-red-400">{draft.error}</p>
      )}
    </div>
  );
}

/** The "+ Log Time" affordance. Sized to its own text and carrying no margin of
 *  its own, so it sits immediately after "No time recorded." on an empty day and
 *  flush left on a day that has entries — its row owns the spacing in both
 *  cases. `min-h-11` is the 44px tap target: `linkButtonClass`'s `py-2.5` plus
 *  `text-sm`'s 20px line box comes to 40px on its own, which is why
 *  `shared/EntryRow.tsx` sets an explicit minimum on its controls too. */
function LogTimeButton({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`${linkButtonClass} min-h-11`}
    >
      <Plus className="h-4 w-4" />
      Log Time
    </button>
  );
}

export default function WeeklyView() {
  const [searchParams, setSearchParams] = useSearchParams();

  /** Seeded from `?week=` so the Daily Log's "Review & Submit Week" link lands on
   *  the week of the day the member was looking at, and so a refresh or a
   *  bookmark returns to the same week. Falls back to the current one whenever
   *  the parameter is absent or not a Monday this screen could load. */
  const [weekStart, setWeekStart] = useState<string>(
    () => parseWeekParam(searchParams.get('week')) ?? mondayOf(todayLocalDate()),
  );
  const [week, setWeek] = useState<WeekView | null>(null);
  const [canOverride, setCanOverride] = useState(false);
  /** Both dropdowns' full lists, from the same `GET /setup` this screen already
   *  called for its capability flag. Fetched ONCE on mount and shared by every
   *  form on the screen — the payload is week-independent reference data, so
   *  there is nothing per-day to ask for. */
  const [categories, setCategories] = useState<TimeCategory[]>([]);
  const [entities, setEntities] = useState<EntityConfigEntry[]>([]);
  const [editing, setEditing] = useState<EntryView | null>(null);
  const [editDraft, setEditDraft] = useState<WeeklyEntryDraft>(emptyDraft);
  /**
   * The days with an add form open, as a set of LocalDates.
   *
   * A set rather than a single "which day is open" value because opening a form
   * on Thursday must not close the half-filled one on Tuesday — someone
   * reconstructing a week works across several days at once, and losing typed
   * input to a click elsewhere on the page is the whole failure this avoids.
   */
  const [openAddDays, setOpenAddDays] = useState<Set<string>>(() => new Set());
  /** Each open day's own field values, keyed by LocalDate. Separate from the set
   *  above so openness and content stay independently addressable. */
  const [addDrafts, setAddDrafts] = useState<Record<string, WeeklyEntryDraft>>({});
  /**
   * Days with a create POST currently in flight.
   *
   * Distinct from `openAddDays`, which only says a form is on screen. A form
   * closes the moment it is submitted, so without this there is nothing to stop
   * a second form being opened on the same day and submitted while the first
   * request is still running. Entries are added to this set when the POST
   * starts and removed when it settles, either way.
   */
  const [inFlightDates, setInFlightDates] = useState<Set<string>>(() => new Set());
  /** The day whose form was opened last, so it can be scrolled into view once
   *  React has actually rendered it. Cleared by the effect that consumes it. */
  const [scrollToDay, setScrollToDay] = useState<string | null>(null);
  /** Which day's calendar panel is open, as a LocalDate, or null when none is.
   *  One panel at a time even though several add forms can be open: the panel
   *  is a wide rail, and two of them would leave no room for the week. */
  const [calendarOpenForDate, setCalendarOpenForDate] = useState<string | null>(null);
  /** The member's own profile timezone, from `/setup`. `CalendarPanel` needs it
   *  to label event times in the zone the events were selected in. */
  const [profileTimezone, setProfileTimezone] = useState<string | null>(null);
  const [overriding, setOverriding] = useState<EntryView | null>(null);
  const [error, setError] = useState<string | null>(null);

  /**
   * What the last successful submission returned, or null when this week has not
   * been submitted in this session.
   *
   * Submission is the most consequential thing a member does on this screen — their
   * acknowledgement that the week is complete and should be used to prepare
   * payment — and it used to complete in silence, with a status chip in the corner
   * as the only signal. A member who misses that clicks again, and the second click
   * increments `submission_version`, so the trail records two submissions where
   * there was one intent. The version is named in the confirmation for the same
   * reason: it is the number the audit trail keys on.
   */
  const [submitted, setSubmitted] = useState<{ version: number; totalMinutes: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  /**
   * How many times the displayed week has been navigated.
   *
   * A write started on one week can still be running when the member pages to
   * another — optimistic rendering is what makes that reachable, because the
   * navigation controls are no longer disabled during a save. Its `.then` closes
   * over the `weekStart` of the render it started in, so without this guard the
   * background refresh would fetch the OLD week and `loadWeek` would put the
   * member back on it, URL included.
   *
   * A counter rather than the week string, and a ref rather than state, because
   * it has to be readable synchronously and be bumped at the MOMENT a
   * navigation starts — `loadWeek` awaits a request before it sets `weekStart`,
   * so anything derived from that state would still read the old week for the
   * whole flight of the navigation request, which is exactly the window this
   * has to cover.
   */
  const navigationRef = useRef(0);

  /** Record that a navigation has begun. Called before `loadWeek`, never after,
   *  so a write settling mid-navigation already sees the bump. */
  function beginNavigation(): void {
    navigationRef.current += 1;
  }

  /** `weekStart` must be the Monday the server itself would compute — see
   *  `mondayOf` — so every caller passes an already-Mondayed date rather than
   *  relying on this to correct one. */
  // Cleared whenever the displayed week changes: a confirmation naming last week's
  // version must never sit above a different week.
  useEffect(() => { setSubmitted(null); }, [weekStart]);

  // The calendar belongs to ONE day, and that day is not on screen any more once
  // the week changes. Without this the panel's state survives the navigation:
  // nothing renders (no day matches the stored date), but paging back would pop
  // it open again for a day the member had closed it on.
  useEffect(() => { setCalendarOpenForDate(null); }, [weekStart]);

  const loadWeek = useCallback(async (start: string) => {
    const data = await getJson<WeekView>(`/weeks/${start}`);
    setWeek(data);
    setWeekStart(data.weekStart);
    // `replace` rather than a push: paging through weeks is browsing one screen,
    // not visiting fourteen pages, and filling the back button with them would
    // make leaving the module a matter of pressing it once per week viewed.
    // Written here rather than in an effect keyed on `weekStart` so it cannot
    // feed back into its own dependencies.
    setSearchParams({ week: data.weekStart }, { replace: true });
  }, [setSearchParams]);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const [setup] = await Promise.all([loadSetup(), loadWeek(weekStart)]);
        if (cancelled) return;
        setCanOverride(setup.canOverrideBillability);
        setCategories(setup.categories);
        setEntities(setup.entities);
        setProfileTimezone(setup.ownTimezone);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
    // Deliberately run once: navigation below calls `loadWeek` directly with
    // its own target date, exactly as `DailyLog`'s arrows and picker do not
    // route through this effect either.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function goto(weeks: number) {
    if (busy) return;
    const next = shiftDate(weekStart, weeks * 7);
    beginNavigation();
    setBusy(true);
    setError(null);
    loadWeek(next)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load that week'))
      .finally(() => setBusy(false));
  }

  /**
   * Fold a mutation's own response back into the week already on screen for the
   * edit form and delete below.
   *
   * Unlike `DailyLog`'s `applyEntry`, this is NOT a splice: `byClient`,
   * `byCategory` and `exceptions` are server-derived aggregates over the whole
   * week (a high-week multiplier, a per-day 24-hour cap, a per-entry long-entry
   * threshold), and recomputing them here would mean re-implementing that
   * derivation a second time, out of step the moment either one changes. A
   * full reload is the authoritative answer, same reasoning `DailyLog` already
   * applies to a timer stop and a billability override, both of which also
   * touch more than the one entry that changed.
   */
  const reloadAfterMutation = useCallback(() => loadWeek(weekStart), [loadWeek, weekStart]);

  /**
   * The same reload, fired and forgotten.
   *
   * The write paths below splice the server's own response into the week
   * immediately, which is enough for the entry rows and both totals. What it is
   * NOT enough for is `byClient`, `byCategory` and `exceptions` — server-derived
   * aggregates whose derivation (a high-week multiplier, a per-day 24-hour cap,
   * a per-entry long-entry threshold) would have to be re-implemented here to
   * update them locally, and would drift the moment the server's changed. So
   * they are refreshed by a real reload that no longer blocks the interaction:
   * those three sections are briefly stale, and correct a couple of seconds
   * later.
   *
   * Failures are deliberately swallowed. The write itself already succeeded and
   * has already been reflected; reporting a failed background refresh as an
   * error on a save that worked would be actively misleading. The stale
   * aggregates correct themselves on the next navigation.
   */
  const refreshAggregatesInBackground = useCallback(() => {
    reloadAfterMutation().catch(() => undefined);
  }, [reloadAfterMutation]);

  const selectableCategories = useMemo(
    () => categories.filter((category) => category.isSelectable),
    [categories],
  );

  const categoryOptions = useMemo<ComboOption[]>(() => selectableCategories.map((category) => ({
    id: category.id,
    label: category.displayName,
  })), [selectableCategories]);

  const leaveCategoryIds = useMemo(
    () => new Set(selectableCategories
      .filter((category) => category.categoryType === 'leave')
      .map((category) => category.id)),
    [selectableCategories],
  );

  const internalClientRecordId = useMemo(
    () => entities.find((entity) => entity.entityType === 'internal')?.clientRecordId ?? null,
    [entities],
  );

  /** Scroll a freshly opened add form into view, after the render that created
   *  it. `block: 'nearest'` scrolls the minimum distance needed rather than
   *  yanking the day to the top of the viewport and losing the days around it. */
  useEffect(() => {
    if (scrollToDay === null) return;
    document.getElementById(`add-form-${scrollToDay}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    setScrollToDay(null);
  }, [scrollToDay]);

  /** Open the calendar for a day, or close it if that same day's is already
   *  open. Opening for a different day switches rather than stacking. */
  function toggleCalendar(localDate: string) {
    setCalendarOpenForDate((current) => (current === localDate ? null : localDate));
  }

  /** A calendar event, applied to that day's add form. The panel offers a
   *  client and category only when it recognises the meeting; a null is "no
   *  suggestion", and the member picks as they would for a typed entry. */
  function importCalendarEvent(localDate: string, event: CalendarEventView) {
    reopenAdd(localDate, {
      clientRecordId: event.suggestedClientRecordId,
      categoryId: event.suggestedCategoryId,
      hours: String(Math.floor(event.minutes / 60)),
      minutes: String(event.minutes % 60),
      note: event.title,
      error: null,
    });
    setScrollToDay(localDate);
  }

  function openAdd(localDate: string) {
    if (busy) return;
    setError(null);
    // Re-opening a day that is already open would discard whatever is typed in
    // it, so the draft is seeded only on the transition from closed to open.
    setAddDrafts((current) => (current[localDate] === undefined
      ? { ...current, [localDate]: emptyDraft() }
      : current));
    setOpenAddDays((current) => {
      const next = new Set(current);
      next.add(localDate);
      return next;
    });
    setScrollToDay(localDate);
  }

  /** Closes ONE day's form. Every other open day keeps its own state. */
  function closeAdd(localDate: string) {
    setOpenAddDays((current) => {
      const next = new Set(current);
      next.delete(localDate);
      return next;
    });
    setAddDrafts((current) => {
      const next = { ...current };
      delete next[localDate];
      return next;
    });
  }

  function setAddDraft(localDate: string, draft: WeeklyEntryDraft) {
    setAddDrafts((current) => ({ ...current, [localDate]: draft }));
  }

  /** Put a day's form back with the values that failed to save still in it, so
   *  a rejected add costs the member nothing to retry. Unlike `openAdd` this
   *  always replaces the draft — that IS the point of reopening. */
  function reopenAdd(localDate: string, draft: WeeklyEntryDraft) {
    setAddDrafts((current) => ({ ...current, [localDate]: draft }));
    setOpenAddDays((current) => {
      const next = new Set(current);
      next.add(localDate);
      return next;
    });
  }

  /**
   * Add an entry to one day, optimistically.
   *
   * The row appears and the form closes before the request is sent. A create
   * costs ~4 seconds against this deployment — a fixed middleware cost plus a
   * dozen sequential database round trips at ~257ms each — and watching an
   * unchanged list for that long to learn that what you typed was accepted is
   * the delay this removes. The same reasoning `daily/DailyLog.tsx` already
   * applies to its own create.
   *
   * `busy` is deliberately NOT set: it disables every control on the screen,
   * and the whole point here is that the member can carry straight on to the
   * next day while this one saves.
   */
  function submitAdd(localDate: string) {
    const draft = addDrafts[localDate];
    // `inFlightDates` is the guard against a second POST for the same day: the
    // form closes on submit, so a member can reopen it and submit again while
    // the first request is still running.
    if (draft === undefined || week === null || inFlightDates.has(localDate)) return;

    const values = readDraft(draft);
    if (!values.ok) {
      setAddDraft(localDate, { ...draft, error: values.error });
      return;
    }

    const tempId = provisionalId();
    const optimistic = provisionalEntry({
      id: tempId,
      localWorkDate: localDate,
      clientRecordId: values.clientRecordId,
      categoryId: values.categoryId,
      minutes: values.minutes,
      note: values.note,
      week,
      entities,
      categories,
    });

    // Captured before the request goes out. If this no longer matches when the
    // response arrives, the member has paged to another week and neither the
    // splice nor the refresh below applies to what is on screen.
    const navAtSubmit = navigationRef.current;

    setError(null);
    setWeek((current) => (current === null ? current : upsertEntry(current, optimistic)));
    closeAdd(localDate);
    setInFlightDates((current) => {
      const next = new Set(current);
      next.add(localDate);
      return next;
    });

    // `localWorkDate` is the day whose row this form sits in — the whole point
    // of an inline per-day form is that the date is not a question. `profileId`
    // is deliberately absent: the server resolves the profile from the session,
    // and a client-supplied one would be ignored at best.
    sendJson<EntryView>('/entries', 'POST', {
      localWorkDate: localDate,
      clientRecordId: values.clientRecordId,
      categoryId: values.categoryId,
      minutes: values.minutes,
      note: values.note,
    })
      .then((saved) => {
        // Paged away while this was in flight: the entry belongs to a week that
        // is no longer displayed, so there is nothing here to splice it into and
        // a refresh would be for the wrong week. Dropped rather than applied —
        // navigating BACK re-fetches that week from the server, which by then
        // includes this entry, so nothing is lost by doing nothing.
        if (navigationRef.current !== navAtSubmit) return;

        // The provisional row is removed and the server's own put in its place,
        // rather than merged: the response is authoritative about the fields the
        // form could only guess at — billability, the rate snapshot, canEdit.
        setWeek((current) => (current === null
          ? current
          : upsertEntry(removeEntryById(current, tempId), saved)));
        refreshAggregatesInBackground();
      })
      .catch((err) => {
        const message = err instanceof Error ? err.message : 'Could not save that entry';

        // Paged away: there is no form on screen to reopen and the provisional
        // row left with the old week's data. Reported at screen level instead,
        // naming the day, so a failed save is never silent just because the
        // member moved on.
        if (navigationRef.current !== navAtSubmit) {
          setError(`An entry for ${formatDayLabel(localDate)} could not be saved: ${message}`);
          return;
        }

        // The row goes away again and the form comes back with what was typed
        // still in it, so nothing has to be re-entered.
        setWeek((current) => (current === null ? current : removeEntryById(current, tempId)));
        reopenAdd(localDate, { ...draft, error: message });
      })
      // Released on success AND on failure, so a rejected create does not leave
      // the day permanently unable to accept another entry.
      .finally(() => setInFlightDates((current) => {
        const next = new Set(current);
        next.delete(localDate);
        return next;
      }));
  }

  function beginEdit(entry: EntryView) {
    if (busy) return;
    setError(null);
    setEditing(entry);
    setEditDraft({
      clientRecordId: entry.clientRecordId,
      categoryId: entry.categoryId,
      hours: String(Math.floor(entry.minutes / 60)),
      minutes: String(entry.minutes % 60),
      note: entry.note ?? '',
      error: null,
    });
  }

  /**
   * Save an edit, optimistically.
   *
   * The new values show at once and the form closes; a refusal puts the old
   * ones back and re-opens the form with the server's message. The rollback is
   * the whole entry as it was, captured before anything changed, so a partial
   * write cannot leave the row half-updated on screen.
   */
  function saveEdit() {
    if (!editing) return;

    const values = readDraft(editDraft);
    if (!values.ok) {
      setEditDraft({ ...editDraft, error: values.error });
      return;
    }

    const target = editing;
    const draftAtSubmit = editDraft;
    const entity = entities.find((e) => e.clientRecordId === values.clientRecordId) ?? null;
    const category = categories.find((c) => c.id === values.categoryId) ?? null;

    // Everything the form could have changed, applied to the row already on
    // screen. The fields it cannot know — the rate snapshot, the override state
    // — are carried over untouched and corrected by the response.
    const optimistic: EntryView = {
      ...target,
      clientRecordId: values.clientRecordId,
      clientName: entity?.clientName ?? null,
      categoryId: values.categoryId,
      categoryDisplayName: category?.displayName ?? target.categoryDisplayName,
      categoryType: category?.categoryType ?? target.categoryType,
      minutes: values.minutes,
      note: values.note,
      isLongEntry: values.minutes > 16 * 60,
    };

    // Same guard as the add path — see `submitAdd`.
    const navAtSubmit = navigationRef.current;

    setError(null);
    setEditing(null);
    setWeek((current) => (current === null ? current : upsertEntry(current, optimistic)));

    // No date in the payload: the entry belongs to the day whose row it is being
    // edited in, and this screen no longer offers moving it. `localWorkDate` is
    // therefore absent rather than sent unchanged — sending it would make the
    // server treat an ordinary edit as a move and touch a second week for
    // nothing. The field names are the server's own (`clientRecordId`, not
    // `clientId`): `validateEntryUpdate` rejects any key it does not recognise
    // with a 400 naming it.
    sendJson<EntryView>(`/entries/${target.id}`, 'PATCH', {
      minutes: values.minutes,
      clientRecordId: values.clientRecordId,
      categoryId: values.categoryId,
      note: values.note,
    })
      .then((saved) => {
        // Paged away — see the same guard in `submitAdd`.
        if (navigationRef.current !== navAtSubmit) return;

        setWeek((current) => (current === null ? current : upsertEntry(current, saved)));
        refreshAggregatesInBackground();
      })
      .catch((err) => {
        const message = err instanceof Error ? err.message : 'Could not save that change';

        // Paged away: reopening the edit form would put it on a week that is not
        // displayed, so the failure is reported at screen level instead. The
        // entry is untouched on the server, so nothing needs rolling back — the
        // old week's data went with the navigation and re-fetches on return.
        if (navigationRef.current !== navAtSubmit) {
          setError(`A change to the ${formatDayLabel(target.localWorkDate)} entry `
            + `could not be saved: ${message}`);
          return;
        }

        // The row goes back to exactly what it was, and the form re-opens on it
        // carrying the rejected values so they can be corrected rather than
        // retyped.
        setWeek((current) => (current === null ? current : upsertEntry(current, target)));
        setEditing(target);
        setEditDraft({ ...draftAtSubmit, error: message });
      });
  }

  function deleteEntry(entry: EntryView) {
    if (busy) return;
    setError(null);
    if (editing?.id === entry.id) setEditing(null);
    setBusy(true);
    sendJson(`/entries/${entry.id}`, 'DELETE')
      .then(reloadAfterMutation)
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not delete that entry'))
      .finally(() => setBusy(false));
  }

  /**
   * Submit (or resubmit) the week on screen. Guarded against a double-click
   * with `busy`, cleared in `finally` so a rejected write never leaves the
   * button permanently disabled.
   *
   * The response IS the updated `WeekView` — spliced straight in rather than
   * refetched, because the write already told us the answer and every request
   * here carries ~556ms of fixed middleware before its handler even runs.
   */
  function submit() {
    if (busy || week === null || week.isHistorical || week.timerRunning) return;
    setBusy(true);
    setError(null);
    sendJson<WeekView>(`/weeks/${weekStart}/submit`, 'POST')
      .then((saved) => {
        setWeek(saved);
        setSubmitted({
          version: saved.submissionVersion ?? 1,
          totalMinutes: saved.totalMinutes,
        });
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not submit this week'))
      .finally(() => setBusy(false));
  }

  if (loading) {
    return <p className="p-4 text-sm text-gray-500 dark:text-gray-400">Loading…</p>;
  }

  if (week === null) {
    return (
      <div className="m-4 flex items-start gap-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
        <span>{error ?? 'This week could not be loaded.'}</span>
      </div>
    );
  }

  const submitDisabledReason = week.timerRunning
    ? 'Stop your running timer before submitting'
    : null;

  return (
    <div className="space-y-3 p-4">
      <div className="flex items-center gap-2">
        <Send className="h-5 w-5 text-[#346ED9] dark:text-[#4A88FB]" />
        <h1 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Weekly Review</h1>
      </div>

      <div className={`${cardClass} p-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => goto(-1)} disabled={busy} className={secondaryButtonClass} title="Previous week">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <DayPicker
              value={weekStart}
              disabled={busy}
              onChange={(picked) => {
                if (busy) return;
                const monday = mondayOf(picked);
                beginNavigation();
                setBusy(true);
                setError(null);
                loadWeek(monday)
                  .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load that week'))
                  .finally(() => setBusy(false));
              }}
            />
            <button type="button" onClick={() => goto(1)} disabled={busy} className={secondaryButtonClass} title="Next week">
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="text-left md:text-right">
            <span className="text-sm text-gray-500 dark:text-gray-400">
              {formatDayLabel(week.weekStart)} – {formatDayLabel(week.weekEnd)}
            </span>
            <div>
              <span className="text-sm text-gray-500 dark:text-gray-400">Total </span>
              <span className="text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
                {formatTotal(week.totalMinutes)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* The status used to be a grey chip in the corner of the card above, which
          read the same whether the week was finished or overdue. It is now the
          loudest thing on the screen, colour-coded by state, and it carries its
          own copy of the submit button so that reviewing a week never requires
          scrolling to the bottom to act on it. */}
      <WeekStatusBanner week={week} busy={busy} onSubmit={submit} />

      {error && (
        <div className="flex items-start gap-2 rounded border border-red-300 bg-red-50 p-2 text-sm text-red-800 dark:border-red-700 dark:bg-red-950 dark:text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* TS-04: the three exception flags, each its own badge because a member's
          response to each is different — a long entry might be a typo, a high
          week might be expected overtime, an over-cap day is almost certainly a
          mistake. A single generic "issues" warning would blur that. */}
      {(week.exceptions.hasLongEntry || week.exceptions.isHighWeek || week.exceptions.hasOverCapDay) && (
        <div className="flex flex-wrap gap-2">
          {week.exceptions.hasLongEntry && (
            <span
              className={`${badgeClass} bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200`}
              title="At least one entry is over 16 hours"
            >
              <AlertTriangle className="mr-1 h-3 w-3" />
              Long entry
            </span>
          )}
          {week.exceptions.isHighWeek && (
            <span
              className={`${badgeClass} bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200`}
              title="This week's total is well above expected hours"
            >
              <TrendingUp className="mr-1 h-3 w-3" />
              High week
            </span>
          )}
          {week.exceptions.hasOverCapDay && (
            <span
              className={`${badgeClass} bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200`}
              title="At least one day is over 24 hours"
            >
              <CalendarClock className="mr-1 h-3 w-3" />
              Over-cap day
            </span>
          )}
        </div>
      )}

      <WeekTotals byClient={week.byClient} byCategory={week.byCategory} />

      {/* Mon-Sun, all seven days, including empty ones — a member checking a
          week needs to see the day they forgot. This is a review-and-submit
          surface, not an entry surface (§5.4): entries are editable and
          deletable below, but there is no add-entry form and no timer control
          here — the Daily Log stays where time is logged. */}
      <div className="space-y-2">
        {week.days.map((day) => (
          /* The day card and its calendar panel are flex siblings, exactly as
             `daily/DailyLog.tsx` arranges the same two things: `flex-wrap` plus
             the panel's own `w-full lg:w-80` drops it beneath the day on a
             narrow screen and pins it to a 320px rail from `lg` up.
             `items-start` stops it stretching to the day's height. */
          <div key={day.localDate} className="flex flex-wrap items-start gap-3">
            <div className={`${cardClass} min-w-0 flex-1`}>
              <div className="flex items-center justify-between border-b border-gray-100 px-3 py-2 dark:border-gray-800">
                <span className="text-sm font-medium text-gray-900 dark:text-gray-100">
                  {formatDayLabel(day.localDate)}
                </span>
                <span className="text-sm tabular-nums text-gray-700 dark:text-gray-300">
                  {formatTotal(day.totalMinutes)}
                </span>
              </div>

              {day.entries.map((entry) => (
                editing?.id === entry.id
                  ? (
                    <div key={entry.id} className="border-b border-gray-100 p-3 last:border-b-0 dark:border-gray-800">
                      <EntryFields
                        draft={editDraft}
                        entities={entities}
                        categoryOptions={categoryOptions}
                        leaveCategoryIds={leaveCategoryIds}
                        internalClientRecordId={internalClientRecordId}
                        busy={busy}
                        idPrefix={`edit-${entry.id}`}
                        submitLabel="Save"
                        calendarOpen={calendarOpenForDate === day.localDate}
                        onChange={setEditDraft}
                        onSubmit={saveEdit}
                        onCancel={() => setEditing(null)}
                        onToggleCalendar={() => toggleCalendar(day.localDate)}
                      />
                    </div>
                  )
                  : (
                    /* A row still in flight is wrapped rather than rendered
                       differently: its Edit and Delete controls are already
                       disabled (the provisional entry carries `canEdit: false`,
                       which `shared/EntryRow.tsx` reads), but a disabled control
                       with no explanation reads as broken. The title sits on the
                       wrapper because the buttons themselves live in EntryRow,
                       which is shared with the Daily Log and out of scope here.
                       `aria-busy` carries the same fact to a screen reader. */
                    <div
                      key={entry.id}
                      {...(isInFlight(entry) ? { title: 'Saving…', 'aria-busy': true } : {})}
                      className={isInFlight(entry) ? 'opacity-60' : undefined}
                    >
                      <EntryRow
                        entry={entry}
                        canOverride={canOverride}
                        busy={busy}
                        onEdit={beginEdit}
                        onOverride={setOverriding}
                        onDelete={deleteEntry}
                      />
                    </div>
                  )
              ))}

              {/* A day with nothing on it still SAYS so — that is the fact a
                  member checking a week needs — but it is no longer a dead end
                  that sends them back to the Daily Log: the affordance to fix it
                  sits on the same line. On a day that already has entries the
                  same button sits below them, under its own divider. */}
              {openAddDays.has(day.localDate)
                ? (
                  <div
                    id={`add-form-${day.localDate}`}
                    className="border-t border-gray-100 p-3 dark:border-gray-800"
                  >
                    <EntryFields
                      draft={addDrafts[day.localDate] ?? emptyDraft()}
                      entities={entities}
                      categoryOptions={categoryOptions}
                      leaveCategoryIds={leaveCategoryIds}
                      internalClientRecordId={internalClientRecordId}
                      busy={busy}
                      idPrefix={`add-${day.localDate}`}
                      submitLabel="Add"
                      submitDisabled={inFlightDates.has(day.localDate)}
                      submitDisabledReason="Still saving the last entry on this day…"
                      calendarOpen={calendarOpenForDate === day.localDate}
                      onChange={(next) => setAddDraft(day.localDate, next)}
                      onSubmit={() => submitAdd(day.localDate)}
                      onCancel={() => closeAdd(day.localDate)}
                      onToggleCalendar={() => toggleCalendar(day.localDate)}
                    />
                  </div>
                )
                : (
                  /* `gap-3` is the 12px between "No time recorded." and the
                     button. Both sit at the START of the row — no
                     `justify-between` — so the pair reads as one sentence and
                     its answer, rather than the button drifting to the far edge
                     of a wide card. On a day that has entries the button is
                     alone here and lands flush left under them. */
                  <div
                    className={day.entries.length === 0
                      ? 'flex flex-wrap items-center gap-3 px-3 py-2'
                      : 'flex flex-wrap items-center gap-3 border-t border-gray-100 px-3 py-2 dark:border-gray-800'}
                  >
                    {day.entries.length === 0 && (
                      <span className="text-sm text-gray-500 dark:text-gray-400">
                        No time recorded.
                      </span>
                    )}
                    <LogTimeButton onClick={() => openAdd(day.localDate)} disabled={busy} />
                  </div>
                )}
            </div>

            {calendarOpenForDate === day.localDate && (
              <CalendarPanel
                localDate={day.localDate}
                timezone={profileTimezone}
                onImport={(event) => importCalendarEvent(day.localDate, event)}
                onClose={() => setCalendarOpenForDate(null)}
              />
            )}
          </div>
        ))}
      </div>

      <div className={`${cardClass} p-3`}>
        {week.isHistorical
          ? (
            <p className="text-sm text-gray-600 dark:text-gray-400">
              This week is imported history from before your tracking start date. It cannot be
              submitted.
            </p>
          )
          : week.status === 'payment_locked'
            ? (
              <p className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
                <Lock className="h-4 w-4 shrink-0" />
                This week is locked for payment and can no longer be submitted.
              </p>
            )
            : (
              <div className="space-y-2">
                {/* Success is stated as plainly as failure is. The version is
                    included because it is what the audit trail keys on, and it is
                    a member's only on-screen clue that they have submitted this
                    week before. */}
                {submitted !== null && (
                  <div className="flex items-start gap-2 rounded border border-green-300 bg-green-50 p-2 text-sm text-green-900 dark:border-green-700 dark:bg-green-950 dark:text-green-200">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      Week submitted — version {submitted.version}, {formatTotal(submitted.totalMinutes)}.
                      {submitted.version > 1 && ' Your earlier submission is kept in the audit history.'}
                    </span>
                  </div>
                )}

                {/* A week submitted before this session says so, rather than
                    leaving the status chip to carry it alone. */}
                {submitted === null && week.status === 'submitted' && (
                  <p className="flex items-start gap-2 text-sm text-gray-600 dark:text-gray-400">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-600 dark:text-green-400" />
                    <span>
                      Submitted as version {week.submissionVersion ?? 1}
                      {week.submittedAtUtc !== null && ` on ${formatSubmittedAt(week.submittedAtUtc)}`}.
                      Submitting again records a new version.
                    </span>
                  </p>
                )}

                {week.status === 'resubmission_required' && (
                  <p className="flex items-start gap-2 text-sm text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>This week changed after it was submitted, so it needs resubmitting.</span>
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={submit}
                    disabled={busy || week.timerRunning}
                    className={primaryButtonClass}
                  >
                    <Send className="h-4 w-4" />
                    {submitButtonLabel(week.status)}
                  </button>
                  {submitDisabledReason && (
                    <span className="text-sm text-amber-700 dark:text-amber-300">
                      {submitDisabledReason}
                    </span>
                  )}
                </div>
              </div>
            )}
      </div>

      {overriding && (
        <BillabilityOverrideDialog
          entry={overriding}
          onClose={() => setOverriding(null)}
          onDone={async () => { setOverriding(null); await reloadAfterMutation(); }}
        />
      )}
    </div>
  );
}
