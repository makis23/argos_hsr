// apps/server/src/modules/sem/feed-quality-check/utils/regex.ts
import { htmlEntityNames, htmlTagNames } from './constants';

// Text formatting patterns
export const missingSpaceRegex = /\b\w+,(?=[a-zA-Z])/g;
export const repeatedWhitespaceRegex = /\s{2,}/g;
export const leadingTrailingWhitespaceRegex = /^\s|\s$/g;
export const repeatedCommaRegex = /,{2,}/g;
export const repeatedDashRegex = /-{2,}/g;
export const nonBreakingSpaceRegex = /\xA0/g;
export const punctuationStartEndRegex = /^[\p{P}]|[\p{P}]$/u;



// Special character patterns
export const specialCharsRegex = /[^a-zA-Z0-9\s.,;:()\-]/g;
export const badAbbreviationsRegex = /\b(pck|pkg|qty|qt|(?<!P)pc|pcs|ea|(?<=\s|^)in\.(?=\s|$)|ft)\b/gi;

// Size and measurement patterns
export const numberOnlyRegex = /^\d+(\.\d+)?$/;
export const unitMatchRegex = /^([\d\.]+(\+\d+(\.\d+)?)?)([a-z"'.\/]+)$/i;
export const validFractionRegex = /^\d+\/\d+$/;
export const sizeTokenSplitRegex = /[\s()]+/;
export const trailingPeriodRegex = /\.$/;


export const punctuationRegex = /^[.,!?;:"'`]+|[.,!?;:"'`]+$/u;
export const punctuationEndRegex = /[.,!?;:"'`]+$/u;
export const brandTokenRegex = /[\s\-]+/;


export const punctuationAtEdgesRegex = /^[.,!?;:"'`]|[.,!?;:"'`]$/u;

const entityNamesPattern = Array.from(htmlEntityNames).join('|');

export const htmlEntityRegex = new RegExp(`&(${entityNamesPattern});?`, 'gi');


const tagNamesPattern = Array.from(htmlTagNames).join('|');

// This regex now *only* matches the tags in your Set.
// It matches opening tags (e.g., <p>), closing tags (e.g., </p>),
// and opening tags with attributes (e.g., <span style="...">).
// It will correctly IGNORE things like "<one>".
export const htmlTagRegex = new RegExp(`</?(${tagNamesPattern})(\\s[^>]*)?>`, 'gi');