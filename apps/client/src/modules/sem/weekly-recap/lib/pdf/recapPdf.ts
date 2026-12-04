// apps/client/src/modules/sem/weekly-recap/lib/pdf/recapPdf.ts
import jsPDF from 'jspdf';
import {
  ControlChartMetric,
  ControlChartResult,
  MethodologyNote,
  ProductPerformanceBlock,
  RecapPdfPlot,
  RecapSectionId,
  WeeklyRecapPayload,
} from '@argos/types';
import { metricValue } from '../format';
import { SECTION_UI } from '../../sections/registry';
import { capturePlots } from './charts';
import { drawProductTable } from './tables';
import { CONTENT_WIDTH, FILL, FONT, INK, PAGE, TYPE } from './theme';

/**
 * Builds the weekly recap as a PDF document.
 *
 * Everything above the Stat Bullets section, and nothing below it: the narrative prompt is
 * a working instruction for whoever runs the recap, not part of what goes to a client.
 *
 * The document is drawn, not photographed. Headings, tables and methodology notes are laid
 * out as real type from the payload, so the text is selectable and a product breakdown
 * running to hundreds of rows paginates properly. The only bitmaps are the control chart
 * plots, which are captured from the page because they carry HTML axis labels positioned
 * over an SVG and cannot be redrawn from the payload alone.
 */

/** Space reserved at the foot of every page for the running footer. */
const FOOTER_HEIGHT = 18;
const BOTTOM_LIMIT = PAGE.height - PAGE.margin - FOOTER_HEIGHT;

type Rgb = readonly [number, number, number];

const setInk = (doc: jsPDF, c: Rgb): void => {
  doc.setTextColor(c[0], c[1], c[2]);
};
const setFill = (doc: jsPDF, c: Rgb): void => {
  doc.setFillColor(c[0], c[1], c[2]);
};

/** Moves to a fresh page when `needed` points will not fit below `y`. */
function ensure(doc: jsPDF, y: number, needed: number): number {
  if (y + needed <= BOTTOM_LIMIT) return y;
  doc.addPage();
  return PAGE.margin;
}

/** One line of subtitle-styled text, wrapped to the content width. Shared by section
 * headings and by the product-performance table's data-derived period line, so both read
 * identically even though only the heading owns the surrounding title.
 */
function drawSubtitleLine(doc: jsPDF, text: string, y: number): number {
  doc.setFont(FONT, 'normal');
  doc.setFontSize(TYPE.subtitle);
  setInk(doc, INK.subtitle);
  const lines = doc.splitTextToSize(text, CONTENT_WIDTH);
  doc.text(lines, PAGE.margin, y + TYPE.subtitle);
  return y + lines.length * (TYPE.subtitle * 1.25) + 3;
}

/**
 * Draws one section heading, with its optional subtitle line beneath it.
 *
 * `opts.reserveSubtitle` reserves the same page-break headroom as a heading whose subtitle
 * text this function itself draws, for a caller that draws that subtitle-styled line in a
 * separate call afterwards (product-performance's data-derived period line — see
 * `drawProductPerformanceTables`). Without it, the heading could land at the bottom of a
 * page with its "subtitle" stranded at the top of the next one, which the old single-call
 * `drawHeading` never allowed.
 */
export function drawSectionHeading(
  doc: jsPDF,
  title: string,
  subtitle: string | undefined,
  y: number,
  opts?: { reserveSubtitle?: boolean }
): number {
  const reserveSubtitle = subtitle !== undefined || Boolean(opts?.reserveSubtitle);
  let cursor = ensure(doc, y, reserveSubtitle ? 34 : 22);

  doc.setFont(FONT, 'bold');
  doc.setFontSize(TYPE.heading);
  setInk(doc, INK.primary);
  doc.text(title, PAGE.margin, cursor + TYPE.heading);
  cursor += TYPE.heading + 5;

  if (subtitle) {
    cursor = drawSubtitleLine(doc, subtitle, cursor);
  }

  return cursor + 4;
}

/**
 * The methodology notes for one section, with the markers the payload assigned. Markers are
 * global and shared with the stat-bullet block, so a note appearing under two sections
 * carries the same marker in both — reproduced here rather than renumbered per section.
 */
