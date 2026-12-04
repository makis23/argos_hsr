// apps/server/src/modules/sem/feed-quality-check/utils/constants.ts


// Size-related constants
export const sizeWords = new Set(['xs', 's', 'm', 'l', 'xl', 'small', 'medium', 'large']);
export const sizeSynonyms: Record<string, string[]> = {
    'xs': ['xs', 'extra small'],
    's': ['s', 'small'],
    'm': ['m', 'medium'],
    'l': ['l', 'large'],
    'xl': ['xl', 'extra large'],
  } as const;


  
// Common words to ignore in checks
export const ignoreWords = new Set([
  'x', 'by', 'in', 'inch', 'inches', 'ft', 'feet', 'cm', 'm', 'mm',
  'no', 'no.', 'vs', 'vs.', 'etc', 'etc.',
  'qty', 'ref', 'upc', 'sku', 'isbn', 'eol', 'msrp',
  'usb', 'hdmi', 'lcd', 'led', 'ac', 'dc', '3d', '4k',
  'uk', 'us', 'eu', 'ce', 'ul', 'iso', 'din', 'en'
]);

// Text length limits
export const MAX_DESCRIPTION_LENGTH = 5000;
export const MAX_ID_LENGTH = 50;

// Promotional words to check

export const promotionalWords = [
 
  'save', 
  'free shipping', 
  'best seller', 
  '% off', 
  'buy', 
  'open box', 
  'clearance',


  // Sales & Discounts
  'sale',
  'on sale',
  'discount',
  'discounted',
  'reduced',
  'price drop',
  'markdown',
  'final sale',
  'blowout',
  'deal',
  'special offer',
  'offer',
  'coupon',
  'voucher',
  
  // Urgency & Scarcity
  'limited time',
  'limited offer',
  'last chance',
  'ending soon',
  'today only',
  'flash sale',
  'while supplies last',
  'only left',

  // Freebies & Bundles
  
  'free gift',
  'bogo',
  'buy one get one',
  'bundle',
  'bundle and save',

  // Quality Claims & Puffery

  'top rated',

  'new arrival',

  'trending',

  // Calls to Action (CTA)
  'buy now',
  'shop now',
  'get it now'
];

// Valid units for measurements
export const validWeightUnits = new Set([
  'oz', 'oz.', 'lb', 'lb.', 'lbs', 'lbs.',
  'g', 'g.', 'kg', 'kg.', 'gram', 'grams',
  'kilogram', 'kilograms', 'ounce', 'ounces',
  'pound', 'pounds'
]);



export const WEIGHT_PATTERN = /^(\d+\.?\d*)\s*([a-zA-Z.]+)$/;


export const GENDER_WORDS = {
  female: ['female', 'women', 'woman', 'girl', 'females', 'girls'] as string[],
  male: ['male', 'men', 'man', 'boy', 'boys'] as string[]
};

export const AGE_WORDS = {
  kids: ['kid', 'toddler', 'infant', 'baby', 'newborn', 'kids', 'babies'] as string[],
  adult: ['adult', 'men', 'women', 'man', 'woman'] as string[]
};



export const htmlEntityNames = new Set([
  // Core (as you had)
  'amp',    // & (ampersand)
  'lt',     // < (less than)
  'gt',     // > (greater than)
  'quot',   // " (double quote)
  'nbsp',   // (non-breaking space)

  // Punctuation & Quotes (expanded)
  'ndash',  // – (en dash)
  'mdash',  // — (em dash)
  'ldquo',  // “ (left double quote)
  'rdquo',  // ” (right double quote)
  'lsquo',  // ‘ (left single quote)
  'rsquo',  // ’ (right single quote)
  'sbquo',  // ‚ (single low-9 quote)
  'bdquo',  // „ (double low-9 quote)
  'laquo',  // « (left-pointing double angle quote)
  'raquo',  // » (right-pointing double angle quote)
  'bull',   // • (bullet)
  'hellip', // … (horizontal ellipsis)
  'prime',  // ′ (prime / minutes)
  'Prime',  // ″ (double prime / seconds)
  'lsaquo', // ‹ (single left-pointing angle quote)
  'rsaquo', // › (single right-pointing angle quote)
  'oline',  // ‾ (overline)

  // Common Symbols (expanded)
  'copy',   // © (copyright)
  'reg',    // ® (registered trademark)
  'trade',  // ™ (trademark)
  'para',   // ¶ (paragraph sign)
  'sect',   // § (section sign)
  'dagger', // † (dagger)
  'Dagger', // ‡ (double dagger)
  'spades', // ♠
  'clubs',  // ♣
  'hearts', // ♥
  'diams',  // ♦

  // Currency
  'cent',   // ¢
  'pound',  // £
  'yen',    // ¥
  'euro',   // €
  'curren', // ¤ (generic currency sign)

  // Common Mathematical & Technical
  'deg',    // ° (degree)
  'plusmn', // ± (plus-minus)
  'micro',  // µ (micro sign)
  'times',  // × (multiplication)
  'divide', // ÷ (division)
  'le',     // ≤ (less than or equal to)
  'ge',     // ≥ (greater than or equal to)
  'ne',     // ≠ (not equal to)
  'equiv',  // ≡ (identical to)
  'approx', // ≈ (approximately equal to)
  'radic',  // √ (square root)
  'infin',  // ∞ (infinity)
  'sum',    // ∑ (N-ary summation)
  'permil', // ‰ (per mille sign)

  // Common Arrows
  'larr',   // ← (left arrow)
  'uarr',   // ↑ (up arrow)
  'rarr',   // → (right arrow)
  'darr',   // ↓ (down arrow)
  'harr',   // ↔ (left-right arrow)
  'crarr',  // ↵ (carriage return / down-left arrow)
  'lArr',   // ⇐ (left double arrow)
  'uArr',   // ⇑ (up double arrow)
  'rArr',   // ⇒ (right double arrow)
  'dArr',   // ⇓ (down double arrow)
  'hArr',   // ⇔ (left-right double arrow)

  // Fractions
  'frac14', // ¼
  'frac12', // ½
  'frac34', // ¾
]);




export const htmlTagNames = new Set([
  // Main root
  'html',
  
  // Document metadata
  'head', 'title', 'base', 'link', 'meta', 'style',
  
  // Sectioning root
  'body',
  
  // Content sectioning
  'address', 'article', 'aside', 'footer', 'header', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'main', 'nav', 'section',
  
  // Text content
  'blockquote', 'dd', 'div', 'dl', 'dt', 'figcaption', 'figure', 'hr', 'li', 'ol', 'p', 'pre', 'ul',
  
  // Inline text semantics
  'a', 'abbr', 'b', 'bdi', 'bdo', 'br', 'cite', 'code', 'data', 'dfn', 'em', 'i', 'kbd',
  'mark', 'q', 'rp', 'rt', 'ruby', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup',
  'time', 'u', 'var', 'wbr',
  
  // Image and multimedia
  'img', 'audio', 'video', 'map', 'area',
  
  // Table content
  'table', 'caption', 'colgroup', 'col', 'tbody', 'thead', 'tfoot', 'tr', 'td', 'th',
  
  // Forms
  'form', 'fieldset', 'legend', 'label', 'input', 'button', 'select', 'datalist',
  'optgroup', 'option', 'textarea', 'output', 'progress', 'meter',
  
  // Interactive elements
  'details', 'summary', 'dialog',
  
  // Scripting
  'script', 'noscript', 'template', 'canvas',
  
  // Deprecated (but still possible in copy-paste)
  'font', 'center', 'strike', 'big', 'tt'
]);