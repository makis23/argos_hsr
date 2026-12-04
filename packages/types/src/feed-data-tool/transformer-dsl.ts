// packages/types/src/feed-data-tool/transformer-dsl.ts
//
// Text codec that flattens a transformer to spreadsheet cells and parses it
// back. A transformer is nested JSON (recursive AND/OR conditions, an ordered
// action list); a spreadsheet row is flat text. This module is the one place
// that grammar exists — the client uses it to write and preview CSV, the
// server uses the same operator/action tables to validate a bulk import.
//
// Pure functions only: no I/O, no dependencies.

import type {
  TransformerAction,
  TransformerOperator,
  TransformerCondition,
  TransformerConditionConfig,
  CompoundCondition,
  TransformerActionConfig,
} from './feed-transformer';
import {
  ARITHMETIC_OPS,
  ARITHMETIC_CAPABLE_OPERATORS,
  type ConditionArithmetic,
} from './condition-arithmetic';

// ============================================================================
// RUNTIME OPERATOR / ACTION TABLES
// ============================================================================

// Written as Record<Union, true> rather than a plain array so that adding a
// case to TransformerOperator / TransformerAction without listing it here is a
// compile error instead of a rule that silently fails to round-trip.

const OPERATOR_MAP: Record<TransformerOperator, true> = {
  contains: true,
  not_contains: true,
  contains_any: true,
  contains_all: true,
  not_contains_any: true,
  not_contains_all: true,
  equals: true,
  not_equals: true,
  numeric_equals: true,
  numeric_not_equals: true,
  equal_any: true,
  not_equal_any: true,
  begins_with: true,
  not_begins_with: true,
  ends_with: true,
  not_ends_with: true,
  is_empty: true,
  is_not_empty: true,
  greater_than: true,
  less_than: true,
  greater_than_or_equal: true,
  less_than_or_equal: true,
  str_len_greater_than: true,
  str_len_less_than: true,
  str_len_equals: true,
  is_valid_gtin: true,
  is_invalid_gtin: true,
  date_within_last_days: true,
  date_older_than_days: true,
  date_before: true,
  date_after: true,
  date_equals: true,
  is_valid_date: true,
  is_invalid_date: true,
};

const ACTION_MAP: Record<TransformerAction, true> = {
  replace: true,
  replace_pattern: true,
  deduplicate_words: true,
  copy: true,
  prepend: true,
  append: true,
  set: true,
  remove_html: true,
  decode_html_entities: true,
  delete_row: true,
  lowercase: true,
  uppercase: true,
  capitalize: true,
  trim: true,
  trim_left: true,
  trim_right: true,
  lowercase_first: true,
  uppercase_first: true,
  collapse_spaces: true,
  substring: true,
  left: true,
  right: true,
  mid: true,
  clear: true,
  round_number: true,
  math_add: true,
  math_subtract: true,
  math_multiply: true,
  math_divide: true,
  expand_row: true,
};

export const TRANSFORMER_OPERATORS = Object.keys(OPERATOR_MAP) as TransformerOperator[];
export const TRANSFORMER_ACTIONS = Object.keys(ACTION_MAP) as TransformerAction[];

/** Operators that take a values[] array instead of a single value. */
export const MULTI_VALUE_OPERATORS: TransformerOperator[] = [
  'contains_any',
  'contains_all',
  'not_contains_any',
  'not_contains_all',
  'equal_any',
  'not_equal_any',
];

/** Operators that take no value at all. */
export const NO_VALUE_OPERATORS: TransformerOperator[] = [
  'is_empty',
  'is_not_empty',
  'is_valid_gtin',
  'is_invalid_gtin',
  'is_valid_date',
  'is_invalid_date',
];

export function isTransformerOperator(v: string): v is TransformerOperator {
  return Object.prototype.hasOwnProperty.call(OPERATOR_MAP, v);
}

export function isTransformerAction(v: string): v is TransformerAction {
  return Object.prototype.hasOwnProperty.call(ACTION_MAP, v);
}

// ============================================================================
// RESULT
// ============================================================================

export type DslResult<T> = { ok: true; value: T } | { ok: false; error: string };

