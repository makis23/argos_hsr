// apps/client/src/modules/sem/feed-quality-check/components/ErrorFixSuggestions.tsx
import React from 'react';

interface ErrorFixSuggestionsProps {
  errorType: string;
}

const ErrorFixSuggestions: React.FC<ErrorFixSuggestionsProps> = ({ errorType }) => {
  const suggestions: { [key: string]: string } = {
    'Title Doesn\'t Contain Brand': 'Include the brand name from your brand attribute in the product title.',
    
    'Title Doesn\'t Contain Size When Size is Set': 'Include the product size in the title when the size attribute is set. Use the exact size value or standard size abbreviations (XS, S, M, L, XL) that match your size attribute.',
    
    'Title Doesn\'t Contain Color When Color Is Set': 'Ensure the color mentioned in the color attribute appears in the product title. Use the exact same color term from your attribute.',
    
    'Title Contains Duplicate Words': 'Remove redundant words from your title. Example: Change "Nike Air Jordan Jordan Shoes" to "Nike Air Jordan Shoes".',
    
    'Title Contains Special Characters': 'Remove special characters (^, $, @, !, "", \'\') from the title. Use only alphanumeric characters and basic punctuation.',
    
    'Title Contains Bad Abbreviations': 'Replace abbreviated terms with their full words: "pck" → "pack", "qty" → "quantity", "pc" → "piece", etc.',
    
    'Google Product Category is not set': 'Add a valid Google Product Category from the official Google Product Taxonomy.',
    
    'Product Type is not set': 'Add a product type that describes your item\'s category hierarchy. Use the format "Main Category > Subcategory > Product Type".',
    
    'Missing Apparel Attributes': 'For apparel items, always include color, size, gender, and age_group attributes. These are required for proper product categorization.',
    
    'Description Contains HTML': 'Remove any HTML tags from your description. Use plain text only.',
    
    'Description Contains Repeated Whitespace': 'Replace multiple spaces with a single space throughout your description.',
    
    'Description Contains HTML Entities': 'Replace HTML entities with their plain text equivalents or remove them.',
    
    'Description Too Long': 'Shorten your description to under 5000 characters while maintaining essential product information.',
    
    'Missing Image Link': 'Add a valid image URL for each product.',
    
    'Missing Price': 'Add a valid price for each product.',
    
    'Missing Brand': 'Add the manufacturer or brand name for each product.',
    
    'Missing Condition': 'Specify the product condition (new, refurbished, used).',
    
    'Incorrect GTIN Length': 'Ensure GTIN is 8, 12, 13, or 14 digits long and follows the correct format.',
    
    'Gender Mismatch': 'Ensure the gender attribute matches any gender terms used in the title.',
    
    'Age Group Mismatch': 'Ensure the age_group attribute matches any age-related terms in the title.',
    
    'Monitored Pharmacy Words': 'Remove any terms that may violate Google\'s pharmacy policy.',
  };

  const getSuggestion = (type: string): string => {
    return suggestions[type] || 'Review the item and ensure it follows Google Shopping feed requirements.';
  };

  return (
    <div className="bg-container-info-muted dark:bg-container-info-muted-dark p-md rounded-lg border border-border dark:border-border-dark">
      <p className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter leading-relaxed">
        {getSuggestion(errorType)}
      </p>
    </div>
  );
};

export default ErrorFixSuggestions;