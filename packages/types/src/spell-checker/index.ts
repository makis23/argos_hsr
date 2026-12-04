// packages/types/src/spell-checker/index.ts
export interface SpellCheckContext {
  word: string;
  context: string;
  suggestions: string[];
  position: number;
}

export interface FieldSpellData {
  field: string;
  words: Set<string>;
  contexts: SpellCheckContext[];
}

export interface SpellCheckerOptions {
  cacheSize?: number;
  cleanupThreshold?: number;
  contextRadius?: number;
  maxSuggestions?: number;
}

// We can also add a type for the results of a complete spell check
export interface SpellCheckResult {
  [field: string]: FieldSpellData;
}