const ok = <T>(value: T): DslResult<T> => ({ ok: true, value });
const err = <T>(error: string): DslResult<T> => ({ ok: false, error });

// ============================================================================
// TOKENIZER
// ============================================================================

type TokKind =
  | 'field'   // [product_type]
  | 'str'     // "quoted, with "" escapes"
  | 'word'    // contains, AND, 12, true
  | 'lparen'
  | 'rparen'
  | 'lbrace'
  | 'rbrace'
  | 'comma'
  | 'eq'
  | 'arrow'   // ->
  | 'semi';

interface Tok {
  k: TokKind;
  /** Present for field / str / word. */
  v: string;
  /** 1-based character offset, for error messages. */
  pos: number;
}

const WORD_CHAR = /[A-Za-z0-9_.\-+]/;

function tokenize(input: string): DslResult<Tok[]> {
  const toks: Tok[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i]!;

    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    const pos = i + 1;

    if (ch === '[') {
      const end = input.indexOf(']', i + 1);
      if (end === -1) return err(`Unclosed [ at position ${pos}`);
      const name = input.slice(i + 1, end).trim();
      if (!name) return err(`Empty field reference [] at position ${pos}`);
      toks.push({ k: 'field', v: name, pos });
      i = end + 1;
      continue;
    }

    if (ch === '"') {
      // "" inside a quoted string is a literal quote — the same escape a
      // spreadsheet already uses, so a value pasted from a cell reads back.
      let out = '';
      let j = i + 1;
      let closed = false;
      while (j < input.length) {
        if (input[j] === '"') {
          if (input[j + 1] === '"') {
            out += '"';
            j += 2;
            continue;
          }
          closed = true;
          j++;
          break;
        }
        out += input[j];
        j++;
      }
      if (!closed) return err(`Unclosed " at position ${pos}`);
      toks.push({ k: 'str', v: out, pos });
      i = j;
      continue;
    }

    if (ch === '-' && input[i + 1] === '>') {
      toks.push({ k: 'arrow', v: '->', pos });
      i += 2;
      continue;
    }

    const punct: Record<string, TokKind> = {
      '(': 'lparen',
      ')': 'rparen',
      '{': 'lbrace',
      '}': 'rbrace',
      ',': 'comma',
      '=': 'eq',
      ';': 'semi',
    };
    const p = punct[ch];
    if (p) {
      toks.push({ k: p, v: ch, pos });
      i++;
      continue;
    }

    if (WORD_CHAR.test(ch)) {
      let j = i;
      while (j < input.length && WORD_CHAR.test(input[j]!)) j++;
      toks.push({ k: 'word', v: input.slice(i, j), pos });
      i = j;
      continue;
    }

    return err(`Unexpected character "${ch}" at position ${pos}`);
  }

  return ok(toks);
}

/** Quote a string for emission, doubling any embedded quote. */
function quote(s: string): string {
  return `"${s.replace(/"/g, '""')}"`;
}

// ============================================================================
// OPTIONS BAG  —  {case_sensitive, start_index=2, end_delimiter=")"}
// ============================================================================

type OptionKind = 'bool' | 'int' | 'str' | 'roundMode';

interface OptionSpec {
  key: keyof TransformerActionConfig;
  kind: OptionKind;
}

/** Snake-case cell name → the camelCase action-config key it carries. */
const OPTION_SPECS: Record<string, OptionSpec> = {
  case_sensitive: { key: 'caseSensitive', kind: 'bool' },
  whole_word: { key: 'wholeWord', kind: 'bool' },
  include_delimiters: { key: 'includeDelimiters', kind: 'bool' },
  include_parent: { key: 'includeParent', kind: 'bool' },
  skip_empty_tokens: { key: 'skipEmptyTokens', kind: 'bool' },
  start_index: { key: 'startIndex', kind: 'int' },
  length: { key: 'length', kind: 'int' },
  start_delimiter: { key: 'startDelimiter', kind: 'str' },
  end_delimiter: { key: 'endDelimiter', kind: 'str' },
  list_delimiter: { key: 'listDelimiter', kind: 'str' },
  round_mode: { key: 'roundMode', kind: 'roundMode' },
  // The four below normally live in their own CSV column. They appear here only
  // when the column cannot carry the value — an empty string is indistinguishable
  // from an absent cell, so `value=""` round-trips through the options bag.
  value: { key: 'value', kind: 'str' },
  find: { key: 'findValue', kind: 'str' },
  replace: { key: 'replaceValue', kind: 'str' },
  source_field: { key: 'sourceField', kind: 'str' },
};

