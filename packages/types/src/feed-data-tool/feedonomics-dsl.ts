// packages/types/src/feed-data-tool/feedonomics-dsl.ts
//
// Text codec for the Feedonomics transformer export. Feedonomics writes a rule
// as two expressions — an `if` condition and a `then` value expression — in a
// grammar of its own. This module is the only place that grammar is understood;
// it parses both into the native FDT condition and action shapes.
//
// Pure functions only: no I/O, no dependencies.

import type { ConditionArithmetic } from './condition-arithmetic';
import { ARITHMETIC_CAPABLE_OPERATORS } from './condition-arithmetic';
import type {
  CompoundCondition,
  TransformerAction,
  TransformerActionConfig,
  TransformerCondition,
  TransformerConditionConfig,
  TransformerOperator,
} from './feed-transformer';

export type FeedDslResult<T> = { ok: true; value: T } | { ok: false; error: string };

const ok = <T>(value: T): FeedDslResult<T> => ({ ok: true, value });
const err = <T>(error: string): FeedDslResult<T> => ({ ok: false, error });

// ============================================================================
// TOKENIZER
// ============================================================================

export type FeedTokKind =
  | 'field'
  | 'str'
  | 'word'
  | 'lparen'
  | 'rparen'
  | 'comma'
  | 'gt'
  | 'lt'
  | 'gte'
  | 'lte'
  | 'star'
  | 'slash'
  | 'plus'
  | 'minus';

export interface FeedTok {
  k: FeedTokKind;
  v: string;
  /** 1-based character offset, for error messages. */
  pos: number;
}

// Dot and digits so 249.99 is one token; no '-' so it can act as an operator.
const FEED_WORD_CHAR = /[A-Za-z0-9_.]/;

export function tokenizeFeedonomics(input: string): FeedDslResult<FeedTok[]> {
  const toks: FeedTok[] = [];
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

    if (ch === "'") {
      // Feedonomics escapes a quote inside a literal as \'. A trailing
      // backslash escapes itself, so \\ reads as one backslash.
      let out = '';
      let j = i + 1;
      let closed = false;
      while (j < input.length) {
        if (input[j] === '\\' && (input[j + 1] === "'" || input[j + 1] === '\\')) {
          out += input[j + 1];
          j += 2;
          continue;
        }
        if (input[j] === "'") {
          closed = true;
          j++;
          break;
        }
        out += input[j];
        j++;
      }
      if (!closed) return err(`Unclosed ' at position ${pos}`);
      toks.push({ k: 'str', v: out, pos });
      i = j;
      continue;
    }

    if (ch === '>' || ch === '<') {
      if (input[i + 1] === '=') {
        toks.push({ k: ch === '>' ? 'gte' : 'lte', v: `${ch}=`, pos });
        i += 2;
        continue;
      }
      toks.push({ k: ch === '>' ? 'gt' : 'lt', v: ch, pos });
      i++;
      continue;
    }

    const punct: Record<string, FeedTokKind> = {
      '(': 'lparen',
      ')': 'rparen',
      ',': 'comma',
      '*': 'star',
      '/': 'slash',
      '+': 'plus',
      '-': 'minus',
    };
    const p = punct[ch];
    if (p) {
      toks.push({ k: p, v: ch, pos });
      i++;
      continue;
    }

    if (FEED_WORD_CHAR.test(ch)) {
      let j = i;
      while (j < input.length && FEED_WORD_CHAR.test(input[j]!)) j++;
      toks.push({ k: 'word', v: input.slice(i, j), pos });
      i = j;
      continue;
    }

    return err(`Unexpected character "${ch}" at position ${pos}`);
  }

  return ok(toks);
}

// ============================================================================
// CONDITION
// ============================================================================

interface OpSpec {
  operator: TransformerOperator;
  caseSensitive?: boolean;
  wholeWord?: boolean;
  /** Operator takes no value at all. */
  bare?: boolean;
  /** Operator takes a comma-separated values[] rather than a single value. */
  multi?: boolean;
}

