// apps/server/src/modules/dev-tools/feed-data-tool/destinations/gmc-value-transform.ts

// Turns one flat column value into the shape the Merchant API expects for a
// given GMC attribute.
//
// The model is the one Feedonomics and the other feed platforms use: every GMC
// attribute — including the structured ones — is a single column written in
// Google's feed-spec text format, and the destination parses it at push time.
// So `sale_price_effective_date` arrives as one "start/end" string, `shipping`
// as "US:CA:Ground:5.95 USD", and this module expands them into the nested
// JSON the API wants. Nothing upstream of the export has to know about
// Merchant API object shapes.
//
// Lives here rather than in either caller because two paths push to GMC — the
// export pipeline's adapter (destinations/gmc.ts) and the scheduler's
// in-process executor (export-executor.service.ts). They previously carried
// identical private copies of this logic, which is exactly how the two paths
// would drift.

import { PRICE_FIELDS, WEIGHT_FIELDS, DIMENSION_FIELDS, ARRAY_FIELDS, BOOLEAN_FIELDS, ENUM_VALUES, ENUM_ALIASES } from '../exports.service';
import type { GMCDestinationConfig } from '@argos/types';

// ─── Scalar helpers ──────────────────────────────────────────────────────────

export function toAmountMicros(value: string | number): string {
  const num = typeof value === 'string' ? parseFloat(value) : value;
  if (isNaN(num)) return '0';
  return String(Math.round(num * 1_000_000));
}

/** Feed-spec price token: "5.95 USD", or "5.95" falling back to the export's currency. */
function parsePriceToken(token: string, fallbackCurrency: string): Record<string, string> | undefined {
  const match = token.trim().match(/^(-?[\d.,]+)\s*([A-Za-z]{3})?$/);
  if (!match) return undefined;
  const amount = parseFloat(match[1]!.replace(/,/g, ''));
  if (!isFinite(amount)) return undefined;
  return {
    amountMicros: toAmountMicros(amount),
    currencyCode: (match[2] || fallbackCurrency || 'USD').toUpperCase(),
  };
}

/** A bare date is legal in the feed spec but not as an API timestamp. */
function toTimestamp(token: string): string | undefined {
  const trimmed = token.trim();
  if (!trimmed) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return `${trimmed}T00:00:00Z`;
  return trimmed;
}

/** Feed-spec measure token: "1.5kg", "100 g". */
function parseMeasureToken(raw: string): { value: number; unit: string } | undefined {
  const match = raw.trim().match(/^(-?[\d.]+)\s*([A-Za-z]+)$/);
  if (!match) return undefined;
  const value = parseFloat(match[1]!);
  if (!isFinite(value)) return undefined;
  return { value, unit: match[2]!.toLowerCase() };
}

/** Repeated attributes come in as one comma-separated column. */
function splitGroups(raw: string): string[] {
  return raw.split(',').map(part => part.trim()).filter(Boolean);
}

function present<T>(value: T | undefined): value is T {
  return value !== undefined;
}

