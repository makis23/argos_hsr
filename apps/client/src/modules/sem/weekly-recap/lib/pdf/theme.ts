// apps/client/src/modules/sem/weekly-recap/lib/pdf/theme.ts

/**
 * The print palette and page geometry for the recap PDF.
 *
 * Light tokens only, taken from docs/DESIGN_SYSTEM.txt. A drawn document has no theme to
 * follow — it is ink on white — so the dark palette has no counterpart here and the app's
 * current theme is deliberately ignored.
 *
 * Colours are RGB triples rather than hex because that is the form jsPDF's setTextColor
 * and setFillColor take; converting at every call site would be noise.
 */
export const INK = {
  primary: [1, 3, 7],
  subtitle: [88, 101, 125],
  brand: [52, 110, 217],
  success: [40, 146, 83],
  warning: [168, 143, 28],
  error: [215, 34, 37],
  white: [255, 255, 255],
} as const;

export const FILL = {
  white: [255, 255, 255],
  grey: [247, 247, 247],
  infoMuted: [237, 243, 255],
  warningMuted: [255, 252, 238],
  border: [226, 229, 237],
} as const;

/**
 * Helvetica, not Inter.
 *
 * Inter reaches the app from the Google Fonts CDN as woff2, which jsPDF cannot embed — it
 * needs a TTF converted to base64 and bundled, several hundred kilobytes for a fidelity
 * difference of a few glyph shapes. Helvetica is jsPDF's built-in neo-grotesque and the
 * nearest match at zero cost.
 */
export const FONT = 'helvetica';

/**
 * A4 landscape, in points.
 *
 * Landscape because the account summary carries eleven columns; in portrait they compress
 * to the point where '$1,234,567' wraps mid-number.
 */
export const PAGE = {
  format: 'a4' as const,
  orientation: 'landscape' as const,
  unit: 'pt' as const,
  width: 841.89,
  height: 595.28,
  margin: 36,
};

/** Usable width between the margins. */
export const CONTENT_WIDTH = PAGE.width - PAGE.margin * 2;

export const TYPE = {
  title: 16,
  heading: 11,
  subtitle: 8,
  body: 8,
  table: 7.5,
  tableChange: 6.5,
  note: 7,
  footer: 7,
};