const OPTION_NAME_BY_KEY = new Map<string, string>(
  Object.entries(OPTION_SPECS).map(([name, spec]) => [spec.key as string, name])
);

/** Keys that always travel in the options bag, in a stable emission order. */
const BAG_KEYS: (keyof TransformerActionConfig)[] = [
  'caseSensitive',
  'wholeWord',
  'startIndex',
  'length',
  'startDelimiter',
  'endDelimiter',
  'includeDelimiters',
  'listDelimiter',
  'includeParent',
  'roundMode',
  'skipEmptyTokens',
];

function serializeOptionEntry(name: string, raw: unknown): string {
  if (typeof raw === 'boolean') return raw ? name : `${name}=false`;
  if (typeof raw === 'number') return `${name}=${raw}`;
  return `${name}=${quote(String(raw))}`;
}

/**
 * Emit the options bag for an action. `extraKeys` lets a caller push a key that
 * normally has its own column (see the note in OPTION_SPECS).
 */
export function serializeOptions(
  action: TransformerActionConfig,
  extraKeys: (keyof TransformerActionConfig)[] = []
): string {
  const parts: string[] = [];
  for (const key of [...BAG_KEYS, ...extraKeys]) {
    const raw = (action as unknown as Record<string, unknown>)[key as string];
    if (raw === undefined || raw === null) continue;
    const name = OPTION_NAME_BY_KEY.get(key as string);
    if (!name) continue;
    parts.push(serializeOptionEntry(name, raw));
  }
  return parts.join(', ');
}

/** Parse `{...}` contents that have already been tokenized. */
function parseOptionToks(toks: Tok[]): DslResult<Partial<TransformerActionConfig>> {
  const out: Record<string, unknown> = {};
  let i = 0;

  while (i < toks.length) {
    const nameTok = toks[i];
    if (!nameTok || nameTok.k !== 'word') {
      return err(`Expected an option name at position ${nameTok?.pos ?? 0}`);
    }
    const spec = OPTION_SPECS[nameTok.v];
    if (!spec) {
      return err(
        `Unknown option "${nameTok.v}". Valid options: ${Object.keys(OPTION_SPECS).join(', ')}`
      );
    }
    i++;

    if (toks[i]?.k !== 'eq') {
      // Bare flag: {case_sensitive} means true.
      if (spec.kind !== 'bool') {
        return err(`Option "${nameTok.v}" needs a value, e.g. ${nameTok.v}=...`);
      }
      out[spec.key as string] = true;
    } else {
      i++; // consume '='
      const valTok = toks[i];
      if (!valTok || (valTok.k !== 'word' && valTok.k !== 'str')) {
        return err(`Missing value for option "${nameTok.v}"`);
      }
      i++;

      switch (spec.kind) {
        case 'bool': {
          const lowered = valTok.v.toLowerCase();
          if (lowered !== 'true' && lowered !== 'false') {
            return err(`Option "${nameTok.v}" must be true or false, got "${valTok.v}"`);
          }
          out[spec.key as string] = lowered === 'true';
          break;
        }
        case 'int': {
          const n = Number(valTok.v);
          if (!Number.isInteger(n)) {
            return err(`Option "${nameTok.v}" must be a whole number, got "${valTok.v}"`);
          }
          out[spec.key as string] = n;
          break;
        }
        case 'roundMode': {
          if (!['nearest', 'up', 'down'].includes(valTok.v)) {
            return err(`Option "round_mode" must be nearest, up or down, got "${valTok.v}"`);
          }
          out[spec.key as string] = valTok.v;
          break;
        }
        default:
          out[spec.key as string] = valTok.v;
      }
    }

    if (i < toks.length) {
      if (toks[i]!.k !== 'comma') {
        return err(`Expected "," between options at position ${toks[i]!.pos}`);
      }
      i++;
    }
  }

  return ok(out as Partial<TransformerActionConfig>);
}

