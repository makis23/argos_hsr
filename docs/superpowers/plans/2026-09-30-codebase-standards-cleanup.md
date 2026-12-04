# Codebase standards cleanup: handoff (2026-09-30)

Context for continuing this work in a new chat. Start by reading this file, then `apps/client/CLAUDE.md` and `docs/DESIGN_SYSTEM.txt`.

## The idea

The root `CLAUDE.md` was written so that non-programmers' LLMs would build alerts from one template. Now it's too strict and out of date for general work, and parts of it are wrong (for example "Use ThemeContext" and `DesignSystem.txt`). The plan is to replace it with a leaner set of rules based on Karpathy's four principles (think before coding, simplicity first, surgical changes, goal-driven execution), plus nested CLAUDE.md files per area.

Before rewriting the rules, the code debt they describe is being cleaned up, so the new rules can describe how the code actually works. The main goal for the frontend is real standardization: a screen an LLM builds from the kit comes out matching Figma and works in dark mode without extra effort. ab-testing was the example of the failure: 0 tokens, and dark mode in only 2 of 19 files.

## Working rules agreed with Ruben

- **One branch for everything:** `chore/codebase-standards-cleanup`. Branch names don't mention phases.
- **Never commit.** Ruben reviews the uncommitted working tree. Do one step at a time, and only when he says go.
- **Out of scope:**
  - The jobs folders (`apps/server/src/jobs`, `apps/server/src/modules/jobs`): Ruben is refactoring them.
  - `tokenRefreshService.ts`.
  - The R API consumers.
  - `dailyCosV3Utils.ts`.
  - The Slack rules (they wait for the checks platform).
- **Shared files:** `env.ts` edits are approved. `database.ts`, `passport.ts`, `authService.ts`, `sessionService.ts`, `googleAdsAuth.ts` and `config/types.ts` have not been touched; ask before changing them.
- **Types:** shared types, API shapes, and anything used by more than one file go in `packages/types`. Component `Props`, types used only inside one file, and kit component API types (in `components/ui`) stay local.
- **Logging:** use `log.*` from `apps/server/src/utils/log.ts`, never `console.*` in new code.
- **Root CLAUDE.md:** Ruben considers it outdated. Don't follow its old rules (no-tsc, file-header comments and so on). It gets rewritten in Phase 5.

## Status

| Phase | What | Status |
|---|---|---|
| 1 | Quick fixes: removed `DATA_DB_*` / `POOLAROO_DB_*` from `env.ts`, `app.yaml`, `.env.example` and README; deleted `mockData.ts` and `statbidMessageLogger.ts` (and the `@google-cloud/logging` dependency); `MondayTasksPage` uses `env.API_URL` | Done |
| 2 | Logger `apps/server/src/utils/log.ts`; removed shadowed/duplicate types (43 files) and moved client/server duplicates into `packages/types`; lint rules (all `warn`) | Done |
| 3.2 | Tokens: `apps/client/src/design-system/tokens.json` is the source; Tailwind turns each color into a CSS variable `--ds-*` (light on `:root, .light`, dark on `.dark`), so one class covers both themes; `useThemeColors()` in `design-system/tokens.ts` for charts; `cn()` knows the custom scales | Done |
| 3.3 | Kit rebuilt in `apps/client/src/components/ui` (see the table in `apps/client/CLAUDE.md`); app screens moved to `components/app`; unused shadcn files deleted | Done |
| 3.4 | Showcase `modules/dev-tools/ui` (Dev Tools → UI) renders the real kit in light and dark panels side by side | Done |
| 3.5 | Lint warning for native `<button>`, `<input>`, `<select>`, `<textarea>` and `<table>` outside the kit; draft `apps/client/CLAUDE.md` | Done |
| 3.6 | ab-testing pilot: its `tokens.ts` points at `--ds-*` variables; color attributes moved into `style`; its local `Button`/`Modal`/`StatusBadge` wrap the kit; the PDF export resolves `var()` and forces the light theme | Done (colors). Native elements still to do |
| 3.7 | `docs/DESIGN_SYSTEM.txt` rewritten; color tables generated from `tokens.json` | Done |
| 4 | Checkable batches: 245 types moved to `packages/types` and 48 un-exported; 2,549 `console.*` → `log.*`; 7 `process.env` reads → `env.ts` | Done |
| 4 | Client colors (~1,800 warnings) and native elements (~1,050) | **Next** |
| 3.8 | Kit restyled to the validated look from PR #1143 (his visuals, our props and tokens); his-only components added; showcase rebuilt on his pages + Filter Panel, Colors, Page Layout, Data Table, Modal, Menus | Done |
| 3.9 | Shared client/website filters rebuilt on the kit, `FilterScope` on the shared endpoint; ab-testing, revenue-synthesis, test-api-calls, time and forecasts moved onto them | Done |
| 5 | Root `CLAUDE.md` rewritten (Karpathy principles, the migration rule, where things go, safety rules, how to verify); `apps/client/CLAUDE.md`, `SHARED_FILTERS.md`, `DESIGN_SYSTEM.txt` updated | Done. Nested alerts CLAUDE.md waits for the jobs refactor and checks platform |

