// apps/server/src/modules/dev-tools/feed-data-tool/attribute-mapping-suggest.ts

import { GMC_PRODUCT_FIELDS } from './exports.service';
import type { AttributeMappingEntry } from '@argos/types';

/**
 * The GMC attributes a product feed cannot omit. An export that leaves any of
 * these unmapped is rejected row-by-row at push time, so the suggested mapping
 * always surfaces them — as an empty row when nothing matched — rather than
 * letting the user save a mapping that is silently incomplete.
 */
export const REQUIRED_GMC_FIELDS: string[] = GMC_PRODUCT_FIELDS
  .filter(f => f.required)
  .map(f => f.field);

/**
 * Internal field names that carry a GMC attribute under a different word.
 * Keys are normalized (see `normalize`), so `image_url`, `Image URL` and
 * `imageurl` all resolve through the same entry. Deliberately conservative:
 * only names whose meaning is unambiguous across the feeds we import
 * (Shopify, GMC CSV exports, typical supplier sheets). Anything not listed
 * here is still mappable by hand in the modal.
 */
const FIELD_ALIASES: Record<string, string> = {
  // Identity
  id: 'offerId',
  sku: 'offerId',
  productid: 'offerId',
  variantid: 'offerId',
  variantsku: 'offerId',
  itemid: 'offerId',

  // Copy
  name: 'title',
  productname: 'title',
  producttitle: 'title',
  bodyhtml: 'description',
  productdescription: 'description',

  // Links
  url: 'link',
  producturl: 'link',
  productlink: 'link',
  landingpage: 'link',
  imageurl: 'imageLink',
  mainimage: 'imageLink',
  featuredimage: 'imageLink',
  primaryimage: 'imageLink',
  additionalimageurl: 'additionalImageLinks',
  additionalimages: 'additionalImageLinks',
  mobileurl: 'mobileLink',

  // Classification
  vendor: 'brand',
  manufacturer: 'brand',
  brandname: 'brand',
  gtin: 'gtins',
  upc: 'gtins',
  ean: 'gtins',
  barcode: 'gtins',
  manufacturerpartnumber: 'mpn',
  partnumber: 'mpn',
  producttype: 'productTypes',
  productcategory: 'productTypes',
  category: 'productTypes',

  // Grouping
  parentid: 'itemGroupId',
  groupid: 'itemGroupId',

  // Price & stock
  regularprice: 'price',
  listprice: 'price',
  compareatprice: 'price',
  discountprice: 'salePrice',
  stock: 'availability',
  stockstatus: 'availability',
  inventoryquantity: 'sellOnGoogleQuantity',
  quantity: 'sellOnGoogleQuantity',

  // Attributes
  colour: 'color',
  weight: 'shippingWeight',

  // Feed-spec singulars whose Merchant API key is plural — a normalized name
  // comparison alone never matches these.
  additionalimagelink: 'additionalImageLinks',
  lifestyleimagelink: 'lifestyleImageLinks',
  videolink: 'videoLinks',
  documentlink: 'documentLinks',
  producthighlight: 'productHighlights',
  sizetype: 'sizeTypes',
  promotionid: 'promotionIds',
  excludeddestination: 'excludedDestinations',
  includeddestination: 'includedDestinations',
  shoppingadsexcludedcountry: 'shoppingAdsExcludedCountries',
  image: 'imageLink',
};

/** Every internal field name the alias table recognises. Exported for tests. */
export const ALL_ALIASABLE_NAMES: string[] = Object.keys(FIELD_ALIASES);

/** Case-, space-, dash- and underscore-insensitive form of a field name. */
function normalize(name: string): string {
  return name.toLowerCase().replace(/[\s_\-.]/g, '');
}

/** GMC attribute key by its own normalized name, e.g. `imagelink` → `imageLink`. */
const GMC_FIELD_BY_NORMALIZED_NAME: Record<string, string> = Object.fromEntries(
  GMC_PRODUCT_FIELDS.map(f => [normalize(f.field), f.field])
);

/**
 * Best-guess attribute mapping for an export that has none yet, built from the
 * collection's available field names. Returned as a suggestion only — nothing
 * is persisted until the user reviews the rows and saves.
 *
 * Matching runs in two passes so a field named exactly after the GMC attribute
 * always beats an alias competing for the same attribute (`offerId` over
 * `sku`). Each GMC attribute is claimed once: a duplicate destination field
 * means only one of the pair is ever sent, so suggesting one is worse than
 * suggesting none.
 */
export function suggestAttributeMapping(availableFields: string[]): AttributeMappingEntry[] {
  const matched: AttributeMappingEntry[] = [];
  const claimed = new Set<string>();

  const claim = (internalField: string, gmcField: string) => {
    if (claimed.has(gmcField)) return;
    claimed.add(gmcField);
    matched.push({ internalField, gmcField });
  };

  // Pass 1 — the field is named after the GMC attribute itself.
  for (const internalField of availableFields) {
    const gmcField = GMC_FIELD_BY_NORMALIZED_NAME[normalize(internalField)];
    if (gmcField) claim(internalField, gmcField);
  }

  // Pass 2 — the field is a known alias for one. The membership check keeps a
  // stale alias from suggesting a key the Merchant API would reject outright.
  for (const internalField of availableFields) {
    const gmcField = FIELD_ALIASES[normalize(internalField)];
    if (gmcField && GMC_FIELD_BY_NORMALIZED_NAME[normalize(gmcField)]) {
      claim(internalField, gmcField);
    }
  }

  // Required attributes nothing matched, so the user is prompted to fill them
  // in rather than discovering the gap on the first failed push.
  const placeholders = REQUIRED_GMC_FIELDS
    .filter(gmcField => !claimed.has(gmcField))
    .map(gmcField => ({ internalField: '', gmcField }));

  return [...matched, ...placeholders];
}