export function parseOptions(text: string): DslResult<Partial<TransformerActionConfig>> {
  const trimmed = text.trim();
  if (!trimmed) return ok({});
  const stripped = trimmed.startsWith('{') && trimmed.endsWith('}')
    ? trimmed.slice(1, -1)
    : trimmed;
  const toks = tokenize(stripped);
  if (!toks.ok) return err(toks.error);
  return parseOptionToks(toks.value);
}

// ============================================================================
// CONDITION
// ============================================================================

function isCompound(c: TransformerConditionConfig): c is CompoundCondition {
  return (
    c !== null &&
    typeof c === 'object' &&
    'logic' in c &&
    (c as { logic: string }).logic !== 'ALWAYS' &&
    Array.isArray((c as CompoundCondition).conditions)
  );
}

function isAlways(c: TransformerConditionConfig): boolean {
  return (
    c !== null &&
    typeof c === 'object' &&
    'logic' in c &&
    (c as { logic: string }).logic === 'ALWAYS'
  );
}

/** ` divide [WEIGHT]` or ` multiply "1.2"` — empty when there is no modifier. */
function serializeArithmetic(arithmetic: ConditionArithmetic | undefined): string {
  if (!arithmetic) return '';
  const operand =
    arithmetic.operandField !== undefined
      ? `[${arithmetic.operandField}]`
      : quote(arithmetic.operandValue ?? '');
  return ` ${arithmetic.op} ${operand}`;
}

function serializeLeaf(c: TransformerCondition): string {
  const parts = [`[${c.field}]${serializeArithmetic(c.fieldArithmetic)}`, c.operator];

  if (MULTI_VALUE_OPERATORS.includes(c.operator)) {
    parts.push((c.values ?? []).map(quote).join(', '));
  } else if (!NO_VALUE_OPERATORS.includes(c.operator)) {
    parts.push(`${quote(c.value ?? '')}${serializeArithmetic(c.valueArithmetic)}`);
  }

  const flags: string[] = [];
  if (c.caseSensitive !== undefined) {
    flags.push(c.caseSensitive ? 'case_sensitive' : 'case_sensitive=false');
  }
  if (c.wholeWord !== undefined) {
    flags.push(c.wholeWord ? 'whole_word' : 'whole_word=false');
  }
  if (flags.length) parts.push(`{${flags.join(', ')}}`);

  return parts.filter(Boolean).join(' ');
}

/**
 * Render a condition as one text cell.
 *
 *   ALWAYS
 *   [title] contains "Link Imaging"
 *   [brand] equal_any "Nike", "Adidas"
 *   ([a] contains "x" OR [b] is_empty) AND [c] equals "z"
 */
export function serializeCondition(condition: TransformerConditionConfig): string {
  if (!condition) return 'ALWAYS';
  if (isAlways(condition)) return 'ALWAYS';

  if (isCompound(condition)) {
    const rendered = condition.conditions.map((child) =>
      isCompound(child) ? `(${serializeCondition(child)})` : serializeCondition(child)
    );
    return rendered.join(` ${condition.logic} `);
  }

  return serializeLeaf(condition as TransformerCondition);
}

interface CondParser {
  toks: Tok[];
  i: number;
}

/**
 * What a parsed sub-expression can be. ALWAYS is a whole-cell sentinel, never a
 * branch of an AND/OR, which is exactly what CompoundCondition.conditions says.
 */
type NonAlwaysCondition = TransformerCondition | CompoundCondition;

/**
 * Read ` divide [WEIGHT]` / ` multiply "1.2"` if the cursor is on one.
 *
 * An arithmetic word is only a modifier when a field or quoted operand follows
 * it, so a value that merely contains the word "divide" is never mistaken for
 * one. Returns undefined when there is no modifier here, which is not an error.
 */
