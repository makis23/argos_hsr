# CLAUDE.md — apps/client (React frontend)

These rules apply to every screen and component in `apps/client`. The goal: anything you build looks like the rest of Argos and works in light and dark mode without extra effort. The root `CLAUDE.md` still applies (how to work, types, safety).

## Build screens from the kit
All UI comes from `@/components/ui`. The live catalogue is **Dev Tools → UI** (`/dev-tools/ui`): every component, its variants, a code snippet, when to use it, and accessibility notes, rendered in light and dark. Check it before building anything.

| You need | Use |
|---|---|
| Page structure | `Page`, `PageHeader` (title, description, filters), `PageToolbar` (run button, toggles), `Section` (titled block) |
| Client / website / date / comparison filters | `FilterPanel`, or `ClientSelector` / `WebsiteSelector` / `DateRangeSelector` from `@/modules/shared/` (see below) |
| An action | `Button`: `primary` once per area, `secondary` everyday, `soft` (grey) for Cancel, `ghost` low emphasis, `error` / `destructive` for deletes; `IconButton` for icon-only; `ButtonGroup` for joined buttons |
| A menu of actions | `DropdownMenu` + `DropdownMenuItem` |
| A text field | `FormField` + `Input` / `Textarea` / `SearchInput` |
| One value from a short list | `Dropdown` |
| One value from a long list (type to filter) | `Combobox` |
| Several values | `MultiSelect` |
| A date or a date range | `DatePicker`, `DateRangePicker` |
| On/off, yes/no, one of a few | `Toggle`, `Checkbox`, `RadioGroup` |
| A dialog | `Modal`; `ConfirmDialog` for "are you sure?" |
| A hint on hover | `WithTooltip` |
| Rows of data | `DataTable` (sorting, pagination, empty and loading states built in); the `Table` parts for custom layouts |
| A KPI with its change | `StatTile` |
| A chart | `ChartContainer` + Recharts, with `CHART_MARKS` and the `chart-series-*` colors (`@/components/ui/chart`) |
| Status labels | `Badge` |
| Errors, warnings, notices | `Alert` |
| Nothing to show / no results / failed | `EmptyState`, `NoResults`, `ErrorState` |
| Loading | `Spinner` (in a panel), `Skeleton` / `SkeletonText` (placeholder), `Progress` (known progress), `Loading` (full screen) |
| Collapsible sections, tabs | `Accordion`, `Tabs` |
| Copy to clipboard | `CopyButton` |

Don't write raw `<button>`, `<input>`, `<select>`, `<textarea>` or `<table>` in modules, and don't hand-roll modals (`fixed inset-0`) or spinners (`animate-spin`). Lint warns about these.

Every module screen has the same shape (Dev Tools → UI → Page Layout):

```tsx
<Page>
  <PageHeader title="SEM Summary" description="Google and Microsoft Ads performance by label">
    <FilterPanel bare />
    <PageToolbar>
      <Button leftIcon={<Play className="w-4 h-4" />} onClick={run} isLoading={loading}>Run Analysis</Button>
      <Toggle enabled={showComparison} onChange={setShowComparison} label="Show comparison" />
    </PageToolbar>
  </PageHeader>
  {error && <Alert variant="error">{error}</Alert>}
  <Section title="Performance by label">
    <DataTable keyField="id" data={rows} columns={columns} pageSize={20} />
  </Section>
</Page>
```

**If the kit is missing something**, add it to `components/ui`, not a one-off inside the module:
- colors only from tokens, variants with `cva`, a short JSDoc saying what it's for;
- export it from `components/ui/index.ts`;
- add a page for it to the showcase (`modules/dev-tools/ui/pages/`, registered in `registry.tsx`) and check both themes.
Change existing kit components additively: new optional props, never a renamed or removed one (about 120 files import the kit).