const FEED_OPERATORS: Record<string, OpSpec> = {
  contains: { operator: 'contains' },
  contains_s: { operator: 'contains', caseSensitive: true },
  contains_word: { operator: 'contains', wholeWord: true },
  contains_words: { operator: 'contains', wholeWord: true },
  not_contains: { operator: 'not_contains' },
  not_contains_s: { operator: 'not_contains', caseSensitive: true },
  not_contains_word: { operator: 'not_contains', wholeWord: true },
  not_contains_words: { operator: 'not_contains', wholeWord: true },
  contains_any: { operator: 'contains_any', multi: true },
  equal: { operator: 'equals' },
  equal_s: { operator: 'equals', caseSensitive: true },
  not_equal: { operator: 'not_equals' },
  not_equal_s: { operator: 'not_equals', caseSensitive: true },
  begins_with: { operator: 'begins_with' },
  not_begins_with: { operator: 'not_begins_with' },
  ends_with: { operator: 'ends_with' },
  not_ends_with: { operator: 'not_ends_with' },
  is_empty: { operator: 'is_empty', bare: true },
  is_not_empty: { operator: 'is_not_empty', bare: true },
};

/**
 * Feedonomics writes arithmetic with symbols; FDT models it as a modifier on one
 * side of a numeric comparison. Only the left side is ever produced here — the
 * export has no rule with arithmetic on the right, and `valueArithmetic` covers
 * that shape if one ever appears.
 */
const ARITHMETIC_TOKENS: Partial<Record<FeedTokKind, ConditionArithmetic['op']>> = {
  plus: 'add',
  minus: 'subtract',
  star: 'multiply',
  slash: 'divide',
};

/**
 * `parse_num` strips currency and separators before comparing. FDT's numeric
 * evaluators already do exactly that, so on an ordering comparison the wrapper
 * is a no-op and is dropped. On equality it is the whole point: text `equals`
 * calls "249.99 USD" different from "249.99", and the numeric operators do not.
 */
const NUMERIC_EQUALITY: Partial<Record<TransformerOperator, TransformerOperator>> = {
  equals: 'numeric_equals',
  not_equals: 'numeric_not_equals',
};

const COMPARISON_OPS: Partial<Record<FeedTokKind, TransformerOperator>> = {
  gt: 'greater_than',
  lt: 'less_than',
  gte: 'greater_than_or_equal',
  lte: 'less_than_or_equal',
};

const STR_LEN_OPS: Partial<Record<FeedTokKind, TransformerOperator>> = {
  gt: 'str_len_greater_than',
  lt: 'str_len_less_than',
};

interface P {
  toks: FeedTok[];
  i: number;
}

const peek = (p: P, ahead = 0): FeedTok | undefined => p.toks[p.i + ahead];
const isWord = (t: FeedTok | undefined, w: string): boolean =>
  t?.k === 'word' && t.v.toLowerCase() === w;

/** Attach the flags an operator spec carries, omitting undefined ones. */
function withFlags(leaf: TransformerCondition, spec: OpSpec): TransformerCondition {
  if (spec.caseSensitive) leaf.caseSensitive = true;
  if (spec.wholeWord) leaf.wholeWord = true;
  return leaf;
}

/**
 * Read `parse_num( [FIELD] )` if the cursor is on one, returning the field it
 * wraps. Returns undefined when the cursor is not on a parse_num call, which is
 * not an error.
 */
function parseNumWrapper(p: P): FeedDslResult<string | undefined> {
  const t = peek(p);
  if (!t || t.k !== 'word' || t.v.toLowerCase() !== 'parse_num') return ok(undefined);
  if (peek(p, 1)?.k !== 'lparen') return ok(undefined);
  const f = peek(p, 2);
  if (f?.k !== 'field') return err(`parse_num expects a [field] at position ${t.pos}`);
  if (peek(p, 3)?.k !== 'rparen') return err(`Unclosed parse_num( at position ${t.pos}`);
  p.i += 4;
  return ok(f.v);
}

/**
 * Read ` / [WEIGHT]` or ` * 12` if the cursor is on one — the left-hand side of
 * an arithmetic comparison. Returns undefined when there is no arithmetic here.
 */
function parseCondArithmetic(p: P): FeedDslResult<ConditionArithmetic | undefined> {
  const opTok = peek(p);
  const op = opTok ? ARITHMETIC_TOKENS[opTok.k] : undefined;
  if (!opTok || !op) return ok(undefined);

  const operand = peek(p, 1);
  if (!operand || (operand.k !== 'field' && operand.k !== 'word' && operand.k !== 'str')) {
    return err(`Arithmetic needs a field or a number at position ${opTok.pos}`);
  }
  p.i += 2;
  return ok(
    operand.k === 'field'
      ? { op, operandField: operand.v }
      : { op, operandValue: operand.v }
  );
}

