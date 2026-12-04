// apps/server/src/modules/sem/weekly-recap/services/productBreakdowns.ts
import { ProductBreakdown, SecondaryProductBreakdown, BreakdownMapping } from '@argos/types';


export const BREAKDOWN_MAP: Record<ProductBreakdown, BreakdownMapping> = {
  Brand: {
    googleCategory: 'Brand',
    googleSegments: ['product_brand'],
    bingColumns: ['Brand'],
  },

  'Product Type L1': {
    googleCategory: 'Product Type L1',
    googleSegments: ['product_type_l1'],
    bingColumns: ['ProductType1'],
  },
  'Product Type L2': {
    googleCategory: 'Product Type L1 > L2',
    googleSegments: ['product_type_l2'],
    bingColumns: ['ProductType2'],
  },
  'Product Type L3': {
    googleCategory: 'Product Type L1 > L2 > L3',
    googleSegments: ['product_type_l3'],
    bingColumns: ['ProductType3'],
  },
  'Product Type L1 > L2': {
    googleCategory: 'Product Type L1 > L2',
    googleSegments: ['product_type_l1', 'product_type_l2'],
    bingColumns: ['ProductType1', 'ProductType2'],
  },
  'Product Type L1 > L2 > L3': {
    googleCategory: 'Product Type L1 > L2 > L3',
    googleSegments: ['product_type_l1', 'product_type_l2', 'product_type_l3'],
    bingColumns: ['ProductType1', 'ProductType2', 'ProductType3'],
  },

  'Custom Label 0': {
    googleCategory: 'Custom Label 0',
    googleSegments: ['product_custom_attribute0'],
    bingColumns: ['CustomLabel0'],
  },
  'Custom Label 1': {
    googleCategory: 'Custom Label 1',
    googleSegments: ['product_custom_attribute1'],
    bingColumns: ['CustomLabel1'],
  },
  'Custom Label 2': {
    googleCategory: 'Custom Label 2',
    googleSegments: ['product_custom_attribute2'],
    bingColumns: ['CustomLabel2'],
  },
  'Custom Label 3': {
    googleCategory: 'Custom Label 3',
    googleSegments: ['product_custom_attribute3'],
    bingColumns: ['CustomLabel3'],
  },
  'Custom Label 4': {
    googleCategory: 'Custom Label 4',
    googleSegments: ['product_custom_attribute4'],
    bingColumns: ['CustomLabel4'],
  },
};

/** How a path breakdown's levels are joined into one row label. */
export const PATH_SEPARATOR = ' > ';

/**
 * Narrow an untrusted value to a breakdown.
 *
 * The route validates through this rather than trusting the request: the mapped values
 * reach a GAQL SELECT list and a Bing report request, so only keys present in the map
 * above may ever be used. An unrecognised value is rejected, never defaulted, so a typo
 * cannot silently produce a different report than the caller asked for.
 */
export function isProductBreakdown(value: unknown): value is ProductBreakdown {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(BREAKDOWN_MAP, value);
}

export function isSecondaryProductBreakdown(value: unknown): value is SecondaryProductBreakdown {
  return value === 'none' || isProductBreakdown(value);
}

/**
 * Minimum share of Microsoft product spend that must carry a value for the chosen
 * dimension before Microsoft is merged into that table.
 *
 * This is about a field the feed leaves *empty* — below the floor, every Microsoft row
 * falls into the '--' bucket and that bucket is usually the largest row in the table, an
 * artefact that reads as a real category. It is NOT about the two feeds disagreeing on
 * values: where both populate a field with different taxonomies, every value is shown
 * as its own row by design.
 */
export const MICROSOFT_COVERAGE_FLOOR = 0.05;
