// apps/server/src/modules/dev-tools/feed-data-tool/comparison/gmc-field-compare.ts
//
// Decides whether a Merchant Center attribute would actually change.
//
// The whole value of the comparison rests on this file: report a difference
// that is not real and every run drowns in noise; miss a real one and the
// feature lies about what a push will do. So each rule below exists to kill one
// specific false positive, and anything genuinely different is reported even
// when it looks cosmetic — tagged with a reason so it can be filtered, never
// silently dropped.
//
// Field taxonomy is reused from exports.service.ts rather than restated here;
// the destination already had to know which attributes are prices, arrays,
// enums and booleans in order to render them.

import { PRICE_FIELDS, WEIGHT_FIELDS, DIMENSION_FIELDS, ARRAY_FIELDS, BOOLEAN_FIELDS, ENUM_VALUES, ENUM_ALIASES } from '../exports.service';
import { normalizeEnumToken } from '../destinations/gmc-value-transform';
import type {
  ExportComparisonFieldState,
  ExportComparisonDiffReason,
  ExportComparisonFieldDiff,
  GMCDestinationConfig,
  FieldComparisonResult,
  ProductComparisonResult,
} from '@argos/types';

/** Longest value kept for display. A description can be many KB. */
export const COMPARISON_VALUE_MAX_CHARS = 2000;

/**
 * Canonical form of "no value", so null/undefined/''/[] all agree. Uses a
 * sentinel no feed value can produce rather than the empty string, which a
 * genuinely empty value would collide with.
 */
const EMPTY = '\u0000empty';

/** Separator for joined array elements — never appears in a feed value. */
const SEP = '\u0000';

/**
 * Repeated attributes where element order carries no meaning. Everything else
 * in ARRAY_FIELDS stays order-sensitive: the first additionalImageLinks entry
 * and the first productTypes entry are semantically primary, so silently
 * sorting them would hide a real change.
 */
const UNORDERED_ARRAY_FIELDS = new Set([
  'gtins',
  'sizeTypes',
  'promotionIds',
  'excludedDestinations',
  'includedDestinations',
  'shoppingAdsExcludedCountries',
]);

const TIMESTAMP_FIELDS = new Set([
  'salePriceEffectiveDate',
  'expirationDate',
  'disclosureDate',
  'availabilityDate',
]);

function isEmptyValue(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

/** NFC so visually identical accented text compares equal. */
function normText(value: unknown): string {
  return String(value).normalize('NFC').trim();
}

function digitsOnly(value: string): string {
  return value.replace(/\D/g, '').replace(/^0+/, '');
}

/**
 * Merchant API money is `{amountMicros, currencyCode}`; a feed may still carry
 * `{value, currency}`. Compare numerically so 19.99, 19.990 and "19990000"
 * micros are one value.
 */
function canonicalizeMoney(value: any): string {
  if (typeof value === 'object' && value !== null) {
    const micros = value.amountMicros ?? value.amount_micros;
    const currency = String(value.currencyCode ?? value.currency ?? '').toUpperCase();
    if (micros !== undefined && micros !== null && String(micros).trim() !== '') {
      try {
        return `${BigInt(String(micros).trim()).toString()}${SEP}${currency}`;
      } catch {
        /* fall through to the decimal form below */
      }
    }
    const amount = value.value ?? value.amount;
    if (amount !== undefined && amount !== null && String(amount).trim() !== '') {
      const n = Number(String(amount).trim());
      if (Number.isFinite(n)) return `${Math.round(n * 1_000_000)}${SEP}${currency}`;
    }
    return `${normText(JSON.stringify(value))}${SEP}${currency}`;
  }
  const n = Number(normText(value));
  if (Number.isFinite(n)) return `${Math.round(n * 1_000_000)}${SEP}`;
  return normText(value);
}

/** `{value, unit}` compared as number + lower-cased unit: 1.5 kg === 1.50kg. */
function canonicalizeMeasure(value: any): string {
  if (typeof value === 'object' && value !== null) {
    const n = Number(String(value.value ?? value.amount ?? '').trim());
    const unit = String(value.unit ?? '').trim().toLowerCase();
    return Number.isFinite(n) ? `${n}${SEP}${unit}` : normText(JSON.stringify(value));
  }
  const match = normText(value).match(/^([\d.]+)\s*([a-zA-Z]*)$/);
  if (match) return `${Number(match[1])}${SEP}${match[2]!.toLowerCase()}`;
  return normText(value);
}

function toArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(v => normText(v)).filter(v => v !== '');
  const text = normText(value);
  if (text === '') return [];
  return text.split(',').map(v => v.trim()).filter(v => v !== '');
}

function canonicalizeTimestamp(value: unknown): string {
  const text = normText(value);
  // An interval ("start/end") is canonicalized part by part.
  if (text.includes('/')) {
    return text.split('/').map(part => canonicalizeTimestamp(part)).join('/');
  }
  const parsed = Date.parse(text);
  return Number.isNaN(parsed) ? text : new Date(parsed).toISOString();
}

/**
 * The comparison key for one attribute. Never shown to a user — two values are
 * "the same" exactly when their canonical forms match.
 */