function parseArithmetic(p: CondParser): DslResult<ConditionArithmetic | undefined> {
  const wordTok = p.toks[p.i];
  if (!wordTok || wordTok.k !== 'word') return ok(undefined);
  const op = wordTok.v.toLowerCase() as ConditionArithmetic['op'];
  if (!ARITHMETIC_OPS.includes(op)) return ok(undefined);

  const operandTok = p.toks[p.i + 1];
  if (!operandTok || (operandTok.k !== 'field' && operandTok.k !== 'str')) {
    return err(`"${wordTok.v}" needs a field or a quoted value after it at position ${wordTok.pos}`);
  }

  p.i += 2;
  return ok(
    operandTok.k === 'field'
      ? { op, operandField: operandTok.v }
      : { op, operandValue: operandTok.v }
  );
}

function parseLeaf(p: CondParser): DslResult<TransformerCondition> {
  const fieldTok = p.toks[p.i];
  if (!fieldTok || fieldTok.k !== 'field') {
    return err(
      fieldTok
        ? `Expected a field reference like [title] at position ${fieldTok.pos}`
        : 'Expected a field reference like [title]'
    );
  }
  p.i++;

  const fieldArithmetic = parseArithmetic(p);
  if (!fieldArithmetic.ok) return err(fieldArithmetic.error);

  const opTok = p.toks[p.i];
  if (!opTok || opTok.k !== 'word') {
    return err(`Expected an operator after [${fieldTok.v}]`);
  }
  const operator = opTok.v.toLowerCase();
  if (!isTransformerOperator(operator)) {
    return err(`Unknown operator "${opTok.v}". Valid operators: ${TRANSFORMER_OPERATORS.join(', ')}`);
  }
  p.i++;

  const leaf: TransformerCondition = { field: fieldTok.v, operator };
  if (fieldArithmetic.value) leaf.fieldArithmetic = fieldArithmetic.value;

  if (MULTI_VALUE_OPERATORS.includes(operator)) {
    const values: string[] = [];
    for (;;) {
      const t = p.toks[p.i];
      if (!t || t.k !== 'str') break;
      values.push(t.v);
      p.i++;
      if (p.toks[p.i]?.k === 'comma') {
        p.i++;
        continue;
      }
      break;
    }
    if (values.length === 0) {
      return err(`Operator "${operator}" needs one or more quoted values, e.g. "a", "b"`);
    }
    leaf.values = values;
  } else if (!NO_VALUE_OPERATORS.includes(operator)) {
    const t = p.toks[p.i];
    if (!t || t.k !== 'str') {
      return err(`Operator "${operator}" needs a quoted value, e.g. [${fieldTok.v}] ${operator} "abc"`);
    }
    leaf.value = t.v;
    p.i++;

    const valueArithmetic = parseArithmetic(p);
    if (!valueArithmetic.ok) return err(valueArithmetic.error);
    if (valueArithmetic.value) leaf.valueArithmetic = valueArithmetic.value;
  }

  // Arithmetic only means something with the numeric comparisons. Reject it here,
  // at parse time, rather than leaving it to per-row validation downstream.
  if (
    (leaf.fieldArithmetic || leaf.valueArithmetic) &&
    !ARITHMETIC_CAPABLE_OPERATORS.includes(operator)
  ) {
    return err(
      `Arithmetic cannot be used with operator "${operator}" — only ${ARITHMETIC_CAPABLE_OPERATORS.join(', ')} support it`
    );
  }

  if (p.toks[p.i]?.k === 'lbrace') {
    const start = ++p.i;
    let depth = 1;
    while (p.i < p.toks.length && depth > 0) {
      if (p.toks[p.i]!.k === 'lbrace') depth++;
      else if (p.toks[p.i]!.k === 'rbrace') depth--;
      if (depth > 0) p.i++;
    }
    if (depth !== 0) return err('Unclosed { in condition flags');
    const inner = p.toks.slice(start, p.i);
    p.i++; // consume '}'

    const opts = parseOptionToks(inner);
    if (!opts.ok) return err(opts.error);
    for (const [key, val] of Object.entries(opts.value)) {
      if (key !== 'caseSensitive' && key !== 'wholeWord') {
        return err(`"${key}" is not a valid condition flag — only case_sensitive and whole_word are`);
      }
      (leaf as unknown as Record<string, unknown>)[key] = val;
    }
  }

  return ok(leaf);
}

