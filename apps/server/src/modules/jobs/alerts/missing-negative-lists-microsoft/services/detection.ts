// apps/server/src/modules/jobs/alerts/missing-negative-lists-microsoft/services/detection.ts

export interface RequiredListGroup {
  phrases: string[];
  label: string;
}

export const REQUIRED_LIST_PHRASES: RequiredListGroup[] = [
  {
    phrases: ['standard branded negation list', 'standard branded negative list'],
    label: '[SB] Standard Branded Negation List',
  },
  {
    phrases: ['account wide negatives'],
    label: '[SB] Account Wide Negatives',
  },
];

const DIMINISHING_QUALIFIERS = [
  'minor',
  'temporary',
  'presumed temporary',
  'archived',
  'legacy',
  'phrase match',
  'exact match',
  'broad match',
];

function normalizeListName(name: string): string {
  return name
    .toLowerCase()
    .replace(/-/g, ' ')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isValidMatch(listName: string, requiredPhrase: string): boolean {
  const normalized = normalizeListName(listName);
  if (!normalized.includes(requiredPhrase)) return false;
  return !DIMINISHING_QUALIFIERS.some(q => normalized.includes(q));
}

function accountHasRequiredList(listNames: string[], requiredPhrases: string[]): boolean {
  return requiredPhrases.some(phrase =>
    listNames.some(name => isValidMatch(name, phrase)),
  );
}

/**
 * Given the list of negative keyword list names returned by the API,
 * returns the labels of any required lists that are missing.
 */
export function detectMissingLists(listNames: string[]): string[] {
  const missing: string[] = [];

  for (const { phrases, label } of REQUIRED_LIST_PHRASES) {
    if (!accountHasRequiredList(listNames, phrases)) {
      missing.push(label);
    }
  }

  return missing;
}