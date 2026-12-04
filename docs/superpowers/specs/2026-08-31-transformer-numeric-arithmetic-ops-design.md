# Transformer Numeric, Arithmetic and Entity Operations — Design

**Date:** 2026-08-31
**Status:** Approved for planning
**Branch:** `feature/transformer-numeric-arithmetic-ops` (off `main`)

## Problem

Three things a product feed routinely needs, the Feed Data Tool cannot express.

A rule cannot compare two fields numerically for equality. `not_equals` is a text
comparison, so `PRODUCT_PRICE` of `"249.99 USD"` against `"249.99"` reports *not
equal* — true as text, wrong as a price.

A rule cannot compute across two fields inside a condition. "Exclude anything
whose price per pound is under a dollar" has no expression; the ratio must be
precomputed into its own field, which only works if that field runs earlier in
the execution order.

A rule cannot decode HTML entities. `remove_html` strips tags but leaves
`&amp;` and `&#39;` intact, so text lifted from a web page reaches the shopping
channel reading *"Blue &amp; Green Pool Liner"*.

Separately, and behind all of the above: **math actions and condition evaluators
parse numbers differently.** Conditions strip `$€£¥`, commas and whitespace
before parsing; math actions strip only commas. So `$1,299.00 / 150` silently
returns `$1,299.00` unchanged, because `parseFloat("$1299.00")` is `NaN` and the
executor falls back to the input.

These gaps surfaced while importing a Feedonomics export — six rules could not be
translated — but none of them are import-specific. Anyone authoring transformers
by hand hits the same walls.

## Scope

FDT capability work only. This spec covers the operators, the action, the shared
numeric parser, the native-CSV round trip, the editor, and the testability change
that makes the rest verifiable.

Out of scope, deliberately: teaching the Feedonomics importer to emit these. That
is a small follow-up PR, stacked on this one and on #872, of roughly a dozen lines
in the codec plus corpus updates. Splitting it keeps the capability work reviewable
without the importer in the reader's head, and lets it merge independently.

## What already works, and must not be re-invented

Verified by probing the real evaluators and executors, not by reading:

