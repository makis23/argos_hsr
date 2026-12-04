// apps/client/src/modules/sem/weekly-recap/lib/pdf/tables.ts
import type jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { AccountSummaryRow, ProductBreakdownTable, ProductPerfRow } from '@argos/types';
import { changePct, count, dec, money, moneySmart, pct } from '../format';
import { CONTENT_WIDTH, FILL, FONT, INK, PAGE, TYPE } from './theme';

/**
 * The recap's two tables, drawn as real text rather than captured as pictures.
 *
 * Every figure comes from the payload, not from the DOM — the same numbers the on-screen
 * tables render, through the same formatting helpers. That keeps the PDF's text selectable
 * and searchable, and lets autotable paginate a long product breakdown with a repeated
 * header instead of slicing a bitmap in half.
 */

/** jspdf-autotable records the table it just drew on the document; this reads its bottom edge. */
export function finalY(doc: jsPDF): number {
  const last = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable;
  return last?.finalY ?? PAGE.margin;
}

const CELL_PADDING = 3;

type Rgb = [number, number, number];
const rgb = (c: readonly [number, number, number]): Rgb => [c[0], c[1], c[2]];

/**
 * Baseline offsets inside a two-line metric cell.
 *
 * autotable draws a top-aligned first line at `padding + 0.85 x fontSize` and advances a
 * full line height for each one after. The change line is drawn by hand in didDrawCell, so
 * it has to land on that same grid or the two lines will not read as one cell.
 */
const VALUE_BASELINE = CELL_PADDING + TYPE.table * 0.85;
const CHANGE_BASELINE = VALUE_BASELINE + TYPE.table * 1.15;
/** Room for both lines plus the descender of the smaller one. */
const METRIC_CELL_HEIGHT = CHANGE_BASELINE + CELL_PADDING + 2;

const baseStyles = {
  font: FONT,
  fontSize: TYPE.table,
  cellPadding: CELL_PADDING,
  textColor: rgb(INK.primary),
  lineColor: rgb(FILL.border),
  lineWidth: 0.5,
};

const headStyles = {
  font: FONT,
  fontSize: TYPE.table - 0.5,
  fontStyle: 'bold' as const,
  fillColor: rgb(FILL.grey),
  textColor: rgb(INK.subtitle),
  lineColor: rgb(FILL.border),
  lineWidth: 0.5,
};

/** The brand rule that separates a total row from the rows it sums. */
function drawTotalRule(doc: jsPDF, x: number, y: number, width: number): void {
  doc.setDrawColor(INK.brand[0], INK.brand[1], INK.brand[2]);
  doc.setLineWidth(1.5);
  doc.line(x, y, x + width, y);
}

/* ------------------------------------------------------------------ account summary */

const SUMMARY_HEAD = [
  'Channel', 'Label', 'Clicks', 'Conv.', 'Cost', 'Conv. Value',
  'CPC', 'Conv. Rate', 'AOV', 'COS', 'CPA',
];

/**
 * The nine metric columns, in header order, paired with how each is formatted and which
 * direction is good news. Read by column index at draw time, so a value and the change
 * beneath it can never drift onto different metrics.
 */
const SUMMARY_METRICS: Array<{
  value: (r: AccountSummaryRow) => string;
  change: (r: AccountSummaryRow) => number | null;
  lowerIsBetter?: boolean;
}> = [
  { value: (r) => count(r.clicks), change: (r) => r.changes.clicks },
  { value: (r) => dec(r.conversions), change: (r) => r.changes.conversions },
  { value: (r) => money(r.cost), change: (r) => r.changes.cost },
  { value: (r) => money(r.conversionValue), change: (r) => r.changes.conversionValue },
  { value: (r) => moneySmart(r.cpc), change: (r) => r.changes.cpc, lowerIsBetter: true },
  { value: (r) => pct(r.convRate), change: (r) => r.changes.convRate },
  { value: (r) => moneySmart(r.aov), change: (r) => r.changes.aov },
  { value: (r) => pct(r.cos), change: (r) => r.changes.cos, lowerIsBetter: true },
  { value: (r) => moneySmart(r.cpa), change: (r) => r.changes.cpa, lowerIsBetter: true },
];

/** Label is the only column allowed to wrap; the metrics are sized to hold a seven-figure total. */
const SUMMARY_LABEL_WIDTH = 104;
const SUMMARY_CHANNEL_WIDTH = 62;
const SUMMARY_METRIC_WIDTH =
  (CONTENT_WIDTH - SUMMARY_LABEL_WIDTH - SUMMARY_CHANNEL_WIDTH) / SUMMARY_METRICS.length;

