// packages/types/src/feed-data-tool/field-placeholder.ts
//
// The one definition of what a `{{field}}` placeholder token may contain.
//
// Templates carrying these tokens are written by the transformer editor and by
// the Feedonomics importer, rewritten by the import field-mapping modal, and
// resolved by the server-side executor. Those three sites each used to carry
// their own copy of the character class; when the copies disagreed, a token the
// modal happily rewrote became a token the executor could not read, and the
// literal `{{...}}` text shipped to the channel with no error anywhere.
//
// Real Argos field names — read from every collection's data-view config — use
// alphanumerics, `_`, `-`, and exactly these four further characters:
// space, `.`, `:` and `?` (e.g. `PRODUCT_CUSTOMFIELD_IMAGE_TYPE:_IMAGE_01`,
// `PRODUCT_CUSTOMFIELD_KIT_ONLY?`).

/**
 * Character class body (without the enclosing brackets) for a placeholder's
 * field name. `-` is last so it reads as a literal hyphen, not a range.
 */
export const FIELD_PLACEHOLDER_NAME_CHARS = 'a-zA-Z0-9_.:? \-';

/**
 * Builds a fresh `{{field}}` matcher. Always call this rather than sharing one
 * instance: a `/g` regex carries `lastIndex` between calls.
 *
 * @param flags regex flags, e.g. 'g' to iterate every token in a template.
 */
export function fieldPlaceholderRegex(flags = ''): RegExp {
  return new RegExp(`\{\{([${FIELD_PLACEHOLDER_NAME_CHARS}]+)\}\}`, flags);
}