function parseLeaf(p: P): FeedDslResult<TransformerConditionConfig> {
  const t = peek(p);
  if (!t) return err('Unexpected end of condition');

  // str_len( [FIELD] ) < 12
  if (t.k === 'word' && t.v.toLowerCase() === 'str_len') {
    p.i++;
    if (peek(p)?.k !== 'lparen') return err(`str_len must be followed by ( at position ${t.pos}`);
    p.i++;
    const f = peek(p);
    if (f?.k !== 'field') return err(`str_len expects a [field] at position ${t.pos}`);
    p.i++;
    if (peek(p)?.k !== 'rparen') return err(`Unclosed str_len( at position ${t.pos}`);
    p.i++;
    const cmp = peek(p);
    const operator = cmp ? STR_LEN_OPS[cmp.k] : undefined;
    if (!operator) return err(`str_len must be compared with < or > at position ${t.pos}`);
    p.i++;
    const n = peek(p);
    if (n?.k !== 'word') return err(`str_len needs a number at position ${t.pos}`);
    p.i++;
    return ok({ field: f.v, operator, value: n.v });
  }

  // parse_num( [FIELD] ) <op> ... — the wrapper resolves to the field it wraps,
  // and marks the comparison as numeric so equality upgrades.
  let numericIntent = false;
  let field: string;

  const wrapped = parseNumWrapper(p);
  if (!wrapped.ok) return err(wrapped.error);
  if (wrapped.value !== undefined) {
    numericIntent = true;
    field = wrapped.value;
  } else if (t.k === 'word') {
    return err(`Unsupported function "${t.v}" at position ${t.pos}`);
  } else if (t.k !== 'field') {
    return err(`Expected a [field] at position ${t.pos}`);
  } else {
    p.i++;
    field = t.v;
  }

  // Arithmetic on the left-hand side: [a] / [b] < 1, and the parenthesised form
  // the export actually uses, ([a] / [b]) < 1. The closing paren is consumed
  // here because the comparison sits outside it.
  const arithmetic = parseCondArithmetic(p);
  if (!arithmetic.ok) return err(arithmetic.error);
  const fieldArithmetic = arithmetic.value;

  const next = peek(p);
  if (!next) return err(`Field [${field}] has no operator`);

  // [a] > [b] — the right side may be a field: condition values resolve
  // {{field}} placeholders at evaluation time.
  const cmpOperator = COMPARISON_OPS[next.k];
  if (cmpOperator) {
    p.i++;
    const rhs = peek(p);
    if (!rhs) return err(`Comparison on [${field}] has no value`);
    if (rhs.k !== 'str' && rhs.k !== 'word' && rhs.k !== 'field') {
      return err(`Comparison on [${field}] needs a value at position ${rhs.pos}`);
    }
    p.i++;
    const leaf: TransformerCondition = {
      field,
      operator: cmpOperator,
      value: rhs.k === 'field' ? `{{${rhs.v}}}` : rhs.v,
    };
    if (fieldArithmetic) leaf.fieldArithmetic = fieldArithmetic;
    return ok(leaf);
  }

  if (next.k !== 'word') return err(`Expected an operator after [${field}]`);
  const spec = FEED_OPERATORS[next.v.toLowerCase()];
  if (!spec) return err(`Unknown operator "${next.v}" at position ${next.pos}`);
  p.i++;

  if (spec.bare) return ok({ field, operator: spec.operator });

  const val = peek(p);
  if (val?.k !== 'str' && val?.k !== 'word' && val?.k !== 'field') {
    return err(`Operator "${next.v}" needs a value at position ${next.pos}`);
  }
  p.i++;

  // A field on the right travels as a placeholder, resolved at evaluation time.
  if (val.k === 'field') {
    const operator = numericIntent
      ? NUMERIC_EQUALITY[spec.operator] ?? spec.operator
      : spec.operator;
    const leaf = withFlags({ field, operator, value: `{{${val.v}}}` }, spec);
    if (fieldArithmetic) leaf.fieldArithmetic = fieldArithmetic;
    return ok(leaf);
  }

  if (spec.multi) {
    const values = val.v.split(',').map((s) => s.trim()).filter(Boolean);
    if (values.length === 0) {
      return err(
        `Operator "${next.v}" was given an empty list at position ${val.pos}`
      );
    }
    return ok(withFlags({ field, operator: spec.operator, values }, spec));
  }

  // Feedonomics writes "is this blank?" as a comparison against the empty
  // literal. FDT has dedicated operators for it, and its validator rejects an
  // empty value outright — so equals '' must become is_empty rather than
  // travelling as a rule the server will refuse.
  if (val.v === '') {
    const EMPTINESS: Partial<Record<TransformerOperator, TransformerOperator>> = {
      equals: 'is_empty',
      not_equals: 'is_not_empty',
    };
    const emptiness = EMPTINESS[spec.operator];
    if (emptiness) {
      // Case sensitivity and whole-word have no meaning for emptiness.
      return ok({ field, operator: emptiness });
    }
    return err(
      `Operator "${next.v}" cannot be compared against an empty value at position ${val.pos}`
    );
  }

  // Implicit-field OR chain: [f] contains_words 'a' OR 'b' OR 'c'. The
  // alternatives carry no field of their own, so they are alternatives for
  // this leaf rather than separate conditions.
  const values = [val.v];
  while (isWord(peek(p), 'or') && peek(p, 1)?.k === 'str') {
    p.i++;
    values.push(peek(p)!.v);
    p.i++;
  }
  if (values.length > 1) {
    // FDT has no "_any" form of every operator (e.g. no begins_with_any).
    // Constructs it cannot express faithfully are rejected rather than
    // approximated — an approximation here would silently invert negated
    // chains or loosen positional ones against a live product feed.
    const ANY_OPERATORS: Partial<Record<TransformerOperator, TransformerOperator>> = {
      contains: 'contains_any',
      not_contains: 'not_contains_any',
      equals: 'equal_any',
      not_equals: 'not_equal_any',
    };
    const operator = ANY_OPERATORS[spec.operator];
    if (!operator) {
      return err(`OR chain is not supported for "${next.v}" at position ${next.pos}`);
    }
    return ok(withFlags({ field, operator, values }, spec));
  }

  const operator = numericIntent
    ? NUMERIC_EQUALITY[spec.operator] ?? spec.operator
    : spec.operator;
  const leaf = withFlags({ field, operator, value: val.v }, spec);
  if (fieldArithmetic) {
    // The server refuses arithmetic on any other operator, so emitting it would
    // produce a rule that fails on write rather than one a human can fix.
    if (!ARITHMETIC_CAPABLE_OPERATORS.includes(operator)) {
      return err(
        `Arithmetic is not supported with operator "${next.v}" at position ${next.pos}`
      );
    }
    leaf.fieldArithmetic = fieldArithmetic;
  }
  return ok(leaf);
}

