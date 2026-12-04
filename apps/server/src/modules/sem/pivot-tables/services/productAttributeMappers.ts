// apps/server/src/modules/sem/pivot-tables/services/productAttributeMappers.ts
import {
  CampaignRowInput,
  CombinedAttributeId,
  CombinedMetrics,
  ProductRowInput,
} from '@argos/types';

// No config imports in this file, deliberately. config/env calls process.exit(1) at import
// time, which would kill the vitest run rather than fail a test.

/** The GAQL column selected for each attribute. */
export const ATTRIBUTE_SEGMENT_COLUMN: Record<CombinedAttributeId, string> = {
  custom_label_0: 'segments.product_custom_attribute0',
  custom_label_1: 'segments.product_custom_attribute1',
  custom_label_2: 'segments.product_custom_attribute2',
  custom_label_3: 'segments.product_custom_attribute3',
  custom_label_4: 'segments.product_custom_attribute4',
  product_type_l1: 'segments.product_type_l1',
  product_brand: 'segments.product_brand',
};

/** The property name the same attribute arrives under on `row.segments`. */
export const ATTRIBUTE_SEGMENT_FIELD: Record<CombinedAttributeId, string> = {
  custom_label_0: 'product_custom_attribute0',
  custom_label_1: 'product_custom_attribute1',
  custom_label_2: 'product_custom_attribute2',
  custom_label_3: 'product_custom_attribute3',
  custom_label_4: 'product_custom_attribute4',
  product_type_l1: 'product_type_l1',
  product_brand: 'product_brand',
};

const MICROS = 1_000_000;

const readMetrics = (raw: any): CombinedMetrics => ({
  impressions: Number(raw?.metrics?.impressions ?? 0),
  clicks: Number(raw?.metrics?.clicks ?? 0),
  cost: Number(raw?.metrics?.cost_micros ?? 0) / MICROS,
  conversions: Number(raw?.metrics?.conversions ?? 0),
  conversionValue: Number(raw?.metrics?.conversions_value ?? 0),
});

export function toProductRow(raw: any, segmentField: string): ProductRowInput {
  return {
    attributeValue: String(raw?.segments?.[segmentField] ?? ''),
    campaignId: String(raw?.campaign?.id ?? ''),
    metrics: readMetrics(raw),
  };
}

export function toCampaignRow(raw: any): CampaignRowInput {
  return {
    campaignId: String(raw?.campaign?.id ?? ''),
    campaignName: String(raw?.campaign?.name ?? ''),
    advertisingChannelType: String(raw?.campaign?.advertising_channel_type ?? 'UNKNOWN'),
    metrics: readMetrics(raw),
  };
}
