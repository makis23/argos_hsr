// apps/server/src/modules/dev-tools/feed-data-tool/exports.service.ts

import { argosPool } from '../../../config/database';
import { RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import { deleteExportsCascade } from './export-cascade';
import { computeNextRunAt, isAllowedFrequency } from './pipelines/schedule-math';
import type {
  DuplicateGmcFieldWarning,
  FileDestinationConfig,
  GMCProductFieldDef,
  JsonColumn,
  TransformerConditionConfig,
  GMCDestinationConfig,
  AttributeMappingEntry,
  ProductDetailMappingEntry,
  AttributeMappingConfig,
  DestinationConfig,
} from '@argos/types';


export interface FeedExportRow extends RowDataPacket {
  id: number;
  data_collection_id: number;
  name: string;
  destination: string;
  // These three are MySQL `json` columns, so mysql2 hands them back already
  // decoded. Typing them JsonColumn rather than `string | null` is what stops
  // a caller writing `JSON.parse(row.destination_config)` — that compiles
  // against a `string` type and then throws on the object it really receives.
  // Read them through parseDestinationConfig / getAttributeMappingConfig /
  // getExportFilter rather than parsing at the call site.
  destination_config: JsonColumn<DestinationConfig>;
  attribute_mapping: JsonColumn<AttributeMappingConfig | AttributeMappingEntry[]>;
  export_filter: JsonColumn<TransformerConditionConfig>;
  status: string;
  last_run_at: Date | null;
  last_run_items: number;
  last_run_errors: number;
  last_error: string | null;
  created_by: number | null;
  updated_by: number | null;
  created_at: Date;
  updated_at: Date;
}


/** An edit that can't be applied while a run holds the export's row lock. */
export class ExportBusyError extends Error {}

/** True when a GMC export would push to a different account or data source. */
export function gmcTargetChanged(
  prev: Pick<GMCDestinationConfig, 'merchantId' | 'dataSourceId'> | null,
  next: Pick<GMCDestinationConfig, 'merchantId' | 'dataSourceId'>
): boolean {
  const id = (v: unknown) => String(v ?? '').trim();
  if (!prev) return true;
  return id(prev.merchantId) !== id(next.merchantId) || id(prev.dataSourceId) !== id(next.dataSourceId);
}

/**
 * The one canonical read of `feed_export.destination_config`.
 *
 * `attribute_mapping` and `export_filter` already have accessors
 * (getAttributeMappingConfig / getExportFilter); this is the missing third,
 * and its absence is why several call sites open-coded the parse and one of
 * them got it wrong. Prefer this over touching the raw column.
 *
 * Returns null when the column is NULL, empty, unreadable, or does not hold a
 * JSON object. What a null *means* is the caller's call — for a GMC export it
 * means the destination is not configured yet.
 *
 * Both shapes are handled because both occur: the column is `json`, so mysql2
 * normally yields a decoded object, but a row written before the column was
 * migrated, or a projection that casts to CHAR, still arrives as a string.
 */
export function parseDestinationConfig(
  raw: JsonColumn<DestinationConfig>
): DestinationConfig | null {
  if (raw === null || raw === undefined) return null;

  let value: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed === '') return null;
    try {
      value = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }

  // A json column can hold a scalar or an array perfectly legally, and neither
  // is a destination config. Rejecting them here keeps the failure at the read
  // instead of surfacing later as an undefined merchantId.
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;

  return value as DestinationConfig;
}

/**
 * The GMC product attributes we support mapping to. Used as the "right side"
 * dropdown options in the UI. Field keys are the Merchant API `products/v1`
 * ProductAttributes JSON names — verified against the published discovery
 * document, since a key the API does not recognise makes the whole
 * productInputs:insert call fail for that row.
 *
 * Deliberately curated, not the full 145-attribute surface:
 *  - Structured object attributes (shipping, certifications, loyaltyPrograms,
 *    installment, subscriptionCost, unitPricingMeasure, structuredTitle, …)
 *    are omitted because a single flat column cannot populate them.
 *  - `productDetails` is omitted here on purpose — it is a repeated
 *    {sectionName, attributeName, attributeValue} structure and has its own
 *    Product Details section in the Attribute Mapping modal.
 *  - Vertical-specific attributes (vehicle ads, real estate) are omitted.
 * The GMC Attribute column also accepts a typed-in custom key, so anything
 * left out of this list is still mappable by hand.
 */
