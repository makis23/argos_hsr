// packages/types/src/third-party/nspell.d.ts
declare module 'nspell' {
  interface Spellchecker {
      correct: (word: string) => boolean;
      suggest: (word: string) => string[];
  }

  function nspell(aff: Buffer | string, dic: Buffer | string): Spellchecker;
  export = nspell;
}