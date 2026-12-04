// apps/client/tailwind.config.cjs
const plugin = require('tailwindcss/plugin');
const { colors: tokens, shadows, radius, gradients } = require('./src/design-system/tokens.json');

// Each token becomes a CSS variable that ThemeContext's `dark` class switches, so
// `text-text-primary` is correct in both themes. The `-dark` names stay as fixed
// values so existing `dark:text-text-primary-dark` pairs render exactly as before.
// `.light` forces light values on a subtree (the UI showcase shows both themes side by side).
const varName = (group, key) => `--ds-${group}${key === 'DEFAULT' ? '' : `-${key}`}`;
const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(' ');

function themeColors() {
  const out = {};
  for (const [group, entries] of Object.entries(tokens)) {
    out[group] = {};
    for (const [key, [, dark]] of Object.entries(entries)) {
      const color = { DEFAULT: `rgb(var(${varName(group, key)}) / <alpha-value>)`, dark };
      if (key === 'DEFAULT') Object.assign(out[group], color);
      else out[group][key] = color;
    }
  }
  return out;
}

function themeVariables(index) {
  const vars = {};
  for (const [group, entries] of Object.entries(tokens))
    for (const [key, values] of Object.entries(entries)) vars[varName(group, key)] = channels(values[index]);
  return vars;
}

// Gradients reference color tokens by name, so they switch with the theme like any color.
function themeGradients() {
  const out = {};
  for (const [name, stops] of Object.entries(gradients)) {
    if (name.startsWith('$')) continue;
    const [from, to] = stops.map((token) => `rgb(var(--ds-${token}))`);
    out[`gradient-${name}`] = `linear-gradient(177.65deg, ${from} 21.84%, ${to} 125.45%)`;
  }
  return out;
}

/** @type {import('tailwindcss').Config} */
module.exports = {
	darkMode: 'class',
	content: [
	  "./src/**/*.{js,jsx,ts,tsx}",
	],
	theme: {
	  extend: {
		fontFamily: {
		  sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'Roboto', 'Helvetica', 'Arial', 'sans-serif'],
		  inter: ['Inter', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'Roboto', 'Helvetica', 'Arial', 'sans-serif'],
		  'instrument': ['"Instrument Sans"', 'sans-serif'],
		},
		colors: themeColors(),
		boxShadow: shadows,
		borderRadius: radius,
		backgroundImage: themeGradients(),
		keyframes: {
		  'accordion-down': { from: { height: '0' }, to: { height: 'var(--radix-accordion-content-height)' } },
		  'accordion-up': { from: { height: 'var(--radix-accordion-content-height)' }, to: { height: '0' } },
		  'progress-slide': { '0%': { transform: 'translateX(-100%)' }, '100%': { transform: 'translateX(300%)' } },
		},
		animation: {
		  'accordion-down': 'accordion-down 200ms ease-out',
		  'accordion-up': 'accordion-up 200ms ease-out',
		},
		fontSize: {
		  'body-xs': ['12px', { lineHeight: '1.5', fontWeight: '400' }],
		  'body-sm': ['14px', { lineHeight: '1.5', fontWeight: '400' }],
		  'body-md': ['16px', { lineHeight: '1.5', fontWeight: '400' }],
		  'heading-md': ['18px', { lineHeight: '1.4', fontWeight: '500' }],
		},
		spacing: {
		  'xxs': '4px',
		  'xs': '6px',
		  'sm': '8px',
		  'md': '10px',
		  'md-2': '12px',
		  'lg': '14px',
		  'lg-2': '16px',
		  'lg-3': '18px',
		  'xl': '20px',
		  'xxl': '22px',
		  'xxxl': '24px',
		  'xxxxl': '28px',
		  'xxxxxl': '32px',
		},
	  },
	},
	plugins: [
	  require('tailwindcss-animate'),
	  plugin(({ addBase }) => addBase({ ':root, .light': themeVariables(0), '.dark': themeVariables(1) })),
	],
  }