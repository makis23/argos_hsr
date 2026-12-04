// apps/client/src/modules/time/daily/CalendarPanel.tsx
import { useCallback, useEffect, useState } from 'react';
import type { CalendarEventView, CalendarStatus } from '@argos/types';
import { CalendarDays, Check, Link2, RefreshCw, X } from 'lucide-react';
import env from '@/config/env';
import { getJson, sendJson } from '../apiClient';
import { cardClass, primaryButtonClass, secondaryButtonClass } from '../shared/timeStyles';

interface CalendarPanelProps {
  /** The day being viewed, in the member's own local calendar. */
  localDate: string;
  /** The profile's IANA timezone, or null while it has not loaded yet. Event
   *  *selection* already happens server-side in this zone (I1); this is what
   *  makes the printed labels agree with it too. */
  timezone: string | null;
  onImport: (event: CalendarEventView) => void;
  onClose: () => void;
}

function timeLabel(iso: string, timezone: string | null): string {
  // Falls back to the browser's zone only while the profile's has not loaded
  // yet — never renders nothing. Once loaded, the profile zone is used even
  // when it differs from the viewer's machine, so an event that selection
  // already placed on this day is not mislabelled under it.
  return new Date(iso).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    ...(timezone ? { timeZone: timezone } : {}),
  });
}

function durationLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h === 0 ? `${m}m` : `${h}h ${String(m).padStart(2, '0')}m`;
}

/**
 * The day's calendar events, as an accelerator for logging time.
 *
 * Nothing on the Daily Log depends on this panel working (design I5): if the
 * grant is missing, stale, or Google is unreachable, the panel says so in a
 * sentence and every other control on the screen behaves exactly as it does
 * with the panel closed.
 */
export default function CalendarPanel({ localDate, timezone, onImport, onClose }: CalendarPanelProps) {
  const [status, setStatus] = useState<CalendarStatus | null>(null);
  const [events, setEvents] = useState<CalendarEventView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await getJson<CalendarStatus>('/calendar/status');
      setStatus(next);
      if (!next.connected) { setEvents(null); return; }
      setEvents(await getJson<CalendarEventView[]>(`/calendar/events?date=${localDate}`));
    } catch (cause: unknown) {
      setEvents(null);
      setError(cause instanceof Error ? cause.message : 'Could not read your calendar');
    } finally {
      setLoading(false);
    }
  }, [localDate]);

  useEffect(() => { void load(); }, [load]);

  const disconnect = async () => {
    // Wrapped like every other call in this panel: `sendJson` throws on a
    // non-2xx, and a bare `void disconnect()` at the call site would otherwise
    // leave a failed disconnect as an unhandled rejection with no feedback.
    try {
      await sendJson<void>('/calendar', 'DELETE');
      await load();
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : 'Could not disconnect Google Calendar');
    }
  };

  return (
    <aside className={`${cardClass} w-full shrink-0 p-3 lg:w-80`} aria-label="Google Calendar">
      <header className="mb-2 flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-sm font-medium text-gray-900 dark:text-gray-100">
          <CalendarDays className="h-4 w-4 text-[#346ED9] dark:text-[#4A88FB]" />
          Calendar
        </h2>
        <div className="flex items-center gap-1">
          <button type="button" className={secondaryButtonClass} onClick={() => { void load(); }} aria-label="Refresh">
            <RefreshCw className="h-4 w-4" />
          </button>
          <button type="button" className={secondaryButtonClass} onClick={onClose} aria-label="Close calendar">
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {error !== null && (
        <p role="alert" className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs
                                   text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          {error}
        </p>
      )}

      {status !== null && !status.connected && (
        <div className="space-y-2 py-2">
          <p className="text-xs text-gray-600 dark:text-gray-400">
            Connect your Google Calendar to log meetings in one click. Argos asks
            only to read your calendar, and the connection lasts until you sign out.
          </p>
          {/* A full navigation, not fetch: this starts an OAuth redirect. */}
          <a className={primaryButtonClass} href={`${env.API_URL}/api/time/calendar/connect`}>
            <Link2 className="h-4 w-4" />
            Connect Google Calendar
          </a>
        </div>
      )}

      {loading && <p className="py-2 text-xs text-gray-500 dark:text-gray-400">Loading…</p>}

      {status?.connected === true && events !== null && events.length === 0 && !loading && (
        <p className="py-2 text-xs text-gray-500 dark:text-gray-400">
          No timed events on this day. All-day events and meetings you declined are not shown.
        </p>
      )}

      <ul className="space-y-1">
        {(events ?? []).map((event) => (
          <li key={event.eventId}>
            <button
              type="button"
              onClick={() => onImport(event)}
              className="w-full rounded border border-gray-200 px-2 py-1.5 text-left hover:bg-gray-50
                         focus:outline-none focus:ring-2 focus:ring-[#346ED9] dark:border-gray-700
                         dark:hover:bg-gray-800 dark:focus:ring-[#4A88FB]"
            >
              <span className="flex items-center justify-between gap-2">
                <span className="truncate text-sm text-gray-900 dark:text-gray-100">{event.title}</span>
                {event.alreadyLogged && (
                  <span className="flex shrink-0 items-center gap-0.5 text-xs text-green-700 dark:text-green-400">
                    <Check className="h-3 w-3" /> logged
                  </span>
                )}
              </span>
              <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">
                {timeLabel(event.startUtc, timezone)} · {durationLabel(event.minutes)}
                {event.suggestedClientRecordId !== null && ' · client remembered'}
              </span>
            </button>
          </li>
        ))}
      </ul>

      {status?.connected === true && (
        <button type="button" className={`${secondaryButtonClass} mt-3`} onClick={() => { void disconnect(); }}>
          Disconnect
        </button>
      )}
    </aside>
  );
}
