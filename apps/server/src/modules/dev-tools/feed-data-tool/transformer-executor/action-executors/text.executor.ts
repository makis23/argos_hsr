// apps/server/src/modules/dev-tools/feed-data-tool/transformer-executor/action-executors/text.executor.ts

import type { ActionExecutorRegistry, ActionParams } from '@argos/types';
import { decode } from 'html-entities';
import {
  resolveFieldPlaceholders,
  resolveFieldPlaceholdersSkippingEmpty,
} from '../utils/field-placeholder.util';

/**
 * set/prepend/append render a user-authored template, so they are the only
 * actions that honour skipEmptyTokens. Every other placeholder call site
 * (conditions, math operands, substring delimiters) keeps the literal
 * substitution — dropping empties there would change matching semantics.
 */
function renderTemplate(
  template: string,
  actionConfig: ActionParams,
  row: Record<string, any>
): string {
  return actionConfig.skipEmptyTokens
    ? resolveFieldPlaceholdersSkippingEmpty(template, row)
    : resolveFieldPlaceholders(template, row);
}

/**
 * Helper to create word boundary regex for whole word matching
 */
function createWholeWordPattern(searchFor: string, caseSensitive: boolean): RegExp {
  const escaped = searchFor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const flags = caseSensitive ? 'g' : 'gi';
  return new RegExp(`\\b${escaped}\\b`, flags);
}

