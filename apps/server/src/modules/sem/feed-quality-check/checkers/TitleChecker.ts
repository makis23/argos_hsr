// apps/server/src/modules/sem/feed-quality-check/checkers/TitleChecker.ts

import { FeedItem, ErrorResult } from '@argos/types';


import {
  sizeWords,
  sizeSynonyms,
  ignoreWords,
  promotionalWords
} from '../utils/constants';

import {
  specialCharsRegex,
  badAbbreviationsRegex,
  repeatedWhitespaceRegex,
  repeatedDashRegex,
  repeatedCommaRegex,
  htmlTagRegex,
  htmlEntityRegex,
  numberOnlyRegex,
  unitMatchRegex,
  sizeTokenSplitRegex,
  trailingPeriodRegex,
  brandTokenRegex,
  punctuationAtEdgesRegex,
  missingSpaceRegex,
  nonBreakingSpaceRegex
} from '../utils/regex';

import {
  escapeRegExp,
  getMatches,
  tokenBoundaryRegex,
  sizeWordBoundaryRegex
} from '../utils/helpers';

export function checkTitleSize(item: FeedItem): ErrorResult | null {
  // Early return if required fields are missing
  if (!item.size || !item.title) return null;

  const titleLower = item.title.toLowerCase();
  const normalizedSize = item.size.toLowerCase().replace(trailingPeriodRegex, '');
  const sizeTokens = normalizedSize.split(sizeTokenSplitRegex);

  const sizeInTitle = sizeTokens.some(token => {
    // Check for exact token match
    const escapedToken = escapeRegExp(token);
    const tokenRegex = tokenBoundaryRegex(escapedToken);
    if (tokenRegex.test(titleLower)) return true;

    // Check for unit match
    const unitMatch = unitMatchRegex.exec(token);
    if (unitMatch && unitMatch[1] && unitMatch[4]) { // Add type narrowing check
      const numberPart = unitMatch[1];
      const unitPart = unitMatch[4].replace(trailingPeriodRegex, '');
      const unitVariations = [unitPart, `${unitPart}.`];
      const tokenVariations = unitVariations.map(unit => `${numberPart}${unit}`);
      const escapedVariations = tokenVariations.map(escapeRegExp).join('|');
      const unitRegex = new RegExp(`(^|\\s)(${escapedVariations})(\\s|$)`, 'i');
      if (unitRegex.test(titleLower)) return true;
    }

    // Check for number-only tokens
    if (numberOnlyRegex.test(token)) {
      const numberRegex = tokenBoundaryRegex(escapedToken);
      if (numberRegex.test(titleLower)) return true;
    }

    // Check common size words
    if (sizeWords.has(token)) {
      const sizeWordRegex = sizeWordBoundaryRegex(escapedToken);
      if (sizeWordRegex.test(titleLower)) return true;
    }

    // Check size synonyms
    const synonyms = sizeSynonyms[token as keyof typeof sizeSynonyms]; // Type assertion
    if (synonyms) {
      return synonyms.some(synonym => {
        const synonymRegex = sizeWordBoundaryRegex(escapeRegExp(synonym));
        return synonymRegex.test(titleLower);
      });
    }

    return false;
  });

  if (!sizeInTitle) {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Title Doesn\'t Contain Size When Size is Set',
      details: `Title does not contain size (${item.size}) when size is set`,
      affectedField: 'title',
      value: item.title
    };
  }

  return null;
}

export function checkTitleColor(item: FeedItem): ErrorResult | null {
  if (!item.title || !item.color) return null;

  const titleLower = item.title.toLowerCase();
  
  const cleanedColor = item.color.replace(/\s*\([^)]*\)/g, '');
  const colorComponents = cleanedColor.toLowerCase().split(/[\s\/]+/);
  
  const hasColorMatch = colorComponents.some(colorComponent => 
    colorComponent.length > 1 && 
    titleLower.includes(colorComponent)
  );


  if (!hasColorMatch) {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Title Doesn\'t Contain Color When Color Is Set',
      details: `Title does not contain color "${item.color}" when color is set`,
      affectedField: 'title',
      value: item.title
    };
  }

  return null;
}






