// apps/server/src/modules/sem/shopping-breakdown/utils/singleCategoriesMapping.ts

export const singleCategoryMappings: Record<string, string[]> = {
  "Custom Label 0": ["segments.product_custom_attribute0"],
  "Custom Label 1": ["segments.product_custom_attribute1"],
  "Custom Label 2": ["segments.product_custom_attribute2"],
  "Custom Label 3": ["segments.product_custom_attribute3"],
  "Custom Label 4": ["segments.product_custom_attribute4"],
  Brand:            ["segments.product_brand"],
  "Product ID":     ["segments.product_item_id"],
  "Product Title":  ["segments.product_title"],
};

export async function buildSingleCategoryPaths(
  dataArray: any[],
  selectedCategory: string
): Promise<any[]> {
  const mapping = singleCategoryMappings[selectedCategory];
  if (!mapping) {
    throw new Error(`Unknown category selection: ${selectedCategory}`);
  }

  return dataArray.map(item => {
    const parts: string[] = [];

    for (const path of mapping) {
      // resolve nested property, e.g. "segments.product_brand"
      const raw = path
        .split('.')
        .reduce((obj: any, key: string) => obj?.[key], item);

      if (typeof raw === 'string' && raw.trim() !== '') {
        parts.push(raw.trim());
      } else {
        break;
      }
    }

    return {
      ...item,
      category: parts.length > 0 ? parts.join(' > ') : null,
    };
  });
}