function parseTerm(p: CondParser): DslResult<NonAlwaysCondition> {
  if (p.toks[p.i]?.k === 'lparen') {
    p.i++;
    const inner = parseExpr(p);
    if (!inner.ok) return inner;
    if (p.toks[p.i]?.k !== 'rparen') return err('Unclosed ( in condition');
    p.i++;
    return inner;
  }
  return parseLeaf(p);
}

function parseExpr(p: CondParser): DslResult<NonAlwaysCondition> {
  const first = parseTerm(p);
  if (!first.ok) return first;

  const children: NonAlwaysCondition[] = [first.value];
  let logic: 'AND' | 'OR' | null = null;

  for (;;) {
    const t = p.toks[p.i];
    if (!t || t.k !== 'word') break;
    const upper = t.v.toUpperCase();
    if (upper !== 'AND' && upper !== 'OR') break;

    if (logic && logic !== upper) {
      return err(
        'AND and OR cannot be mixed at the same level — use parentheses to group, ' +
          'e.g. ([a] contains "x" OR [b] contains "y") AND [c] is_not_empty'
      );
    }
    logic = upper;
    p.i++;

    const next = parseTerm(p);
    if (!next.ok) return next;
    children.push(next.value);
  }

  if (!logic) return ok(children[0]!);
  return ok({ logic, conditions: children });
}

/**
 * Parse one condition cell. An empty cell and the literal ALWAYS both mean
 * "run on every row" — that is how the tab already renders an unconditional
 * rule, so a blank cell is the natural way to write one in a spreadsheet.
 */
export function parseCondition(text: string): DslResult<TransformerConditionConfig> {
  const trimmed = text.trim();
  if (!trimmed || trimmed.toUpperCase() === 'ALWAYS') {
    return ok({ logic: 'ALWAYS' });
  }

  const toks = tokenize(trimmed);
  if (!toks.ok) return err(toks.error);
  if (toks.value.length === 0) return ok({ logic: 'ALWAYS' });

  const p: CondParser = { toks: toks.value, i: 0 };
  const result = parseExpr(p);
  if (!result.ok) return result;

  if (p.i < p.toks.length) {
    return err(`Unexpected "${p.toks[p.i]!.v}" at position ${p.toks[p.i]!.pos}`);
  }
  return result;
}

// ============================================================================
// ACTIONS
// ============================================================================

/**
 * Quoted arguments an action carries inline, in order. Anything not listed
 * here travels in the options bag, so a new action needs no grammar change —
 * it just reads as `<action> [target] {opts}` until it is added.
 */
const POSITIONAL_ARGS: Partial<Record<TransformerAction, (keyof TransformerActionConfig)[]>> = {
  replace: ['findValue', 'replaceValue'],
  replace_pattern: ['findValue', 'replaceValue'],
  set: ['value'],
  prepend: ['value'],
  append: ['value'],
  math_add: ['value'],
  math_subtract: ['value'],
  math_multiply: ['value'],
  math_divide: ['value'],
  mid: ['startDelimiter', 'endDelimiter'],
};

/**
 * Render one action inline, for the extra_actions cell.
 *
 *   set [custom_label_0] "{{brand}} - {{product_type}}"
 *   replace [title] "Link Imaging" -> "LinkImaging"
 *   copy [description] from [title]
 *   uppercase [brand]
 */
