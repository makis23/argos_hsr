// apps/server/src/modules/dev-tools/feed-data-tool/transformer-executor/utils/field-placeholder.util.ts

import { fieldPlaceholderRegex } from '@argos/types';

/**
 * Resolves field placeholders in a template string.
 * Placeholders use the format {{fieldName}} and will be replaced with the corresponding field value from the row.
 * 
 * Examples:
 *   "{{title}} - {{color}}" with row { title: "Product A", color: "Red" } => "Product A - Red"
 *   "SKU: {{sku}}" with row { sku: "ABC123" } => "SKU: ABC123"
 *   "{{missing}}" with row {} => "" (missing fields resolve to empty string)
 */
export function resolveFieldPlaceholders(template: string, row: Record<string, any>): string {
    if (!template) return template;
    
    // Match {{fieldName}} pattern. The character class lives in @argos/types so
    // that the importer's rewriting and this resolution can never disagree.
    const placeholderRegex = fieldPlaceholderRegex('g');
    
    return template.replace(placeholderRegex, (match, fieldName) => {
      const value = row[fieldName];
      
      // Handle undefined, null, or missing fields
      if (value === undefined || value === null) {
        return '';
      }
      
      return String(value);
    });
  }
  
  /**
   * Checks if a string contains any field placeholders.
   */
  export function hasFieldPlaceholders(value: string): boolean {
    if (!value) return false;
    return fieldPlaceholderRegex().test(value);
  }

/** See @argos/types field-placeholder for what a field name may contain. */
const PLACEHOLDER_REGEX = fieldPlaceholderRegex('g');

type TemplateSegment =
  | { type: 'literal'; value: string }
  | { type: 'token'; field: string };

/**
 * Splits a template into its ordered literal/token segments. Segment-aware
 * rendering is the only way to tell a separator from a hyphen the user typed
 * on purpose — a regex over the finished string cannot.
 */
function splitTemplate(template: string): TemplateSegment[] {
  const segments: TemplateSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  // exec() advances lastIndex on the shared /g regex, so reset before each walk.
  PLACEHOLDER_REGEX.lastIndex = 0;

  while ((match = PLACEHOLDER_REGEX.exec(template)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'literal', value: template.slice(lastIndex, match.index) });
    }
    segments.push({ type: 'token', field: match[1]! });
    lastIndex = PLACEHOLDER_REGEX.lastIndex;
  }

  if (lastIndex < template.length) {
    segments.push({ type: 'literal', value: template.slice(lastIndex) });
  }

  return segments;
}

/**
 * A token counts as empty when the row has no value for it. '' is included
 * deliberately: a custom field is initialized to '' at materialize time, so an
 * unpopulated custom field is an empty string far more often than it is null.
 */
function isEmptyValue(value: any): boolean {
  return value === undefined || value === null || String(value) === '';
}

/**
 * Same substitution as resolveFieldPlaceholders, except a token that resolves
 * to nothing takes its adjacent separators with it.
 *
 * A literal is emitted only where it still connects surviving values: an inner
 * literal needs one on each side, a leading literal needs one after it, a
 * trailing literal needs one before it. A template whose tokens all resolve
 * empty therefore renders as '' rather than as bare punctuation, and a template
 * with no tokens at all is returned untouched.
 *
 * Examples (row { type2: 'Beef Jerky', type5: 'Hot Honey', google_CL3: '' }):
 *   "Kit - {{type2}} - {{type5}} - {{google_CL3}}" => "Kit - Beef Jerky - Hot Honey"
 *   "{{google_CL3}} - {{type2}}"                   => "Beef Jerky"
 *   "Kit - {{google_CL3}}"                         => ""
 */
export function resolveFieldPlaceholdersSkippingEmpty(
  template: string,
  row: Record<string, any>
): string {
  if (!template) return template;

  const segments = splitTemplate(template);
  const hasToken = segments.some(s => s.type === 'token');
  if (!hasToken) return template;

  const resolved = segments.map(segment =>
    segment.type === 'token'
      ? { type: 'token' as const, value: isEmptyValue(row[segment.field]) ? '' : String(row[segment.field]) }
      : segment
  );

  // Whether a surviving value sits on either side of each position.
  // splitTemplate never emits two literals in a row, so a literal has a token
  // before it unless it is at index 0, and one after it unless it is last.
  const n = resolved.length;
  const valueBefore: boolean[] = new Array(n).fill(false);
  const valueAfter: boolean[] = new Array(n).fill(false);

  for (let i = 1; i < n; i++) {
    const prev = resolved[i - 1]!;
    valueBefore[i] = valueBefore[i - 1] || (prev.type === 'token' && prev.value !== '');
  }
  for (let i = n - 2; i >= 0; i--) {
    const next = resolved[i + 1]!;
    valueAfter[i] = valueAfter[i + 1] || (next.type === 'token' && next.value !== '');
  }

  const out: string[] = [];

  for (let i = 0; i < n; i++) {
    const segment = resolved[i]!;

    if (segment.type === 'token') {
      if (segment.value !== '') out.push(segment.value);
      continue;
    }

    // The leading literal is the template's prefix ("Test Kitchen - ") and
    // survives as long as some value still follows it; the trailing one
    // survives only if some value preceded it. Everything in between is a
    // separator and needs a surviving value on both sides.
    const keep = i === 0
      ? valueAfter[i]
      : i === n - 1
        ? valueBefore[i]
        : valueBefore[i] && valueAfter[i];

    if (keep) out.push(segment.value);
  }

  // Deliberately not trimmed: for prepend/append the template's outer
  // whitespace is the glue joining it to the field's existing value, so
  // trimming here turns "Base" + " - Hot Honey" into "Base- Hot Honey".
  // Whitespace the user typed is theirs to keep.
  return out.join('');
}

/**
 * Names the tokens in a template that resolved to nothing for this row.
 * Diagnostic only — used by the Data View row trace, never by the export path.
 */
export function collectEmptyPlaceholders(
  template: string,
  row: Record<string, any>
): string[] {
  if (!template) return [];

  const empty = new Set<string>();
  for (const segment of splitTemplate(template)) {
    if (segment.type === 'token' && isEmptyValue(row[segment.field])) {
      empty.add(segment.field);
    }
  }
  return Array.from(empty);
}