export function registerTextExecutors(actionExecutors: ActionExecutorRegistry): void {
  // replace - with caseSensitive, wholeWord options AND dynamic placeholders
  actionExecutors.register('replace', (currentValue, actionConfig, row) => {
    if (!actionConfig.findValue || currentValue === undefined || currentValue === null) {
      return currentValue;
    }
    
    const strValue = String(currentValue);
    
    // Resolve placeholders first
    const findValue = resolveFieldPlaceholders(actionConfig.findValue, row);
    const replaceWith = resolveFieldPlaceholders(actionConfig.replaceValue || '', row);
    
    const caseSensitive = actionConfig.caseSensitive ?? false;
    const wholeWord = actionConfig.wholeWord ?? false;
    
    // A function replacer keeps the replacement literal: passing the string
    // directly would let $&, $1 or $' in a user's value be expanded as regex
    // substitutions, which the split/join branch below never does.
    const literal = () => replaceWith;

    if (wholeWord) {
      const pattern = createWholeWordPattern(findValue, caseSensitive);
      return strValue.replace(pattern, literal);
    }

    if (caseSensitive) {
      return strValue.split(findValue).join(replaceWith);
    }

    // Case-insensitive replace without whole word
    const escaped = findValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(escaped, 'gi');
    return strValue.replace(pattern, literal);
  });








 actionExecutors.register('replace_pattern', (currentValue, actionConfig, row) => {
    if (!actionConfig.findValue || currentValue === undefined || currentValue === null) {
      return currentValue;
    }

    const strValue = String(currentValue);
    const rawPattern = actionConfig.findValue;
    const replaceWith = resolveFieldPlaceholders(actionConfig.replaceValue || '', row);

    let source = rawPattern;
    let flags = 'g';
    const delimited = rawPattern.match(/^\/(.*)\/([a-z]*)$/);
    if (delimited && delimited[1] !== undefined) {
      source = delimited[1];
      const parsedFlags = delimited[2] || '';
      flags = parsedFlags.includes('g') ? parsedFlags : parsedFlags + 'g';
    }

    try {
      const pattern = new RegExp(source, flags);
      return strValue.replace(pattern, replaceWith);
    } catch {
      return currentValue;
    }
  });

  actionExecutors.register('deduplicate_words', (currentValue) => {
    if (currentValue === undefined || currentValue === null) {
      return currentValue;
    }

    const strValue = String(currentValue);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const word of strValue.split(/\s+/)) {
      if (word === '') continue;
      const key = word.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(word);
    }
    return out.join(' ');
  });












  actionExecutors.register('prepend', (currentValue, actionConfig, row) => {
    if (!actionConfig.value) {
      return currentValue;
    }
    const strValue = String(currentValue || '');
    const resolvedValue = renderTemplate(actionConfig.value, actionConfig, row);
    return resolvedValue + strValue;
  });

  actionExecutors.register('append', (currentValue, actionConfig, row) => {
    if (!actionConfig.value) {
      return currentValue;
    }
    const strValue = String(currentValue || '');
    const resolvedValue = renderTemplate(actionConfig.value, actionConfig, row);
    return strValue + resolvedValue;
  });

  actionExecutors.register('set', (_currentValue, actionConfig, row) => {
    const resolvedValue = renderTemplate(actionConfig.value ?? '', actionConfig, row);
    return resolvedValue;
  });

  actionExecutors.register('copy', (_currentValue, actionConfig, row) => {
    if (!actionConfig.sourceField) {
      return _currentValue;
    }
    return row[actionConfig.sourceField] ?? '';
  });

  actionExecutors.register('remove_html', (currentValue) => {
    if (currentValue === undefined || currentValue === null) {
      return currentValue;
    }
    const strValue = String(currentValue);
    return strValue.replace(/<[^>]*>/g, '');
  });

  // remove_html strips tags but leaves entities, so text lifted from a web page
  // reaches the channel reading "Blue &amp; Green". This finishes the job.
  actionExecutors.register('decode_html_entities', (currentValue) => {
    if (currentValue === undefined || currentValue === null) {
      return currentValue;
    }
    return decode(String(currentValue));
  });

  actionExecutors.register('lowercase', (currentValue) => {
    if (currentValue === undefined || currentValue === null) {
      return currentValue;
    }
    return String(currentValue).toLowerCase();
  });

  actionExecutors.register('uppercase', (currentValue) => {
    if (currentValue === undefined || currentValue === null) {
      return currentValue;
    }
    return String(currentValue).toUpperCase();
  });

  // capitalize - title case. Splits on any whitespace run rather than a literal
  // space, so text joined by non-breaking spaces, tabs or newlines still reads
  // as separate words; the original separators are preserved on rejoin. The
  // lowercasing is deliberate: feeds routinely arrive ALL CAPS and rely on this
  // to produce "Test Kitchen - Garlic Ginger" rather than shouting.
  actionExecutors.register('capitalize', (currentValue) => {
    if (currentValue === undefined || currentValue === null) {
      return currentValue;
    }
    const strValue = String(currentValue);
    return strValue
      .toLowerCase()
      .split(/(\s+)/u)
      .map(part => (/^\s/u.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1)))
      .join('');
  });

  actionExecutors.register('trim', (currentValue) => {
    if (currentValue === undefined || currentValue === null) {
      return currentValue;
    }
    return String(currentValue).trim();
  });

  actionExecutors.register('trim_left', (currentValue) => {
    if (currentValue === undefined || currentValue === null) {
      return currentValue;
    }
    return String(currentValue).trimStart();
  });

  actionExecutors.register('trim_right', (currentValue) => {
    if (currentValue === undefined || currentValue === null) {
      return currentValue;
    }
    return String(currentValue).trimEnd();
  });



  // left - everything before the first occurrence of the delimiter
  actionExecutors.register('left', (currentValue, actionConfig, row) => {
    if (currentValue === undefined || currentValue === null) {
      return currentValue;
    }
    const strValue = String(currentValue);
    const delimiter = resolveFieldPlaceholders(actionConfig.startDelimiter || '', row);
    if (!delimiter) return strValue;
    const idx = strValue.indexOf(delimiter);
    if (idx === -1) return strValue;
    return strValue.substring(0, idx);
  });
 
  // right - everything after the first occurrence of the delimiter
  actionExecutors.register('right', (currentValue, actionConfig, row) => {
    if (currentValue === undefined || currentValue === null) {
      return currentValue;
    }
    const strValue = String(currentValue);
    const delimiter = resolveFieldPlaceholders(actionConfig.startDelimiter || '', row);
    if (!delimiter) return strValue;
    const idx = strValue.indexOf(delimiter);
    if (idx === -1) return strValue;
    return strValue.substring(idx + delimiter.length);
  });








  // lowercase_first - lowercase only the first character
  actionExecutors.register('lowercase_first', (currentValue) => {
    if (currentValue === undefined || currentValue === null) {
      return currentValue;
    }
    const strValue = String(currentValue);
    if (strValue.length === 0) return strValue;
    return strValue.charAt(0).toLowerCase() + strValue.slice(1);
  });

  // uppercase_first - uppercase only the first character (sentence case)
  actionExecutors.register('uppercase_first', (currentValue) => {
    if (currentValue === undefined || currentValue === null) {
      return currentValue;
    }
    const strValue = String(currentValue);
    if (strValue.length === 0) return strValue;
    return strValue.charAt(0).toUpperCase() + strValue.slice(1);
  });

  // collapse_spaces - reduce multiple spaces to single space
  actionExecutors.register('collapse_spaces', (currentValue) => {
    if (currentValue === undefined || currentValue === null) {
      return currentValue;
    }
    const strValue = String(currentValue);
    return strValue.replace(/\s+/g, ' ');
  });

  // substring - extract portion of string based on string delimiters
  // Finds startDelimiter, extracts until endDelimiter (or end of string if no endDelimiter)
  actionExecutors.register('substring', (currentValue, actionConfig, row) => {
    if (currentValue === undefined || currentValue === null) {
      return currentValue;
    }
    
    const strValue = String(currentValue);
    
    // Resolve placeholders in delimiters
    const startDelimiter = resolveFieldPlaceholders(actionConfig.startDelimiter || '', row);
    const endDelimiter = resolveFieldPlaceholders(actionConfig.endDelimiter || '', row);
    const includeDelimiters = actionConfig.includeDelimiters ?? false;
    
    // If no start delimiter, return empty (we need at least a start point)
    if (!startDelimiter) {
      return '';
    }
    
    // Find the start delimiter
    const startIdx = strValue.indexOf(startDelimiter);
    if (startIdx === -1) {
      return ''; // Start delimiter not found
    }
    
    // Calculate where the content starts
    const contentStart = includeDelimiters ? startIdx : startIdx + startDelimiter.length;
    
    // If no end delimiter specified, extract to end of string
    if (!endDelimiter) {
      if (includeDelimiters) {
        return strValue.substring(startIdx);
      }
      return strValue.substring(contentStart);
    }
    
    // Find the end delimiter (searching after the start delimiter)
    const searchFrom = startIdx + startDelimiter.length;
    const endIdx = strValue.indexOf(endDelimiter, searchFrom);
    
    if (endIdx === -1) {
      // End delimiter not found, extract to end of string
      if (includeDelimiters) {
        return strValue.substring(startIdx);
      }
      return strValue.substring(contentStart);
    }
    
    // Extract the content
    if (includeDelimiters) {
      return strValue.substring(startIdx, endIdx + endDelimiter.length);
    }
    return strValue.substring(contentStart, endIdx);
  });

  // mid - extract text between two delimiters (both required)
  actionExecutors.register('mid', (currentValue, actionConfig, row) => {
    if (currentValue === undefined || currentValue === null) {
      return currentValue;
    }
    
    const strValue = String(currentValue);
    
    // Resolve placeholders in delimiters
    const startDelimiter = resolveFieldPlaceholders(actionConfig.startDelimiter || '', row);
    const endDelimiter = resolveFieldPlaceholders(actionConfig.endDelimiter || '', row);
    
    if (!startDelimiter || !endDelimiter) {
      return ''; // Both delimiters required
    }
    
    const startIdx = strValue.indexOf(startDelimiter);
    if (startIdx === -1) {
      return ''; // Start delimiter not found
    }
    
    const searchFrom = startIdx + startDelimiter.length;
    const endIdx = strValue.indexOf(endDelimiter, searchFrom);
    if (endIdx === -1) {
      return ''; // End delimiter not found
    }
    
    return strValue.substring(searchFrom, endIdx);
  });

  actionExecutors.register('clear', () => {
    return '';
  });


}