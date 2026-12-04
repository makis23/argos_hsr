// apps/server/src/modules/sem/feed-quality-check/services/SpellCheckerService.ts

import { 
  SpellCheckContext,
  FieldSpellData, 
  SpellCheckerOptions,
  SpellCheckResult 
} from '@argos/types';
import nspell from 'nspell';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import path from 'path';
import env from '@/config/env';
import NodeCache from 'node-cache';
import { spellCheckerConfig } from '../config/spellChecker';
import { log } from '../../../../utils/log';

export class SpellCheckerService {
  private static instance: SpellCheckerService;
  private spell?: ReturnType<typeof nspell>;
  private cache: NodeCache;
  private ready: boolean = false;
  private contextRadius: number;
  private maxSuggestions: number;

  // These patterns are maintained from the old system
  private static readonly NUMBER_PATTERN = /^(\d+\.?\d*|\d{4}|\d+["']?[DWHLdwhl]?)(%)?$/;
  private static readonly PROPER_NOUN_PATTERN = /^[A-Z][a-z]+$/;
  private static readonly SPECIAL_CHAR_PATTERN = /[''\-™®©]/;
  private static readonly FRACTION_PATTERN = /^\d+\/\d+$/;
  private static readonly MEASUREMENT_PATTERN = /^\d+([\/\-]?\d*)?(cm|mm|m|in|ft|oz|lb|kg|g|ml|l)$/i;

  // Maintained from old system
  private static readonly IGNORE_WORDS = new Set([
    'no', 'no.', 'vs', 'vs.', 'etc', 'etc.',
    'qty', 'ref', 'upc', 'sku', 'isbn', 'eol', 'msrp',
    'usb', 'hdmi', 'lcd', 'led', 'ac', 'dc', '3d', '4k',
    'uk', 'us', 'eu', 'ce', 'ul', 'iso', 'din', 'en',
    'PC'
  ]);

  private constructor(options?: SpellCheckerOptions) {
    const {
      cacheSize = 100000,
      cleanupThreshold = 0.8,
      contextRadius = 15,
      maxSuggestions = 3
    } = options || {};

    this.contextRadius = contextRadius;
    this.maxSuggestions = maxSuggestions;

    this.cache = new NodeCache({
      stdTTL: 86400,
      checkperiod: 3600,
      maxKeys: cacheSize
    });

    try {
      const dictPath = path.resolve(process.cwd(), spellCheckerConfig.dictPath);
      
      if (!existsSync(dictPath)) {
        mkdirSync(dictPath, { recursive: true });
        log.warn('feed-quality-check', `Dictionary directory created at ${dictPath}`);
        this.ready = false;
        return;
      }

      const affPath = path.join(dictPath, 'en_US.aff');
      const dicPath = path.join(dictPath, 'en_US.dic');

      if (!existsSync(affPath) || !existsSync(dicPath)) {
        log.warn('feed-quality-check', 'Dictionary files not found. Spell checker will be disabled.');
        this.ready = false;
        return;
      }

      const affBuffer = readFileSync(affPath);
      const dicBuffer = readFileSync(dicPath);
      this.spell = nspell(affBuffer, dicBuffer);
      this.ready = true;
      this.preloadCommonWords();
    } catch (error) {
      log.error('feed-quality-check', 'Failed to initialize spell checker:', error);
      this.ready = false;
    }
  }



  public static getInstance(options?: SpellCheckerOptions): SpellCheckerService {
    if (!SpellCheckerService.instance) {
      SpellCheckerService.instance = new SpellCheckerService(options);
    }
    return SpellCheckerService.instance;
  }

  private preloadCommonWords(): void {
    const commonWords = [
      'product', 'quality', 'premium', 'warranty', 'shipping',
      'available', 'includes', 'features', 'material', 'color',
      'size', 'weight', 'height', 'width', 'length',
      'package', 'content', 'delivery', 'brand', 'model',
      'series', 'version', 'type', 'style', 'design'
    ];

    commonWords.forEach(word => {
      this.checkWord(word);
    });
  }


  private checkWord(word: string): boolean {
    if (!this.spell || !this.ready) return true; 
    const cacheKey = `spell:${word}`;
    const isValid = this.cache.get<boolean>(cacheKey);

    if (isValid === undefined) {
      const newIsValid = this.spell.correct(word);
      this.cache.set(cacheKey, newIsValid);
      return newIsValid;
    }

    return isValid;
  }







  private getSuggestions(word: string): string[] {
    if (!this.spell || !this.ready) return [];
    
    const cacheKey = `sugg:${word}`;
    const suggestions = this.cache.get<string[]>(cacheKey);

    if (!suggestions) {
      const newSuggestions = this.spell.suggest(word).slice(0, this.maxSuggestions);
      this.cache.set(cacheKey, newSuggestions);
      return newSuggestions;
    }

    return suggestions;
  }


  private shouldCheckWord(word: string, brand?: string): boolean {
    const cleanWord = word.trim();
    
    if (!cleanWord || cleanWord.length <= 2) return false;
    if (SpellCheckerService.IGNORE_WORDS.has(cleanWord)) return false;
    if (SpellCheckerService.FRACTION_PATTERN.test(cleanWord)) return false;
    if (SpellCheckerService.MEASUREMENT_PATTERN.test(cleanWord)) return false;
    if (SpellCheckerService.NUMBER_PATTERN.test(cleanWord)) return false;
    if (SpellCheckerService.SPECIAL_CHAR_PATTERN.test(cleanWord)) return false;
    if (brand && this.isBrandWord(cleanWord, brand)) return false;

    return true;
  }

  private isBrandWord(word: string, brand: string): boolean {
    if (!brand) return false;
    const wordLower = word.toLowerCase();
    const brandLower = brand.toLowerCase();
    return brandLower.includes(wordLower) || brandLower.split(/\s+/).includes(wordLower);
  }

  private isProperNoun(word: string): boolean {
    return SpellCheckerService.PROPER_NOUN_PATTERN.test(word) || 
           word.split(/[\s-]/).every(part => 
             SpellCheckerService.PROPER_NOUN_PATTERN.test(part) || 
             part.toUpperCase() === part
           );
  }




  public checkField(content: string, fieldName: string, brand?: string): FieldSpellData {
    const fieldData: FieldSpellData = {
      field: fieldName,
      words: new Set(),
      contexts: []
    };
  
    if (!content || !this.ready) return fieldData;
  
    const words = content.split(/\s+/);
    let position = 0;
  
    for (const word of words) {
      const cleanWord = word.replace(/^[^\w]+|[^\w]+$/g, '');
      
      if (!this.shouldCheckWord(cleanWord, brand)) {
        position = content.indexOf(word, position) + word.length;
        continue;
      }
  
      if (!this.checkWord(cleanWord) && !this.isProperNoun(cleanWord)) {
        const suggestions = this.getSuggestions(cleanWord);
        
        // Add null check and ensure suggestions exist and have items
        if (suggestions && suggestions.length > 0 && 
            suggestions[0] && suggestions[0].toLowerCase() !== cleanWord.toLowerCase()) {
          const wordIndex = content.indexOf(word, position);
          fieldData.words.add(cleanWord);
          fieldData.contexts.push({
            word: cleanWord,
            context: this.getContext(content, wordIndex, word.length),
            suggestions,
            position: wordIndex
          });
        }
      }
      
      position = content.indexOf(word, position) + word.length;
    }
  
    fieldData.contexts.sort((a, b) => a.position - b.position);
    return fieldData;
  }



  private getContext(text: string, index: number, length: number): string {
    const start = Math.max(0, index - this.contextRadius);
    const end = Math.min(text.length, index + length + this.contextRadius);
    return text.substring(start, end);
  }

  public isReady(): boolean {
    return this.ready;
  }
}

export const spellChecker = SpellCheckerService.getInstance();