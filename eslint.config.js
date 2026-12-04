// eslint.config.js (project root)
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactPlugin from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';

// Codebase standards. These are warnings, not errors, so files that still carry old
// patterns can be committed while they are cleaned up module by module.
const SHARED_TYPES_MESSAGE =
  'Shared types belong in packages/types. Only component Props and types used by this file alone stay here.';
const NO_EXPORTED_TYPES = [
  { selector: 'ExportNamedDeclaration > TSInterfaceDeclaration[id.name!=/Props$/]', message: SHARED_TYPES_MESSAGE },
  { selector: 'ExportNamedDeclaration > TSTypeAliasDeclaration[id.name!=/Props$/]', message: SHARED_TYPES_MESSAGE },
];
const DESIGN_TOKENS_MESSAGE =
  'Use a design token class (e.g. text-text-primary, bg-container-grey; one class covers light and dark), not raw palette colors or hex values. Tokens: apps/client/src/design-system/tokens.json.';
const RAW_COLOR =
  '/\\b(bg|text|border|ring|fill|stroke|from|via|to|divide|outline|placeholder)-(gray|slate|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-[0-9]{2,3}\\b|-\\[#[0-9a-fA-F]{3,8}\\]/';
const NO_RAW_COLORS = [
  { selector: `Literal[value=${RAW_COLOR}]`, message: DESIGN_TOKENS_MESSAGE },
  { selector: `TemplateElement[value.raw=${RAW_COLOR}]`, message: DESIGN_TOKENS_MESSAGE },
];
// Native controls the kit replaces. Input types the kit has no component for stay allowed.
const KIT_ELEMENTS = {
  button: 'Button or IconButton',
  select: 'Dropdown or MultiSelect',
  textarea: 'Textarea',
  table: 'DataTable (or the Table parts)',
};
const NO_RAW_ELEMENTS = [
  ...Object.entries(KIT_ELEMENTS).map(([tag, use]) => ({
    selector: `JSXOpeningElement[name.name='${tag}']`,
    message: `Use ${use} from @/components/ui instead of <${tag}>, so it follows the design system and dark mode.`,
  })),
  {
    selector: "JSXOpeningElement[name.name='input']:not(:has(JSXAttribute[name.name='type'][value.value=/^(date|datetime-local|month|time|file|hidden|range|color)$/]))",
    message: 'Use Input, Checkbox, Radio or Toggle from @/components/ui instead of <input>, so it follows the design system and dark mode.',
  },
];

export default tseslint.config(
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/.turbo/**'],
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    settings: {
      react: {
        version: 'detect',
      },
    },
    plugins: {
      react: reactPlugin,
      'react-hooks': reactHooks,
    },
    rules: {
      ...reactPlugin.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          ignoreRestSiblings: true,
          destructuredArrayIgnorePattern: '^_',
        },
      ],
      'react/react-in-jsx-scope': 'off',
      '@typescript-eslint/explicit-function-return-type': 'off',
      '@typescript-eslint/explicit-module-boundary-types': 'off',
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },
  {
    files: ['apps/server/src/**/*.ts'],
    rules: {
      'no-console': 'warn', // use log.* from src/utils/log.ts
      'no-restricted-syntax': ['warn', ...NO_EXPORTED_TYPES],
    },
  },
  {
    files: ['apps/client/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': ['warn', ...NO_EXPORTED_TYPES, ...NO_RAW_COLORS, ...NO_RAW_ELEMENTS],
    },
  },
  {
    // Kit components export their own API types (ButtonVariant, DataTableColumn), like Props.
    files: ['apps/client/src/components/ui/**'],
    rules: {
      'no-restricted-syntax': ['warn', ...NO_RAW_COLORS],
    },
  },
  {
    // Module augmentation and ambient declarations have to live in the app.
    files: ['**/*.d.ts', 'apps/server/src/types/**'],
    rules: {
      'no-restricted-syntax': 'off',
    },
  },
  {
    files: ['**/*.d.ts', '**/types/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unused-vars': 'off',
      'no-unused-vars': 'off',
    },
  },
  {
    files: ['**/__tests__/**/*', '**/*.{spec,test}.*'],
    languageOptions: {
      globals: {
        jest: true,
        describe: true,
        it: true,
        expect: true,
        beforeEach: true,
        afterEach: true,
      },
    },
  },
);