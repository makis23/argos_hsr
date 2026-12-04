// apps/server/src/modules/sem/feed-quality-check/checkers/IdChecker.ts

import { FeedItem, ErrorResult } from '@argos/types';
import { MAX_ID_LENGTH } from '../utils/constants';

export function checkIdLength(item: FeedItem): ErrorResult | null {
 if (!item.id) return null;
 
 // Remove 'online:en:' before calculating the length
 const idToMeasure = item.id.replace('online:en:', '');
 
 if (idToMeasure.length > MAX_ID_LENGTH) {
   return {
     id: item.id, // Return the original ID for reference
     errorType: 'Id Too Long',
     details: `Id exceeds ${MAX_ID_LENGTH} characters `,
     affectedField: 'id',
     value: item.id
   };
 }
 return null;
}

export function checkIdIsSet(item: FeedItem): ErrorResult | null {
 if (!item.id?.trim()) {
   return {
     id: 'UNKNOWN',
     errorType: 'Id Not Set', 
     details: 'Id is blank or not set',
     affectedField: 'id',
     value: ''
   };
 }
 return null;
}

export function checkDuplicateIds(item: FeedItem, idCounts?: Map<string, number>): ErrorResult | null {
  // Ensure item.id exists
  if (!item.id) {
    return null;
  }

  if (!idCounts) {
    return null; 
  }

  const count = idCounts.get(item.id) || 0;
  
  if (count === 0) {
    idCounts.set(item.id, 1);
    return null;
  }
  
  idCounts.set(item.id, count + 1);
  
  return {
    id: item.id,
    errorType: 'Duplicate Product ID',
    details: `This product ID appears multiple times in the feed (occurrence #${count + 1})`,
    affectedField: 'id',
    value: item.id
  };
}

export const IdChecker = [
 checkDuplicateIds,
 checkIdLength, 
 checkIdIsSet
];