export function checkTitleDuplicateWords(item: FeedItem): ErrorResult | null {
  if (!item.title) return null;

  const titleLower = item.title.toLowerCase();
  const titleWords = titleLower.split(/\s+/);
  
  const filteredWords = titleWords.filter(word =>
    !ignoreWords.has(word) && 
    !/^\d+('|ft|in|cm|m|mm)?$/.test(word) && 
    word.length > 2
  );

  const duplicates = filteredWords.filter((word, index) => 
    filteredWords.indexOf(word) !== index
  );

  if (duplicates.length > 0) {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Title Contains Duplicate Words',
      details: `Title contains duplicate words: ${[...new Set(duplicates)].join(', ')}`,
      affectedField: 'title',
      value: item.title
    };
  }

  return null;
}


export function checkTitleMissingSpaces(item: FeedItem): ErrorResult | null {
  if (!item.title) return null;

  const matches = getMatches(missingSpaceRegex, item.title);
  if (matches.length > 0) {
    const foundMissingSpaces = [...new Set(matches.map(m => m[0]))];
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Title Contains Missing Spaces',
      details: `Found ${matches.length} instance(s) of missing spaces (e.g., "word,word"): ${foundMissingSpaces.join(', ')}`,
      affectedField: 'title',
      value: item.title
    };
  }
  return null;
}


export function checkTitleSpecialCharacters(item: FeedItem): ErrorResult | null {
  if (!item.title) return null;

  const matches = getMatches(specialCharsRegex, item.title);
  if (matches.length > 0) {
    const foundChars = [...new Set(matches.map(m => m[0]))];
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Title Contains Special Characters',
      details: `Found ${matches.length} instance(s) of special characters: ${foundChars.join(', ')}`,
      affectedField: 'title',
      value: item.title
    };
  }
  return null;
}

export function checkTitleBadAbbreviations(item: FeedItem): ErrorResult | null {
  if (!item.title) return null;

  const matches = getMatches(badAbbreviationsRegex, item.title);
  if (matches.length > 0) {
    const foundAbbreviations = [...new Set(matches.map(m => m[0].toLowerCase()))];
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Title Contains Bad Abbreviations',
      details: `Found ${matches.length} instance(s) of bad abbreviations: ${foundAbbreviations.join(', ')}`,
      affectedField: 'title',
      value: item.title
    };
  }
  return null;
}

export function checkTitleBrand(item: FeedItem): ErrorResult | null {
  if (!item.title || !item.brand) return null;

  const titleLower = item.title.toLowerCase();
  const brandLower = item.brand.toLowerCase();
  const brandTokens = brandLower.split(brandTokenRegex);
  
  const isBrandInTitle = brandTokens.some(token => titleLower.includes(token));
  if (!isBrandInTitle) {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Title Doesn\'t Contain Brand',
      details: `Missing brand: ${item.brand}`,
      affectedField: 'title',
      value: item.title
    };
  }
  return null;
}



export function checkTitleMaterial(item: FeedItem): ErrorResult | null {
  if (!item.title || !item.material) return null;
  if (!item.title.toLowerCase().includes(item.material.toLowerCase())) {
    return {
      id: item.id || 'UNKNOWN',
      errorType: "Title Doesn't Contain Material",
      details: `Missing material: ${item.material}`,
      affectedField: 'title',
      value: item.title
    };
  }
  return null;
}

export function checkTitleWhitespace(item: FeedItem): ErrorResult | null {
  if (!item.title) return null;
  if (/^\s+/.test(item.title) || /\s+$/.test(item.title)) {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Title Contains Whitespace At Start Or End',
      details: `Found whitespace at ${/^\s+/.test(item.title) ? 'the beginning' : ''}${/\s+$/.test(item.title) ? ' the end' : ''}`,
      affectedField: 'title',
      value: item.title
    };
  }
  return null;
}

export function checkTitleRepeatedWhitespace(item: FeedItem): ErrorResult | null {
  if (!item.title) return null;
  const matches = getMatches(repeatedWhitespaceRegex, item.title);
  if (matches.length > 0) {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Title Contains Repeated Whitespace',
      details: `Found ${matches.length} instance(s) of repeated whitespace in title`,
      affectedField: 'title',
      value: item.title
    };
  }
  return null;
}

