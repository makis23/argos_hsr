// apps/client/src/modules/time/daily/TimezonePrompt.tsx
import { useState } from 'react';
import { Globe, X } from 'lucide-react';
import { sendJson } from '../apiClient';
import { primaryButtonClass, secondaryButtonClass } from '../shared/timeStyles';

interface TimezonePromptProps {
  /** The timezone stored on the member's profile, or null when they have none. */
  profileTimezone: string | null;
  /** Called once the profile has been updated, so the caller can reload the day —
   *  the default date is today in the member's zone, which has just changed. */
  onUpdated: (timezone: string) => void;
}

/**
 * Offers to correct the member's profile timezone when the browser disagrees.
 *
 * A PROMPT rather than a silent update, deliberately. Timezone decides the local
 * work date and therefore which Monday-to-Sunday week hours land in — the unit
 * that gets submitted and paid. Changing that under someone because they opened a
 * VPN or flew somewhere would move their week without them asking, and a
 * correction cannot retroactively move entries already written: those keep the
 * local dates they were recorded under. So the member decides, and they decide on
 * the screen where they are about to record time.
 *
 * Lives in the time module rather than at sign-in on purpose. Hooking session
 * creation would mean touching `passport.ts` or `authService.ts`, which are shared
 * across every module; the entry screen is where the value actually matters and is
 * the only place that needs to care.
 *
 * Dismissal is per page load and is not persisted. A member who dismisses it and
 * keeps working sees it again next time, which is the right side to err on for a
 * field this consequential — the alternative is a stored preference that quietly
 * suppresses a real problem forever.
 */
export default function TimezonePrompt({ profileTimezone, onUpdated }: TimezonePromptProps) {
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // What the browser thinks it is in. Undefined on anything ancient enough not to
  // implement resolvedOptions, in which case there is nothing to compare and the
  // prompt correctly never appears.
  const browserTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  if (dismissed) return null;
  if (profileTimezone === null) return null;
  if (!browserTimezone || browserTimezone === profileTimezone) return null;

  function apply() {
    if (busy) return;
    setBusy(true);
    setError(null);
    sendJson('/profile/timezone', 'PATCH', { timezone: browserTimezone })
      .then(() => onUpdated(browserTimezone))
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not update your timezone'))
      .finally(() => setBusy(false));
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm dark:border-amber-700 dark:bg-amber-950">
      <Globe className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
      <span className="text-amber-900 dark:text-amber-200">
        Your profile says <strong>{profileTimezone}</strong> but this computer is set to{' '}
        <strong>{browserTimezone}</strong>. Time is recorded against your profile&apos;s
        timezone, so your days and weeks will be off until it matches.
      </span>

      {error && <span className="text-red-700 dark:text-red-300">{error}</span>}

      <div className="ml-auto flex items-center gap-1">
        <button type="button" onClick={apply} disabled={busy} className={primaryButtonClass}>
          {busy ? 'Updating…' : `Use ${browserTimezone}`}
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          disabled={busy}
          className={secondaryButtonClass}
          aria-label="Dismiss for now"
          title="Dismiss for now"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