export function normalizeEnumToken(raw: string): string {
  return String(raw).trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

// Enum sub-values that only appear inside structured attributes, so they are
// validated here rather than in the field-level ENUM_VALUES table.
const SUBSCRIPTION_PERIODS = new Set(['MONTH', 'YEAR', 'WEEK']);
const CERTIFICATION_AUTHORITIES = new Set(['ADEME', 'BMWK', 'EPA', 'EC']);
const CERTIFICATION_NAMES = new Set([
  'ENERGY_STAR', 'ENERGY_STAR_MOST_EFFICIENT', 'EPREL', 'EU_ECOLABEL', 'VEHICLE_ENERGY_EFFICIENCY',
]);

// ─── Feed-spec parsers for the structured attributes ─────────────────────────

/**
 * One parser per attribute whose feed-spec form is a flat string. A parser
 * returns undefined when the value cannot be parsed, which makes the caller
 * drop the attribute rather than send a malformed object that would fail the
 * whole product.
 */
export const GMC_SPEC_PARSERS: Record<
  string,
  (raw: string, config: GMCDestinationConfig) => unknown
> = {
  // "2026-01-01T00:00:00Z/2026-02-01T00:00:00Z" → Interval
  salePriceEffectiveDate(raw) {
    const [start, end] = raw.split('/');
    const startTime = start ? toTimestamp(start) : undefined;
    const endTime = end ? toTimestamp(end) : undefined;
    if (!startTime || !endTime) return undefined;
    return { startTime, endTime };
  },

  // "1.5kg" → UnitPricingMeasure
  unitPricingMeasure(raw) {
    return parseMeasureToken(raw);
  },

  // "100g" → UnitPricingBaseMeasure (value is an int64, so a string on the wire)
  unitPricingBaseMeasure(raw) {
    const measure = parseMeasureToken(raw);
    if (!measure) return undefined;
    return { value: String(Math.round(measure.value)), unit: measure.unit };
  },

  // "6:30.00 USD" or "6:30.00 USD:100.00 USD" → months:amount[:downpayment]
  installment(raw, config) {
    const parts = raw.split(':').map(part => part.trim());
    const months = parseInt(parts[0] ?? '', 10);
    const amount = parsePriceToken(parts[1] ?? '', config.currency);
    if (!isFinite(months) || months <= 0 || !amount) return undefined;
    const entry: Record<string, unknown> = { months: String(months), amount };
    const downpayment = parts[2] ? parsePriceToken(parts[2], config.currency) : undefined;
    if (downpayment) entry.downpayment = downpayment;
    return entry;
  },

  // "month:12:35.00 USD" → period:periodLength:amount
  subscriptionCost(raw, config) {
    const parts = raw.split(':').map(part => part.trim());
    const period = normalizeEnumToken(parts[0] ?? '');
    const periodLength = parseInt(parts[1] ?? '', 10);
    const amount = parsePriceToken(parts[2] ?? '', config.currency);
    if (!SUBSCRIPTION_PERIODS.has(period) || !isFinite(periodLength) || periodLength <= 0 || !amount) {
      return undefined;
    }
    return { period, periodLength: String(periodLength), amount };
  },

  // "US:CA:Ground:5.95 USD" → Shipping[]; country and price required, region
  // and service may be blank ("US:::5.95 USD").
  shipping(raw, config) {
    const entries = splitGroups(raw)
      .map(group => {
        const parts = group.split(':').map(part => part.trim());
        if (parts.length !== 4) return undefined;
        const price = parsePriceToken(parts[3] ?? '', config.currency);
        if (!parts[0] || !price) return undefined;
        const entry: Record<string, unknown> = { country: parts[0].toUpperCase(), price };
        if (parts[1]) entry.region = parts[1];
        if (parts[2]) entry.service = parts[2];
        return entry;
      })
      .filter(present);
    return entries.length > 0 ? entries : undefined;
  },

  // "US:49.00 USD" → FreeShippingThreshold[]
  freeShippingThreshold(raw, config) {
    const entries = splitGroups(raw)
      .map(group => {
        const parts = group.split(':').map(part => part.trim());
        const priceThreshold = parsePriceToken(parts[1] ?? '', config.currency);
        if (!parts[0] || !priceThreshold) return undefined;
        return { country: parts[0].toUpperCase(), priceThreshold };
      })
      .filter(present);
    return entries.length > 0 ? entries : undefined;
  },

  // "General:Wattage:60W" → ProductDetail[]. Two parts are read as
  // name:value with no section, since the section is optional.
  productDetails(raw) {
    const entries = splitGroups(raw)
      .map(group => {
        const parts = group.split(':').map(part => part.trim());
        const sectionName = parts.length >= 3 ? parts[0]! : '';
        const attributeName = parts.length >= 3 ? parts[1]! : (parts[0] ?? '');
        const attributeValue = parts.slice(parts.length >= 3 ? 2 : 1).join(':').trim();
        if (!attributeName || !attributeValue) return undefined;
        const detail: Record<string, unknown> = { attributeName, attributeValue };
        if (sectionName) detail.sectionName = sectionName;
        return detail;
      })
      .filter(present);
    return entries.length > 0 ? entries : undefined;
  },

  // "EC:EPREL:123456" → ProductCertification[]; authority and name are enums.
  certifications(raw) {
    const entries = splitGroups(raw)
      .map(group => {
        const parts = group.split(':').map(part => part.trim());
        if (parts.length < 3) return undefined;
        const certificationAuthority = normalizeEnumToken(parts[0]!);
        const certificationName = normalizeEnumToken(parts[1]!);
        const certificationCode = parts.slice(2).join(':').trim();
        if (
          !CERTIFICATION_AUTHORITIES.has(certificationAuthority) ||
          !CERTIFICATION_NAMES.has(certificationName) ||
          !certificationCode
        ) {
          return undefined;
        }
        return { certificationAuthority, certificationName, certificationCode };
      })
      .filter(present);
    return entries.length > 0 ? entries : undefined;
  },
};

// ─── Entry point ─────────────────────────────────────────────────────────────

export function transformFieldValue(
  field: string,
  value: unknown,
  config: GMCDestinationConfig
): unknown {
  if (value === undefined || value === null || value === '') return undefined;

  const specParser = GMC_SPEC_PARSERS[field];
  if (specParser) return specParser(String(value), config);

  if (PRICE_FIELDS.has(field)) {
    const raw = String(value).replace(/[^0-9.-]/g, '');
    return {
      amountMicros: toAmountMicros(raw),
      currencyCode: config.currency || 'USD',
    };
  }

  if (WEIGHT_FIELDS.has(field)) {
    return { value: parseFloat(String(value)) || 0, unit: config.weightUnit || 'lb' };
  }

  if (DIMENSION_FIELDS.has(field)) {
    return { value: parseFloat(String(value)) || 0, unit: config.dimensionUnit || 'in' };
  }

  if (ARRAY_FIELDS.has(field)) {
    if (Array.isArray(value)) return value;
    return splitGroups(String(value));
  }

  if (BOOLEAN_FIELDS.has(field)) {
    const normalized = String(value).toLowerCase().trim();
    return normalized === 'true' || normalized === 'yes' || normalized === '1';
  }

  const allowed = ENUM_VALUES[field];
  if (allowed) {
    // Aliases first: the spec writes energy classes as "A+++", which the
    // generic normalizer would flatten to the (valid but wrong) "A".
    const alias = ENUM_ALIASES[field]?.[String(value).trim().toLowerCase()];
    const candidate = alias ?? normalizeEnumToken(String(value));
    // An unrecognised value is passed through rather than dropped, so the
    // Merchant API rejection shows up against the row instead of the
    // attribute silently vanishing from the feed.
    return allowed.has(candidate) ? candidate : value;
  }

  return value;
}