export function serializeAction(action: TransformerActionConfig): string {
  const parts = [action.action, `[${action.targetField ?? ''}]`];

  const positional = POSITIONAL_ARGS[action.action] ?? [];
  // Only inline the arguments when every one of them is present. A partially
  // filled set cannot be written positionally without losing which slot was
  // empty, so it falls through to the options bag instead.
  const allPresent =
    positional.length > 0 &&
    positional.every((k) => (action as unknown as Record<string, unknown>)[k as string] !== undefined);

  const bagExtras: (keyof TransformerActionConfig)[] = [];

  if (allPresent) {
    const rendered = positional.map((k) =>
      quote(String((action as unknown as Record<string, unknown>)[k as string]))
    );
    parts.push(rendered.join(action.action.startsWith('replace') ? ' -> ' : ' '));
  } else {
    for (const k of positional) {
      if ((action as unknown as Record<string, unknown>)[k as string] !== undefined) bagExtras.push(k);
    }
  }

  if (action.sourceField !== undefined) parts.push(`from [${action.sourceField}]`);

  // findValue / replaceValue on an action that does not list them positionally
  // still has to survive the round trip.
  for (const k of ['findValue', 'replaceValue', 'value'] as const) {
    if (!positional.includes(k) && (action as unknown as Record<string, unknown>)[k] !== undefined) {
      bagExtras.push(k);
    }
  }

  const opts = serializeOptions(action, bagExtras);
  if (opts) parts.push(`{${opts}}`);

  return parts.join(' ');
}

function parseOneAction(toks: Tok[]): DslResult<TransformerActionConfig> {
  let i = 0;

  const nameTok = toks[i];
  if (!nameTok || nameTok.k !== 'word') return err('Expected an action name');
  const actionName = nameTok.v.toLowerCase();
  if (!isTransformerAction(actionName)) {
    return err(`Unknown action "${nameTok.v}". Valid actions: ${TRANSFORMER_ACTIONS.join(', ')}`);
  }
  i++;

  const targetTok = toks[i];
  if (!targetTok || targetTok.k !== 'field') {
    return err(`Action "${actionName}" needs a target field, e.g. ${actionName} [title]`);
  }
  i++;

  const config: TransformerActionConfig = {
    action: actionName,
    targetField: targetTok.v,
  };

  // Positional quoted arguments, with an optional -> between them.
  const positional = POSITIONAL_ARGS[actionName] ?? [];
  for (const key of positional) {
    if (toks[i]?.k === 'arrow') i++;
    const t = toks[i];
    if (!t || t.k !== 'str') break;
    (config as unknown as Record<string, unknown>)[key as string] = t.v;
    i++;
  }

  if (toks[i]?.k === 'word' && toks[i]!.v.toLowerCase() === 'from') {
    i++;
    const srcTok = toks[i];
    if (!srcTok || srcTok.k !== 'field') {
      return err(`"from" must be followed by a field reference, e.g. from [title]`);
    }
    config.sourceField = srcTok.v;
    i++;
  }

  if (toks[i]?.k === 'lbrace') {
    const start = ++i;
    let depth = 1;
    while (i < toks.length && depth > 0) {
      if (toks[i]!.k === 'lbrace') depth++;
      else if (toks[i]!.k === 'rbrace') depth--;
      if (depth > 0) i++;
    }
    if (depth !== 0) return err(`Unclosed { in action "${actionName}"`);
    const inner = toks.slice(start, i);
    i++;

    const opts = parseOptionToks(inner);
    if (!opts.ok) return err(opts.error);
    Object.assign(config, opts.value);
  }

  if (i < toks.length) {
    return err(`Unexpected "${toks[i]!.v}" in action "${actionName}" at position ${toks[i]!.pos}`);
  }

  return ok(config);
}

/** Parse a `;`-separated list of inline actions (the extra_actions cell). */
export function parseActions(text: string): DslResult<TransformerActionConfig[]> {
  const trimmed = text.trim();
  if (!trimmed) return ok([]);

  const toks = tokenize(trimmed);
  if (!toks.ok) return err(toks.error);

  const groups: Tok[][] = [];
  let current: Tok[] = [];
  for (const t of toks.value) {
    if (t.k === 'semi') {
      if (current.length) groups.push(current);
      current = [];
      continue;
    }
    current.push(t);
  }
  if (current.length) groups.push(current);

  const out: TransformerActionConfig[] = [];
  for (let n = 0; n < groups.length; n++) {
    const parsed = parseOneAction(groups[n]!);
    if (!parsed.ok) return err(`Action ${n + 1}: ${parsed.error}`);
    out.push(parsed.value);
  }
  return ok(out);
}

// ============================================================================
// ROW-LEVEL CELLS
// ============================================================================

/**
 * The DSL-carrying cells of one spreadsheet row. Field names inside these
 * cells are unprefixed — the caller strips and re-resolves `import_<id>_`.
 */
