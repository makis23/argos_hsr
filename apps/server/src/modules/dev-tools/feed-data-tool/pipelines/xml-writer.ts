// apps/server/src/modules/dev-tools/feed-data-tool/pipelines/xml-writer.ts

/**
 * The one XML serializer for rendered feed rows — the XML counterpart of
 * delimited-writer. Column headers are `Record/field` paths (the Feedonomics
 * convention, e.g. `Product/id`): each row becomes one `<Record>` element with
 * a child per column, all wrapped in the export's root element.
 *
 * Layout, escaping (`&quot;` included) and self-closed empty elements match
 * Feedonomics' output byte for byte, so a migrated feed can be diffed exactly.
 */

const XML_NAME = /^[A-Za-z_][A-Za-z0-9._-]*$/;

// XML 1.0 forbids most C0 controls, U+FFFE/U+FFFF and unpaired surrogates.
// Stripped rather than escaped: no escape makes them legal.
const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

export function isXmlName(name: string): boolean {
  return XML_NAME.test(name);
}

/** `Product/id` → `{record: 'Product', field: 'id'}`; null unless exactly two valid names. */
export function parseXmlHeader(header: string): { record: string; field: string } | null {
  const parts = header.trim().split('/');
  if (parts.length !== 2) return null;
  const [record, field] = parts as [string, string];
  return isXmlName(record) && isXmlName(field) ? { record, field } : null;
}

export function escapeXmlText(val: unknown): string {
  if (val === null || val === undefined) return '';
  const s = typeof val === 'object' ? JSON.stringify(val) : String(val);
  return s
    .replace(INVALID_XML_CHARS, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Declaration and root first, then one record per row, columns in header
 * order. Headers are assumed validated (see validateFileConfig); any that
 * don't parse are skipped rather than written as broken markup.
 */
export async function* xmlLines(
  headers: string[],
  rows: AsyncIterable<Record<string, any>>,
  rootElement: string
): AsyncGenerator<string> {
  const fields = headers
    .map(h => ({ header: h, parsed: parseXmlHeader(h) }))
    .filter((f): f is { header: string; parsed: { record: string; field: string } } => f.parsed !== null);
  const record = fields[0]?.parsed.record ?? 'Product';

  yield `<?xml version="1.0" encoding="UTF-8"?>\n<${rootElement}>\n`;
  for await (const row of rows) {
    let out = `<${record}>\n`;
    for (const { header, parsed } of fields) {
      const text = escapeXmlText(row[header]);
      out += text ? ` <${parsed.field}>${text}</${parsed.field}>\n` : ` <${parsed.field}/>\n`;
    }
    yield out + `</${record}>\n`;
  }
  yield `</${rootElement}>`;
}
