// apps/server/src/modules/sem/feed-quality-check/checkers/CategoryChecker.ts

import { FeedItem, ErrorResult } from '@argos/types';

function validateCategoryFormat(category: string): { 
  isValid: boolean; 
  levelCount: number; 
  error?: string 
} {
  const trimmedCategory = category.trim();
  
  if (/^\d+$/.test(trimmedCategory)) {
    return { 
      isValid: false, 
      levelCount: 0, 
      error: 'numbered category is not allowed' 
    };
  }

  const levels = trimmedCategory.split('>')
    .map(level => level.trim())
    .filter(Boolean);

  return {
    isValid: levels.length >= 3,
    levelCount: levels.length,
    error: levels.length < 3 ? 'insufficient category levels' : undefined
  };
}

export function checkGoogleProductCategoryNotSet(item: FeedItem): ErrorResult | null {
  // Check for common variations of the google_product_category field
  const googleProductCategory = 
    item.google_product_category || 
    item['google product category'] || 
    item.googleproductcategory || 
    item.GoogleProductCategory;
    
  if (!googleProductCategory || googleProductCategory.trim() === '') {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Google Product Category is not set',
      details: 'Google Product Category is required for proper product classification',
      affectedField: 'google_product_category',
      value: ''
    };
  }
  return null;
}

export function checkGoogleProductCategoryInvalid(item: FeedItem): ErrorResult | null {
  const category = item.google_product_category?.trim();
  
  if (category && /^\d+$/.test(category)) {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Invalid Google Product Category',
      details: 'Google Product Category is invalid (numbered category is not allowed)',
      affectedField: 'google_product_category',
      value: category
    };
  }
  return null;
}

export function checkGoogleProductCategoryIncomplete(item: FeedItem): ErrorResult | null {
  const category = item.google_product_category?.trim();
  
  if (category && !/^\d+$/.test(category)) {
    const levels = category.split('>').filter(level => level.trim()).length;
    if (levels < 3) {
      return {
        id: item.id || 'UNKNOWN',
        errorType: 'Google Product Category is Incomplete',
        details: 'Google Product Category is incomplete (less than 3 levels)',
        affectedField: 'google_product_category',
        value: category
      };
    }
  }
  return null;
}

export function checkApparelAttributes(item: FeedItem): ErrorResult | null {
  if (!item.google_product_category?.toLowerCase().includes('apparel')) {
    return null;
  }

  const requiredAttributes = [
    { field: 'color', name: 'Color' },
    { field: 'size', name: 'Size' },
    { field: 'gender', name: 'Gender' },
    { field: 'age_group', name: 'Age Group' }
  ];

  const missingAttributes = requiredAttributes.filter(
    attr => !item[attr.field as keyof FeedItem]
  );

  if (missingAttributes.length > 0) {
    const missingFields = missingAttributes.map(attr => attr.name);
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Missing Apparel Attributes',
      details: `Apparel item is missing required attributes: ${missingFields.join(', ')}`,
      affectedField: missingAttributes.map(attr => attr.field).join(', '),
      value: `Category: ${item.google_product_category}`
    };
  }
  return null;
}

export const CategoryChecker = [
  checkGoogleProductCategoryNotSet,
  checkGoogleProductCategoryInvalid,
  checkGoogleProductCategoryIncomplete,
  checkApparelAttributes
];