export function drawNotes(doc: jsPDF, notes: MethodologyNote[], section: RecapSectionId, y: number): number {
  const mine = notes.filter((note) => note.sections.includes(section));
  if (mine.length === 0) return y;

  let cursor = ensure(doc, y + 6, 20);

  doc.setDrawColor(FILL.border[0], FILL.border[1], FILL.border[2]);
  doc.setLineWidth(0.5);
  doc.line(PAGE.margin, cursor, PAGE.margin + CONTENT_WIDTH, cursor);
  cursor += 7;

  doc.setFont(FONT, 'normal');
  doc.setFontSize(TYPE.note);
  setInk(doc, INK.subtitle);

  for (const note of mine) {
    const lines = doc.splitTextToSize(`[${note.marker}] ${note.text}`, CONTENT_WIDTH);
    const height = lines.length * (TYPE.note * 1.3);
    cursor = ensure(doc, cursor, height);
    doc.text(lines, PAGE.margin, cursor + TYPE.note);
    cursor += height + 2;
  }

  return cursor;
}

function drawTitleBlock(doc: jsPDF, meta: WeeklyRecapPayload['meta']): number {
  let cursor = PAGE.margin;

  doc.setFont(FONT, 'bold');
  doc.setFontSize(TYPE.title);
  setInk(doc, INK.primary);
  doc.text('Weekly Recap', PAGE.margin, cursor + TYPE.title);
  cursor += TYPE.title + 6;

  doc.setFont(FONT, 'normal');
  doc.setFontSize(TYPE.body);
  setInk(doc, INK.subtitle);
  doc.text(`${meta.clientName} — ${meta.websiteName}`, PAGE.margin, cursor + TYPE.body);
  cursor += TYPE.body + 4;
  doc.text(
    `Week of ${meta.weekStart} to ${meta.weekEnd} · Generated ${meta.generatedAt}`,
    PAGE.margin,
    cursor + TYPE.body
  );
  cursor += TYPE.body + 8;

  doc.setDrawColor(INK.brand[0], INK.brand[1], INK.brand[2]);
  doc.setLineWidth(1.5);
  doc.line(PAGE.margin, cursor, PAGE.margin + CONTENT_WIDTH, cursor);

  return cursor + 12;
}

/** The data-quality warnings, in the amber box they wear on screen. */
function drawWarnings(doc: jsPDF, warnings: string[], y: number): number {
  if (warnings.length === 0) return y;

  doc.setFont(FONT, 'normal');
  doc.setFontSize(TYPE.body);
  const wrapped = warnings.map((w) => doc.splitTextToSize(`• ${w}`, CONTENT_WIDTH - 16));
  const textHeight = wrapped.reduce((sum, lines) => sum + lines.length * (TYPE.body * 1.3), 0);
  const boxHeight = textHeight + 14;

  const cursor = ensure(doc, y, boxHeight + 8);

  setFill(doc, FILL.warningMuted);
  doc.setDrawColor(INK.warning[0], INK.warning[1], INK.warning[2]);
  doc.setLineWidth(0.5);
  doc.rect(PAGE.margin, cursor, CONTENT_WIDTH, boxHeight, 'FD');

  setInk(doc, INK.warning);
  let textY = cursor + 7;
  for (const lines of wrapped) {
    doc.text(lines, PAGE.margin + 8, textY + TYPE.body);
    textY += lines.length * (TYPE.body * 1.3);
  }

  return cursor + boxHeight + 12;
}

/* ---------------------------------------------------------------------- control chart */

const CAUSE_LABEL: Record<ControlChartMetric['cause'], string> = {
  special: 'Special Cause',
  common: 'Common Cause',
  'insufficient-history': 'Insufficient history',
};

const CAUSE_INK: Record<ControlChartMetric['cause'], Rgb> = {
  special: INK.error,
  common: INK.success,
  'insufficient-history': INK.subtitle,
};

/** Height of the text block above a plot: title line, figures line, and any rule labels. */
function metricHeaderHeight(hasRules: boolean): number {
  return TYPE.body + 4 + TYPE.note + 4 + (hasRules ? TYPE.note + 3 : 0);
}

/**
 * One metric: its heading, figures and fired rules as text, with the captured plot beneath.
 *
 * Only the plot is an image. The metric name, the cause verdict, the current and mean
 * values and the rule labels are all redrawn from the payload, so they stay selectable and
 * legible at any zoom rather than softening with the bitmap.
 */
