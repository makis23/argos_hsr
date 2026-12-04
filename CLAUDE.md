# CLAUDE.md — Argos

Argos is StatBid's internal platform: a React client and an Express server in a pnpm monorepo, on one MySQL database.

```
apps/client/      React + Vite + Tailwind. Rules for UI work: apps/client/CLAUDE.md
apps/server/      Express + mysql2 (no ORM)
packages/types/   Shared TypeScript types (@argos/types)
docs/             DESIGN_SYSTEM.txt, ADDING_MODULES.md, SHARED_FILTERS.md, PERMISSIONS_SYSTEM_GUIDE.md…
```

People with and without engineering background use LLMs on this codebase. Keep answers focused on the task, in plain language, and say clearly what you checked and what you didn't.

---

## How to work

### 1. Think before coding
- State your assumptions. If a request can be read two ways, name both and ask; don't pick one silently.
- Find what exists before writing anything new: the UI kit and its catalogue (Dev Tools → UI, `/dev-tools/ui`), the shared filters, `packages/types`, the module's own service. Most of what a feature needs is already there.
- If a simpler approach exists, or the request conflicts with these rules, say so before building.
- Before writing SQL, run `DESCRIBE <table>`; don't guess column names or keys (some tables use composite keys).

### 2. Simplicity first
- Write the minimum code that does what was asked. No speculative options, abstractions or error handling for cases that can't happen.
- Reuse before you build: a kit component, a shared selector, an existing service function.
- Treat a new npm package as permanent code nobody controls. Add one only when there's no reasonable way without it, and say why.
- If it reads as overcomplicated to a senior engineer, simplify it.

### 3. Surgical changes
- Every changed line should trace back to the task. Don't reformat, rename or "improve" code next to it.
- Match the conventions of the surrounding code; files start with a `// path/to/file.ts` comment.
- Clean up only what your change made unused (imports, variables, a helper). Leave other dead code alone and mention it.
- **Older modules don't follow these rules yet** (see "The migration" below). Write your new code the new way, but don't restyle or refactor the rest of the file unless asked.

### 4. Goal-driven execution
- Turn the task into something checkable before you start: "the report shows X for client Y", "this query returns the same rows as before", "the test for the bug fails before the fix and passes after".
- For multi-step work, write a short plan with a check after each step.
- When something breaks, read the whole error, reproduce it, then change one thing at a time.
- Done means verified (see "Checking your work"). If you couldn't verify something, say so; don't present a guess as a result.

---

## Where things go

| What | Where |
|---|---|
| A screen / feature | `apps/client/src/modules/<area>/<feature>/`, registered in that area's `module.tsx` (`docs/ADDING_MODULES.md`) |
| UI building blocks | `@/components/ui` (the kit). Never a one-off inside a module; if something is missing, add it to the kit (see apps/client/CLAUDE.md) |
| Client / website / date filters | `apps/client/src/modules/shared/` — `FilterPanel`, `ClientSelector`, `WebsiteSelector`, `DateRangeSelector` (`docs/SHARED_FILTERS.md`) |
| Server endpoints | `apps/server/src/modules/<area>/<feature>/`: `routes.ts` → `controller.ts` → `service.ts` (queries live in the service) |
| Types | `packages/types/src/<area>/` (see "Types") |
| Logging (server) | `log.info / log.warn / log.error(module, message, details?, error?)` from `apps/server/src/utils/log.ts` |
| Environment variables | Server: add to the Zod schema in `apps/server/src/config/env.ts`, read via `env.X`. Client: `import env from '@/config/env'` |
| Calling the API from the client | `` `${env.API_URL}/api/...` `` with `credentials: 'include'`. Never a hardcoded URL |

---

## The migration: new code is written the new way

Argos is partway through a cleanup. The foundations are done — design tokens, the rebuilt UI kit, shared types, the server logger, the shared filters — but many older modules still have raw colors, native `<button>`/`<input>`/`<table>`, `dark:` class pairs, hand-built modals, local types and `console.*` calls. **Don't copy those patterns from a neighbouring file.** Lint marks most of them (warnings, not errors).

When you add or change code:
- Build UI from the kit and tokens (apps/client/CLAUDE.md), even inside a file that doesn't.
- Any client or website picker uses the shared selectors, so every screen shows the same clients and websites.
- Put shared types in `packages/types`, log with `log.*`, read config through `env.ts`.
- Leave the old code around your change as it is, unless the task is to migrate it.

---

## Types
- **In `packages/types/src/`:** API request/response shapes, database row shapes, and any type used by more than one file or by both client and server. Group by area (`packages/types/src/sem/…`), export from the area's `index.ts`, then run `pnpm build:types`.
- **Stay in the file:** a component's `Props`, and types used only inside that one file. Kit component API types (variant unions, option types) stay in `components/ui`.
- Import from `'@argos/types'`, never from `@argos/types/src/...`.

---