export function drawAccountSummary(doc: jsPDF, rows: AccountSummaryRow[], startY: number): number {
  const columnStyles: Record<number, { cellWidth: number; halign: 'left' | 'right' }> = {
    0: { cellWidth: SUMMARY_CHANNEL_WIDTH, halign: 'left' },
    1: { cellWidth: SUMMARY_LABEL_WIDTH, halign: 'left' },
  };
  SUMMARY_METRICS.forEach((_metric, i) => {
    columnStyles[i + 2] = { cellWidth: SUMMARY_METRIC_WIDTH, halign: 'right' };
  });

  autoTable(doc, {
    startY,
    margin: { left: PAGE.margin, right: PAGE.margin },
    theme: 'plain',
    head: [SUMMARY_HEAD],
    body: rows.map((r) => [
      r.channel,
      r.rowType === 'label' ? (r.label ?? '') : r.rowType === 'channelTotal' ? 'All labels' : '',
      ...SUMMARY_METRICS.map((m) => m.value(r)),
    ]),
    styles: { ...baseStyles, valign: 'top', minCellHeight: METRIC_CELL_HEIGHT },
    headStyles,
    columnStyles,
    didParseCell: (data) => {
      if (data.section !== 'body') return;
      const row = rows[data.row.index];
      if (!row) return;
      // The same three-level emphasis the screen uses: a filled, bold channel subtotal and
      // a brand-tinted grand total, so the two renderings read the same way.
      if (row.rowType === 'channelTotal') {
        data.cell.styles.fillColor = rgb(FILL.grey);
        data.cell.styles.fontStyle = 'bold';
      } else if (row.rowType === 'grandTotal') {
        data.cell.styles.fillColor = rgb(FILL.infoMuted);
        data.cell.styles.fontStyle = 'bold';
      }
    },
    didDrawCell: (data) => {
      if (data.section !== 'body') return;
      const row = rows[data.row.index];
      if (!row) return;

      if (row.rowType === 'grandTotal') {
        drawTotalRule(doc, data.cell.x, data.cell.y, data.cell.width);
      }

      const metric = SUMMARY_METRICS[data.column.index - 2];
      if (!metric) return;

      const change = metric.change(row);
      const x = data.cell.x + data.cell.width - CELL_PADDING;
      const y = data.cell.y + CHANGE_BASELINE;
      doc.setFont(FONT, 'normal');
      doc.setFontSize(TYPE.tableChange);

      if (change === null || !Number.isFinite(change)) {
        doc.setTextColor(INK.subtitle[0], INK.subtitle[1], INK.subtitle[2]);
        doc.text('-', x, y, { align: 'right' });
        return;
      }

      const { text, rounded } = changePct(change);
      const good = metric.lowerIsBetter ? rounded < 0 : rounded > 0;
      const tone = rounded === 0 ? INK.subtitle : good ? INK.success : INK.error;
      doc.setTextColor(tone[0], tone[1], tone[2]);
      doc.text(text, x, y, { align: 'right' });
    },
  });

  return finalY(doc);
}

/* ------------------------------------------------------------- product performance */

const PRODUCT_HEAD = [
  'Product Type', 'Impr.', 'Clicks', 'Cost', 'Conv. Value',
  'Conv.', 'Conv. Rate', 'Value / Conv.', 'COS',
];

const PRODUCT_TYPE_WIDTH = 170;
const PRODUCT_METRIC_WIDTH = (CONTENT_WIDTH - PRODUCT_TYPE_WIDTH) / (PRODUCT_HEAD.length - 1);

const productCells = (row: ProductPerfRow): string[] => [
  row.productType,
  count(row.impressions),
  count(row.clicks),
  money(row.cost),
  money(row.conversionValue),
  dec(row.conversions),
  pct(row.convRate),
  moneySmart(row.valuePerConv),
  pct(row.cos),
];

export function drawProductTable(doc: jsPDF, table: ProductBreakdownTable, startY: number): number {
  const columnStyles: Record<number, { cellWidth: number; halign: 'left' | 'right' }> = {
    0: { cellWidth: PRODUCT_TYPE_WIDTH, halign: 'left' },
  };
  for (let i = 1; i < PRODUCT_HEAD.length; i += 1) {
    columnStyles[i] = { cellWidth: PRODUCT_METRIC_WIDTH, halign: 'right' };
  }

  // The total goes in the body rather than autotable's foot, so on a breakdown long enough
  // to paginate it stays attached to the last row instead of repeating on every page.
  const body = table.rows.map(productCells);
  if (table.total) body.push(productCells(table.total));
  const totalIndex = table.total ? body.length - 1 : -1;

  autoTable(doc, {
    startY,
    margin: { left: PAGE.margin, right: PAGE.margin },
    theme: 'plain',
    head: [PRODUCT_HEAD],
    body,
    styles: baseStyles,
    headStyles,
    columnStyles,
    didParseCell: (data) => {
      if (data.section === 'body' && data.row.index === totalIndex) {
        data.cell.styles.fillColor = rgb(FILL.infoMuted);
        data.cell.styles.fontStyle = 'bold';
      }
    },
    didDrawCell: (data) => {
      if (data.section === 'body' && data.row.index === totalIndex) {
        drawTotalRule(doc, data.cell.x, data.cell.y, data.cell.width);
      }
    },
  });

  return finalY(doc);
}
