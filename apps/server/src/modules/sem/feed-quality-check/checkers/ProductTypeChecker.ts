// apps/server/src/modules/sem/feed-quality-check/checkers/ProductTypeChecker.ts

import { FeedItem, ErrorResult } from '@argos/types';
import { promotionalWords } from '../utils/constants';

export function checkImageLinkCommas(item: FeedItem): ErrorResult | null {
  if (item.image_link && item.image_link.includes(',')) {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Commas in Image Link',
      details: 'Image link contains commas',
      affectedField: 'image_link',
      value: item.image_link
    };
  }
  return null;
}

export function checkProductType(item: FeedItem): ErrorResult | null {
  // Check for common variations of the product_type field
  const productType = 
    item.product_type || 
    item['product type'] || 
    item.producttype || 
    item.ProductType;
    
  if (!productType || productType.trim() === '') {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Product Type is not set',
      details: 'Product type is required for proper categorization',
      affectedField: 'product_type',
      value: ''
    };
  }
  return null;
}

export function checkProductTypePromotionalWords(item: FeedItem): ErrorResult | null {
  if (!item.product_type) return null;

  const foundWords = promotionalWords.filter(word => {
    const regex = new RegExp(`\\b${word.replace(/\s+/g, '\\s+')}\\b`, 'i');
    return regex.test(item.product_type!);
  });

  if (foundWords.length === 0) return null;

  const examples = foundWords.map(word => {
    const regex = new RegExp(`\\b${word.replace(/\s+/g, '\\s+')}\\b`, 'gi');
    const match = regex.exec(item.product_type!);
    if (match) {
      const startIndex = Math.max(0, match.index - 20);
      const endIndex = Math.min(item.product_type!.length, match.index + match[0].length + 20);
      const context = item.product_type!.slice(startIndex, endIndex);
      return `"${context}"`;
    }
    return '';
  }).filter(Boolean);

  return {
    id: item.id || 'UNKNOWN',
    errorType: 'Product Type Contains Promotional Words',
    details: `Found promotional words: ${foundWords.join(', ')}`,
    affectedField: 'product_type',
    value: examples.join('; ')
  };
}

export function checkProductTypeCommas(item: FeedItem): ErrorResult | null {
  if (item.product_type && item.product_type.includes(',')) {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Commas in Product Type',
      details: 'Product Type contains commas',
      affectedField: 'product_type',
      value: item.product_type
    };
  }
  return null;
}

export function checkProductTypeRepeatedTiers(item: FeedItem): ErrorResult | null {
  if (!item.product_type) return null;

  const tiers = item.product_type.split('>').map(tier => tier.trim());
  const uniqueTiers = new Set(tiers);

  if (tiers.length !== uniqueTiers.size) {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Product Type Contains Repeated Tiers',
      details: 'Product type hierarchy has duplicate tiers',
      affectedField: 'product_type',
      value: item.product_type
    };
  }
  return null;
}

export function checkProductTypeWhitespace(item: FeedItem): ErrorResult | null {
  if (item.product_type && (/^\s|\s$/.test(item.product_type))) {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Whitespace at Product Type Start/End',
      details: 'Product type contains whitespace at start or end',
      affectedField: 'product_type',
      value: item.product_type
    };
  }
  return null;
}

export function checkProductTypeRepeatedWhitespace(item: FeedItem): ErrorResult | null {
  if (item.product_type && /\s{2,}/.test(item.product_type)) {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Repeated Whitespace in Product Type',
      details: 'Product type contains consecutive whitespace characters',
      affectedField: 'product_type',
      value: item.product_type
    };
  }
  return null;
}


export function checkProductTypeStrayDelimiters(item: FeedItem): ErrorResult | null {
  if (!item.product_type) return null;

  const startsWithDelimiter = item.product_type.startsWith('>');
  const endsWithDelimiter = item.product_type.endsWith('>');

  if (startsWithDelimiter || endsWithDelimiter) {
    let details = '';
    if (startsWithDelimiter && endsWithDelimiter) {
      details = 'Product type starts and ends with ">" delimiter';
    } else if (startsWithDelimiter) {
      details = 'Product type starts with ">" delimiter';
    } else {
      details = 'Product type ends with ">" delimiter';
    }

    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Product Type Has Leading/Trailing Delimiter',
      details: details,
      affectedField: 'product_type',
      value: item.product_type
    };
  }
  return null;
}







export const ProductTypeChecker = [
  checkImageLinkCommas,
  checkProductType,
  checkProductTypePromotionalWords,
  checkProductTypeCommas,
  checkProductTypeRepeatedTiers,
  checkProductTypeWhitespace,
  checkProductTypeRepeatedWhitespace,
  checkProductTypeStrayDelimiters
];