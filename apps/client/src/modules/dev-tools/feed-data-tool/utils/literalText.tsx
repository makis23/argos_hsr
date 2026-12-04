// apps/client/src/modules/dev-tools/feed-data-tool/utils/literalText.tsx

import React from 'react';

/**
 * Characters that read as ordinary punctuation or whitespace on screen but are
 * not what a transformer's literal match expects. A rule typed as "CLASSIC - "
 * (ASCII hyphen + spaces) silently fails against a title carrying an en dash or
 * a non-breaking space, and nothing in the rule list makes that visible.
 *
 * Keys are written as escapes on purpose — the literal characters are invisible
 * or indistinguishable in source.
 */
const SUSPICIOUS_CHARS: Record<string, string> = {
  '\u00a0': 'non-breaking space',
  '\u2002': 'en space',
  '\u2003': 'em space',
  '\u2007': 'figure space',
  '\u2009': 'thin space',
  '\u202f': 'narrow no-break space',
  '\u200b': 'zero-width space',
  '\u200c': 'zero-width non-joiner',
  '\u200d': 'zero-width joiner',
  '\ufeff': 'zero-width no-break space',
  '\u00ad': 'soft hyphen',
  '\u2012': 'figure dash',
  '\u2013': 'en dash',
  '\u2014': 'em dash',
  '\u2015': 'horizontal bar',
  '\u2212': 'minus sign',
  '\u2018': 'left single quote',
  '\u2019': 'right single quote',
  '\u201c': 'left double quote',
  '\u201d': 'right double quote',
  '\t': 'tab',
  '\n': 'newline',
  '\r': 'carriage return',
};

const codePoint = (ch: string): string =>
  `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;

/**
 * Human-readable notes about anything in `value` that would not survive a
 * literal comparison unchanged. An empty array means the value is plain, with
 * no edge whitespace, repeated spaces, or lookalike characters.
 */
export function describeLiteralQuirks(value: string | undefined | null): string[] {
  if (!value) return [];

  const notes: string[] = [];
  if (/^\s/.test(value)) notes.push('leading whitespace');
  if (/\s$/.test(value)) notes.push('trailing whitespace');
  if (/ {2,}/.test(value)) notes.push('repeated spaces');

  const seen = new Set<string>();
  for (const ch of value) {
    const label = SUSPICIOUS_CHARS[ch];
    if (label && !seen.has(ch)) {
      seen.add(ch);
      notes.push(`${label} (${codePoint(ch)})`);
    }
  }
  return notes;
}

/** A space worth drawing as a dot: at either edge, or inside a run of 2+. */
const isVisibleSpace = (value: string, index: number): boolean => {
  if (value[index] !== ' ') return false;
  if (index === 0 || index === value.length - 1) return true;
  return value[index - 1] === ' ' || value[index + 1] === ' ';
};

type Segment =
  | { kind: 'plain'; text: string }
  | { kind: 'space'; text: string }
  | { kind: 'odd'; text: string; label: string };

const segment = (value: string): Segment[] => {
  const out: Segment[] = [];

  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!;
    const label = SUSPICIOUS_CHARS[ch];

    if (label) {
      out.push({ kind: 'odd', text: ch, label: `${label} (${codePoint(ch)})` });
      continue;
    }

    const kind: Segment['kind'] = isVisibleSpace(value, i) ? 'space' : 'plain';
    const last = out[out.length - 1];
    if (last && last.kind === kind) {
      last.text += ch;
    } else {
      out.push({ kind, text: ch } as Segment);
    }
  }

  return out;
};

/**
 * Renders a transformer's literal value (a condition value, or a find/replace
 * operand) with the characters that break literal matching made visible:
 * significant spaces become `·`, and lookalike punctuation is highlighted with
 * a tooltip naming the character and its code point.
 */
export const LiteralText: React.FC<{
  value: string | undefined | null;
  /** Colour of the ordinary text. Defaults to the rule list's value colour. */
  className?: string;
  /** Render surrounding double quotes. */
  quoted?: boolean;
}> = ({ value, className, quoted = true }) => {
  const base = className ?? 'text-brand-success dark:text-brand-success-dark';
  const quirks = describeLiteralQuirks(value);
  const title = quirks.length > 0 ? `Contains ${quirks.join(', ')}` : undefined;

  if (!value) {
    return <span className={`${base} font-inter`}>{quoted ? '""' : ''}</span>;
  }

  return (
    <span className={`${base} font-inter`} title={title}>
      {quoted && '"'}
      {segment(value).map((seg, i) => {
        if (seg.kind === 'space') {
          return (
            <span
              key={i}
              className="text-text-inactive dark:text-text-inactive-dark"
              title="space"
            >
              {'·'.repeat(seg.text.length)}
            </span>
          );
        }
        if (seg.kind === 'odd') {
          // Zero-width and whitespace lookalikes render as nothing, so stand in
          // a visible glyph — the tooltip names what it actually is.
          const invisible =
            /[\s\u00ad\u200b-\u200d\ufeff]/.test(seg.text) ||
            seg.text.charCodeAt(0) < 0x20;
          return (
            <span
              key={i}
              className="px-0.5 rounded bg-container-warning-muted dark:bg-container-warning-muted-dark text-brand-warning dark:text-brand-warning-dark underline decoration-dotted underline-offset-2"
              title={seg.label}
            >
              {invisible ? '␣' : seg.text}
            </span>
          );
        }
        return <React.Fragment key={i}>{seg.text}</React.Fragment>;
      })}
      {quoted && '"'}
    </span>
  );
};

/**
 * Compact echo of a value shown under an input, with every space drawn as `·`.
 * Used by the transformer modal so a trailing space is visible while typing.
 */
export const WhitespaceHint: React.FC<{ value: string }> = ({ value }) => {
  if (!value) return null;
  const quirks = describeLiteralQuirks(value);
  return (
    <div
      className="mt-1 select-none text-body-xs font-mono text-text-inactive dark:text-text-inactive-dark"
      title={quirks.length > 0 ? `Contains ${quirks.join(', ')}` : undefined}
    >
      {`'${value.replace(/ /g, '·')}'`}
      {quirks.length > 0 && (
        <span className="ml-1.5 text-brand-warning dark:text-brand-warning-dark">
          {quirks.join(', ')}
        </span>
      )}
    </div>
  );
};