export function canonicalizeGmcValue(
  field: string,
  value: unknown,
  _config: GMCDestinationConfig
): string {
  if (isEmptyValue(value)) return EMPTY;

  if (PRICE_FIELDS.has(field)) return canonicalizeMoney(value);
  if (WEIGHT_FIELDS.has(field) || DIMENSION_FIELDS.has(field)) return canonicalizeMeasure(value);
  if (field === 'unitPricingMeasure' || field === 'unitPricingBaseMeasure') {
    return canonicalizeMeasure(value);
  }

  if (BOOLEAN_FIELDS.has(field)) {
    const text = normText(value).toLowerCase();
    if (['true', 'yes', '1'].includes(text)) return 'true';
    if (['false', 'no', '0'].includes(text)) return 'false';
    return text;
  }

  if (ENUM_VALUES[field]) {
    const raw = normText(value).toLowerCase();
    const alias = ENUM_ALIASES[field]?.[raw];
    return alias ?? normalizeEnumToken(normText(value));
  }

  if (TIMESTAMP_FIELDS.has(field)) return canonicalizeTimestamp(value);

  if (ARRAY_FIELDS.has(field)) {
    // GMC normalizes UPC-12 to EAN-13, so compare identifiers by digits.
    const items = field === 'gtins' ? toArray(value).map(digitsOnly) : toArray(value);
    return UNORDERED_ARRAY_FIELDS.has(field)
      ? [...items].sort().join(SEP)
      : items.join(SEP);
  }

  if (field === 'productDetails' && Array.isArray(value)) {
    return value
      .map((d: any) =>
        [d?.sectionName, d?.attributeName, d?.attributeValue]
          .map(v => normText(v ?? ''))
          .join(SEP)
      )
      .sort()
      .join(SEP);
  }

  if (typeof value === 'object') return normText(JSON.stringify(value));
  return normText(value);
}

/** Human-readable form, capped. */
export function displayGmcValue(value: unknown): { text: string | null; truncated: boolean } {
  if (isEmptyValue(value)) return { text: null, truncated: false };
  let text: string;
  if (Array.isArray(value)) {
    text = value.map(v => (typeof v === 'object' ? JSON.stringify(v) : String(v))).join(', ');
  } else if (typeof value === 'object') {
    text = JSON.stringify(value);
  } else {
    text = String(value);
  }
  text = text.normalize('NFC');
  if (text.length > COMPARISON_VALUE_MAX_CHARS) {
    return { text: text.slice(0, COMPARISON_VALUE_MAX_CHARS), truncated: true };
  }
  return { text, truncated: false };
}

/**
 * Why two canonically-different values differ, when the difference is cosmetic.
 * Returns undefined for a substantive change.
 */
function classifyReason(
  field: string,
  live: unknown,
  next: unknown
): ExportComparisonDiffReason | undefined {
  const liveText = normText(live ?? '');
  const nextText = normText(next ?? '');

  if (String(live ?? '') !== String(next ?? '') && liveText === nextText) return 'whitespace';
  if (liveText.toLowerCase() === nextText.toLowerCase()) return 'case';

  if (ARRAY_FIELDS.has(field)) {
    const a = [...toArray(live)].sort().join(SEP);
    const b = [...toArray(next)].sort().join(SEP);
    if (a === b) return 'order';
  }

  const liveNum = Number(liveText);
  const nextNum = Number(nextText);
  if (
    liveText !== '' &&
    nextText !== '' &&
    Number.isFinite(liveNum) &&
    Number.isFinite(nextNum) &&
    liveNum === nextNum
  ) {
    return 'precision';
  }

  // googleProductCategory may legitimately be an id on one side and the full
  // taxonomy path on the other. Resolving that needs the taxonomy table, which
  // we do not have — so flag it rather than claim a real change.
  if (field === 'googleProductCategory') {
    const oneIsNumeric = /^\d+$/.test(liveText) !== /^\d+$/.test(nextText);
    if (oneIsNumeric) return 'representation';
  }

  return undefined;
}


export function compareGmcField(
  field: string,
  live: unknown,
  next: unknown,
  config: GMCDestinationConfig
): FieldComparisonResult {
  const liveEmpty = isEmptyValue(live);
  const nextEmpty = isEmptyValue(next);

  const liveDisplay = displayGmcValue(live);
  const nextDisplay = displayGmcValue(next);

  let state: ExportComparisonFieldState;
  if (liveEmpty && nextEmpty) state = '.';
  else if (liveEmpty) state = '+';
  else if (nextEmpty) state = '-';
  else {
    const same =
      canonicalizeGmcValue(field, live, config) === canonicalizeGmcValue(field, next, config);
    state = same ? '=' : '~';
  }

  const result: FieldComparisonResult = {
    field,
    state,
    liveValue: liveDisplay.text,
    nextValue: nextDisplay.text,
  };
  if (liveDisplay.truncated || nextDisplay.truncated) result.truncated = true;
  if (state === '~') {
    const reason = classifyReason(field, live, next);
    if (reason) result.reason = reason;
  }
  return result;
}


export function compareGmcProduct(args: {
  live: Record<string, any> | null;
  next: Record<string, any> | null;
  managedFields: string[];
  config: GMCDestinationConfig;
}): ProductComparisonResult {
  const { live, next, managedFields, config } = args;

  const fields = managedFields.map(field =>
    compareGmcField(field, live?.[field], next?.[field], config)
  );

  const managed = new Set(managedFields);
  const unmanagedLiveFields: Array<{ field: string; liveValue: string }> = [];
  if (live) {
    for (const [field, value] of Object.entries(live)) {
      if (managed.has(field) || isEmptyValue(value)) continue;
      const display = displayGmcValue(value);
      if (display.text !== null) unmanagedLiveFields.push({ field, liveValue: display.text });
    }
    unmanagedLiveFields.sort((a, b) => a.field.localeCompare(b.field));
  }

  return { fields, unmanagedLiveFields };
}
