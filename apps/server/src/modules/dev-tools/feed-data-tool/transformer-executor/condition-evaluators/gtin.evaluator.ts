// apps/server/src/modules/dev-tools/feed-data-tool/transformer-executor/condition-evaluators/gtin.evaluator.ts

import { conditionEvaluators } from './index';
import { registerEvaluator } from './index';
/**
 * Validates a GTIN (Global Trade Item Number) using the standard check digit algorithm.
 * Supports GTIN-8, GTIN-12 (UPC), GTIN-13 (EAN), and GTIN-14.
 * 
 * The algorithm:
 * 1. Strip all non-digit characters
 * 2. Check length is valid (8, 12, 13, or 14)
 * 3. Calculate check digit using modulo 10 with alternating weights (3 and 1)
 * 4. Compare calculated check digit with the last digit
 */
function isValidGtin(value: string): boolean {
  if (!value || typeof value !== 'string') {
    return false;
  }

  // Strip non-digit characters
  const digits = value.replace(/\D/g, '');

  // Valid GTIN lengths: 8 (GTIN-8), 12 (UPC-A), 13 (EAN-13), 14 (GTIN-14)
  const validLengths = [8, 12, 13, 14];
  if (!validLengths.includes(digits.length)) {
    return false;
  }

  // If empty after stripping, invalid
  if (digits.length === 0) {
    return false;
  }

  // Calculate check digit
  // Working from right to left (excluding the check digit itself)
  // Multiply alternating digits by 3 and 1, sum them up
  const checkDigit = parseInt(digits[digits.length - 1]!, 10);
  let sum = 0;

  for (let i = digits.length - 2; i >= 0; i--) {
    const digit = parseInt(digits[i]!, 10);
    // Position from right (0-indexed from the check digit position)
    // Odd positions (1, 3, 5...) get multiplied by 3
    // Even positions (0, 2, 4...) get multiplied by 1
    const positionFromRight = digits.length - 1 - i;
    const multiplier = positionFromRight % 2 === 1 ? 3 : 1;
    sum += digit * multiplier;
  }

  // Check digit should make the total sum a multiple of 10
  const calculatedCheckDigit = (10 - (sum % 10)) % 10;

  return checkDigit === calculatedCheckDigit;
}

// is_valid_gtin - checks if the field contains a valid GTIN
registerEvaluator('is_valid_gtin', (fieldValue) => {
  return isValidGtin(String(fieldValue || ''));
});

// is_invalid_gtin - checks if the field contains an invalid GTIN
registerEvaluator('is_invalid_gtin', (fieldValue) => {
  const strValue = String(fieldValue || '');
  // Empty values are considered invalid GTINs
  if (!strValue.trim()) {
    return true;
  }
  return !isValidGtin(strValue);
});