export const GMC_PRODUCT_FIELDS: GMCProductFieldDef[] = [
  // ── Required ───────────────────────────────────────────────────────────────
  { field: 'offerId', label: 'Offer ID (offerId)', required: true },
  { field: 'title', label: 'Title (title)', required: true },
  { field: 'description', label: 'Description (description)', required: true },
  { field: 'link', label: 'Link (link)', required: true },
  { field: 'imageLink', label: 'Image Link (imageLink)', required: true },
  { field: 'availability', label: 'Availability (availability)', required: true, format: 'in stock | out of stock | preorder | backorder | limited availability' },
  { field: 'price', label: 'Price (price)', required: true },

  // ── Identifiers & classification ───────────────────────────────────────────
  { field: 'brand', label: 'Brand (brand)', required: false },
  { field: 'gtins', label: 'GTINs (gtins)', required: false, format: 'comma-separated' },
  { field: 'mpn', label: 'MPN (mpn)', required: false },
  { field: 'identifierExists', label: 'Identifier Exists (identifierExists)', required: false, format: 'true | false' },
  { field: 'condition', label: 'Condition (condition)', required: false, format: 'new | used | refurbished' },
  { field: 'googleProductCategory', label: 'Google Product Category (googleProductCategory)', required: false },
  { field: 'productTypes', label: 'Product Type (productTypes)', required: false, format: 'comma-separated' },
  { field: 'itemGroupId', label: 'Item Group ID (itemGroupId)', required: false },
  { field: 'itemGroupTitle', label: 'Item Group Title (itemGroupTitle)', required: false },
  { field: 'multipack', label: 'Multipack (multipack)', required: false },
  { field: 'isBundle', label: 'Is Bundle (isBundle)', required: false, format: 'true | false' },
  { field: 'adult', label: 'Adult (adult)', required: false, format: 'true | false' },
  { field: 'externalSellerId', label: 'External Seller ID (externalSellerId)', required: false },

  // ── Copy ───────────────────────────────────────────────────────────────────
  { field: 'shortTitle', label: 'Short Title (shortTitle)', required: false },
  { field: 'productHighlights', label: 'Product Highlights (productHighlights)', required: false, format: 'comma-separated' },

  // ── Images, links & media ──────────────────────────────────────────────────
  { field: 'additionalImageLinks', label: 'Additional Image Link (additionalImageLinks)', required: false, format: 'comma-separated' },
  { field: 'lifestyleImageLinks', label: 'Lifestyle Image Link (lifestyleImageLinks)', required: false, format: 'comma-separated' },
  { field: 'videoLinks', label: 'Video Link (videoLinks)', required: false, format: 'comma-separated' },
  { field: 'documentLinks', label: 'Document Link (documentLinks)', required: false, format: 'comma-separated' },
  { field: 'mobileLink', label: 'Mobile Link (mobileLink)', required: false },
  { field: 'canonicalLink', label: 'Canonical Link (canonicalLink)', required: false },
  { field: 'linkTemplate', label: 'Link Template (linkTemplate)', required: false },
  { field: 'mobileLinkTemplate', label: 'Mobile Link Template (mobileLinkTemplate)', required: false },
  { field: 'virtualModelLink', label: 'Virtual Model Link (virtualModelLink)', required: false },

  // ── Price ──────────────────────────────────────────────────────────────────
  { field: 'salePrice', label: 'Sale Price (salePrice)', required: false },
  { field: 'salePriceEffectiveDate', label: 'Sale Price Effective Date (salePriceEffectiveDate)', required: false, format: '2026-01-01T00:00:00Z/2026-02-01T00:00:00Z' },
  { field: 'costOfGoodsSold', label: 'Cost of Goods Sold (costOfGoodsSold)', required: false },
  { field: 'maximumRetailPrice', label: 'Maximum Retail Price (maximumRetailPrice)', required: false },
  { field: 'autoPricingMinPrice', label: 'Auto-Pricing Minimum Price (autoPricingMinPrice)', required: false },

  // ── Product attributes ─────────────────────────────────────────────────────
  { field: 'color', label: 'Color (color)', required: false },
  { field: 'size', label: 'Size (size)', required: false },
  { field: 'sizeTypes', label: 'Size Type (sizeTypes)', required: false, format: 'comma-separated' },
  { field: 'sizeSystem', label: 'Size System (sizeSystem)', required: false, format: 'US | UK | EU | DE | FR | IT | JP | CN | BR | MEX | AU' },
  { field: 'gender', label: 'Gender (gender)', required: false, format: 'male | female | unisex' },
  { field: 'ageGroup', label: 'Age Group (ageGroup)', required: false, format: 'adult | kids | toddler | infant | newborn' },
  { field: 'material', label: 'Material (material)', required: false },
  { field: 'pattern', label: 'Pattern (pattern)', required: false },

  // ── Weight & dimensions ────────────────────────────────────────────────────
  { field: 'productWeight', label: 'Product Weight (productWeight)', required: false },
  { field: 'productLength', label: 'Product Length (productLength)', required: false },
  { field: 'productWidth', label: 'Product Width (productWidth)', required: false },
  { field: 'productHeight', label: 'Product Height (productHeight)', required: false },

  // ── Shipping & fulfilment ──────────────────────────────────────────────────
  { field: 'shippingLabel', label: 'Shipping Label (shippingLabel)', required: false },
  { field: 'shippingWeight', label: 'Shipping Weight (shippingWeight)', required: false },
  { field: 'shippingLength', label: 'Shipping Length (shippingLength)', required: false },
  { field: 'shippingWidth', label: 'Shipping Width (shippingWidth)', required: false },
  { field: 'shippingHeight', label: 'Shipping Height (shippingHeight)', required: false },
  { field: 'minHandlingTime', label: 'Min Handling Time (minHandlingTime)', required: false },
  { field: 'maxHandlingTime', label: 'Max Handling Time (maxHandlingTime)', required: false },
  { field: 'transitTimeLabel', label: 'Transit Time Label (transitTimeLabel)', required: false },
  { field: 'pickupMethod', label: 'Pickup Method (pickupMethod)', required: false, format: 'buy | reserve | ship to store | not supported' },
  { field: 'pickupSla', label: 'Pickup SLA (pickupSla)', required: false, format: 'same day | next day | 2-day … 6-day | multi-week' },
  { field: 'returnPolicyLabel', label: 'Return Policy Label (returnPolicyLabel)', required: false },

  // ── Availability & lifecycle ───────────────────────────────────────────────
  { field: 'availabilityDate', label: 'Availability Date (availabilityDate)', required: false, format: '2026-01-31 or 2026-01-31T00:00:00Z' },
  { field: 'expirationDate', label: 'Expiration Date (expirationDate)', required: false, format: '2026-01-31 or 2026-01-31T00:00:00Z' },
  { field: 'disclosureDate', label: 'Disclosure Date (disclosureDate)', required: false, format: '2026-01-31 or 2026-01-31T00:00:00Z' },
  { field: 'sellOnGoogleQuantity', label: 'Sell On Google Quantity (sellOnGoogleQuantity)', required: false },
  { field: 'pause', label: 'Pause (pause)', required: false, format: 'ads | all' },

  // ── Energy labelling ───────────────────────────────────────────────────────
  { field: 'energyEfficiencyClass', label: 'Energy Efficiency Class (energyEfficiencyClass)', required: false, format: 'A+++ | A++ | A+ | A | B | C | D | E | F | G' },
  { field: 'minEnergyEfficiencyClass', label: 'Min Energy Efficiency Class (minEnergyEfficiencyClass)', required: false, format: 'A+++ | A++ | A+ | A | B | C | D | E | F | G' },
  { field: 'maxEnergyEfficiencyClass', label: 'Max Energy Efficiency Class (maxEnergyEfficiencyClass)', required: false, format: 'A+++ | A++ | A+ | A | B | C | D | E | F | G' },

  // ── Targeting & labels ─────────────────────────────────────────────────────
  { field: 'customLabel0', label: 'Custom Label 0 (customLabel0)', required: false },
  { field: 'customLabel1', label: 'Custom Label 1 (customLabel1)', required: false },
  { field: 'customLabel2', label: 'Custom Label 2 (customLabel2)', required: false },
  { field: 'customLabel3', label: 'Custom Label 3 (customLabel3)', required: false },
  { field: 'customLabel4', label: 'Custom Label 4 (customLabel4)', required: false },
  { field: 'promotionIds', label: 'Promotion ID (promotionIds)', required: false, format: 'comma-separated' },
  { field: 'excludedDestinations', label: 'Excluded Destination (excludedDestinations)', required: false, format: 'comma-separated' },
  { field: 'includedDestinations', label: 'Included Destination (includedDestinations)', required: false, format: 'comma-separated' },
  { field: 'shoppingAdsExcludedCountries', label: 'Shopping Ads Excluded Country (shoppingAdsExcludedCountries)', required: false, format: 'comma-separated' },

  // ── Structured attributes, written as one feed-spec column ─────────────────
  // Expanded into their nested Merchant API shape by destinations/
  // gmc-value-transform.ts. `productDetails` can also be built row-by-row in
  // the Product Details section of the Attribute Mapping modal.
  { field: 'shipping', label: 'Shipping (shipping)', required: false, format: 'US:CA:Ground:5.95 USD — comma-separate multiple' },
  { field: 'freeShippingThreshold', label: 'Free Shipping Threshold (freeShippingThreshold)', required: false, format: 'US:49.00 USD — comma-separate multiple' },
  { field: 'productDetails', label: 'Product Detail (productDetails)', required: false, format: 'Section:Name:Value — comma-separate multiple' },
  { field: 'certifications', label: 'Certification (certifications)', required: false, format: 'EC:EPREL:123456 — comma-separate multiple' },
  { field: 'unitPricingMeasure', label: 'Unit Pricing Measure (unitPricingMeasure)', required: false, format: '1.5kg' },
  { field: 'unitPricingBaseMeasure', label: 'Unit Pricing Base Measure (unitPricingBaseMeasure)', required: false, format: '100g' },
  { field: 'installment', label: 'Installment (installment)', required: false, format: '6:30.00 USD[:downpayment]' },
  { field: 'subscriptionCost', label: 'Subscription Cost (subscriptionCost)', required: false, format: 'month:12:35.00 USD' },

  // ── Ads & dynamic remarketing ──────────────────────────────────────────────
  { field: 'adsRedirect', label: 'Ads Redirect (adsRedirect)', required: false },
  { field: 'adsGrouping', label: 'Ads Grouping (adsGrouping)', required: false },
  { field: 'adsLabels', label: 'Ads Label (adsLabels)', required: false, format: 'comma-separated' },
  { field: 'displayAdsId', label: 'Display Ads ID (displayAdsId)', required: false },
  { field: 'displayAdsLink', label: 'Display Ads Link (displayAdsLink)', required: false },
  { field: 'displayAdsTitle', label: 'Display Ads Title (displayAdsTitle)', required: false },
  { field: 'displayAdsSimilarIds', label: 'Display Ads Similar ID (displayAdsSimilarIds)', required: false, format: 'comma-separated' },
  { field: 'displayAdsValue', label: 'Display Ads Value (displayAdsValue)', required: false },
];