- **Condition values already resolve `{{field}}` placeholders.**
  [transformer-executor.service.ts:134](../../../apps/server/src/modules/dev-tools/feed-data-tool/transformer-executor.service.ts#L134)
  So `[VARIANT_PRODUCT_PRICE] > [PRODUCT_PRICE]` works today as
  `{field: 'VARIANT_PRODUCT_PRICE', operator: 'greater_than', value: '{{PRODUCT_PRICE}}'}`.
  The editor supports it too: `ConditionValueInput` is a `TokenInput` wired to
  `availableFields`, so a field chip can be dropped into any condition value.
- **Numeric comparisons already parse loosely.** `greater_than` and its three
  siblings strip currency symbols and separators. `$1,299.00 > 1000` is true.
- **Math actions already accept a field as their operand.** `math_divide` resolves
  `{{field}}` in `value`, so `249.99 USD / 150` yields `1.6666`.

Right-hand-side field references therefore need no work. The gap is arithmetic,
numeric equality, entity decoding, and the parser inconsistency.

## Condition model

Two optional modifiers on the condition leaf, one per side:

```ts
export interface ConditionArithmetic {
  op: 'add' | 'subtract' | 'multiply' | 'divide';
  /** The other operand as a field reference. */
  operandField?: string;
  /** Or as a literal. Exactly one of operandField / operandValue is set. */
  operandValue?: string;
}
```

Added to `TransformerCondition`:

```ts
  /** Applies to `field` before the comparison. */
  fieldArithmetic?: ConditionArithmetic;
  /** Applies to `value` before the comparison. */
  valueArithmetic?: ConditionArithmetic;
```

Both optional, so every stored rule keeps its exact current meaning and the
validator's existing rules continue to hold unchanged.

`([PRODUCT_PRICE] / [PRODUCT_WEIGHT]) < 1` becomes:

```json
{
  "field": "PRODUCT_PRICE",
  "fieldArithmetic": { "op": "divide", "operandField": "PRODUCT_WEIGHT" },
  "operator": "less_than",
  "value": "1"
}
```

Arithmetic is symmetric by decision: either side may carry a modifier, so
`[a] / [b] numeric_not_equals [c] * 1.2` is expressible. This roughly doubles the
arithmetic surface — two modifiers, two editor controls, both sides in the DSL
grammar — and is most of this change's size. The project owner chose symmetry over
the left-only alternative after that cost was stated.

### Evaluation order

For each side, in order: read the base value (field lookup on the left,
placeholder-resolved literal on the right) → if a modifier is present, resolve its
operand (field lookup or literal) → parse both numerically with the shared parser
→ apply the arithmetic → hand the result to the comparison.

- Either side unparseable as a number → the condition is **false**. This matches
  every existing numeric evaluator, which returns false on `NaN` rather than
  throwing.
- Divide by zero → **false**, for the same reason. Not an error, not `Infinity`.
- A modifier with neither `operandField` nor `operandValue` → false at runtime, and
  a validation error on write.

### Validation

Arithmetic only means something with the six numeric comparisons —
`greater_than`, `less_than`, `greater_than_or_equal`, `less_than_or_equal`, and the
two new numeric-equality operators. A modifier present alongside any other
operator is a **validation error**, rejected on write with a reason naming the
operator.

Rejecting rather than ignoring is the point. The last release shipped a bug where
the client emitted a condition shape the server refused, and the import failed
only after every rule had appeared to translate. A modifier silently dropped at
run time is the same class of failure, one layer deeper.

`validateCondition` in `transformers.service.ts` gains this check.

## New operators

| Operator | Behaviour |
|---|---|
| `numeric_equals` | Parse both sides with the shared parser; equal, and both parseable |
| `numeric_not_equals` | Parse both sides; not equal, and both parseable |

Both return false when either side is unparseable, consistent with the existing
numeric evaluators. Naming follows the established pattern (`greater_than`,
`not_equals`).

These are what row 631 of the Feedonomics export needed:
`parse_num([PRODUCT_PRICE]) not_equal 249.99`.

## New action

`decode_html_entities` — converts HTML entities in the target field back to
characters, using the `he` package added to `apps/server`.

The full HTML5 named set is roughly two thousand entities. A hand-rolled table of
the common half-dozen would leave the rest intact in a client's product titles with
nothing to signal it, which is the failure mode this whole area keeps producing.
`he` exists for exactly this one job, has no dependencies of its own, and runs
server-side only.

Install: `pnpm --filter @argos/server add he` (plus `@types/he` as a dev
dependency in the same package).

Reads `sourceField` and writes `targetField`, like every other text action, so it
composes with `remove_html`, `trim` and `collapse_spaces` in a multi-action rule.

## Shared numeric parser

`parseNumericValue` currently lives inside
`condition-evaluators/numeric.evaluator.ts`, and `math.executor.ts` has its own
weaker `toNumber`. Extract the condition version to
`packages/types/src/feed-data-tool/numeric-value.ts` as the single definition, and
have both consume it — the same treatment `fieldPlaceholderRegex` got, for the same
reason: two copies of one rule silently diverged.

The parser strips `$€£¥`, commas and whitespace, then `parseFloat`. Returns `NaN`
for null, undefined and empty string.

**This is a live behaviour change for existing math rules.** A `math_multiply` on
`$1,299.00` that previously no-opped will now compute. Strictly more correct — the
prior behaviour was a silent failure — but it affects collections nobody is
touching, and the PR must say so.

## Native CSV round trip

`transformer-dsl.ts` will not compile until the two new operators are added to its
exhaustive `Record<TransformerOperator, true>` map, and the action to the
equivalent action map. That guardrail is working as intended.

Grammar, on both sides:

```
[PRODUCT_PRICE] divide [PRODUCT_WEIGHT] less_than "1"
[a] divide [b] numeric_not_equals "{{c}}" multiply "1.2"
decode_html_entities [PRODUCT_DESCRIPTION]
```

The arithmetic operator is spelled as a word — `add`, `subtract`, `multiply`,
`divide` — rather than as `+ - * /`. The symbols would force a tokenizer change:
`WORD_CHAR` currently includes `+` and `-` so that a value like `20GA+` tokenizes
as one word, and there is no `*` or `/` token at all. Widening the character
classes to carve out arithmetic symbols would risk every existing value that
contains one. A word costs nothing and reads at least as well.

An arithmetic operand is `[field]` or a quoted literal. The comparison operator
keeps its existing position between the two sides, and the right-hand base value
keeps its existing form — a quoted string, with a field written as `{{field}}`
inside it, exactly as a right-side field reference is written today.
`serializeCondition` emits the left modifier immediately after the field and the
right modifier immediately after the value; `parseCondition` accepts them in the
same positions.

Round-trip tests run both directions. The export/edit/re-import loop is the only
way to author these outside the editor, so a one-way-only codec would strand any
rule that used them.

## Editor

`AddTransformerModal` gains an optional arithmetic row on each side of a condition:
an operator select (`+ - * /`) and an operand control reusing the existing
`TokenInput`, so an operand can be typed as a literal or inserted as a field chip —
matching how `ConditionValueInput` already works.

Both rows are hidden unless the selected comparison is one of the six numeric
operators, which keeps the form unchanged for every existing rule and makes the
validation rule visible rather than surprising.

`decode_html_entities` is one entry in the action list.

The rules list renders an arithmetic condition inline —
`PRODUCT_PRICE / PRODUCT_WEIGHT < 1` — reusing the existing field-chip rendering.
A rule that can be imported but not read is the trap this design is avoiding.

## Testability

Condition evaluators self-register, but only `transformer-executor.service.ts`
imports them, and that pulls in `argosPool`. Nothing can exercise an evaluator
without a database, which is why the numeric-equality gap went unnoticed.

Add `transformer-executor/register-evaluators.ts` performing the four side-effect
imports; the service imports that instead of listing them, and tests import it
directly.

Action executors already self-register from their own `index.ts` and need no
change.

## Testing

Vitest under `apps/server` — the only package with a runner.

- Each new operator directly against the evaluator registry: equal, not equal,
  currency-formatted, separator-formatted, unparseable either side
- The shared numeric parser: currency prefixes and suffixes, thousands
  separators, whitespace, empty, null, junk
- Arithmetic across all four operators, on each side independently and on both
  at once, with field operands and literal operands
- Arithmetic edge cases: divide by zero, unparseable operand, modifier missing
  both operand keys
- Validation: arithmetic rejected on `contains`, `is_empty` and every other
  non-numeric operator, with the operator named in the message
- `decode_html_entities`: named entities, numeric entities, hex entities, text
  with no entities, and composed after `remove_html`
- `math_divide` on a currency-prefixed value — the regression the shared parser
  fixes
- DSL round trip both directions for every new form, including an arithmetic
  modifier on each side and on both

## Constraints observed

- Only `packages/types/src/feed-data-tool/`,
  `apps/client/src/modules/dev-tools/feed-data-tool/` and
  `apps/server/src/modules/dev-tools/feed-data-tool/` are touched.
- All types in `packages/types`, per the project's type rule.
- One dependency added, to `apps/server` explicitly, via pnpm.
- No new database tables and no schema change. `condition_config` is already a
  JSON column, so the two new optional keys need no migration.
- Every editor addition supports light and dark mode, using tokens verified
  against `apps/client/tailwind.config.cjs`.
