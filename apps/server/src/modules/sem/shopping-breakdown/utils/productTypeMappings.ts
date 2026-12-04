// apps/server/src/modules/sem/shopping-breakdown/utils/productTypeMappings.ts

const productTypeMappings: Record<string, string[]> = {
  "Product Type L1": [
    "product_type_l1"
  ],
  "Product Type L1 > L2": [
    "product_type_l1",
    "product_type_l2"
  ],
  "Product Type L1 > L2 > L3": [
    "product_type_l1",
    "product_type_l2",
    "product_type_l3"
  ],
  "Product Type L1 > L2 > L3 > L4": [
    "product_type_l1",
    "product_type_l2",
    "product_type_l3",
    "product_type_l4"
  ],
  "Product Type L1 > L2 > L3 > L4 > L5": [
    "product_type_l1",
    "product_type_l2",
    "product_type_l3",
    "product_type_l4",
    "product_type_l5"
  ],
};

export async function buildProductTypeCategoryPaths(
  dataArray: any[],
  selectedCategory: string
): Promise<any[]> {
  const mapping = productTypeMappings[selectedCategory];
  if (!mapping) {
    throw new Error(`Unknown category selection: ${selectedCategory}`);
  }

  return dataArray.map(item => {
    const names: string[] = [];

    for (const segKey of mapping) {
      // pull from item.segments now
      const raw = item.segments?.[segKey];
      if (typeof raw !== "string" || raw.trim() === "") {
        break;
      }
      names.push(raw.trim());
    }

    return {
      ...item,
      category: names.length > 0 ? names.join(" > ") : null,
    };
  });
}
