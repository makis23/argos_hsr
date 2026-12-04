// apps/server/src/modules/sem/feed-quality-check/checkers/AttributeMismatchChecker.ts

import { FeedItem, ErrorResult } from '@argos/types';
import { GENDER_WORDS, AGE_WORDS } from '../utils/constants';

function wordInText(words: string[], text: string): boolean {
  return words.some(word => new RegExp(`\\b${word}\\b`, 'i').test(text));
}

export function checkGenderMismatch(item: FeedItem): ErrorResult | null {
  if (item.title && item.gender) {
    const titleLower = item.title.toLowerCase();
    const genderLower = item.gender.toLowerCase();

    if ((wordInText(GENDER_WORDS.female, titleLower) && genderLower === 'male') ||
        (wordInText(GENDER_WORDS.male, titleLower) && genderLower === 'female')) {
      return {
        id: item.id || 'UNKNOWN',
        errorType: 'Gender Mismatch',
        details: 'Mismatch between title gender reference and gender attribute',
        affectedField: 'gender',
        value: `Title: "${item.title}", Gender: "${item.gender}"`
      };
    }
  }
  return null;
}



export function checkAgeGroupMismatch(item: FeedItem): ErrorResult | null {

  if (item.title && item.age_group) {
    const titleLower = item.title.toLowerCase();
    const ageGroupLower = item.age_group.toLowerCase();

    const hasKidsWords = wordInText(AGE_WORDS.kids, titleLower);
    const hasAdultWords = wordInText(AGE_WORDS.adult, titleLower);

    if ((hasKidsWords && ageGroupLower === 'adult') ||
        (hasAdultWords && ['newborn', 'infant', 'toddler', 'kids'].includes(ageGroupLower))) {
    
      return {
        id: item.id || 'UNKNOWN',
        errorType: 'Age Group Mismatch',
        details: 'Mismatch between title age reference and age_group attribute',
        affectedField: 'age_group',
        value: `Title: "${item.title}", Age Group: "${item.age_group}"`
      };
    }
  }
  return null;
}
export const AttributeMismatchChecker = [
  checkGenderMismatch,
  checkAgeGroupMismatch
];