## Next steps (proposed to Ruben, not yet approved)

1. **Client colors, one module at a time.** A codemod collapses raw palette classes and their `dark:` pairs into single token classes (`text-gray-900 dark:text-gray-100` → `text-text-primary`). Ruben reviews each module visually before the next. Suggested order: time (623 color warnings), dev-tools (418), sem (248), clients (165).
2. **Native elements, screen by screen,** starting with ab-testing's ~45 buttons, 10 inputs, 9 tables and 5 selects. Swapping in kit components changes layout, so each screen needs a visual check.
3. **Waiting on Ruben's decision:** delete the dead files `apps/client/src/types/client-management.ts`, and ab-testing's `components/AbTestingResults.tsx`, `components/CsvDataTable.tsx` and `components/AbTestingDateRangeSelector.tsx`. They have no importers, and they hold all remaining ab-testing raw-color warnings.
4. **Phase 5:** rewrite the root CLAUDE.md.

## How changes are verified (reuse this)

- **Typecheck against a baseline.** Record the error list before a change and compare after; the repo already has errors. Baselines: server **35**, client **96**, server declaration build **0**.
  - Server: `cd apps/server && NODE_OPTIONS=--max-old-space-size=3500 pnpm exec tsc --project tsconfig.check.json --noEmit`
  - Server declarations (catches un-exported types used in exported signatures): `pnpm exec tsc --project tsconfig.json --emitDeclarationOnly --outDir /tmp/decl-out`
  - Client: `cd apps/client && NODE_OPTIONS=--max-old-space-size=3500 pnpm exec tsc --project tsconfig.json --noEmit`
  - Run `pnpm build:types` first if `packages/types` changed. Memory is about 4 GB free, so run one `tsc` at a time.
- **Compiled-JS comparison** for changes that should be types-only. Transpile each changed file before and after with `ts.transpileModule` and compare: identical output means identical behavior.
- **Server-render smoke test** of components: bundle a small script with `esbuild --bundle --platform=node --jsx=automatic --alias:@=./src` and call `renderToString` on each component. Delete the temporary file afterwards.
- **Builds:** `cd apps/client && pnpm exec vite build`; `pnpm dev` from the root, where "Server running on port 5000" means it booted. Database errors (`ETIMEDOUT` on 3307) mean the Cloud SQL tunnel is down, not a code problem.
- **Lint from the repo root:** `pnpm exec eslint <paths>`. `apps/client` has its own eslint config without the new rules, so `pnpm --filter @argos/client lint` doesn't apply them.
- **Codemods are written with the TypeScript compiler API,** run with `--dry` first, and verified afterwards; for example, every converted `log.*` call was checked against its original `console.*` arguments. The scratchpad scripts are gone in a new session, so rewrite them as needed.

## Gotchas learned the hard way

- **Worker images bundle part of the server.** The feed-data-tool worker (`services/feed-data-tool-worker`), the checks worker and `cloud-run-jobs` pull in `modules/dev-tools/feed-data-tool` and `modules/checks`. Don't add `config/env` imports to worker-reachable files. `utils/log.ts` is safe because it imports nothing.
- **`env.NODE_ENV` defaults to `'development'`,** while `process.env.NODE_ENV` can be undefined. Switching `NODE_ENV` checks can expose stack traces or switch storage modes, so they were left on `process.env`. `StreamUtils` and `DICT_PATH` defaults also differ from `env.ts`.
- **SVG attributes and CSS variables:** `var()` in SVG presentation attributes (`stroke=`, `fill=`, Lucide `color=`) isn't reliable, so theme colors go in `style`. `html2canvas` serializes SVGs where CSS variables don't exist, so exports must resolve them first (see ab-testing `TestReport` `onclone`).
- **tailwind-merge:** it needed the custom font sizes and scales (done in `lib/utils.ts`); otherwise `cn()` dropped `text-body-sm` next to a color class.
- **Kit `Modal`** uses a Radix portal at `z-50`; modules with their own `zIndex: 100+` overlays could cover it.
- **Pre-commit reformatting:** many server files were never Prettier-formatted, and lint-staged will reformat whole files at commit time.
- **Not defined in the design system yet:** a chart palette (charts keep their own), the Geo purple `#7C3AED`, a KPI/stat card, and a shared date-range picker.

## Key files

- `apps/client/src/design-system/tokens.json`, `apps/client/tailwind.config.cjs`, `apps/client/src/lib/utils.ts`
- `apps/client/src/components/ui/*` (the kit, exported from `index.ts`); `apps/client/src/modules/dev-tools/ui/*` (the showcase)
- `apps/client/CLAUDE.md` (draft), `docs/DESIGN_SYSTEM.txt`
- `apps/server/src/utils/log.ts`, `apps/server/src/config/env.ts`
- `eslint.config.js` (root): rules for exported types, raw colors, native elements, `no-console` and `no-explicit-any`, all warnings
- `packages/types/src/**` (moved types carry a `// Moved from …` comment)