/** Does the paren group at the cursor contain `field <arith> operand`? */
function isArithmeticGroup(p: P): boolean {
  for (let k = 1; k < 12; k++) {
    const t = peek(p, k);
    if (!t || t.k === 'rparen') return false;
    if (ARITHMETIC_TOKENS[t.k]) return true;
  }
  return false;
}

/** `[a] / [b]` inside a paren group, with an optional parse_num wrapper. */
function parseLeafArithmeticOperand(
  p: P
): FeedDslResult<{ field: string; arithmetic: ConditionArithmetic }> {
  const wrapped = parseNumWrapper(p);
  if (!wrapped.ok) return err(wrapped.error);
  let field: string;
  if (wrapped.value !== undefined) {
    field = wrapped.value;
  } else {
    const f = peek(p);
    if (f?.k !== 'field') return err('Arithmetic group must start with a [field]');
    p.i++;
    field = f.v;
  }
  const arithmetic = parseCondArithmetic(p);
  if (!arithmetic.ok) return err(arithmetic.error);
  if (!arithmetic.value) return err(`No arithmetic found after [${field}]`);
  return ok({ field, arithmetic: arithmetic.value });
}

/** The `< 1` that follows a parenthesised arithmetic group. */
function parseComparisonAfterArithmetic(
  p: P,
  field: string,
  fieldArithmetic: ConditionArithmetic
): FeedDslResult<TransformerConditionConfig> {
  const cmp = peek(p);
  const operator = cmp ? COMPARISON_OPS[cmp.k] : undefined;
  if (!cmp || !operator) {
    return err('Arithmetic must be compared with <, >, <= or >=');
  }
  p.i++;
  const rhs = peek(p);
  if (!rhs || (rhs.k !== 'str' && rhs.k !== 'word' && rhs.k !== 'field')) {
    return err('Arithmetic comparison needs a value');
  }
  p.i++;
  return ok({
    field,
    fieldArithmetic,
    operator,
    value: rhs.k === 'field' ? `{{${rhs.v}}}` : rhs.v,
  });
}

