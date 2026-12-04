// apps/server/src/modules/sem/shopping-breakdown/utils/categoryTaxonomy.ts


let _taxonomyMap: any = null;


async function _loadTaxonomyMap(): Promise<any> {
  if (_taxonomyMap) return _taxonomyMap;

  const res = await fetch(
    "https://www.google.com/basepages/producttype/taxonomy-with-ids.en-US.txt"
  );
  if (!res.ok) {
    throw new Error(`Failed to load taxonomy: ${res.status}`);
  }

  const text = await res.text();
  const lines = text.trim().split("\n").slice(1);

  const map: any = {};
  for (const line of lines) {
    const [v1] = line.split("\t");
    const [ID, Name] = v1?.split(" - ") ?? [];
    if (ID && Name) {
      map[ID] = Name;
    }
  }

  _taxonomyMap = map;
  return map;
}

/**
 * For each item: looks in item.segments for
 * product_category_level1…levelN, builds a "A > B > C"
 * path and writes it to item.segments.Category.
 */
export async function buildCategoryPaths(
  dataArray: any[],
  gshopcategory: string
): Promise<any[]> {
  const taxonomy = await _loadTaxonomyMap();

  // extract level numbers [1,2,3…]
  const levels = Array.from(
    gshopcategory.matchAll(/L(\d)/g),
    m => Number(m[1])
  );
  if (!levels.length) {
    throw new Error(`Invalid gshopcategory: ${gshopcategory}`);
  }

  return dataArray.map(item => {
    const names: string[] = [];
    const seg = item.segments || {};

    for (const lvl of levels) {
      const raw = seg[`product_category_level${lvl}`];
      if (!raw) break;

      const parts = raw.split("~");
      if (parts.length < 2) break;

      const name = taxonomy[parts[1]];
      if (!name) break;

      names.push(name);
    }

    return {
      ...item,
      category: names.length > 0 ? names.join(" > ") : null,
    };
  });
}
