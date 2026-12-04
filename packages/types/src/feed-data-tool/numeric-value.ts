// packages/types/src/feed-data-tool/numeric-value.ts
//
// The one definition of how a feed value becomes a number.
//
// Feed values arrive as strings shaped for humans: "$1,299.00", "249.99 USD".
// Condition evaluators and math actions each carried their own parser, and the
// math one stripped only commas — so parseFloat("$1299.00") was NaN and every
// math action on a currency-prefixed value silently returned its input.
//
// Whitespace is stripped entirely (not just trimmed) because a space is a
// thousands separator in many locales — "1 299.00" means 1299, not 1. This
// makes math agree with the condition evaluators, which have always parsed
// it that way, instead of the old math parser silently truncating at the
// first internal space ("1 299.00" -> 1).

/**
 * Parse a feed value to a number, tolerating the formatting real feeds carry.
 * Returns NaN for null, undefined, empty string, and anything unparseable —
 * callers treat NaN as "this comparison is false" rather than throwing.
 */
export function parseNumericValue(value: unknown): number {
  if (value === null || value === undefined || value === '') return NaN;
  if (typeof value === 'number') return value;

  const cleaned = String(value)
    .replace(/[$€£¥]/g, '')
    .replace(/,/g, '')
    .replace(/\s/g, '');

  return parseFloat(cleaned);
}