function drawMetric(
  doc: jsPDF,
  metric: ControlChartMetric,
  plot: RecapPdfPlot | undefined,
  windowTo: string,
  x: number,
  y: number,
  width: number
): number {
  // Only the reported week's rules belong in the verdict line — metric.signals spans the
  // whole chart window, and unscoped it would claim every rule that ever fired as this
  // week's finding.
  const ruleLabels = Array.from(
    new Set(metric.signals.filter((s) => s.weekStart === windowTo).map((s) => s.label))
  );
  const showRules = metric.cause === 'special' && ruleLabels.length > 0;
  let cursor = y;

  doc.setFont(FONT, 'bold');
  doc.setFontSize(TYPE.body);
  setInk(doc, INK.primary);
  doc.text(metric.label, x, cursor + TYPE.body);

  doc.setFont(FONT, 'normal');
  doc.setFontSize(TYPE.note);
  setInk(doc, CAUSE_INK[metric.cause]);
  doc.text(CAUSE_LABEL[metric.cause], x + width, cursor + TYPE.body, { align: 'right' });
  cursor += TYPE.body + 4;

  const insufficient = metric.cause === 'insufficient-history';
  doc.setFontSize(TYPE.note);
  setInk(doc, INK.subtitle);
  doc.text(
    `Current ${metricValue(metric.current, metric.format)} · ` +
      `Mean ${insufficient ? '-' : metricValue(metric.mean, metric.format)}`,
    x,
    cursor + TYPE.note
  );
  cursor += TYPE.note + 4;

  if (showRules) {
    setInk(doc, INK.error);
    doc.text(doc.splitTextToSize(ruleLabels.join(', '), width)[0], x, cursor + TYPE.note);
    cursor += TYPE.note + 3;
  }

  if (plot) {
    const height = width / plot.aspect;
    doc.addImage(plot.dataUrl, 'PNG', x, cursor, width, height);
    cursor += height;
  }

  return cursor;
}

export function drawControlChart(
  doc: jsPDF,
  result: ControlChartResult,
  plots: RecapPdfPlot[],
  y: number
): number {
  let cursor = y;
  const plotFor = (metric: ControlChartMetric) => plots.find((p) => p.key === metric.key);

  if (result.provisionalWeek) {
    doc.setFont(FONT, 'normal');
    doc.setFontSize(TYPE.note);
    setInk(doc, INK.subtitle);
    doc.text('The latest point is a lag-based estimate and may still move.', PAGE.margin, cursor + TYPE.note);
    cursor += TYPE.note + 8;
  }

  // Conversion Value YOY is the headline metric and takes the full width; the rest sit
  // below it three across. Found rather than assumed to be first, so if it is ever dropped
  // from the payload everything still renders in the grid instead of leaving a gap.
  const lead = result.metrics.find((m) => m.key === 'cvYoy') ?? null;
  const rest = result.metrics.filter((m) => m !== lead);

  if (lead) {
    const plot = plotFor(lead);
    const plotHeight = plot ? CONTENT_WIDTH / plot.aspect : 0;
    const rules = lead.cause === 'special' && lead.signals.some((s) => s.weekStart === result.window.to);
    cursor = ensure(doc, cursor, metricHeaderHeight(rules) + plotHeight);
    cursor = drawMetric(doc, lead, plot, result.window.to, PAGE.margin, cursor, CONTENT_WIDTH) + 14;
  }

  const COLUMNS = 3;
  const GUTTER = 14;
  const cellWidth = (CONTENT_WIDTH - GUTTER * (COLUMNS - 1)) / COLUMNS;

  for (let i = 0; i < rest.length; i += COLUMNS) {
    const row = rest.slice(i, i + COLUMNS);
    // The whole row moves to the next page together — a chart split across the fold is
    // unreadable, and a half-row left behind reads as a different section.
    const rowHeight = row.reduce((tallest, metric) => {
      const plot = plotFor(metric);
      const rules =
        metric.cause === 'special' && metric.signals.some((s) => s.weekStart === result.window.to);
      const height = metricHeaderHeight(rules) + (plot ? cellWidth / plot.aspect : 0);
      return Math.max(tallest, height);
    }, 0);

    cursor = ensure(doc, cursor, rowHeight);
    row.forEach((metric, column) => {
      drawMetric(
        doc,
        metric,
        plotFor(metric),
        result.window.to,
        PAGE.margin + column * (cellWidth + GUTTER),
        cursor,
        cellWidth
      );
    });
    cursor += rowHeight + GUTTER;
  }

  return cursor;
}

/** The message drawn in place of the chart when the section is present but has no data
 * (snapshot history not yet provisioned for the website). */
export function drawControlChartFallback(doc: jsPDF, y: number): number {
  doc.setFont(FONT, 'normal');
  doc.setFontSize(TYPE.body);
  setInk(doc, INK.subtitle);
  const lines = doc.splitTextToSize(
    'Unavailable — snapshot history is not yet provisioned for this website.',
    CONTENT_WIDTH
  );
  doc.text(lines, PAGE.margin, y + TYPE.body);
  return y + lines.length * (TYPE.body * 1.3);
}