## Client and website filters
Every screen that picks a client or a website uses the shared selectors in `@/modules/shared/`, so all of Argos shows the same clients and websites:
- Uncontrolled (`<FilterPanel />`, `<ClientSelector />`) they read and write the app-wide selection (`BaseFiltersContext`, provided once in `App.tsx`). Read it with `useBaseFilters().state`. Don't add another `BaseFiltersProvider`: it would give the screen its own separate selection.
- Controlled (`value` + `onChange`) when the selection belongs to a form or a record (a time entry, a test draft).
- Narrow the list with `scope` instead of fetching your own: `{ requires: 'ga4' }` (only GA4 websites), `{ status: 'all' }` (inactive clients too), `entityTypes`; `filter` for module-specific rules; `valueKey="match_id"` when you store `clients.record_id`.
- Never call your own clients/websites endpoint for a picker. If the scope options don't cover your case, extend the shared endpoint (`apps/server/src/modules/shared/filters`) additively.

## Colors and dark mode
- **Use token classes only**: `text-text-primary`, `text-text-subtitle`, `bg-ui-background`, `bg-container-grey`, `border-border`, `text-brand-primary`… The full list, with light/dark values, is on the Colors page of the showcase. The source is `src/design-system/tokens.json`.
- **One class covers both themes.** Tokens switch on their own when ThemeContext toggles the theme. In new code, don't add `dark:` pairs (`dark:text-text-primary-dark`); older files have them and they still work.
- **Never use hex values or Tailwind palette colors** (`#346ED9`, `bg-gray-100`, `text-blue-600`, `bg-[#F7F7F7]`). Lint warns about these. A color the tokens don't have is a new token in `tokens.json` ([light, dark]), not a hex in a component.
- Semantic text on its own tint (e.g. warning text on `bg-container-warning-muted`) uses the `-strong` steps: `text-text-warning-strong`, `text-text-success-strong`, `text-text-error-strong`, `text-text-info-strong`.
- **Charts and other code that needs a color value**: `const colors = useThemeColors()` from `@/design-system/tokens`, or `rgb(var(--ds-<group>-<key>))`. Series colors: `CHART_SERIES` / `chart-series-1…6`.
- Don't read `useTheme()` to choose classes. ThemeContext only owns the toggle.
- Check your screen in both themes before you call it done.

## Type, spacing, icons
- Text sizes: `text-heading-md` (page titles), `text-body-md` (section titles), `text-body-sm` (default), `text-body-xs` (captions). Inter is the default font; you don't need `font-inter`.
- Spacing: `p-md-2`, `gap-sm`, `space-y-md-2`… (4px `xxs` to 32px `xxxxxl`; see the Spacing page).
- Icons: `lucide-react`, 16px (`w-4 h-4`) or 14px, `strokeWidth={1.3}`, color `text-icon-control`.

## Other rules
- Call the API with `` `${env.API_URL}/api/...` `` (`import env from '@/config/env'`). Never hardcode a URL.
- Component `Props` and types used only inside one file stay in that file. Anything shared or matching an API response goes in `packages/types` (see the root CLAUDE.md).
- New modules: follow `docs/ADDING_MODULES.md`.
- Toasts: the app shell doesn't mount a `<Toaster />` yet, so use an `Alert` for feedback in modules.
- **Older modules don't follow these rules yet.** Don't copy their raw colors, hand-built tables or `dark:` pairs. When you change a file for a feature, write the new code the kit way, but don't restyle the rest of the file unless asked.

## Checking your work
Run from the **repo root** (the client folder's own eslint config doesn't have these rules):

```sh
pnpm exec eslint apps/client/src/path/to/your/files   # no new warnings in what you wrote
pnpm --filter @argos/client build                      # must pass
```

For a typecheck, run `cd apps/client && NODE_OPTIONS=--max-old-space-size=3500 pnpm exec tsc --noEmit -p tsconfig.json` (it takes a few minutes). The repo already has type errors, so check that none are in files you touched. If you changed `packages/types`, run `pnpm build:types` first.

Then open the screen with `pnpm dev` in light and dark mode.
