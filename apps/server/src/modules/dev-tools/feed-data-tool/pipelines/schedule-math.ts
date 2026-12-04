// apps/server/src/modules/dev-tools/feed-data-tool/pipelines/schedule-math.ts


// §7 — anchor_time + N × frequency_hours, timezone-aware, no cron library.
// Frequencies are daily-divisible (24 % N === 0), so the slot pattern repeats
// identically every day.

export const ALLOWED_FREQUENCY_HOURS = [1, 2, 4, 6, 12, 24] as const;

export function isAllowedFrequency(hours: number): boolean {
  return (ALLOWED_FREQUENCY_HOURS as readonly number[]).includes(hours);
}

/** Offset (ms) of `timeZone` relative to UTC at the given instant. */
function timeZoneOffsetMs(date: Date, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const parts: Record<string, string> = {};
  for (const p of dtf.formatToParts(date)) parts[p.type] = p.value;
  const asUTC = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour === '24' ? '0' : parts.hour),
    Number(parts.minute),
    Number(parts.second)
  );
  return asUTC - date.getTime();
}

/** Y/M/D of the given instant as seen in `timeZone`. */
function localDateParts(instant: Date, timeZone: string): { y: number; m: number; d: number } {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const parts: Record<string, string> = {};
  for (const p of dtf.formatToParts(instant)) parts[p.type] = p.value;
  return { y: Number(parts.year), m: Number(parts.month), d: Number(parts.day) };
}

/** UTC instant of wall-clock (y,m,d,hh,mm,ss) in `timeZone`, DST-corrected. */
function zonedTimeToUtc(
  y: number, m: number, d: number,
  hh: number, mm: number, ss: number,
  timeZone: string
): Date {
  let guess = new Date(Date.UTC(y, m - 1, d, hh, mm, ss));
  // Two correction passes converge for all real-world offsets/DST shifts.
  for (let i = 0; i < 2; i++) {
    const offset = timeZoneOffsetMs(guess, timeZone);
    guess = new Date(Date.UTC(y, m - 1, d, hh, mm, ss) - offset);
  }
  return guess;
}

/**
 * First slot strictly after `now`, in UTC.
 *
 * Slots are anchor + k × frequency for k = 0..(24/freq − 1), repeating daily.
 * Because the series wraps past local midnight, candidates are generated for
 * the anchor of YESTERDAY, TODAY, and TOMORROW (in the schedule's timezone):
 * yesterday's series covers the post-midnight/pre-anchor window, tomorrow's
 * guarantees a future candidate always exists.
 *
 * @param frequencyHours  one of ALLOWED_FREQUENCY_HOURS
 * @param anchorTime      'HH:MM' or 'HH:MM:SS' (the TIME column value)
 * @param timezone        IANA TZ; falls back to UTC if invalid
 * @param now             defaults to current time (injectable for tests)
 */
export function computeNextRunAt(
  frequencyHours: number,
  anchorTime: string,
  timezone: string,
  now: Date = new Date()
): Date {
  if (!isAllowedFrequency(frequencyHours)) {
    throw new Error(`Invalid frequency_hours: ${frequencyHours}. Allowed: ${ALLOWED_FREQUENCY_HOURS.join(', ')}`);
  }

  const timeMatch = String(anchorTime).match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!timeMatch) {
    throw new Error(`Invalid anchor_time: ${anchorTime}`);
  }
  const hh = Number(timeMatch[1]);
  const mm = Number(timeMatch[2]);
  const ss = Number(timeMatch[3] ?? 0);

  let tz = timezone || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
  } catch {
    tz = 'UTC';
  }

  const { y, m, d } = localDateParts(now, tz);
  const slotsPerDay = 24 / frequencyHours;
  const freqMs = frequencyHours * 3_600_000;

  const candidates: Date[] = [];
  for (const dayOffset of [-1, 0, 1]) {
    // Probe at 12:00 UTC of the shifted date to get its Y/M/D safely
    // (mid-day is immune to date-line/DST edge wobble), then anchor it in tz.
    const probe = new Date(Date.UTC(y, m - 1, d + dayOffset, 12));
    const p = localDateParts(probe, 'UTC');
    const dayAnchor = zonedTimeToUtc(p.y, p.m, p.d, hh, mm, ss, tz);
    for (let k = 0; k < slotsPerDay; k++) {
      candidates.push(new Date(dayAnchor.getTime() + k * freqMs));
    }
  }
  candidates.sort((a, b) => a.getTime() - b.getTime());

  for (const candidate of candidates) {
    if (candidate.getTime() > now.getTime()) return candidate;
  }
  // Unreachable (tomorrow's k=0 is always in the future), but keep a hard fallback.
  return new Date(now.getTime() + freqMs);
}