function parseFactor(p: P): FeedDslResult<TransformerConditionConfig> {
  // ([a] / [b]) < 1 — a parenthesised arithmetic OPERAND, not a parenthesised
  // condition: the comparison follows the closing paren. Recognised here because
  // the generic lparen branch below would recurse into parseExpr and strand it.
  if (
    peek(p)?.k === 'lparen' &&
    (peek(p, 1)?.k === 'field' ||
      (peek(p, 1)?.k === 'word' && peek(p, 1)?.v.toLowerCase() === 'parse_num')) &&
    isArithmeticGroup(p)
  ) {
    p.i++; // consume '('
    const inner = parseLeafArithmeticOperand(p);
    if (!inner.ok) return err(inner.error);
    if (peek(p)?.k !== 'rparen') return err('Unclosed ( around arithmetic');
    p.i++;
    return parseComparisonAfterArithmetic(p, inner.value.field, inner.value.arithmetic);
  }

  if (peek(p)?.k === 'lparen') {
    p.i++;
    const inner = parseExpr(p);
    if (!inner.ok) return inner;
    if (peek(p)?.k !== 'rparen') return err('Unclosed ( in condition');
    p.i++;
    return inner;
  }
  return parseLeaf(p);
}

/** One precedence level. AND binds tighter than OR, as it does in Feedonomics. */
function parseBinary(
  p: P,
  keyword: 'and' | 'or',
  next: (p: P) => FeedDslResult<TransformerConditionConfig>
): FeedDslResult<TransformerConditionConfig> {
  const first = next(p);
  if (!first.ok) return first;
  const parts = [first.value];

  while (isWord(peek(p), keyword)) {
    p.i++;
    const rhs = next(p);
    if (!rhs.ok) return rhs;
    parts.push(rhs.value);
  }

  if (parts.length === 1) return ok(parts[0]!);
  // `parts` is typed as TransformerConditionConfig[], which includes
  // AlwaysCondition, but CompoundCondition.conditions does not accept it.
  // AlwaysCondition can only come out of the top-level empty/'true' shortcut
  // in parseFeedonomicsCondition, never from parseFactor/parseLeaf, so this
  // array in practice never holds one.
  return ok({
    logic: keyword === 'and' ? 'AND' : 'OR',
    conditions: parts as (TransformerCondition | CompoundCondition)[],
  });
}

function parseAnd(p: P): FeedDslResult<TransformerConditionConfig> {
  return parseBinary(p, 'and', parseFactor);
}

function parseExpr(p: P): FeedDslResult<TransformerConditionConfig> {
  return parseBinary(p, 'or', parseAnd);
}

/**
 * Parse one Feedonomics `if` cell. The literal `true` and an empty cell both
 * mean "run on every row", which is how an unconditional rule is written there.
 */
export function parseFeedonomicsCondition(
  text: string
): FeedDslResult<TransformerConditionConfig> {
  const trimmed = text.trim();
  if (!trimmed || trimmed.toLowerCase() === 'true') return ok({ logic: 'ALWAYS' });

  const toks = tokenizeFeedonomics(trimmed);
  if (!toks.ok) return err(toks.error);
  if (toks.value.length === 0) return ok({ logic: 'ALWAYS' });

  const p: P = { toks: toks.value, i: 0 };
  const result = parseExpr(p);
  if (!result.ok) return result;

  if (p.i < p.toks.length) {
    return err(`Unexpected "${p.toks[p.i]!.v}" at position ${p.toks[p.i]!.pos}`);
  }
  return result;
}

// ============================================================================
// ACTION
// ============================================================================

