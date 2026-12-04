// apps/server/src/modules/sem/feed-quality-check/checkers/DescriptionChecker.ts

import { FeedItem, ErrorResult } from '@argos/types';
import {
  MAX_DESCRIPTION_LENGTH,
  promotionalWords
} from '../utils/constants';

import {
  missingSpaceRegex,
  repeatedDashRegex,
  leadingTrailingWhitespaceRegex,
  repeatedWhitespaceRegex,
  repeatedCommaRegex,
  htmlTagRegex,
  htmlEntityRegex,
  nonBreakingSpaceRegex
} from '../utils/regex';

import {
  getMatches
} from '../utils/helpers';


function getContext(text: string, match: RegExpExecArray): string {
    const contextRadius = 20;
    const startIndex = Math.max(0, match.index - contextRadius);
    const endIndex = Math.min(text.length, match.index + match[0].length + contextRadius);
    let context = text.slice(startIndex, endIndex);
    
    // Add visual indicators for the match
    const matchText = match[0];
    context = context.replace(matchText, `[${matchText}]`);
    
    if (startIndex > 0) context = '...' + context;
    if (endIndex < text.length) context += '...';
    
    return context;
  }

  export function checkDescriptionMissingSpaces(item: FeedItem): ErrorResult | null {
    if (!item.description) return null;
    
    const matches = getMatches(missingSpaceRegex, item.description);
    if (matches.length > 0) {
      const examples = matches.map((match, index) => {
        const context = getContext(item.description!, match);
        return matches.length > 1 ? 
          `(case ${index + 1}) "${context}"` : 
          `"${context}"`;
      });
  
      return {
        id: item.id || 'UNKNOWN',
        errorType: 'Description Contains Missing Spaces After Commas',
        details: `Found ${matches.length} instance(s) of Missing Spaces After Commas`,
        affectedField: 'description',
        value: examples.join('; ')
      };
    }
    return null;
  }



export function checkDescriptionRepeatedDashes(item: FeedItem): ErrorResult | null {
  if (!item.description) return null;
  
  const matches = getMatches(repeatedDashRegex, item.description);
  if (matches.length > 0) {
    const examples = matches.map((match, index) => {
      const context = getContext(item.description!, match);
      const displayText = context.replace(match[0], `[${match[0]}]`);
      return matches.length > 1 ? 
        `(case ${index + 1}) "${displayText}"` : 
        `"${displayText}"`;
    });

    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Description Contains Repeated Dashes',
      details: `Found ${matches.length} instance(s) of repeated dashes`,
      affectedField: 'description',
      value: examples.join('; ')
    };
  }
  return null;
}

export function checkDescriptionWhitespace(item: FeedItem): ErrorResult | null {
  if (!item.description) return null;
  
  if (leadingTrailingWhitespaceRegex.test(item.description)) {
    const leadingSpace = item.description.length - item.description.trimStart().length;
    const trailingSpace = item.description.length - item.description.trimEnd().length;
    
    const start = leadingSpace > 0 ? `[${' '.repeat(leadingSpace)}]${item.description.slice(0, 20)}...` : '';
    const end = trailingSpace > 0 ? `...${item.description.slice(-20)}[${' '.repeat(trailingSpace)}]` : '';

    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Description Contains Leading/Trailing Whitespace',
      details: `Found ${leadingSpace} leading and ${trailingSpace} trailing whitespace characters`,
      affectedField: 'description',
      value: `${start}${end}`
    };
  }
  return null;
}

export function checkDescriptionRepeatedWhitespace(item: FeedItem): ErrorResult | null {
  if (!item.description) return null;
  
  const matches = getMatches(repeatedWhitespaceRegex, item.description);
  if (matches.length > 0) {
    const examples = matches.map((match, index) => {
      const context = getContext(item.description!, match);
      const displayText = context.replace(match[0], `[${match[0].replace(/\s/g, '␣')}]`);
      return matches.length > 1 ? 
        `(case ${index + 1}) "${displayText}"` : 
        `"${displayText}"`;
    });

    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Description Contains Repeated Whitespace',
      details: `Found ${matches.length} instance(s) of repeated whitespace`,
      affectedField: 'description',
      value: examples.join('; ')
    };
  }
  return null;
}