export interface TransformerDslCells {
  condition: string;
  action: string;
  target_field: string;
  value: string;
  find: string;
  replace: string;
  source_field: string;
  options: string;
  extra_actions: string;
}

export const DSL_CELL_KEYS: (keyof TransformerDslCells)[] = [
  'condition',
  'action',
  'target_field',
  'value',
  'find',
  'replace',
  'source_field',
  'options',
  'extra_actions',
];

/** The rule shape the cells describe — everything except identity and scope. */
export interface TransformerDslPayload {
  condition: TransformerConditionConfig;
  actionConfig: TransformerActionConfig;
  actionConfigs?: TransformerActionConfig[];
}

export function transformerToDslCells(payload: TransformerDslPayload): TransformerDslCells {
  const primary = payload.actionConfig;
  const all = payload.actionConfigs && payload.actionConfigs.length > 0
    ? payload.actionConfigs
    : [primary];
  const extras = all.slice(1);

  // A column cannot distinguish an empty string from an absent cell, so an
  // explicit '' is pushed into the options bag where the quotes make it visible.
  const columnKeys: (keyof TransformerActionConfig)[] = [
    'value',
    'findValue',
    'replaceValue',
    'sourceField',
  ];
  const demoted = columnKeys.filter((k) => (primary as unknown as Record<string, unknown>)[k as string] === '');
  const column = (k: keyof TransformerActionConfig): string => {
    const raw = (primary as unknown as Record<string, unknown>)[k as string];
    return raw === undefined || raw === '' ? '' : String(raw);
  };

  return {
    condition: serializeCondition(payload.condition),
    action: primary?.action ?? '',
    target_field: primary?.targetField ?? '',
    value: column('value'),
    find: column('findValue'),
    replace: column('replaceValue'),
    source_field: column('sourceField'),
    options: serializeOptions(primary ?? ({} as TransformerActionConfig), demoted),
    extra_actions: extras.map(serializeAction).join('; '),
  };
}

/**
 * Parse the DSL cells of one row back into a rule. Collects every problem in
 * the row rather than stopping at the first, so a spreadsheet author sees all
 * of them in one pass.
 */
export function dslCellsToTransformer(
  cells: Partial<TransformerDslCells>
): { ok: true; value: TransformerDslPayload } | { ok: false; errors: string[] } {
  const errors: string[] = [];

  const cond = parseCondition(cells.condition ?? '');
  if (!cond.ok) errors.push(`condition: ${cond.error}`);

  const actionName = (cells.action ?? '').trim().toLowerCase();
  if (!actionName) {
    errors.push('action: required');
  } else if (!isTransformerAction(actionName)) {
    errors.push(`action: unknown action "${cells.action}". Valid actions: ${TRANSFORMER_ACTIONS.join(', ')}`);
  }

  const targetField = (cells.target_field ?? '').trim();
  if (!targetField) errors.push('target_field: required');

  const opts = parseOptions(cells.options ?? '');
  if (!opts.ok) errors.push(`options: ${opts.error}`);

  const extras = parseActions(cells.extra_actions ?? '');
  if (!extras.ok) errors.push(`extra_actions: ${extras.error}`);

  if (errors.length) return { ok: false, errors };

  const primary: TransformerActionConfig = {
    action: actionName as TransformerAction,
    targetField,
  };
  // Columns first, then the options bag — the bag is where a demoted empty
  // string lives, so it has to win over the blank column it was demoted from.
  if (cells.value) primary.value = cells.value;
  if (cells.find) primary.findValue = cells.find;
  if (cells.replace) primary.replaceValue = cells.replace;
  if (cells.source_field) primary.sourceField = cells.source_field.trim();
  Object.assign(primary, (opts as { value: Partial<TransformerActionConfig> }).value);

  const extraList = (extras as { value: TransformerActionConfig[] }).value;
  const payload: TransformerDslPayload = {
    condition: (cond as { value: TransformerConditionConfig }).value,
    actionConfig: primary,
  };
  if (extraList.length > 0) payload.actionConfigs = [primary, ...extraList];

  return { ok: true, value: payload };
}
