// apps/server/src/modules/sem/feed-quality-check/checkers/GTINChecker.ts

import { FeedItem, ErrorResult } from '@argos/types';

const VALID_GTIN_LENGTHS = [8, 12, 13, 14] as const;
const SCIENTIFIC_NOTATION_REGEX = /^-?\d*\.?\d+e[+-]?\d+$/i;
const DIGITS_ONLY_REGEX = /^\d+$/;

function cleanGTIN(gtin: string): string {
 // Handle scientific notation
 if (SCIENTIFIC_NOTATION_REGEX.test(gtin)) {
   return Math.round(parseFloat(gtin)).toString();
 }
 
 // Remove non-digits
 return gtin.replace(/[^\d]/g, '');
}

export function checkGTINLength(item: FeedItem): ErrorResult | null {
 const gtin = item.gtin?.trim();
 if (!gtin) return null;

 const cleanedGTIN = cleanGTIN(gtin);
 
 // Skip if not numeric after cleaning
 if (!DIGITS_ONLY_REGEX.test(cleanedGTIN)) {
   return null;
 }
 
 if (!VALID_GTIN_LENGTHS.includes(cleanedGTIN.length as typeof VALID_GTIN_LENGTHS[number])) {
   return {
     id: item.id || 'UNKNOWN',
     errorType: 'Incorrect GTIN Length',
     details: `GTIN length is ${cleanedGTIN.length}, expected 8, 12, 13, or 14 digits`,
     affectedField: 'gtin',
     value: `"${cleanedGTIN}"`
   };
 }

 return null;
}

export const GTINChecker = [
 checkGTINLength
];