// apps/client/src/design-system/tokens.ts
import { useTheme } from '@/contexts/ThemeContext';
import tokens from './tokens.json';

/**
 * Design token colors as hex values, for code that can't use Tailwind classes
 * (Recharts props, canvas, inline SVG). Everywhere else use the classes, e.g.
 * `text-text-primary` or `bg-container-grey`, which switch with the theme on their own.
 *
 *   const colors = useThemeColors();
 *   <Line stroke={colors.brand.primary} />
 */

const { colors } = tokens;

function resolve(index: 0 | 1) {
  return Object.fromEntries(
    Object.entries(colors).map(([group, entries]) => [
      group,
      Object.fromEntries(Object.entries(entries).map(([key, values]) => [key, values[index]])),
    ]),
  ) as { [G in keyof typeof colors]: { [K in keyof (typeof colors)[G]]: string } };
}

const LIGHT = resolve(0);
const DARK = resolve(1);

/** Token colors for the current theme; re-renders when ThemeContext switches theme. */
export function useThemeColors() {
  const { theme } = useTheme();
  return theme === 'dark' ? DARK : LIGHT;
}