/** Functions whose only argument is the field to read. */
const UNARY_FUNCS: Record<string, TransformerAction> = {
  nohtml: 'remove_html',
  decode_html_entities: 'decode_html_entities',
  trim_spaces: 'trim',
  collapse_spaces: 'collapse_spaces',
  tcase_full_compatibility: 'capitalize',
  lcase: 'lowercase',
  ucase: 'uppercase',
};

const MATH_OPS: Partial<Record<FeedTokKind, TransformerAction>> = {
  star: 'math_multiply',
  slash: 'math_divide',
  plus: 'math_add',
  minus: 'math_subtract',
};

/**
 * Actions accumulated while walking one `then` expression. A nested call such
 * as collapse_spaces(trim_spaces([X])) unrolls into several entries, pushed
 * innermost-first because that is the order the executor applies them.
 */
type ActionAcc = TransformerActionConfig[];

/**
 * Read what follows a numeric left-hand side in an action: an arithmetic
 * operator and its operand, or nothing. A bare left-hand side with no operator
 * is a plain copy — `parse_num( [X] )` assigned to a field means "X, as a
 * number", and FDT parses on read.
 *
 * The operand may be a field, which travels as a {{placeholder}}: math actions
 * resolve those in their operand at run time.
 */
function parseMathTail(
  p: P,
  sourceField: string,
  targetField: string,
  acc: ActionAcc
): FeedDslResult<null> {
  const opTok = peek(p);
  const action = opTok ? MATH_OPS[opTok.k] : undefined;

  if (!opTok || !action) {
    acc.push({ action: 'copy', targetField, sourceField });
    return ok(null);
  }
  p.i++;

  const wrapped = parseNumWrapper(p);
  if (!wrapped.ok) return err(wrapped.error);

  let operand: string;
  if (wrapped.value !== undefined) {
    operand = `{{${wrapped.value}}}`;
  } else {
    const rhs = peek(p);
    if (rhs?.k === 'field') {
      operand = `{{${rhs.v}}}`;
      p.i++;
    } else if (rhs?.k === 'word' || rhs?.k === 'str') {
      operand = rhs.v;
      p.i++;
    } else {
      return err(`Arithmetic needs a number or a field at position ${opTok.pos}`);
    }
  }

  acc.push({ action, targetField, sourceField, value: operand });
  return ok(null);
}

