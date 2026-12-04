// apps/client/src/modules/time/daily/EntryForm.tsx
import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import type {
  EntityConfigEntry, EntryView, RecentCombo, TimeCategory, ComboOption, EntryFormPrefill,
  FilterClientOption, FilterScope,
} from '@argos/types';
import { ExternalLink, HelpCircle, Play, Plus, X } from 'lucide-react';
import ClientSelector from '@/modules/shared/ClientSelector';
import ComboSelect from '../shared/ComboSelect';
import {
  inputClass, labelClass, linkButtonClass, primaryButtonClass, secondaryButtonClass,
} from '../shared/timeStyles';

/** The "Choosing the Right Module" section of the Confluence runbook. Hardcoded
 *  deliberately: this is a documentation link, not an API endpoint, so it does
 *  not belong behind `env.API_URL` and has no config surface of its own. */
const MODULE_HELP_URL = 'https://statbid.atlassian.net/wiki/spaces/sb/pages/'
  + '855343107/Track+and+Submit+Time+in+Argos#Choosing-the-Right-Module';

/** Every client whatever its status: the internal StatBid entity is Inactive in
 *  `clients` and must still be offered, so the status rule lives in `isLoggable`. */
const ALL_CLIENTS_SCOPE: FilterScope = { status: 'all' };

/**
 * TE-04: the selector offers ACTIVE client records plus StatBid and Poolaroo.
 * An inactive external client stays out — its history remains reportable, but
 * new time should not be logged against it — while an internal or lab entity
 * is always available whatever its status, because internal work and paid
 * leave have to go somewhere. `weekly/WeeklyView.tsx` applies the same rule.
 */
const isLoggable = (client: FilterClientOption) =>
  client.entityType !== 'external' || client.status === 'Active';


interface EntryFormProps {
  categories: TimeCategory[];
  entities: EntityConfigEntry[];
  recents: RecentCombo[];
  /** Present when editing; absent when adding. */
  editing: EntryView | null;
  busy: boolean;
  /** Hidden when a timer is already running — TM-02 allows only one. */
  canStartTimer: boolean;
  /** Set when the calendar panel hands an event over. Applied when the object
   *  identity changes, so clicking the same event twice re-fills the form
   *  rather than silently doing nothing. Null fields mean "no suggestion" —
   *  the member picks, exactly as they would for a hand-typed entry. */
  prefill?: EntryFormPrefill | null;
  /**
   * `localWorkDate` is present only when editing AND only when the member
   * actually changed the date, which is what turns the PATCH into a move. An
   * add always belongs to the day already on screen, so the field is not
   * offered there and the property is absent.
   */
  onSubmit: (values: {
    clientRecordId: number;
    categoryId: number;
    minutes: number;
    note: string | null;
    localWorkDate?: string;
  }) => void;
  /**
   * `targetEntryId` is set when the timer should ADD to the entry being
   * edited rather than record a new one. The other three are sent regardless
   * — the server ignores them for an appending start and takes the client,
   * category and note from the entry itself — so this stays one call shape.
   */
  onStartTimer: (values: {
    clientRecordId: number;
    categoryId: number;
    note: string | null;
    targetEntryId?: number;
  }) => void;
  onCancelEdit: () => void;
  /** Clients where the member holds a role this month: listed first (R4.6), and the clients a
   *  Core service entry is expected on (R4.8). Absent until loaded, which shows no prompt. */
  myClientIds?: number[];
}

/** Hours and minutes as stored minutes. Mirrors the server's `toMinutes`, which
 *  also allows minutes above 59 — someone typing "0h 90m" means 90 minutes, and
 *  rejecting that is pedantry rather than validation. The server revalidates; a
 *  duplicated bound here only spares a round trip. */
function toMinutes(hours: string, minutes: string): number {
  const h = hours.trim() === '' ? 0 : Number(hours);
  const m = minutes.trim() === '' ? 0 : Number(minutes);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || m < 0) return NaN;
  return h * 60 + m;
}

/**
 * A LocalDate as a short human label.
 *
 * Built from the string's own components and anchored at UTC noon, never parsed
 * as an instant: `new Date('2026-08-18')` is read as UTC midnight, which renders
 * as the previous day for anyone west of Greenwich. The same hazard `DayPicker`
 * and `services/rowMappers.ts` both document.
 */