export const PRICE_FIELDS = new Set([
  'price', 'salePrice', 'costOfGoodsSold', 'maximumRetailPrice', 'autoPricingMinPrice',
]);
export const WEIGHT_FIELDS = new Set(['shippingWeight', 'productWeight']);
export const DIMENSION_FIELDS = new Set([
  'productLength', 'productWidth', 'productHeight',
  'shippingLength', 'shippingWidth', 'shippingHeight',
]);
// Repeated string attributes — a single comma-separated column is split here.
export const ARRAY_FIELDS = new Set([
  'additionalImageLinks', 'lifestyleImageLinks', 'videoLinks', 'documentLinks',
  'promotionIds', 'gtins', 'productTypes', 'productHighlights', 'sizeTypes',
  'excludedDestinations', 'includedDestinations', 'shoppingAdsExcludedCountries',
  'adsLabels', 'displayAdsSimilarIds',
]);
export const BOOLEAN_FIELDS = new Set(['identifierExists', 'isBundle', 'adult']);

/**
 * Allowed values for the enum-valued attributes we expose, exactly as the
 * Merchant API spells them. A feed almost always carries the feed-spec text
 * form ("in stock", "ship to store"), so the destination normalises
 * case/spacing and validates against these sets — an enum the API does not
 * know fails the whole product, not just the attribute.
 */