function parseActionExpr(
  p: P,
  targetField: string,
  acc: ActionAcc
): FeedDslResult<null> {
  const t = peek(p);
  if (!t) return err('Empty action');

  // --- parse_num( [FIELD] ) ------------------------------------------------
  // Resolves to the field it wraps. The math executors already strip currency
  // and separators from both operands, so the wrapper carries no extra meaning
  // here — it only tells us the author meant these values as numbers. Handled
  // before the generic function-call branch, which would reject it by name.
  if (t.k === 'word' && t.v.toLowerCase() === 'parse_num' && peek(p, 1)?.k === 'lparen') {
    const lhs = parseNumWrapper(p);
    if (!lhs.ok) return err(lhs.error);
    if (lhs.value !== undefined) {
      return parseMathTail(p, lhs.value, targetField, acc);
    }
  }

  // --- function call ------------------------------------------------------
  if (t.k === 'word' && peek(p, 1)?.k === 'lparen') {
    const name = t.v.toLowerCase();
    p.i += 2;

    const unary = UNARY_FUNCS[name];
    if (unary) {
      // The argument is either a field or another call to unroll first.
      const inner = peek(p);
      if (inner?.k === 'field') {
        p.i++;
        if (peek(p)?.k !== 'rparen') return err(`Unclosed ${name}(`);
        p.i++;
        acc.push({ action: unary, targetField, sourceField: inner.v });
        return ok(null);
      }
      const nested = parseActionExpr(p, targetField, acc);
      if (!nested.ok) return nested;
      if (peek(p)?.k !== 'rparen') return err(`Unclosed ${name}(`);
      p.i++;
      // Already reading the value the inner call produced, so no sourceField.
      acc.push({ action: unary, targetField });
      return ok(null);
    }

    if (name === 'replace' || name === 'replace_i') {
      const findTok = peek(p);
      if (findTok?.k !== 'str') return err(`${name} expects a literal to find`);
      p.i++;
      if (peek(p)?.k !== 'comma') return err(`${name} expects three arguments`);
      p.i++;
      const replTok = peek(p);
      if (replTok?.k !== 'str') return err(`${name} expects a replacement literal`);
      p.i++;
      if (peek(p)?.k !== 'comma') return err(`${name} expects three arguments`);
      p.i++;
      const src = peek(p);
      if (src?.k !== 'field') return err(`${name} expects a [field] to read`);
      p.i++;
      if (peek(p)?.k !== 'rparen') return err(`Unclosed ${name}(`);
      p.i++;
      const action: TransformerActionConfig = {
        action: 'replace',
        targetField,
        sourceField: src.v,
        findValue: findTok.v,
        replaceValue: replTok.v,
      };
      if (name === 'replace_i') action.caseSensitive = false;
      acc.push(action);
      return ok(null);
    }

    if (name === 'left' || name === 'right') {
      const src = peek(p);
      if (src?.k === 'field') {
        p.i++;
        if (peek(p)?.k !== 'comma') return err(`${name} expects a delimiter`);
        p.i++;
        const delim = peek(p);
        if (delim?.k !== 'str') return err(`${name} expects a literal delimiter`);
        p.i++;
        if (peek(p)?.k !== 'rparen') return err(`Unclosed ${name}(`);
        p.i++;
        acc.push({
          action: name,
          targetField,
          sourceField: src.v,
          startDelimiter: delim.v,
        });
        return ok(null);
      }
      const nested = parseActionExpr(p, targetField, acc);
      if (!nested.ok) return nested;
      if (peek(p)?.k !== 'comma') return err(`${name} expects a delimiter`);
      p.i++;
      const delim = peek(p);
      if (delim?.k !== 'str') return err(`${name} expects a literal delimiter`);
      p.i++;
      if (peek(p)?.k !== 'rparen') return err(`Unclosed ${name}(`);
      p.i++;
      acc.push({ action: name, targetField, startDelimiter: delim.v });
      return ok(null);
    }

    return err(`Unsupported function "${t.v}" at position ${t.pos}`);
  }

  // --- arithmetic: [field] * 12, [a] / [b] --------------------------------
  if (t.k === 'field' && peek(p, 1) && MATH_OPS[peek(p, 1)!.k]) {
    p.i++; // consume the bare field
    return parseMathTail(p, t.v, targetField, acc);
  }

  // --- literal / field / concatenation ------------------------------------
  const parts: string[] = [];
  let sawField = false;
  let sawLiteral = false;

  while (peek(p) && (peek(p)!.k === 'str' || peek(p)!.k === 'field')) {
    const tok = peek(p)!;
    if (tok.k === 'field') {
      parts.push(`{{${tok.v}}}`);
      sawField = true;
    } else {
      parts.push(tok.v);
      sawLiteral = true;
    }
    p.i++;
  }

  if (parts.length === 0) {
    return err(`Unsupported action expression at position ${t.pos}`);
  }

  // A lone field is a copy; that keeps the rule readable in the tab and lets
  // the field-mapping modal remap it as a field rather than as template text.
  if (parts.length === 1 && sawField && !sawLiteral) {
    acc.push({ action: 'copy', targetField, sourceField: t.v });
    return ok(null);
  }

  const value = parts.join('');
  if (!value) {
    acc.push({ action: 'clear', targetField });
    return ok(null);
  }

  acc.push({ action: 'set', targetField, value });
  return ok(null);
}

/**
 * Parse one Feedonomics `then` cell into the actions that reproduce it.
 * Nested calls unroll to several actions, innermost first, which is the order
 * the executor applies an actionConfigs list.
 */
export function parseFeedonomicsAction(
  text: string,
  targetField: string
): FeedDslResult<TransformerActionConfig[]> {
  const trimmed = text.trim();
  if (!trimmed) return err('Empty action');

  const toks = tokenizeFeedonomics(trimmed);
  if (!toks.ok) return err(toks.error);
  if (toks.value.length === 0) return err('Empty action');

  const p: P = { toks: toks.value, i: 0 };
  const acc: ActionAcc = [];
  const result = parseActionExpr(p, targetField, acc);
  if (!result.ok) return err(result.error);

  if (p.i < p.toks.length) {
    return err(`Unexpected "${p.toks[p.i]!.v}" at position ${p.toks[p.i]!.pos}`);
  }
  if (acc.length === 0) return err('Empty action');
  return ok(acc);
}