/* ------------------------------------------------------------------ product performance */

/**
 * The product-performance tables: a data-derived period line (the section owns its own
 * period, unlike the other sections' headings, because only the section result can see
 * periodStart/periodEnd), then each present breakdown table with its Google-only badge.
 */
export function drawProductPerformanceTables(doc: jsPDF, data: ProductPerformanceBlock, y: number): number {
  // `y` is drawSectionHeading's return value for a title-only heading: the cursor right
  // after the title line, plus its trailing 4pt pad (`cursor1 + 4`). The old exporter drew
  // this same period line as drawHeading's subtitle, landing it at `cursor1 + TYPE.subtitle`
  // — 4pt higher than `y` — before drawHeading added that same trailing pad once, after the
  // subtitle. Subtracting the pad here and re-adding it after reproduces that exact glyph
  // position and downstream cursor, instead of stacking a second 4pt pad on top of it.
  let cursor = drawSubtitleLine(doc, `Trailing 4 weeks, ${data.periodStart} to ${data.periodEnd}.`, y - 4) + 4;

  for (const table of [data.primary, data.secondary]) {
    if (!table) continue;
    // The Google-only badge belongs on the table itself, not only in the page warning, so
    // the figures are never read as both-platform totals by someone looking straight at them.
    const googleOnly = table.microsoft === 'unavailable' || table.microsoft === 'no-values';
    cursor = ensure(doc, cursor, 26);
    doc.setFont(FONT, 'bold');
    doc.setFontSize(TYPE.body);
    setInk(doc, INK.primary);
    doc.text(table.dimension, PAGE.margin, cursor + TYPE.body);
    if (googleOnly) {
      const offset = doc.getTextWidth(table.dimension) + 8;
      doc.setFont(FONT, 'normal');
      doc.setFontSize(TYPE.note);
      setInk(doc, INK.warning);
      doc.text('Google Ads only', PAGE.margin + offset, cursor + TYPE.body);
    }
    cursor = drawProductTable(doc, table, cursor + TYPE.body + 5) + 12;
  }

  return cursor;
}

/* --------------------------------------------------------------------------- footer */

function stampFooters(doc: jsPDF, meta: WeeklyRecapPayload['meta']): void {
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page);
    doc.setFont(FONT, 'normal');
    doc.setFontSize(TYPE.footer);
    setInk(doc, INK.subtitle);
    const baseline = PAGE.height - PAGE.margin + 6;
    doc.text(`${meta.websiteName} · Week of ${meta.weekStart}`, PAGE.margin, baseline);
    doc.text(`Page ${page} of ${pages}`, PAGE.margin + CONTENT_WIDTH, baseline, { align: 'right' });
  }
}

const slug = (s: string): string =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'website';

/* ----------------------------------------------------------------------------- entry */

/**
 * Renders the recap and hands the browser the finished file.
 *
 * `root` is the element wrapping the on-screen report; it is read only to find the control
 * chart plots to capture. Everything else comes from `payload`.
 */
export async function exportRecapPdf(root: HTMLElement, payload: WeeklyRecapPayload): Promise<void> {
  const hasChart = payload.sections.some((s) => s.id === 'control-chart' && s.data !== null);
  const plots = hasChart ? await capturePlots(root) : [];

  const doc = new jsPDF({
    orientation: PAGE.orientation,
    unit: PAGE.unit,
    format: PAGE.format,
    compress: true,
  });

  let cursor = drawTitleBlock(doc, payload.meta);
  cursor = drawWarnings(doc, payload.warnings, cursor);

  const ctx = { meta: payload.meta, notes: payload.notes, root, plots };
  let firstSection = true;
  for (const section of payload.sections) {
    const entry = SECTION_UI[section.id];
    // Stat bullets are a working artefact, not client-facing output, so they are skipped
    // here rather than drawn as an empty heading.
    if (!entry.inPdf) continue;

    // The 14pt gap the old fixed sequence put ahead of every heading but the first.
    if (!firstSection) cursor += 14;
    firstSection = false;

    // Section-level warnings print with the section, matching the page.
    cursor = drawWarnings(doc, section.warnings, cursor);
    cursor = drawSectionHeading(doc, entry.label, entry.subtitle?.(payload.meta), cursor, {
      reserveSubtitle: entry.pdfHeadingReservesSubtitle,
    });
    cursor = entry.drawPdf(doc, section, cursor, ctx);
  }

  stampFooters(doc, payload.meta);

  doc.save(`${slug(payload.meta.websiteName)}-weekly-recap-${payload.meta.weekStart}.pdf`);
}