export const ENUM_VALUES: Record<string, Set<string>> = {
  availability: new Set(['IN_STOCK', 'OUT_OF_STOCK', 'PREORDER', 'LIMITED_AVAILABILITY', 'BACKORDER']),
  condition: new Set(['NEW', 'USED', 'REFURBISHED']),
  ageGroup: new Set(['ADULT', 'KIDS', 'TODDLER', 'INFANT', 'NEWBORN']),
  gender: new Set(['MALE', 'FEMALE', 'UNISEX']),
  sizeSystem: new Set(['AU', 'BR', 'CN', 'DE', 'EU', 'FR', 'IT', 'JP', 'MEX', 'UK', 'US']),
  pause: new Set(['ADS', 'ALL']),
  pickupMethod: new Set(['NOT_SUPPORTED', 'BUY', 'RESERVE', 'SHIP_TO_STORE']),
  pickupSla: new Set([
    'SAME_DAY', 'NEXT_DAY', 'TWO_DAY', 'THREE_DAY',
    'FOUR_DAY', 'FIVE_DAY', 'SIX_DAY', 'MULTI_WEEK',
  ]),
  energyEfficiencyClass: new Set(['APPP', 'APP', 'AP', 'A', 'B', 'C', 'D', 'E', 'F', 'G']),
  minEnergyEfficiencyClass: new Set(['APPP', 'APP', 'AP', 'A', 'B', 'C', 'D', 'E', 'F', 'G']),
  maxEnergyEfficiencyClass: new Set(['APPP', 'APP', 'AP', 'A', 'B', 'C', 'D', 'E', 'F', 'G']),
};

