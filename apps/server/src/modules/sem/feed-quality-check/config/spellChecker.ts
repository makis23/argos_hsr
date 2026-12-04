// apps/server/src/modules/sem/feed-quality-check/config/spellChecker.ts

import path from 'path';


export const spellCheckerConfig = {
  dictPath: process.env.DICT_PATH || './src/modules/sem/feed-quality-check/dictionaries'
};