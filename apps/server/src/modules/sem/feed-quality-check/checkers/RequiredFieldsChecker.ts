// apps/server/src/modules/sem/feed-quality-check/checkers/RequiredFieldsChecker.ts

import { FeedItem, ErrorResult } from '@argos/types';
import { validWeightUnits } from '../utils/constants';

const WEIGHT_PATTERN = /^(\d+\.?\d*)\s*([a-zA-Z.]+)$/;

function isValidWeight(weight: string): boolean {
  const match = weight.trim().match(WEIGHT_PATTERN);
  if (!match || !match[1] || !match[2]) return false;

  const value = parseFloat(match[1]);
  if (isNaN(value) || value < 0) return false;

  const cleanUnit = match[2].toLowerCase().replace(/\.+$/, '');
  return validWeightUnits.has(cleanUnit);
}

export function checkShippingWeight(item: FeedItem): ErrorResult | null {
  // Check for common variations of the shipping_weight field
  const shippingWeight = 
    item.shipping_weight || 
    item['shipping weight'] || 
    item.shippingweight || 
    item.ShippingWeight;
    
  if (!shippingWeight || shippingWeight.trim() === '') {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Missing Shipping Weight',
      details: 'Shipping weight is not set',
      affectedField: 'shipping_weight',
      value: ''
    };
  }

  if (!isValidWeight(shippingWeight)) {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Invalid Shipping Weight Format',
      details: 'Must be non-negative number with valid unit (e.g. "2.5 lbs")',
      affectedField: 'shipping_weight',
      value: shippingWeight
    };
  }
  return null;
}

export function checkLinkIsSet(item: FeedItem): ErrorResult | null {
  if (!item.link || item.link.trim() === '') {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Link Not Set',
      details: 'Link is blank or not set',
      affectedField: 'link',
      value: ''
    };
  }
  return null;
}

export function checkImageLink(item: FeedItem): ErrorResult | null {
  // Check for common variations of the image_link field
  const imageLink = 
    item.image_link || 
    item['image link'] || 
    item.imagelink || 
    item.ImageLink;
    
  if (!imageLink || imageLink.trim() === '') {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Missing Image Link',
      details: 'Image link is not set',
      affectedField: 'image_link',
      value: imageLink || ''
    };
  }
  return null;
}

export function checkAvailability(item: FeedItem): ErrorResult | null {
  if (!item.availability || item.availability.trim() === '') {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Missing Availability',
      details: 'Availability is not set',
      affectedField: 'availability',
      value: item.availability || ''
    };
  }
  return null;
}

export function checkPrice(item: FeedItem): ErrorResult | null {
  if (!item.price || item.price.trim() === '') {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Missing Price',
      details: 'Price is not set',
      affectedField: 'price',
      value: item.price || ''
    };
  }
  return null;
}

export function checkBrand(item: FeedItem): ErrorResult | null {
  if (!item.brand || item.brand.trim() === '') {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Missing Brand',
      details: 'Brand is not set',
      affectedField: 'brand',
      value: item.brand || ''
    };
  }
  return null;
}

export function checkCondition(item: FeedItem): ErrorResult | null {
  if (!item.condition || item.condition.trim() === '') {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Missing Condition',
      details: 'Condition is not set',
      affectedField: 'condition',
      value: item.condition || ''
    };
  }
  return null;
}

export function checkMPN(item: FeedItem): ErrorResult | null {
  // Check for common variations of the mpn field
  const mpn = 
    item.mpn || 
    item.MPN;
    
  if (!mpn || mpn.trim() === '') {
    return {
      id: item.id || 'UNKNOWN',
      errorType: 'Missing MPN',
      details: 'Manufacturer Part Number (MPN) is not set',
      affectedField: 'mpn',
      value: mpn || ''
    };
  }
  return null;
}

export const RequiredFieldsChecker = [
  checkLinkIsSet,
  checkImageLink,
  checkPrice,
  checkCondition,
  checkBrand,
  checkAvailability,
  checkMPN,
  checkShippingWeight
];