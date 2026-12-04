// apps/client/src/modules/time/daily/TimerBar.tsx
import { useEffect, useState } from 'react';
import type { TimerSegment, TimerStopResult, TimerView } from '@argos/types';
import { Pause, Play, Square, Trash2 } from 'lucide-react';
import env from '@/config/env';
import { sendJson } from '../apiClient';
import { cardClass, dangerButtonClass, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from '../shared/timeStyles';

interface TimerBarProps {
  timer: TimerView | null;
  busy: boolean;
  onChanged: (next: TimerView | null) => Promise<void>;
  onError: (message: string) => void;
}

/** The structured half of the long-stop 409. `apiClient`'s `unwrap` throws only
 *  the message, so this one response is fetched directly — it is the only place
 *  in the module where a body carries data beside `error`. */
interface StopConfirmation {
  message: string;
  elapsedMinutes: number;
  canConfirm: boolean;
  preview: TimerSegment[];
}

function formatElapsed(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

/**
 * Stop the timer, surfacing the confirmation body when the server asks for one.
 *
 * Written against `fetch` rather than `sendJson` because a 409 here is not
 * simply an error: it carries the elapsed span and the segment preview the
 * dialog needs. `sendJson` would correctly reduce it to its message.
 */
async function requestStop(
  body: Record<string, unknown>,
): Promise<{ result: TimerStopResult } | { confirmation: StopConfirmation }> {
  const response = await fetch(`${env.API_URL}/api/time/timer/stop`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  });

  const payload = await response.json().catch(() => null) as
    | {
      success?: boolean; data?: TimerStopResult; error?: string;
      elapsedMinutes?: number; canConfirm?: boolean; preview?: TimerSegment[];
    }
    | null;

  if (response.status === 409 && payload?.elapsedMinutes !== undefined) {
    return {
      confirmation: {
        message: payload.error ?? 'This timer has been running a long time.',
        elapsedMinutes: payload.elapsedMinutes,
        canConfirm: payload.canConfirm === true,
        preview: payload.preview ?? [],
      },
    };
  }

  if (!response.ok || payload?.success !== true || payload.data === undefined) {
    throw new Error(payload?.error ?? `Stop failed (${response.status})`);
  }
  return { result: payload.data };
}

export default function TimerBar({ timer, busy, onChanged, onError }: TimerBarProps) {
  const [elapsed, setElapsed] = useState(timer?.elapsedMinutes ?? 0);
  const [confirmation, setConfirmation] = useState<StopConfirmation | null>(null);
  const [correctedHours, setCorrectedHours] = useState('');
  const [correctedMinutes, setCorrectedMinutes] = useState('');
  const [working, setWorking] = useState(false);

  const paused = timer !== null && timer.pausedAtUtc !== null;

  /**
   * Elapsed minutes, recomputed locally from `startedAtUtc`.
   *
   * No polling: the timer is server state and TM-03 is satisfied by that alone.
   * Rendering the count locally means a member watching the bar sees it advance
   * without a request every minute, and a reload re-reads the truth.
   *
   * While paused there is nothing to recompute — the span is fixed at
   * `pausedAtUtc - startedAtUtc` — so the figure is set once and no interval is
   * started. Resuming re-runs this effect, because the server hands back a
   * `startedAtUtc` pushed forward by the paused duration and the dependency
   * therefore changes.
   */
  useEffect(() => {
    if (timer === null) {
      setElapsed(0);
      return undefined;
    }
    const startedAt = new Date(timer.startedAtUtc).getTime();
    if (timer.pausedAtUtc !== null) {
      const pausedAt = new Date(timer.pausedAtUtc).getTime();
      setElapsed(Math.max(0, Math.floor((pausedAt - startedAt) / 60_000)));
      return undefined;
    }
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 60_000)));
    tick();
    const handle = window.setInterval(tick, 15_000);
    return () => window.clearInterval(handle);
  }, [timer?.startedAtUtc, timer?.pausedAtUtc, timer]);

  async function act(action: () => Promise<void>) {
    if (working || busy) return;
    setWorking(true);
    try {
      await action();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Timer action failed');
    } finally {
      setWorking(false);
    }
  }

  function stop(body: Record<string, unknown>) {
    void act(async () => {
      const outcome = await requestStop(body);
      if ('confirmation' in outcome) {
        setConfirmation(outcome.confirmation);
        return;
      }
      setConfirmation(null);

      // An appending timer whose target was deleted, or whose week locked for
      // payment while it ran, stops into a NEW entry instead. The server is
      // deliberate about this — the tracked time is never dropped — but it is
      // not what the member asked for, so it is said out loud rather than
      // left for them to notice a row they did not expect.
      if (timer !== null && timer.targetEntryId !== null
        && outcome.result.appendedToEntryId === null) {
        onError(
          'That time could not be added to the entry you started from — it was '
            + 'either deleted or its week is now locked for payment. It has been '
            + 'saved as a new entry instead.',
        );
      }

      if (outcome.result.skipped.length > 0) {
        // Surfaced rather than swallowed: these hours were tracked and not
        // written. The server also records them in a timer.stop_partial audit
        // event, so they are recoverable even if this message is dismissed.
        onError(
          `${outcome.result.skipped.length} day(s) of this timer were not saved because their `
            + `week is locked for payment: ${outcome.result.skipped
              .map((segment) => `${segment.localDate} (${segment.minutes}m)`).join(', ')}. `
            + 'An admin can reopen the week.',
        );
      }
      await onChanged(null);
    });
  }

  /** Pause and resume both return the updated timer, so the bar re-renders from
   *  server state exactly as start does — no local guess at the new span. */
  function togglePause() {
    void act(async () => {
      const next = await sendJson<TimerView>(paused ? '/timer/resume' : '/timer/pause', 'POST');
      await onChanged(next);
    });
  }

  function discard() {
    void act(async () => {
      await sendJson('/timer', 'DELETE');
      setConfirmation(null);
      await onChanged(null);
    });
  }

  function submitCorrection() {
    const h = correctedHours.trim() === '' ? 0 : Number(correctedHours);
    const m = correctedMinutes.trim() === '' ? 0 : Number(correctedMinutes);
    if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || m < 0) {
      onError('Enter hours and minutes as whole numbers');
      return;
    }
    const total = h * 60 + m;
    if (total <= 0 || total > 1440) {
      onError('Enter a duration between 1 minute and 24 hours');
      return;
    }
    stop({ correctedMinutes: total });
  }

  if (timer === null) {
    return (
      <div className={`${cardClass} flex items-center gap-2 px-3 py-2 text-sm text-gray-500 dark:text-gray-400`}>
        <Play className="h-4 w-4" />
        No timer running. Choose a client and module below, then start one.
      </div>
    );
  }

  return (
    <div className={`${cardClass} px-3 py-2`}>
      <div className="flex flex-wrap items-center gap-2">
        {/* The ping is the "this is running" signal, so a paused timer shows a
            still dot in a muted colour rather than a pulsing brand-blue one. */}
        <span className="relative flex h-2 w-2">
          {!paused && (
            <span className="absolute inline-flex h-2 w-2 animate-ping rounded-full bg-[#346ED9] opacity-75 dark:bg-[#4A88FB]" />
          )}
          <span
            className={`relative inline-flex h-2 w-2 rounded-full ${paused
              ? 'bg-gray-400 dark:bg-gray-500'
              : 'bg-[#346ED9] dark:bg-[#4A88FB]'}`}
          />
        </span>
        <span className="text-sm font-medium text-gray-900 dark:text-gray-100">
          {timer.clientName ?? `Client ${timer.clientRecordId}`} · {timer.categoryDisplayName}
        </span>
        {/* Named plainly, because the consequence differs from an ordinary
            timer in a way the member cannot otherwise see: this one grows a
            row that already exists instead of adding one, and it records the
            whole span on THAT row's date even if it runs past midnight. */}
        {timer.targetEntryId !== null && (
          <span className="rounded bg-blue-100 px-1.5 py-0.5 text-xs font-medium text-[#2A58AE] dark:bg-blue-950 dark:text-[#7BA8FC]">
            Adding to a logged entry
          </span>
        )}
        {timer.note && (
          <span className="truncate text-xs text-gray-500 dark:text-gray-400">{timer.note}</span>
        )}
        {paused && (
          <span className="rounded bg-gray-100 px-1.5 py-0.5 text-xs font-medium text-gray-600 dark:bg-gray-800 dark:text-gray-300">
            Paused
          </span>
        )}
        <span
          className={`ml-auto text-sm font-semibold tabular-nums ${paused
            ? 'text-gray-500 dark:text-gray-400'
            : 'text-gray-900 dark:text-gray-100'}`}
        >
          {formatElapsed(elapsed)}
        </span>
        <button type="button" onClick={() => stop({})} disabled={working || busy} className={primaryButtonClass}>
          <Square className="h-4 w-4" />
          Stop
        </button>
        {/* Stop stays available while paused: stopping records the span up to
            the pause, so there is no reason to make the member resume first. */}
        <button
          type="button"
          onClick={togglePause}
          disabled={working || busy}
          className={secondaryButtonClass}
          title={paused ? 'Resume timing from where it left off' : 'Hold the timer without recording an entry'}
        >
          {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
          {paused ? 'Resume' : 'Pause'}
        </button>
        <button
          type="button"
          onClick={discard}
          disabled={working || busy}
          className={dangerButtonClass}
          title={timer.targetEntryId === null
            ? 'Discard without saving an entry'
            : 'Discard without adding this time to the entry'}
        >
          <Trash2 className="h-4 w-4" />
          Discard
        </button>
      </div>

      {confirmation && (
        <div className="mt-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-700 dark:bg-amber-950">
          <p className="text-amber-900 dark:text-amber-200">{confirmation.message}</p>

          {confirmation.preview.length > 0 && (
            <ul className="mt-1 text-xs text-amber-800 dark:text-amber-300">
              {confirmation.preview.map((segment) => (
                <li key={segment.localDate}>
                  {segment.localDate}: {formatElapsed(segment.minutes)}
                </li>
              ))}
            </ul>
          )}

          <div className="mt-2 flex flex-wrap items-end gap-2">
            {confirmation.canConfirm && (
              <button type="button" onClick={() => stop({ confirm: true })} disabled={working} className={primaryButtonClass}>
                Record as shown
              </button>
            )}

            <div>
              <span className={labelClass}>Or enter what you worked</span>
              <div className="flex items-center gap-1">
                <input
                  aria-label="Corrected hours"
                  value={correctedHours}
                  onChange={(event) => setCorrectedHours(event.target.value)}
                  inputMode="numeric"
                  placeholder="0"
                  className={`${inputClass} w-14 text-right`}
                />
                <span className="text-xs text-gray-500 dark:text-gray-400">h</span>
                <input
                  aria-label="Corrected minutes"
                  value={correctedMinutes}
                  onChange={(event) => setCorrectedMinutes(event.target.value)}
                  inputMode="numeric"
                  placeholder="0"
                  className={`${inputClass} w-14 text-right`}
                />
                <span className="text-xs text-gray-500 dark:text-gray-400">m</span>
                <button type="button" onClick={submitCorrection} disabled={working} className={secondaryButtonClass}>
                  Save that instead
                </button>
              </div>
            </div>

            <button type="button" onClick={discard} disabled={working} className={dangerButtonClass}>
              Discard the timer
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