/**
 * Feed-spec spellings that generic normalisation would get wrong. "A+++"
 * would otherwise reduce to "A" — a valid enum, but the wrong energy class.
 */
export const ENUM_ALIASES: Record<string, Record<string, string>> = {
  energyEfficiencyClass: { 'a+++': 'APPP', 'a++': 'APP', 'a+': 'AP' },
  minEnergyEfficiencyClass: { 'a+++': 'APPP', 'a++': 'APP', 'a+': 'AP' },
  maxEnergyEfficiencyClass: { 'a+++': 'APPP', 'a++': 'APP', 'a+': 'AP' },
  // The spec counts in digits ("2-day"); the API spells the number out.
  pickupSla: {
    '2-day': 'TWO_DAY', '2 day': 'TWO_DAY',
    '3-day': 'THREE_DAY', '3 day': 'THREE_DAY',
    '4-day': 'FOUR_DAY', '4 day': 'FOUR_DAY',
    '5-day': 'FIVE_DAY', '5 day': 'FIVE_DAY',
    '6-day': 'SIX_DAY', '6 day': 'SIX_DAY',
  },
};

export const COUNTRY_CURRENCY_MAP: Record<string, string> = {
  US: 'USD', CA: 'CAD', GB: 'GBP', AU: 'AUD', DE: 'EUR', FR: 'EUR',
  MX: 'MXN', BR: 'BRL', JP: 'JPY', ES: 'EUR', IT: 'EUR', NL: 'EUR',
};

export class FeedExportsService {
  async getExports(dataCollectionId: number): Promise<FeedExportRow[]> {
    const [rows] = await argosPool.query<FeedExportRow[]>(
      `SELECT * FROM feed_export WHERE data_collection_id = ? ORDER BY created_at DESC`,
      [dataCollectionId]
    );
    return rows;
  }

  async getExport(exportId: number): Promise<FeedExportRow | null> {
    const [rows] = await argosPool.query<FeedExportRow[]>(
      `SELECT * FROM feed_export WHERE id = ?`,
      [exportId]
    );
    return rows[0] || null;
  }