export function checkTitleRepeatedDashes(item: FeedItem): ErrorResult | null {
  if (!item.title) return null;
  const matches = getMatches(repeatedDashRegex, item.title);
  if (matches.length > 0) {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Title Contains Repeated Dashes',
      details: `Found ${matches.length} instance(s) of repeated dashes in title`,
      affectedField: 'title',
      value: item.title
    };
  }
  return null;
}

export function checkTitleRepeatedCommas(item: FeedItem): ErrorResult | null {
  if (!item.title) return null;
  const matches = getMatches(repeatedCommaRegex, item.title);
  if (matches.length > 0) {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Title Contains Repeated Commas',
      details: `Found ${matches.length} instance(s) of repeated commas in title`,
      affectedField: 'title',
      value: item.title
    };
  }
  return null;
}


export function checkTitlePunctuation(item: FeedItem): ErrorResult | null {
  if (!item.title) return null;
  if (punctuationAtEdgesRegex.test(item.title)) {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Title Contains Punctuation At Start Or End',
      details: `Found punctuation at ${/^\p{P}/u.test(item.title) ? 'the beginning' : ''}${/\p{P}$/u.test(item.title) ? ' the end' : ''}`,
      affectedField: 'title',
      value: item.title
    };
  }
  return null;
}

export function checkTitleHtml(item: FeedItem): ErrorResult | null {
  if (!item.title) return null;
  const matches = getMatches(htmlTagRegex, item.title);
  if (matches.length > 0) {
    const foundTags = [...new Set(matches.map(m => m[0]))];
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Title Contains HTML Tags',
      details: `Found ${matches.length} HTML tag(s): ${foundTags.join(', ')}`,
      affectedField: 'title',
      value: item.title
    };
  }
  return null;
}

export function checkTitleHtmlEntities(item: FeedItem): ErrorResult | null {
  if (!item.title) return null;
  const matches = getMatches(htmlEntityRegex, item.title);
  if (matches.length > 0) {
    const foundEntities = [...new Set(matches.map(m => m[0]))];
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Title Contains HTML Entities',
      details: `Found ${matches.length} HTML entity(ies): ${foundEntities.join(', ')}`,
      affectedField: 'title',
      value: item.title
    };
  }
  return null;
}


export function checkTitlePromotionalWords(item: FeedItem): ErrorResult | null {
  if (!item.title) return null;
 
  const matches = [];
  for (const word of promotionalWords) {
    const regex = new RegExp(`\\b${word}\\b`, 'gi');
    const found = getMatches(regex, item.title);
    if (found.length > 0) {
      matches.push(word);
    }
  }
 
  if (matches.length > 0) {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Title Contains Promotional Words',
      details: `Found ${matches.length} promotional word(s): ${matches.join(', ')}`,
      affectedField: 'title',
      value: item.title
    };
  }
 
  return null;
 }


export function checkTitleNonBreakingSpaces(item: FeedItem): ErrorResult | null {
  if (!item.title) return null;

  const matches = getMatches(nonBreakingSpaceRegex, item.title);
  if (matches.length > 0) {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Title Contains Non-Breaking Spaces',
      details: `Found ${matches.length} instance(s) of non-breaking spaces (\\xA0) in title.`,
      affectedField: 'title',
      value: item.title
    };
  }
  return null;
}


// Export all checks together
export const TitleChecker = [
  checkTitleSize,
  checkTitleColor,
  checkTitleDuplicateWords,
  checkTitleSpecialCharacters,
  checkTitleBadAbbreviations,
  checkTitleBrand,
  checkTitleMaterial,
  checkTitleWhitespace,
  checkTitleRepeatedWhitespace,
  checkTitleRepeatedDashes,
  checkTitleRepeatedCommas,
  checkTitlePunctuation,
  checkTitleHtml,
  checkTitleHtmlEntities,
  checkTitlePromotionalWords,
  checkTitleMissingSpaces,
  checkTitleNonBreakingSpaces
];