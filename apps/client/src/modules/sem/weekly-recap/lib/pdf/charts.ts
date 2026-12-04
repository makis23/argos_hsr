// apps/client/src/modules/sem/weekly-recap/lib/pdf/charts.ts
import html2canvas from 'html2canvas';
import { ControlChartMetricKey, RecapPdfPlot } from '@argos/types';

/**
 * Rasterizes the control chart plots that are currently on screen.
 *
 * Only the plots. Everything around them — the metric name, the cause chip, the current
 * and mean figures, the fired rule labels — is redrawn as real text from the payload, so
 * this deliberately captures the smallest node that has to be a picture. Each plot is
 * marked with data-pdf-plot in ControlChartPanel; a plot that is not on screen (the panel
 * is unavailable, or history has never been backfilled) simply yields no entry.
 */
const SCALE = 3;

export async function capturePlots(root: HTMLElement): Promise<RecapPdfPlot[]> {
  // Inter arrives from a CDN. Capturing before it resolves renders the axis labels in a
  // fallback serif, which is obvious beside the Helvetica the rest of the document uses.
  await document.fonts.ready;

  const nodes = Array.from(root.querySelectorAll<HTMLElement>('[data-pdf-plot]'));

  const plots: RecapPdfPlot[] = [];
  for (const node of nodes) {
    const key = node.dataset.pdfPlot as ControlChartMetricKey | undefined;
    if (!key) continue;

    const rect = node.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;

    const canvas = await html2canvas(node, {
      scale: SCALE,
      backgroundColor: '#FFFFFF',
      logging: false,
      useCORS: true,
      // The document is printed light whatever the app is set to, so the clone loses the
      // dark class before any of its styles are read. Dropping it on the cloned root
      // rather than the cloned node is what makes the token classes inside resolve light.
      onclone: (clonedDoc) => {
        clonedDoc.documentElement.classList.remove('dark');
        // The plot draws its strokes with currentColor against Tailwind text-* classes,
        // which html2canvas resolves fine — but SVG text carries no explicit family, and
        // without one it falls back to serif inside the clone.
        clonedDoc.querySelectorAll('svg text').forEach((t) => {
          if (!t.getAttribute('font-family')) t.setAttribute('font-family', 'Helvetica, sans-serif');
        });
      },
    });

    plots.push({
      key,
      // Measured, not taken from the SVG viewBox: the plot is drawn with
      // preserveAspectRatio="none" and stretches to its box, so the viewBox ratio and the
      // on-screen ratio are not the same number.
      aspect: rect.width / rect.height,
      dataUrl: canvas.toDataURL('image/png'),
    });
  }

  return plots;
}
