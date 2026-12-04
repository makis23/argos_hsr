// apps/server/src/modules/sem/feed-quality-check/checkers/index.ts
import { checkGenderMismatch, checkAgeGroupMismatch } from './AttributeMismatchChecker';
import { checkApparelAttributes, checkGoogleProductCategoryIncomplete, checkGoogleProductCategoryInvalid, checkGoogleProductCategoryNotSet } from './CategoryChecker';
import { checkDescriptionMissingSpaces, checkDescriptionRepeatedDashes,
     checkDescriptionWhitespace, checkDescriptionRepeatedWhitespace, 
     checkDescriptionRepeatedCommas, checkDescriptionHtml, checkDescriptionHtmlEntities,
      checkDescriptionLength, checkDescriptionNonBreakingSpaces, 
      checkDescriptionPromotionalWords } from './DescriptionChecker';
import { checkGTINLength } from './GTINChecker';
import { checkDuplicateIds, checkIdIsSet, checkIdLength } from './IdChecker';
import { checkMonitoredPharmacyWords } from './MonitoredPharmacyChecker';
import { checkProductType, checkProductTypePromotionalWords, checkProductTypeCommas, checkProductTypeRepeatedTiers, checkProductTypeWhitespace, checkProductTypeRepeatedWhitespace, checkImageLinkCommas, checkProductTypeStrayDelimiters } from './ProductTypeChecker';
import { checkLinkIsSet, checkImageLink, checkAvailability, checkPrice, checkBrand, checkCondition, checkMPN, checkShippingWeight } from './RequiredFieldsChecker';
import { checkTitleSize, checkTitleColor, checkTitleDuplicateWords,
     checkTitleBadAbbreviations, checkTitleBrand, checkTitleHtml,
      checkTitleHtmlEntities, checkTitleMaterial, checkTitlePromotionalWords,
       checkTitlePunctuation, checkTitleRepeatedCommas, checkTitleRepeatedDashes,
        checkTitleRepeatedWhitespace, checkTitleSpecialCharacters,
         checkTitleWhitespace, 
         checkTitleMissingSpaces,
         checkTitleNonBreakingSpaces} from './TitleChecker';

import { FeedItem, ErrorResult } from '@argos/types';
import { checkSpelling } from './SpellChecker';


// Type for checker functions - updated to include optional idCounts parameter
type CheckerFunction = (item: FeedItem, idCounts?: Map<string, number>) => ErrorResult | ErrorResult[] | null;
export type CheckerId = keyof typeof checkerMap;



// Map check IDs to their functions
export const checkerMap = {
  'title-size': (item: FeedItem, _?: Map<string, number>) => checkTitleSize(item),
  'title-color': (item: FeedItem, _?: Map<string, number>) => checkTitleColor(item),
  'title-duplicates': (item: FeedItem, _?: Map<string, number>) => checkTitleDuplicateWords(item),
    'title-special-chars': checkTitleSpecialCharacters,
    'title-abbreviations': checkTitleBadAbbreviations,
    'title-brand': checkTitleBrand,
    'title-material': checkTitleMaterial,
    'title-whitespace-edges': checkTitleWhitespace,
    'title-repeated-whitespace': checkTitleRepeatedWhitespace,
    'title-repeated-dashes': checkTitleRepeatedDashes,
    'title-repeated-commas': checkTitleRepeatedCommas,
    'title-spaces': checkTitleMissingSpaces,
    'title-punctuation': checkTitlePunctuation,
    'title-html': checkTitleHtml,
    'title-html-entities': checkTitleHtmlEntities,
    'title-promotional': checkTitlePromotionalWords,
    'title-nonbreaking-spaces': checkTitleNonBreakingSpaces,
    'description-spaces': checkDescriptionMissingSpaces,
    'description-dashes': checkDescriptionRepeatedDashes,
    'description-whitespace': checkDescriptionWhitespace,
    'description-repeated-whitespace': checkDescriptionRepeatedWhitespace,
    'description-repeated-commas': checkDescriptionRepeatedCommas,
    'description-html': checkDescriptionHtml,
    'description-html-entities': checkDescriptionHtmlEntities,
    'description-length': checkDescriptionLength,
    'description-nonbreaking-spaces': checkDescriptionNonBreakingSpaces,
    'description-promotional': checkDescriptionPromotionalWords,

   
    'apparel-attributes': checkApparelAttributes,
    'product-type': checkProductType,
    'product-type-promotional': checkProductTypePromotionalWords,
    'product-type-commas': checkProductTypeCommas,
    'product-type-repeated-tiers': checkProductTypeRepeatedTiers,
    'product-type-whitespace': checkProductTypeWhitespace,
    'product-type-delimiters': checkProductTypeStrayDelimiters,
    'product-type-repeated-whitespace': checkProductTypeRepeatedWhitespace,

    // Required Fields
    'check-duplicate-ids': checkDuplicateIds,
    'check-id': checkIdIsSet,
    'check-id-length': checkIdLength,
    'check-link': checkLinkIsSet,
    'check-image-link': checkImageLink,
    'check-image-link-commas': checkImageLinkCommas,
    'check-availability': checkAvailability,
    'check-price': checkPrice,
    'check-brand': checkBrand,
    'check-condition': checkCondition,
    'check-mpn': checkMPN,

    // Attribute Validation
    'check-gender-mismatch': checkGenderMismatch,
    'check-age-group-mismatch': checkAgeGroupMismatch,
    'check-gtin': checkGTINLength,
    'check-shipping-weight': checkShippingWeight,
    'google-category': checkGoogleProductCategoryNotSet,
'google-category-invalid': checkGoogleProductCategoryInvalid,
'google-category-incomplete': checkGoogleProductCategoryIncomplete,

    // Content Compliance
    'pharmacy-words': checkMonitoredPharmacyWords,
    'check-title-spelling': (item: FeedItem) => 
    checkSpelling(item).filter(error => 
      error.errorType === 'Spelling Mistake in Title'
    ),
  
  'check-description-spelling': (item: FeedItem) => 
    checkSpelling(item).filter(error => 
      error.errorType === 'Spelling Mistake in Description'
    ),
} as const;

// Type for checker names
export type CheckerName = keyof typeof checkerMap;