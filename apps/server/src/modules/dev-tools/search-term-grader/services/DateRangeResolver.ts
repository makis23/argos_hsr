// apps/server/src/modules/dev-tools/search-term-grader/services/DateRangeResolver.ts

/**
 * Translates a UI date-range label into a concrete [startDate, endDate]
 * window in YYYY-MM-DD form. Both boundaries are inclusive. Ends on
 * yesterday (UTC) to avoid partial-day data.
 */

const KNOWN_WINDOWS: Record<string, number> = {
  '7days':   7,
  '14days':  14,
  '30days':  30,
  '90days':  90,
  '180days': 180,
  '1year':   365,
  '2years':  730,
  '3years':  1095,
};

export function resolveDateRange(
  dateRangeLabel: string,
  customStart?: string,
  customEnd?: string
): { startDate: string; endDate: string } {
  const fmt = (d: Date) => d.toISOString().split('T')[0]!;

  if (dateRangeLabel === 'custom') {
    if (!customStart || !customEnd) {
      throw new Error('dateRangeLabel="custom" requires customStart and customEnd');
    }
    return { startDate: customStart, endDate: customEnd };
  }

  const days = KNOWN_WINDOWS[dateRangeLabel];
  if (days === undefined) {
    throw new Error(`Unknown dateRangeLabel: ${dateRangeLabel}`);
  }

  const end = new Date();
  end.setUTCDate(end.getUTCDate() - 1);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - (days - 1));

  return { startDate: fmt(start), endDate: fmt(end) };
}