function formatDayLabel(localDate: string): string {
  const [y, m, d] = localDate.split('-').map(Number);
  if (!y || !m || !d) return localDate;
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
  });
}

export default function EntryForm({
  categories, entities, recents, editing, busy, canStartTimer, prefill,
  onSubmit, onStartTimer, onCancelEdit, myClientIds,
}: EntryFormProps) {
  const [clientRecordId, setClientRecordId] = useState<number | null>(null);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [hours, setHours] = useState('');
  const [minutes, setMinutes] = useState('');
  const [note, setNote] = useState('');
  /** The date the entry being edited is filed under, 'YYYY-MM-DD'. Empty while
   *  adding, where the day on screen is the only possible answer. */
  const [workDate, setWorkDate] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  // Load the entry being edited into the form, and clear it again when the
  // member cancels. Keyed on the entry id so switching directly from editing
  // one row to editing another reloads rather than keeping the first one's values.
  useEffect(() => {
    if (editing === null) {
      setClientRecordId(null);
      setCategoryId(null);
      setHours('');
      setMinutes('');
      setNote('');
      setWorkDate('');
      return;
    }
    setClientRecordId(editing.clientRecordId);
    setCategoryId(editing.categoryId);
    setHours(String(Math.floor(editing.minutes / 60)));
    setMinutes(String(editing.minutes % 60));
    setNote(editing.note ?? '');
    setWorkDate(editing.localWorkDate);
  }, [editing?.id, editing]);

  // Applied when the calendar panel hands an event over. Keyed on the object
  // identity itself, not its contents, so clicking the same event twice
  // re-fills the form rather than silently doing nothing (the member may have
  // since changed the fields by hand). Runs after the `editing` effect above,
  // so importing an event while mid-edit clears the edit first and then fills
  // in the event's values, rather than the other way around.
  useEffect(() => {
    if (prefill == null) return;
    setClientRecordId(prefill.clientRecordId);
    setCategoryId(prefill.categoryId);
    setHours(String(Math.floor(prefill.minutes / 60)));
    setMinutes(String(prefill.minutes % 60));
    setNote(prefill.note);
  }, [prefill]);

  const selectableCategories = useMemo(
    () => categories.filter((category) => category.isSelectable),
    [categories],
  );

  const selectedCategory = useMemo(
    () => selectableCategories.find((category) => category.id === categoryId) ?? null,
    [selectableCategories, categoryId],
  );

  const internalEntity = useMemo(
    () => entities.find((entity) => entity.entityType === 'internal') ?? null,
    [entities],
  );

  /** The current client's name from setup, so an entry against a client that
   *  has left the list (an inactive external one) still shows who it is. */
  const selectedClientName = useMemo(() => {
    if (clientRecordId === null) return undefined;
    const entity = entities.find((e) => e.clientRecordId === clientRecordId);
    return entity?.clientName ?? `Client ${clientRecordId}`;
  }, [entities, clientRecordId]);

  // No sublabel: the category's type/area is Setup-page reference data, not
  // something a member needs while logging their own time (Setup admins can
  // see it under Time Tracking Setup > Categories).
  const categoryOptions = useMemo<ComboOption[]>(() => selectableCategories.map((category) => ({
    id: category.id,
    label: category.displayName,
  })), [selectableCategories]);

  /**
   * Selecting a paid-leave category locks the entity to StatBid (§13 decision
   * 12). The SERVER coerces this regardless of what is sent, so this only makes
   * the coercion visible instead of surprising — the member sees where their
   * leave is going before they save it.
   */
  const leaveSelected = selectedCategory?.categoryType === 'leave';
  useEffect(() => {
    if (leaveSelected && internalEntity !== null) {
      setClientRecordId(internalEntity.clientRecordId);
    }
  }, [leaveSelected, internalEntity]);

  // TE-07: the clients logged to most recently are pinned above the full list.
  const recentClientKeys = useMemo(
    () => [...new Set(recents.map((combo) => String(combo.clientRecordId)))],
    [recents],
  );
  const myClientKeys = useMemo(() => (myClientIds ?? []).map(String), [myClientIds]);
  // R4.8: a soft prompt, never a block, when delivery work goes to a client the member holds no role
  // on. Internal and lab entities are exempt: they have no roles.
  const selectedEntity = entities.find((entity) => entity.clientRecordId === clientRecordId);
  const noRolePrompt = myClientIds !== undefined
    && clientRecordId !== null
    && selectedCategory?.systemArea === 'Core service'
    && selectedEntity?.entityType === 'external'
    && !myClientIds.includes(clientRecordId);
  const recentCategoryIds = useMemo(
    () => [...new Set(recents.map((combo) => combo.categoryId))],
    [recents],
  );

  function readValues(): { clientRecordId: number; categoryId: number; note: string | null } | null {
    setLocalError(null);
    if (clientRecordId === null) {
      setLocalError('Choose a client or entity');
      return null;
    }
    if (categoryId === null) {
      setLocalError('Choose a module or leave type');
      return null;
    }
    const trimmed = note.trim();
    return { clientRecordId, categoryId, note: trimmed === '' ? null : trimmed };
  }

  function submit(event: FormEvent | KeyboardEvent<HTMLTextAreaElement>) {
    event.preventDefault();
    const values = readValues();
    if (values === null) return;

    const total = toMinutes(hours, minutes);
    if (!Number.isFinite(total)) {
      setLocalError('Enter hours and minutes as whole numbers');
      return;
    }
    if (total <= 0) {
      setLocalError('Enter a duration greater than zero');
      return;
    }
    if (total > 1440) {
      setLocalError('A single entry cannot exceed 24 hours');
      return;
    }
    // Sent only when it differs from where the entry already is. An unchanged
    // date would make the server treat an ordinary edit as a move and touch a
    // second week for nothing; a changed one is the whole point of the field.
    const moved = editing !== null && workDate !== '' && workDate !== editing.localWorkDate;
    onSubmit({
      ...values,
      minutes: total,
      ...(moved ? { localWorkDate: workDate } : {}),
    });
  }

  function startTimer() {
    const values = readValues();
    if (values === null) return;
    // Editing an entry means the timer tops THAT entry up. The unsaved edits
    // in the form are deliberately not sent with it: starting a timer is not
    // a save, and silently committing a half-typed duration because the
    // member reached for the timer would be a surprise. The bar says what the
    // timer is adding to, and Save is still there.
    onStartTimer(editing === null ? values : { ...values, targetEntryId: editing.id });
  }

  return (
    <form onSubmit={submit} className="grid gap-2 md:grid-cols-[2fr_2fr_auto_3fr_auto]">
      <div>
        <ClientSelector
          id="entry-client"
          label="Client / entity"
          scope={ALL_CLIENTS_SCOPE}
          valueKey="match_id"
          filter={isLoggable}
          pinned={recentClientKeys}
          assigned={myClientKeys}
          value={clientRecordId === null ? '' : String(clientRecordId)}
          onChange={(recordId) => setClientRecordId(Number(recordId))}
          selectedLabel={selectedClientName}
          disabled={busy || leaveSelected}
          placeholder="Select a client"
        />
        {leaveSelected && (
          <p className="mt-xxs text-body-xs text-text-subtitle">
            {internalEntity === null ? 'StatBid not configured' : 'Leave → StatBid'}
          </p>
        )}
      </div>

      <ComboSelect
        label="Module / leave type"
        options={categoryOptions}
        recentIds={recentCategoryIds}
        value={categoryId}
        onChange={setCategoryId}
        disabled={busy}
        placeholder="Select a module"
      />

      <div>
        <span className={labelClass}>Duration</span>
        <div className="flex items-center gap-1">
          <input
            aria-label="Hours"
            value={hours}
            onChange={(event) => setHours(event.target.value)}
            inputMode="numeric"
            placeholder="0"
            disabled={busy}
            className={`${inputClass} w-14 text-right`}
          />
          <span className="text-xs text-gray-500 dark:text-gray-400">h</span>
          <input
            aria-label="Minutes"
            value={minutes}
            onChange={(event) => setMinutes(event.target.value)}
            inputMode="numeric"
            placeholder="0"
            disabled={busy}
            className={`${inputClass} w-14 text-right`}
          />
          <span className="text-xs text-gray-500 dark:text-gray-400">m</span>
        </div>
      </div>

      <div>
        <label className={labelClass} htmlFor="entry-note">Note (optional)</label>
        {/* A textarea rather than an input, so a note that describes a few
            hours of work is readable while it's being typed. Enter now
            inserts a newline instead of submitting the form, so Cmd/Ctrl+Enter
            keeps a one-key path to save for keyboard users. */}
        <textarea
          id="entry-note"
          rows={3}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) submit(event);
          }}
          disabled={busy}
          className={`${inputClass} resize-y`}
        />
      </div>

      <div className="flex items-end gap-1">
        <button type="submit" disabled={busy} className={primaryButtonClass}>
          <Plus className="h-4 w-4" />
          {editing ? 'Save' : 'Add'}
        </button>
        {editing && (
          <button type="button" onClick={onCancelEdit} disabled={busy} className={secondaryButtonClass}>
            <X className="h-4 w-4" />
            Cancel
          </button>
        )}
        {/* Offered while editing too, where it means "add to this entry"
            rather than "record a new one". Still hidden when a timer is
            already running — TM-02 allows only one — and hidden on an entry
            this member may not edit, since an append is an edit. */}
        {canStartTimer && (editing === null || editing.canEdit) && (
          <button
            type="button"
            onClick={startTimer}
            disabled={busy}
            className={secondaryButtonClass}
            title={editing === null
              ? 'Start a timer and record it as a new entry'
              : 'Start a timer and add its time to this entry when you stop it'}
          >
            <Play className="h-4 w-4" />
            {editing === null ? 'Start timer' : 'Start timer on this entry'}
          </button>
        )}
      </div>

      {/* Edit-mode only, and a full-width row rather than a sixth grid track —
          the five tracks are sized for the add controls, and a field that
          appears and disappears must not resize them underneath the member.
          Adding is deliberately not offered a date: a new entry belongs to the
          day already on screen, which the nav above this form is for. */}
      {editing !== null && (
        <div className="md:col-span-5">
          <label className={labelClass} htmlFor="entry-work-date">Date</label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="entry-work-date"
              type="date"
              value={workDate}
              onChange={(event) => {
                // An empty value means the field was cleared rather than a date
                // picked. There is no such thing as an entry with no date, so
                // the previous one stands until a real date replaces it.
                if (event.target.value !== '') setWorkDate(event.target.value);
              }}
              disabled={busy}
              className={`${inputClass} w-auto`}
            />
            {workDate !== '' && workDate !== editing.localWorkDate && (
              <span className="text-xs text-amber-700 dark:text-amber-300">
                Saving moves this entry off {formatDayLabel(editing.localWorkDate)}.
              </span>
            )}
          </div>
        </div>
      )}

      {/* A full-width row rather than a sixth grid track: the five tracks are
          sized for the controls, and this belongs to the Module field's
          decision rather than to a column of its own. Same `md:col-span-5`
          device the two message rows below already use.

          Deliberately placed above those rows so the link never moves — a
          warning or error appears beneath it instead of shoving it down the
          page while the member is reading it. */}
      <div className="md:col-span-5">
        <a href={MODULE_HELP_URL} target="_blank" rel="noopener noreferrer" className={linkButtonClass}>
          <HelpCircle className="h-4 w-4" />
          What module should I choose?
          <ExternalLink className="h-3 w-3" />
        </a>
      </div>

      {noRolePrompt && (
        <p className="md:col-span-5 text-sm text-text-subtitle">
          {"You don't hold a role on this client this month, so this time will count as Unassigned in "
            + "Profitability by Client. That's fine if it's intended; you can still save it."}
        </p>
      )}

      {leaveSelected && internalEntity === null && (
        <p className="md:col-span-5 text-sm text-amber-700 dark:text-amber-300">
          Paid leave is recorded against StatBid, and no StatBid entity is configured yet.
          An admin must create it before leave can be logged.
        </p>
      )}

      {localError && (
        <p className="md:col-span-5 text-sm text-red-600 dark:text-red-400">{localError}</p>
      )}
    </form>
  );
}