## Frontend (summary — details in apps/client/CLAUDE.md)
- Screens are built from `@/components/ui`; the live catalogue is Dev Tools → UI. Check it before building anything.
- Colors only through token classes (`text-text-primary`, `bg-container-grey`, `border-border`…). One class covers light and dark; no hex, no Tailwind palette colors, no new `dark:` pairs. Tokens live in `apps/client/src/design-system/tokens.json`.
- Every screen works in both themes; check both before calling it done.
- Client/website/date filters come from `modules/shared/` — never fetch your own client or website list.
- No mock or fake data in app code. Showcase examples use small, obviously placeholder data.

---

## Backend
- Routes go in the feature's own router; the shared router index only gets a mount line.
- Queries go in the feature's service file. Log with `log.*` (the `module` argument is the feature name), never `console.*` in new code.
- Return `{ success: true, data }` / `{ success: false, error }` like the rest of the API.
- Worker images (`services/feed-data-tool-worker`, the checks worker, `cloud-run-jobs`) bundle part of the server: don't add `config/env` imports to files they reach.

---

## Database safety
- **Only `argosPool`** from `config/database.ts`. There are no other databases.
- Raw `mysql2/promise`, **always parameterized** (`?` placeholders); never build SQL from user input. Acquire a connection, query, `release()` in `finally`.
- **Ask the project owner first** before: creating a table, any `CREATE`/`ALTER`/`DROP`, any `DELETE FROM`, or any other schema change. Don't write that SQL without approval. There is no migration runner; don't add one.
- **Banned:** the `daily_snapshots` table and the `daily_cos_v3_utils` utility (legacy, unreliable).

---

## Shared code
Shared files can be changed when the task really needs it: keep the change additive (new optional props or parameters), keep every existing caller working, and check all of them (`grep` the imports). Say in your summary which shared files you touched.

**Ask the project owner first** before changing: `config/database.ts`, `passport.ts`, `authService.ts`, `sessionService.ts`, `googleAdsAuth.ts`, `config/types.ts`, `BaseFiltersContext.tsx`, or the token values in `tokens.json` (adding tokens is fine; changing a value restyles the whole app).

---

## Alerts and Slack
These rules stay until the alerts move to the checks platform.
- New alerts start from `apps/server/src/modules/jobs/alerts/template/handler.ts`, never from scratch or from another alert. Each alert has its own folder with `handler.ts`; its helpers go in that folder's `services/`.
- Anything that posts to Slack hardcodes its channel ID and user tags in the feature's own file. **Never copy Slack config from other files**: existing alerts post to real client channels.
- During development, post only to `#test-channel` (`C081R7ZJ00Z`) and tag only yourself. If you don't know the channel or the user tag, ask.
- **Never call production job endpoints** (`/api/jobs/daily-cos-v3`, `/api/jobs/daily-pmax-v1`, `/api/jobs/daily-cpc-spike-v1`, or any `/api/jobs/` route except `/api/jobs/demo-cron`). To test an alert, run `pnpm dev`: the local scheduler fires `demoCronHandler` after 1 minute, then every 10 minutes.

---

## Checking your work
Run from the repo root. The repo already has type errors, so the rule is: **no new errors in files you touched.**

```sh
pnpm build:types                                   # after changing packages/types
pnpm exec eslint <changed files>                   # root config; no new warnings in your lines
cd apps/client && NODE_OPTIONS=--max-old-space-size=3500 pnpm exec tsc --noEmit -p tsconfig.json
cd apps/server && NODE_OPTIONS=--max-old-space-size=3500 pnpm exec tsc --noEmit -p tsconfig.check.json
pnpm --filter @argos/client build                  # client must build
pnpm --filter @argos/server test                   # server unit tests (vitest), when you touch tested code
pnpm dev                                           # "Server running on port 5000" = booted
```
- Run one `tsc` at a time (they need a lot of memory).
- `ETIMEDOUT` on port 3307 means the local Cloud SQL tunnel is down, not a code problem.
- For a bug: reproduce it first (a failing test or exact steps), then fix, then show it passes.
- UI changes: open the screen with `pnpm dev` in light and dark mode.

---

## Packages and tools
- **pnpm only**, from the repo root. `npm` or `yarn` corrupt the lockfile.
- Install into the package that needs it: `pnpm --filter @argos/client add <pkg>`, `pnpm --filter @argos/server add <pkg>`, `pnpm --filter @argos/types add <pkg>`; root only for tooling.

---

## Git
- Work on a feature branch, never on `main`. One branch per feature.
- Commit only when asked. Open a PR with `gh pr create` when asked.
- Never merge a PR, never push to `main`, never resolve merge conflicts on your own: stop and tell the project owner.

---

## Never
- Use any database pool other than `argosPool`, or SQL built from user input.
- Create tables, change schema or delete rows without the project owner's approval.
- Touch `daily_snapshots` or `daily_cos_v3_utils`.
- Hardcode URLs, credentials, hex colors or palette classes.
- Build a private component, modal, table or client/website list inside a module.
- Copy Slack config from another file, post outside `#test-channel` in development, or call production job endpoints.
- Use `npm`/`yarn`, write README files for a feature, or add mock data to app code.
- Merge, push to `main`, or resolve conflicts yourself.
