// apps/client/src/modules/admin/usage/usageTheme.ts
//
// Chart colours for the usage screens.
//
// Both columns are validated categorical palettes, not one palette with the
// dark one derived by flipping it. Adjacent-pair separation clears the CVD and
// normal-vision floors in both modes; three light slots sit under 3:1 against
// the light surface, which is why every chart here ships a legend and the
// adoption table underneath it rather than relying on colour alone.

export const USAGE_SERIES_LIGHT = [
  '#2a78d6', // blue
  '#eb6834', // orange
  '#1baf7a', // aqua
  '#eda100', // yellow
  '#e87ba4', // magenta
  '#008300', // green
  '#4a3aa7', // violet
] as const;

export const USAGE_SERIES_DARK = [
  '#3987e5',
  '#d95926',
  '#199e70',
  '#c98500',
  '#d55181',
  '#008300',
  '#9085e9',
] as const;

/** Everything past the last categorical slot. Neutral, never a generated hue. */
export const USAGE_OTHER_LIGHT = '#8a8f98';
export const USAGE_OTHER_DARK = '#9aa0aa';

/** The chart surface, which is also the colour of the gap between stacked bands. */
export const USAGE_SURFACE_LIGHT = '#ffffff';
export const USAGE_SURFACE_DARK = '#111827';

export const USAGE_OTHER_SLUG = '__other__';
export const USAGE_OTHER_LABEL = 'Other';

const MAX_SERIES = USAGE_SERIES_LIGHT.length;

export interface UsageSeries {
  slug: string;
  label: string;
  color: string;
}

/**
 * Assign a colour to every module, once.
 *
 * Keyed off the module list sorted by slug, never off how much each module was
 * used. Ranking by usage would repaint every surviving band whenever the date
 * range changed, so a module's colour would stop meaning that module.
 *
 * Past the seventh module the remainder folds into one neutral "Other" band.
 * Generating an eighth hue would put two colours on screen that a colourblind
 * reader cannot separate; the adoption table below the chart still lists every
 * module with its exact hours.
 */
export function buildSeries(
  moduleSlugs: string[],
  moduleNames: Record<string, string>,
  isDark: boolean,
): { series: UsageSeries[]; colorFor: (slug: string) => string; foldedSlugs: Set<string> } {
  const palette = isDark ? USAGE_SERIES_DARK : USAGE_SERIES_LIGHT;
  const otherColor = isDark ? USAGE_OTHER_DARK : USAGE_OTHER_LIGHT;

  const ordered = [...new Set(moduleSlugs)].sort((a, b) => a.localeCompare(b));
  const named = ordered.slice(0, MAX_SERIES);
  const folded = new Set(ordered.slice(MAX_SERIES));

  const series: UsageSeries[] = named.map((slug, index) => ({
    slug,
    label: moduleNames[slug] ?? slug,
    color: palette[index] ?? otherColor,
  }));

  if (folded.size > 0) {
    series.push({ slug: USAGE_OTHER_SLUG, label: USAGE_OTHER_LABEL, color: otherColor });
  }

  const byslug = new Map(series.map((s) => [s.slug, s.color]));
  const colorFor = (slug: string): string =>
    byslug.get(folded.has(slug) ? USAGE_OTHER_SLUG : slug) ?? otherColor;

  return { series, colorFor, foldedSlugs: folded };
}

/** Round hours for display without pretending to a precision we do not have. */
export function formatHours(hours: number): string {
  if (hours >= 10) return `${Math.round(hours)}h`;
  if (hours >= 1) return `${hours.toFixed(1)}h`;
  return `${Math.round(hours * 60)}m`;
}

export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/** "2 hours ago", "yesterday". Coarse on purpose; this is not a precise clock. */
export function formatRelative(iso: string | null): string {
  if (!iso) return 'never';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return 'never';
  const minutes = Math.round((Date.now() - then) / 60000);
  if (minutes < 2) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days} days ago`;
  return new Date(iso).toISOString().slice(0, 10);
}
