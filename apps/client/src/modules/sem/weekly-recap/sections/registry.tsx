// apps/client/src/modules/sem/weekly-recap/sections/registry.tsx
import React from 'react';
import jsPDF from 'jspdf';
import {
  AccountSummaryBlock,
  ControlChartResult,
  DEFAULT_PRIMARY_BREAKDOWN, DEFAULT_SECONDARY_BREAKDOWN,
  ProductPerformanceBlock,
  RecapPdfPlot,
  RecapSectionId, RecapSectionRequest, RecapSectionResult,
  WeeklyRecapPayload,
} from '@argos/types';
import {
  drawControlChart,
  drawControlChartFallback,
  drawNotes,
  drawProductPerformanceTables,
} from '../lib/pdf/recapPdf';
import { drawAccountSummary } from '../lib/pdf/tables';
import AccountSummarySection from './AccountSummarySection';
import ControlChartSection from './ControlChartSection';
import ProductPerformanceSection, {
  ProductPerformanceOptionsEditor,
} from './ProductPerformanceSection';
import StatBulletsSection from './StatBulletsSection';
import { OptionsEditorProps, SectionRenderProps } from './types';

interface PdfDrawContext {
  meta: WeeklyRecapPayload['meta'];
  notes: WeeklyRecapPayload['notes'];
  /**
   * The rendered report element, and the control chart's rasterized plots.
   *
   * Passed to every section because the control chart is the one section whose output is
   * not fully in the payload — its plots are captured from live DOM. Sections that draw
   * purely from payload data ignore both. Tracked as statbid/argos#1011.
   */
  root: HTMLElement;
  plots: RecapPdfPlot[];
}

export interface SectionUiEntry {
  /** Checkbox label and section heading. */
  label: string;
  /** One line under the checkbox, saying what the section reports. */
  description: string;
  /** Section card subtitle. Receives the payload meta so it can name the period. */
  subtitle?: (meta: { websiteName: string; weekStart: string; weekEnd: string }) => string;
  Renderer: React.FC<SectionRenderProps>;
  OptionsEditor?: React.FC<OptionsEditorProps>;
  /** A fresh request for this section, used when the user ticks its box. */
  defaultRequest: () => RecapSectionRequest;
  /**
   * False for sections the export deliberately omits. Checked before the heading is drawn,
   * so an omitted section leaves no dangling title in the document.
   */
  inPdf: boolean;
  /**
   * True only for the section whose `drawPdf` draws its own subtitle-styled line right
   * after the heading (product-performance's data-derived period line, which the heading
   * itself cannot draw because only the section result knows periodStart/periodEnd).
   * Tells the export loop to reserve page-break headroom for that line even though the
   * heading call carries no `subtitle` text of its own.
   */
  pdfHeadingReservesSubtitle?: boolean;
  /** Draws the section into the document and returns the new cursor Y. */
  drawPdf: (doc: jsPDF, section: RecapSectionResult, cursor: number, ctx: PdfDrawContext) => number;
  /**
   * False for sections that must never go out on a schedule. Stat bullets are a working
   * artefact: they exist so a person pastes them into an LLM and READS the narrative before
   * a client does, and the prompt itself cannot guarantee against invented causes. A
   * scheduled send has nobody in that loop.
   */
  schedulable: boolean;
}

export const SECTION_UI: Record<RecapSectionId, SectionUiEntry> = {
  'account-summary': {
    label: 'Account Summary',
    description: 'Channel performance for the week, against the same week last year.',
    // Website only: the client name is redundant beside it on this line, and on most
    // accounts the two read as the same word repeated.
    subtitle: (m) =>
      `${m.websiteName} — ${m.weekStart} to ${m.weekEnd}. The figure beneath each value is ` +
      'the change versus the same week last year.',
    Renderer: AccountSummarySection,
    defaultRequest: () => ({ id: 'account-summary' }),
    inPdf: true,
    drawPdf: (doc, section, cursor, ctx) => {
      const data = section.data as AccountSummaryBlock | null;
      if (!data) return cursor;
      const y = drawAccountSummary(doc, data.rows, cursor);
      return drawNotes(doc, ctx.notes, 'account-summary', y);
    },
    schedulable: true,
  },
  'product-performance': {
    label: 'Product Performance',
    description: 'Trailing four weeks of shopping performance, grouped by your chosen breakdowns.',
    // No subtitle here: the period line is rendered by the section itself, because only
    // the section can see periodStart/periodEnd from its own data.
    Renderer: ProductPerformanceSection,
    OptionsEditor: ProductPerformanceOptionsEditor,
    defaultRequest: () => ({
      id: 'product-performance',
      options: {
        primaryBreakdown: DEFAULT_PRIMARY_BREAKDOWN,
        secondaryBreakdown: DEFAULT_SECONDARY_BREAKDOWN,
      },
    }),
    inPdf: true,
    pdfHeadingReservesSubtitle: true,
    drawPdf: (doc, section, cursor, ctx) => {
      const data = section.data as ProductPerformanceBlock | null;
      if (!data) return cursor;
      const y = drawProductPerformanceTables(doc, data, cursor);
      return drawNotes(doc, ctx.notes, 'product-performance', y);
    },
    schedulable: true,
  },
  'control-chart': {
    label: 'Control Chart',
    description: 'Statistical process control over the trailing weekly series.',
    Renderer: ControlChartSection,
    defaultRequest: () => ({ id: 'control-chart' }),
    inPdf: true,
    drawPdf: (doc, section, cursor, ctx) => {
      const data = section.data as ControlChartResult | null;
      const y = data ? drawControlChart(doc, data, ctx.plots, cursor) : drawControlChartFallback(doc, cursor);
      return drawNotes(doc, ctx.notes, 'control-chart', y);
    },
    schedulable: true,
  },
  'stat-bullets': {
    label: 'Stat Bullets',
    description: 'A pasteable figure dump plus the prompt that turns it into client narrative.',
    subtitle: () =>
      'Copy prompt + data, paste it into a fresh Claude session, and it will write the ' +
      'Channel Performance narrative from these figures. Use a new session each week so ' +
      'nothing carries over from the last one. Read what comes back before it goes to the ' +
      'client — the prompt forbids invented causes, but it cannot guarantee them away.',
    Renderer: StatBulletsSection,
    defaultRequest: () => ({ id: 'stat-bullets' }),
    // The exported document deliberately stops before the bullets: the narrative prompt is
    // a working instruction for whoever runs the report, not part of what goes to a client.
    inPdf: false,
    drawPdf: (_doc, _section, cursor) => cursor,
    schedulable: false,
  },
};
