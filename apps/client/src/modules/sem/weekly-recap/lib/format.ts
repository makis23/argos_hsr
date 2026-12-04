// apps/client/src/modules/sem/weekly-recap/lib/format.ts

/** Missing, null and non-finite all render the same way, so no cell ever reads as a zero. */
const DASH = '—';

const isBlank = (v: number | null): v is null => v === null || !Number.isFinite(v);

/** Whole dollars. For totals — cost, revenue — where cents are noise. */
export const money = (v: number | null): string =>
  isBlank(v) ? DASH : `$${Math.round(v).toLocaleString('en-US')}`;

/** Always two decimals. */
export const moneyCents = (v: number | null): string =>
  isBlank(v)
    ? DASH
    : `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Cents below $100, whole dollars at or above it.
 *
 * Per-unit money — CPC, AOV, CPA, value per conversion — spans three orders of magnitude
 * across accounts and metrics. Rounding everything to whole dollars turned a real $0.35
 * CPC into '$0'; showing cents on a $19,755 cost is just noise. The threshold splits the
 * two cases: below $100 the cents carry meaning, above it they do not.
 */
export const moneySmart = (v: number | null): string =>
  isBlank(v) ? DASH : Math.abs(v) < 100 ? moneyCents(v) : money(v);

/** Whole units, thousands separated. */
export const count = (v: number | null): string =>
  isBlank(v) ? DASH : Math.round(v).toLocaleString('en-US');

/** Two decimals, for fractional counts like lag-adjusted conversions. */
export const dec = (v: number | null): string => (isBlank(v) ? DASH : v.toFixed(2));

/** A 0..1 fraction as a percentage. Every percent on the payload is a fraction. */
export const pct = (v: number | null): string =>
  isBlank(v) ? DASH : `${(v * 100).toFixed(2)}%`;

/**
 * A 0..1 fractional change as a signed percentage, with precision scaled to magnitude:
 * two decimals below 10%, one below 100%, none above. A change column is only as narrow
 * as its widest entry, and a year-over-year jump of +11311.36% is real data on a small
 * account — +11311% carries the same meaning in less space.
 *
 * The sign comes off the ROUNDED value so a change of -0.001 prints '0.00%' rather than
 * the nonsense '-0.00%'. `rounded` is returned alongside the text because the caller
 * colours by direction and must test the same number it displays.
 */
export const changePct = (value: number): { text: string; rounded: number } => {
  const asPercent = value * 100;
  const magnitude = Math.abs(asPercent);
  const digits = magnitude < 10 ? 2 : magnitude < 100 ? 1 : 0;
  const rounded = Number(asPercent.toFixed(digits));
  const sign = rounded > 0 ? '+' : rounded < 0 ? '-' : '';
  return { text: `${sign}${Math.abs(rounded).toFixed(digits)}%`, rounded };
};

/**
 * A control chart metric's value in its own units. The chart panel and the PDF export
 * both read metric.format off the payload, so the mapping lives here rather than being
 * spelled out twice.
 */
export const metricValue = (
  v: number | null,
  format: 'number' | 'currency' | 'percent'
): string => (format === 'currency' ? money(v) : format === 'percent' ? pct(v) : dec(v));
