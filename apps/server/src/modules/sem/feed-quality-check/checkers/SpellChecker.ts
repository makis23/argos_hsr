// apps/server/src/modules/sem/feed-quality-check/checkers/SpellChecker.ts
import { FeedItem, ErrorResult } from '@argos/types';
import { spellChecker } from '../services/SpellCheckerService';
import { log } from '../../../../utils/log';



function truncateContext(context: string, match: string): string {
  const maxLength = 40;
  const matchIndex = context.indexOf(match);
  const start = Math.max(0, matchIndex - Math.floor((maxLength - match.length) / 2));
  const end = Math.min(context.length, matchIndex + match.length + Math.floor((maxLength - match.length) / 2));
  
  let truncatedContext = context.substring(start, end).trim();
  if (start > 0) truncatedContext = '...' + truncatedContext;
  if (end < context.length) truncatedContext += '...';
  
  return truncatedContext;
}

function escapeRegExp(string: string): string {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function checkSpelling(item: FeedItem): ErrorResult[] {
  if (!spellChecker.isReady()) {
    log.warn('feed-quality-check', 'Spell checker not ready');
    return [];
  }

  const errors: ErrorResult[] = [];
  const fields: Array<'title' | 'description'> = ['title', 'description'];

  for (const field of fields) {
    const content = item[field];
    if (typeof content !== 'string') continue;

    const fieldData = spellChecker.checkField(content, field, item.brand);
    if (fieldData.contexts.length === 0) continue;

    const formattedContexts = fieldData.contexts.map((ctx, index) => {
      const truncatedContext = truncateContext(ctx.context, ctx.word);
      const highlightedContext = truncatedContext.replace(
        new RegExp(`\\b${escapeRegExp(ctx.word)}\\b`),
        `{${ctx.word}}`
      );
      
      return fieldData.contexts.length > 1 
        ? `(case ${index + 1}) "${highlightedContext}" (Suggestions: ${ctx.suggestions.join(', ')})`
        : `"${highlightedContext}" (Suggestions: ${ctx.suggestions.join(', ')})`;
    });

    const misspelledWordsInOrder = fieldData.contexts.map(ctx => ctx.word);

    errors.push({
      id: item.id || 'UNKNOWN',
      errorType: `Spelling Mistake in ${field.charAt(0).toUpperCase() + field.slice(1)}`,
      details: `Found ${fieldData.contexts.length} instance(s) of misspelled words in ${field} (${misspelledWordsInOrder.join(', ')})`,
      affectedField: field,
      value: formattedContexts.join('; ')
    });
  }

  return errors;
}

export const spellingChecks = [checkSpelling];