# Feedonomics Transformer Import — Design

**Date:** 2026-08-30
**Status:** Approved for planning
**Branch:** `feature/feedonomics-transformer-import`

## Problem

Clients migrating off Feedonomics arrive with hundreds of transformer rules
exported as CSV. That export is a different shape and a different grammar from
the Feed Data Tool's own transformer CSV, so today the rules are re-entered by
hand. The Royal Swimming Pools export is ~900 rules across 32 fields.

This adds a second dialect to the transformer importer: a Feedonomics export is
recognized on upload, translated to native FDT transformers, and previewed
through the machinery that already exists.

## Scope

A durable migration feature, not a one-time conversion. Every client moving off
Feedonomics uses the same path.

Out of scope: exporting *to* Feedonomics, and any change to how transformers
execute.

## Source format

```
field_name,export_id,if,then,enabled,sort_order
```

Rows are grouped by `field_name`, and `sort_order` restarts at 0 within each
group. Literals are single-quoted, fields are `[BRACKETED]`, and an
unconditional rule has the literal `true` in `if`.

## Existing seam

The native CSV import (PR #867) already runs client-side:

```
file → transformerCsv.ts → ParsedCsvRow[] → ImportPreviewModal → POST bulk → transformers.service
```

`ParsedCsvRow` is `{ rowNumber, errors: string[], transformer?: BulkTransformerInput }`.
A row with a non-empty `errors` array is rendered in the preview by row number
and excluded from the import.

The Feedonomics dialect produces the same `ParsedCsvRow[]`, so the bulk endpoint
and the service are untouched. The preview modal gains an export-id mapping step
(below).

## Architecture

Grammar lives in `packages/types`, beside the native codec, which already
declares itself the one place transformer grammar exists.

**New:** `packages/types/src/feed-data-tool/feedonomics-dsl.ts`

Pure functions, no I/O, returning the existing `DslResult<T>` shape:

```ts
parseFeedonomicsCondition(text: string): DslResult<TransformerConditionConfig>
parseFeedonomicsAction(text: string, targetField: string): DslResult<TransformerActionConfig[]>
```

**New:** `apps/client/src/modules/dev-tools/feed-data-tool/utils/feedonomicsCsv.ts`

Row mapping only — identity, ordering, field reconciliation, CSV framing. Calls
the codec above. Mirrors `transformerCsv.ts` in structure.

**Changed:** `TransformersTab.tsx` — dialect detection on upload; posts the
field execution order alongside the rules.
**Changed:** `ImportPreviewModal.tsx` — detected dialect, translation summary,
export-id mapping step, field-order replacement warning.

Being pure, the codec is tested by vitest under `apps/server`, which is the only
package with a test runner configured.

## Dialect detection

By header, with no user-facing toggle:

| Header starts with | Dialect |
|---|---|
| `field_name,export_id,if,then` | Feedonomics |
| `id,name,enabled,applies_to,order` | Native |

Neither is a file-level error, reported the way a missing column already is.
The preview modal names the detected dialect so a misdetection is visible before
anything is created.

## Ordering

FDT's execution model already matches Feedonomics'.
[transformer-executor.service.ts:176-187](../../../apps/server/src/modules/dev-tools/feed-data-tool/transformer-executor.service.ts#L176-L187)
sorts by field execution order first, then by `sortOrder` within a field. So the
two halves of the export's ordering map one-to-one:

- **`sortOrder`** comes from the `sort_order` column, unchanged. It is already
  per-field, which is exactly what FDT's `sortOrder` means.
- **Field execution order** comes from the order each `field_name` first appears
  in the file, written to `feed_field_execution_order` via the existing
  `saveFieldExecutionOrder`.

The file's field grouping is execution order, not an alphabetical dump — RSP's
runs `PRODUCT_CODE → PRODUCT_NAME → … → new_product_type → simple_product_type →
mc_availability → … → sb_product_type`. Taking it verbatim is the only faithful
option: the rule set contains genuine cycles (`google_product_category` and
`google_product_type` each read the other), so there is no dependency order to
infer, and Feedonomics' own answer is the order in the file.

`saveFieldExecutionOrder` deletes every existing row for the collection before
inserting. An import therefore **replaces** any field order already configured.
The preview states this before the user confirms.

## Rule identity

Feedonomics rows carry no id and no name.

- Every row is a **create**. There is no update path — `id` is never set.
- `name` is generated as `<field_name> #<sort_order>` (`cos_tier #3`), so rules
  are navigable in the tab without inventing meaning the export does not carry.
- `enabled` maps through the existing boolean parser. Disabled rules are real in
  these exports — 30+ rows in the RSP file — and import disabled.
- Duplicate rows import as duplicates. The RSP file contains exact repeats;
  collapsing them would shift `sort_order` and change execution, and a redundant
  rule is harmless where a shifted one is not.

## Export scope

`export_id` is `0` for most rows, meaning all exports, and otherwise a
Feedonomics export id that means nothing in FDT (`333793`, `612567` in this
file).

- `0` → `exportScope: 'all'`.
- Non-zero → collected and surfaced in the preview as a mapping step: each
  distinct Feedonomics export id is listed with a dropdown of the collection's
  FDT exports. Unmapped ids default to skip, so confirming without mapping
  drops those rows rather than silently widening their scope.

## Condition translation

Recursive-descent parse of `[FIELD] operator 'value'` joined by `and`/`or`
(either case) and grouped with parentheses, into the same nested
`TransformerConditionConfig` the native codec produces.

| Feedonomics | FDT operator | Flags |
|---|---|---|
| `contains` | `contains` | |
| `contains_s` | `contains` | `caseSensitive` |
| `contains_word`, `contains_words` | `contains` | `wholeWord` |
| `not_contains` | `not_contains` | |
| `not_contains_s` | `not_contains` | `caseSensitive` |
| `not_contains_word` | `not_contains` | `wholeWord` |
| `contains_any` | `contains_any` | value split on `,` into `values[]` |
| `equal` | `equals` | |
| `equal_s` | `equals` | `caseSensitive` |
| `not_equal` | `not_equals` | |
| `begins_with` | `begins_with` | |
| `ends_with` | `ends_with` | |
| `is_empty` | `is_empty` | |
| `is_not_empty` | `is_not_empty` | |
| `>` / `<` | `greater_than` / `less_than` | |
| `>=` / `<=` | `greater_than_or_equal` / `less_than_or_equal` | |
| `str_len([X]) < n` | `str_len_less_than` on X | |
| `str_len([X]) > n` | `str_len_greater_than` on X | |
| `true`, empty | `{ logic: 'ALWAYS' }` | |

Feedonomics' implicit-field OR chain — `[F] contains_words 'a' OR 'b' OR 'c'`,
where the operand-less alternatives reuse the leading field — becomes
`contains_any` with `values: ['a','b','c']` and the matching flags.

### Parser tolerance

Real exports are not tidy. The parser accepts rather than rejects:

- Missing space before a quote: `begins_with'AG Chlorinator'`
- Repeated interior whitespace, leading spaces, trailing tabs inside a value
- Newlines inside a quoted cell — multi-line conditions are common in this file
- Escaped quotes in literals: `'\''` for an apostrophe, `'""'` for a double quote

## Action translation

A Feedonomics `then` cell is an expression assigned to `field_name`. It
translates to one or more `TransformerActionConfig`, all carrying `targetField`.

| Feedonomics expression | FDT action |
|---|---|
| `'text'` | `set` with `value` |
| `''` | `clear` |
| `[FIELD]` | `copy` with `sourceField` |
| `'prefix'[FIELD]`, `[A] '-' [B]` | `set` with a `{{FIELD}}` template |
| `nohtml([X])` | `remove_html` |
| `replace(find, repl, [X])` | `replace` |
| `replace_i(find, repl, [X])` | `replace` (case-insensitive) |
| `trim_spaces([X])` | `trim` |
| `collapse_spaces([X])` | `collapse_spaces` |
| `left([X], d)` / `right([X], d)` | `left` / `right` |
| `tcase_full_compatibility([X])` | `capitalize` |
| `[X] * n`, `/ n`, `+ n`, `- n` | `math_multiply`, `math_divide`, `math_add`, `math_subtract` |

Concatenation relies on `{{field}}` placeholders, which the executor already
resolves ([field-placeholder.util.ts](../../../apps/server/src/modules/dev-tools/feed-data-tool/transformer-executor/utils/field-placeholder.util.ts)).

Nested calls unroll into an ordered multi-action rule:
`collapse_spaces(trim_spaces([X]))` becomes `actionConfigs: [trim, collapse_spaces]`,
innermost first, which is the order the executor applies them.

## Field reconciliation

FDT field names carry punctuation the Feedonomics export drops. Collection 76
has `PRODUCT_CUSTOMFIELD_IMAGE_TYPE:_IMAGE_05` and `PRODUCT_CUSTOMFIELD_KIT_ONLY?`;
the CSV writes `PRODUCT_CUSTOMFIELD_IMAGE_TYPE_IMAGE_05` and
`PRODUCT_CUSTOMFIELD_KIT_ONLY`.

Match by normalizing both sides — lowercase, strip `:`, `?`, `_`, and spaces —
against the collection's `selectedColumns` from `feed_data_view_config`.

- **Source fields** (read by a condition or an action): an unmatched name skips
  the row with an error naming the field.
- **Target fields**: pass through unchanged when unmatched. Feedonomics rules
  legitimately write derived fields that exist in no source — `cos_tier`,
  `include_in_feed`, `new_product_type`, `sb_product_type`, and the field
  literally named `condition` — and the executor creates a field on write
  ([transformer-executor.service.ts:286](../../../apps/server/src/modules/dev-tools/feed-data-tool/transformer-executor.service.ts#L286)).
- An ambiguous normalized match (two real fields normalizing alike) skips the
  row rather than guessing.

## What does not translate

Skipped, with the reason reported per row:

- `decode_html_entities()` and `parse_num()` — no FDT equivalent
- Arithmetic inside a condition: `([PRODUCT_PRICE] / [PRODUCT_WEIGHT]) < 1`
- Field-to-field comparison: `[VARIANT_PRODUCT_PRICE] > [PRODUCT_PRICE]`. FDT
  condition evaluators compare against a literal and do not resolve `{{field}}`
  placeholders, so there is no faithful form.
- Rows whose non-zero `export_id` the user left unmapped

Unrecognized function names skip the row rather than being approximated. A rule
that silently does the wrong thing to a product feed is worse than a rule the
migration report tells someone to enter by hand.

## Reporting

Skipped rows use the existing `errors: string[]` on `ParsedCsvRow`, so the
preview lists them by row number with no change to how errors render.

Three additions to the modal:

1. A translation summary — `842 of 901 rules translated; 59 skipped` — because
   the ratio is what decides whether an import is worth confirming, and it is
   not inferable from a list of individual errors.
2. The export-id mapping step described above.
3. A warning that confirming replaces the collection's existing field execution
   order with the one from the file.

## Testing

Vitest under `apps/server`, over the pure codec. TDD.

- Every operator in the mapping table, both flag directions
- Compound conditions: `and`, `or`, nesting, parentheses, implicit-field OR chains
- Each action form, including nested calls unrolling to multi-action rules
- Every case listed under Parser tolerance
- Ordering: `sort_order` → `sortOrder`, first-appearance → field execution order,
  including a cyclic pair that must not be reordered
- Field reconciliation: punctuation match, derived-target pass-through,
  unmatched source, ambiguous match
- Untranslatable forms produce a skip with a reason, never a wrong rule
- A corpus test over the real RSP export

## Constraints observed

- Only `feed-data-tool` folders and `packages/types` are touched. No shared
  service, context, or filter component is modified.
- All types in `packages/types`, per the project's type rule.
- No new database tables, no schema change. Imported rules are ordinary rows in
  `feed_transformer`; field order uses the existing `feed_field_execution_order`
  through its existing service method.