  async createExport(
    dataCollectionId: number,
    name: string,
    destination: string,
    destinationConfig: DestinationConfig,
    userId?: number
  ): Promise<FeedExportRow> {
    const [result] = await argosPool.query<ResultSetHeader>(
      `INSERT INTO feed_export (data_collection_id, name, destination, destination_config, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [dataCollectionId, name, destination, JSON.stringify(destinationConfig), userId ?? null, userId ?? null]
    );
    const [rows] = await argosPool.query<FeedExportRow[]>(
      `SELECT * FROM feed_export WHERE id = ?`,
      [result.insertId]
    );
    return rows[0]!;
  }

  /**
   * Duplicate an existing export into the same collection. Name and destination
   * config come from the caller (the copy modal lets them be edited before
   * saving); attribute mapping, exclusions and the schedule shape are carried
   * over from the source.
   *
   * Run state is deliberately NOT copied — the copy starts with an empty run
   * history — and `is_schedule_enabled` is forced to 0 so a duplicated schedule
   * never fires until someone turns it on.
   */
  async copyExport(
    sourceExportId: number,
    name: string,
    destinationConfig: DestinationConfig,
    userId?: number
  ): Promise<FeedExportRow> {
    const source = await this.getExport(sourceExportId);
    if (!source) throw new Error('Export not found');

    // JSON columns come back either as a string or as an already-parsed object
    // depending on the driver's JSON handling — normalise before re-inserting.
    const asJsonText = (value: unknown): string | null => {
      if (value === null || value === undefined) return null;
      return typeof value === 'string' ? value : JSON.stringify(value);
    };

    const [result] = await argosPool.query<ResultSetHeader>(
      `INSERT INTO feed_export
         (data_collection_id, name, destination, destination_config,
          attribute_mapping, export_filter,
          is_enabled, is_schedule_enabled, frequency_hours, anchor_time, timezone,
          created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?, ?)`,
      [
        source.data_collection_id,
        name,
        source.destination,
        JSON.stringify(destinationConfig),
        asJsonText(source.attribute_mapping),
        asJsonText(source.export_filter),
        (source as any).frequency_hours ?? null,
        (source as any).anchor_time ?? null,
        (source as any).timezone ?? 'UTC',
        userId ?? null,
        userId ?? null,
      ]
    );

    const [rows] = await argosPool.query<FeedExportRow[]>(
      `SELECT * FROM feed_export WHERE id = ?`,
      [result.insertId]
    );
    return rows[0]!;
  }

  /**
   * Re-pointing a GMC export at another Merchant ID or data source clears its
   * pushed state in the same transaction. Neither ID is part of the rendered
   * payload, so otherwise the next delta would see nothing changed and the new
   * data source would only ever receive rows edited after the move.
   *
   * Refused while a run holds the row lock: that run pushes to the old target
   * and would re-record its rows as pushed right after the clear.
   */
  async updateExport(
    exportId: number,
    updates: Partial<{ name: string; destinationConfig: DestinationConfig; updatedBy: number }>
  ): Promise<FeedExportRow> {
    const setClauses: string[] = [];
    const params: any[] = [];

    if (updates.name) {
      setClauses.push('name = ?');
      params.push(updates.name);
    }
    if (updates.destinationConfig) {
      setClauses.push('destination_config = ?');
      params.push(JSON.stringify(updates.destinationConfig));
    }
    if (updates.updatedBy) {
      setClauses.push('updated_by = ?');
      params.push(updates.updatedBy);
    }

    const connection = await argosPool.getConnection();
    try {
      await connection.beginTransaction();
      // FOR UPDATE also makes a run's lock claim wait for this commit, so a
      // run either holds the lock now (refused below) or starts after the clear.
      const [currentRows] = await connection.query<RowDataPacket[]>(
        `SELECT destination, destination_config,
                (lock_token IS NOT NULL AND lock_expires_at >= NOW()) AS run_in_progress
           FROM feed_export WHERE id = ? FOR UPDATE`,
        [exportId]
      );
      const current = currentRows[0];
      if (!current) throw new Error('Export not found');

      const retargeted =
        current.destination === 'gmc' &&
        !!updates.destinationConfig &&
        gmcTargetChanged(
          parseDestinationConfig(current.destination_config) as GMCDestinationConfig | null,
          updates.destinationConfig as GMCDestinationConfig
        );
      if (retargeted && Number(current.run_in_progress) === 1) {
        throw new ExportBusyError(
          'This export is running. Wait for the run to finish before changing its Merchant ID or Data Source ID.'
        );
      }

      if (setClauses.length > 0) {
        await connection.query(
          `UPDATE feed_export SET ${setClauses.join(', ')}, updated_at = NOW() WHERE id = ?`,
          [...params, exportId]
        );
      }
      if (retargeted) {
        await connection.query(`DELETE FROM feed_export_pushed_state WHERE export_id = ?`, [exportId]);
        console.log(`[FeedExports] Export ${exportId} re-targeted: pushed state cleared, next run sends the full feed`);
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }

    const [rows] = await argosPool.query<FeedExportRow[]>(
      `SELECT * FROM feed_export WHERE id = ?`,
      [exportId]
    );
    return rows[0]!;
  }

  async deleteExport(exportId: number): Promise<{ dataCollectionId: number; name: string }> {
    const [rows] = await argosPool.query<FeedExportRow[]>(
      `SELECT data_collection_id, name FROM feed_export WHERE id = ?`,
      [exportId]
    );
    if (rows.length === 0) throw new Error('Export not found');

    const { data_collection_id, name } = rows[0]!;

    // Deleting only the feed_export row stranded its pushed state and run
    // history: nothing has a foreign key to feed_export, so those rows became
    // unreachable rather than being cleaned up.
    const connection = await argosPool.getConnection();
    try {
      await connection.beginTransaction();
      await deleteExportsCascade(connection, [exportId]);
      await connection.commit();
    } catch (error) {
      try {
        await connection.rollback();
      } catch {
        // Intentionally ignored — the error being thrown is the useful one.
      }
      throw error;
    } finally {
      connection.release();
    }

    return { dataCollectionId: data_collection_id, name };
  }

  async updateExportStatus(
    exportId: number,
    status: string,
    stats?: { itemCount?: number; errorCount?: number; lastError?: string | null }
  ): Promise<void> {
    const setClauses = ['status = ?'];
    const params: any[] = [status];

    if (status === 'running') {
      setClauses.push('last_run_at = NOW()');
    }
    if (stats?.itemCount !== undefined) {
      setClauses.push('last_run_items = ?');
      params.push(stats.itemCount);
    }
    if (stats?.errorCount !== undefined) {
      setClauses.push('last_run_errors = ?');
      params.push(stats.errorCount);
    }
    if (stats?.lastError !== undefined) {
      setClauses.push('last_error = ?');
      params.push(stats.lastError);
    }

    params.push(exportId);
    await argosPool.query(
      `UPDATE feed_export SET ${setClauses.join(', ')}, updated_at = NOW() WHERE id = ?`,
      params
    );
  }

  // ─── Attribute Mapping ──────────────────────────────────────────────────────

  /**
   * Attribute mappings that collide on their destination field. The wire
   * payload is assembled by assigning `attributes[gmcField] = value`, so a
   * repeated gmcField means every entry but the last non-empty one is silently
   * discarded — and which one survives depends on mapping order, not on
   * anything the user chose.
   *
   * A blank gmcField or internalField means "excluded from export" per
   * AttributeMappingEntry's own contract, so those never collide.
   */
  findDuplicateGmcFields(mappings: AttributeMappingEntry[]): DuplicateGmcFieldWarning[] {
    const byGmcField = new Map<string, string[]>();

    for (const entry of mappings ?? []) {
      if (!entry?.gmcField || !entry?.internalField) continue;
      const existing = byGmcField.get(entry.gmcField);
      if (existing) existing.push(entry.internalField);
      else byGmcField.set(entry.gmcField, [entry.internalField]);
    }

    return [...byGmcField.entries()]
      .filter(([, internalFields]) => internalFields.length > 1)
      .map(([gmcField, internalFields]) => ({ gmcField, internalFields }));
  }

  /**
   * Reads the full attribute-mapping config. Migrates the legacy stored
   * shape (a bare AttributeMappingEntry[]) to { mappings, productDetails }
   * on the fly — no backfill needed, every export's row already has all
   * the information this shape needs.
   */
  async getAttributeMappingConfig(exportId: number): Promise<AttributeMappingConfig> {
    const [rows] = await argosPool.query<FeedExportRow[]>(
      `SELECT attribute_mapping FROM feed_export WHERE id = ?`,
      [exportId]
    );
    if (!rows[0] || !rows[0].attribute_mapping) return { mappings: [], productDetails: [] };
    try {
      const parsed = typeof rows[0].attribute_mapping === 'string'
        ? JSON.parse(rows[0].attribute_mapping)
        : rows[0].attribute_mapping;
      if (Array.isArray(parsed)) return { mappings: parsed, productDetails: [] };
      return {
        mappings: Array.isArray(parsed?.mappings) ? parsed.mappings : [],
        productDetails: Array.isArray(parsed?.productDetails) ? parsed.productDetails : [],
      };
    } catch {
      return { mappings: [], productDetails: [] };
    }
  }

  async saveAttributeMappingConfig(exportId: number, config: AttributeMappingConfig): Promise<void> {
    await argosPool.query(
      `UPDATE feed_export SET attribute_mapping = ?, updated_at = NOW() WHERE id = ?`,
      [JSON.stringify(config), exportId]
    );
  }

  /** Back-compat convenience for callers that only need the flat mappings. */
  async getAttributeMapping(exportId: number): Promise<AttributeMappingEntry[]> {
    return (await this.getAttributeMappingConfig(exportId)).mappings;
  }

  // ─── Per-row schedule CRUD (§3.9 / §9.3) ───────────────────────────────────

  async upsertExportSchedule(
    exportId: number,
    schedule: {
      isScheduleEnabled: boolean;
      frequencyHours?: number | null;
      anchorTime?: string | null;   // 'HH:MM' or 'HH:MM:SS'
      timezone?: string;
    },
    userId?: number
  ): Promise<void> {
    if (schedule.isScheduleEnabled) {
      if (!schedule.frequencyHours || !isAllowedFrequency(schedule.frequencyHours)) {
        throw new Error('frequencyHours must be one of 1, 2, 4, 6, 12, 24');
      }
      if (!schedule.anchorTime || !/^\d{1,2}:\d{2}(:\d{2})?$/.test(schedule.anchorTime)) {
        throw new Error('anchorTime must be HH:MM');
      }
      const timezone = schedule.timezone || 'UTC';
      const nextRunAt = computeNextRunAt(schedule.frequencyHours, schedule.anchorTime, timezone);

      await argosPool.query(
        `UPDATE feed_export
            SET is_schedule_enabled = 1, frequency_hours = ?, anchor_time = ?,
                timezone = ?, next_run_at = ?, updated_by = ?, updated_at = NOW()
          WHERE id = ?`,
        [schedule.frequencyHours, schedule.anchorTime, timezone, nextRunAt, userId ?? null, exportId]
      );
    } else {
      await argosPool.query(
        `UPDATE feed_export
            SET is_schedule_enabled = 0, next_run_at = NULL,
                updated_by = ?, updated_at = NOW()
          WHERE id = ?`,
        [userId ?? null, exportId]
      );
    }
  }

  async setExportEnabled(exportId: number, isEnabled: boolean, userId?: number): Promise<void> {
    await argosPool.query(
      `UPDATE feed_export SET is_enabled = ?, updated_by = ?, updated_at = NOW() WHERE id = ?`,
      [isEnabled ? 1 : 0, userId ?? null, exportId]
    );
  }






  async getExportFilter(exportId: number): Promise<TransformerConditionConfig | null> {
    const [rows] = await argosPool.query<FeedExportRow[]>(
      `SELECT export_filter FROM feed_export WHERE id = ?`,
      [exportId]
    );
    if (!rows[0] || !rows[0].export_filter) return null;
    try {
      return typeof rows[0].export_filter === 'string'
        ? JSON.parse(rows[0].export_filter)
        : (rows[0].export_filter as unknown as TransformerConditionConfig);
    } catch {
      return null;
    }
  }
 
  async saveExportFilter(
    exportId: number,
    filter: TransformerConditionConfig | null
  ): Promise<void> {
    await argosPool.query(
      `UPDATE feed_export SET export_filter = ?, updated_at = NOW() WHERE id = ?`,
      [filter ? JSON.stringify(filter) : null, exportId]
    );
  }









  /** Freshness data for the export row's schedule sub-card (§9.3):
   * "Will use data from materialize that ran Xm ago." */
  async getExportFreshness(exportId: number): Promise<{
    lastMaterializedAt: Date | null;
    frequencyHours: number | null;
  }> {
    const [rows] = await argosPool.query<any[]>(
      `SELECT e.frequency_hours, l.last_materialized_at
         FROM feed_export e
         LEFT JOIN feed_collection_lock l ON l.data_collection_id = e.data_collection_id
        WHERE e.id = ?`,
      [exportId]
    );
    return {
      lastMaterializedAt: rows[0]?.last_materialized_at ?? null,
      frequencyHours: rows[0]?.frequency_hours ?? null,
    };
  }
}

export const feedExportsService = new FeedExportsService();