export function checkDescriptionRepeatedCommas(item: FeedItem): ErrorResult | null {
  if (!item.description) return null;
  
  const matches = getMatches(repeatedCommaRegex, item.description);
  if (matches.length > 0) {
    const examples = matches.map((match, index) => {
      const context = getContext(item.description!, match);
      const displayText = context.replace(match[0], `[${match[0]}]`);
      return matches.length > 1 ? 
        `(case ${index + 1}) "${displayText}"` : 
        `"${displayText}"`;
    });

    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Description Contains Repeated Commas',
      details: `Found ${matches.length} instance(s) of repeated commas`,
      affectedField: 'description',
      value: examples.join('; ')
    };
  }
  return null;
}

export function checkDescriptionHtml(item: FeedItem): ErrorResult | null {
  if (!item.description) return null;
  
  const matches = getMatches(htmlTagRegex, item.description);
  if (matches.length > 0) {
    const examples = matches.map((match, index) => {
      const context = getContext(item.description!, match);
      return matches.length > 1 ? 
        `(case ${index + 1}) "${context}"` : 
        `"${context}"`;
    });

    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Description Contains HTML',
      details: `Found HTML tags: ${matches.map(m => m[0]).join(', ')}`,
      affectedField: 'description',
      value: examples.join('; ')
    };
  }
  return null;
}

export function checkDescriptionHtmlEntities(item: FeedItem): ErrorResult | null {
  if (!item.description) return null;
  
  const matches = getMatches(htmlEntityRegex, item.description);
  if (matches.length > 0) {
    const examples = matches.map((match, index) => {
      const context = getContext(item.description!, match);
      return matches.length > 1 ? 
        `(case ${index + 1}) "${context}"` : 
        `"${context}"`;
    });

    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Description Contains HTML Entities',
      details: `Found HTML entities: ${matches.map(m => m[0]).join(', ')}`,
      affectedField: 'description',
      value: examples.join('; ')
    };
  }
  return null;
}


export function checkDescriptionLength(item: FeedItem): ErrorResult | null {
    if (item.description && item.description.length > MAX_DESCRIPTION_LENGTH) {
      return {
        id: item.id || 'UNKNOWN',
        errorType: 'Description Too Long',
        details: `Description exceeds ${MAX_DESCRIPTION_LENGTH} characters (current length: ${item.description.length})`,
        affectedField: 'description',
        value: `Length: ${item.description.length} characters`
      };
    }
    return null;
  }



  export function checkDescriptionNonBreakingSpaces(item: FeedItem): ErrorResult | null {
 if (!item.description) return null;
 
 const matches = getMatches(nonBreakingSpaceRegex, item.description);
 if (matches.length > 0) {
   const examples = matches.map((match, index) => {
     const context = getContext(item.description!, match);
     return matches.length > 1 ? 
       `(case ${index + 1}) "${context}"` : 
       `"${context}"`;
   });

   return {
     id: item.id || 'UNKNOWN',
     errorType: 'Description Contains Non-breaking Spaces', 
     details: `Found ${matches.length} instance(s) of non-breaking spaces`,
     affectedField: 'description',
     value: examples.join('; ')
   };
 }
 return null;
}

export function checkDescriptionPromotionalWords(item: FeedItem): ErrorResult | null {
 if (!item.description) return null;

 const foundWords = promotionalWords.filter(word => {
   const regex = new RegExp(`\\b${word}\\b`, 'i');
   return regex.test(item.description!);
 });
 
 if (foundWords.length > 0) {
   const examples = foundWords.map((word, index) => {
     const regex = new RegExp(`\\b${word}\\b`, 'gi');
     const match = regex.exec(item.description!);
     if (match) {
       const context = getContext(item.description!, match);
       return foundWords.length > 1 ? 
         `(case ${index + 1}) "${context}"` : 
         `"${context}"`;
     }
     return '';
   }).filter(Boolean);
   
   return {
     id: item.id || 'UNKNOWN',
     errorType: 'Description Contains Promotional Words',
     details: `Found ${foundWords.length} promotional word(s): ${foundWords.join(', ')}`,
     affectedField: 'description',
     value: examples.join('; ')
   };
 }
 return null;
}

export const DescriptionChecker = [
  checkDescriptionMissingSpaces,
  checkDescriptionRepeatedDashes,
  checkDescriptionWhitespace,
  checkDescriptionRepeatedWhitespace,
  checkDescriptionRepeatedCommas,
  checkDescriptionHtml,
  checkDescriptionHtmlEntities,
  checkDescriptionLength,
  checkDescriptionNonBreakingSpaces,
  checkDescriptionPromotionalWords
];