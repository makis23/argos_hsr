# Argos Time Tracking — Phase 1 (Foundation) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Seed the reference data, expose it through a permission-checked API, and register the module — so a signed-in team member can open Time Tracking and see the categories and entity billability the rest of the phases depend on.

**Architecture:** Server-first. Every database-touching function is split into a pure part that builds or maps data (unit tested) and a thin part that executes SQL (verified by a runnable script). That split exists because this repo has no test database: unit tests cannot reach MySQL, so the testable seam has to be above it. Reads go through one service per table; the capability resolver from Phase 0 is wired to real requests.

**Tech Stack:** TypeScript, Express, `mysql2/promise` against `argosPool`, Vitest, React + Tailwind, `lucide-react`.

**Spec:** [`docs/superpowers/specs/2026-08-16-argos-time-tracking-design.md`](../specs/2026-08-16-argos-time-tracking-design.md)

## Global Constraints

- **Package manager is `pnpm`.** Never `npm` or `yarn`. Install with an explicit filter: `pnpm --filter @argos/server add <pkg>`.
- **Only `argosPool`**, imported from `config/database`. `dataPool` and `poolarooPool` are legacy and must never be used.
- **Parameterised queries only.** Never interpolate a value into SQL.
- **Acquire a connection, use it, release it in a `finally` block.** Follow the pattern in `CLAUDE.md`.
- **No DDL and no migration runner.** The schema already exists; this phase only reads and writes rows.
- **Never `DELETE FROM`.** Seeders upsert; they do not clear and reload.
- **All types live in `packages/types/src/time/`.** Never declare an interface or type alias inside a service or component file.
- **Every file starts with a path comment**, e.g. `// apps/server/src/modules/time/services/profiles.ts`.
- **Never create mock or sample data.** Test inputs are literal values that exercise a rule.
- **Duration is always integer minutes.** Decimal hours only at the edge.
- **Local dates are `'YYYY-MM-DD'` strings, not `Date` objects.**
- **Do not modify shared services** — `database.ts`, `authService.ts`, `sessionService.ts`, `passport.ts`, `apps/client/src/shared/`, `BaseFiltersContext.tsx`. Reading from `permissionService` and `moduleService` is fine; changing them is not.
- **All client API calls use `env.API_URL`.** Never hardcode `localhost`.
- **Every component supports both themes** via Tailwind `dark:` variants. Brand primary is `#346ED9`; font is Inter.
- **Work on a feature branch off `main`.** Task 1 creates it. Never commit to `main`.

## Schema facts this phase relies on

Verified against production on 2026-08-17. Do not re-derive these; they are not what you would guess.

- `clients` primary key is **`record_id INT AUTO_INCREMENT`**. The `id` column is a nullable `varchar(255)` business identifier. Every foreign key targets `record_id`, and the columns are named `client_record_id`.
- `user.id` is signed `int`.
- The `time` module row exists with **slug `time`, id 14**. Never hardcode 14 — resolve by slug.
- `clients.entity_type` is `enum('external','internal','lab')`, default `external`. Currently 101 external, 1 internal (StatBid, `record_id` 323), 1 lab (Poolaroo, `record_id` 179).
- `time_category` and `time_entity_config` are **empty**. This phase fills them.

## File Structure

| File | Responsibility |
| --- | --- |
| `packages/types/src/time/index.ts` | Add the Phase 1 API response types. No logic. |
| `apps/server/src/types/express.d.ts` | Augment `Express.Request` with `timeCapabilities`. |
| `apps/server/src/modules/time/services/requestCapabilities.ts` | Turn a signed-in user into `TimeCapabilities`; middleware that attaches them. |
| `apps/server/src/modules/time/services/seed/categorySeed.ts` | Build the `time_category` upsert. Pure. |
| `apps/server/src/modules/time/services/seed/entityConfigSeed.ts` | Decide `default_billable` from `entity_type`. Pure. |
| `apps/server/src/modules/time/services/seed/runSeed.ts` | Execute both seeders against a connection. |
| `apps/server/src/modules/time/services/seed/seedTarget.ts` | Decide whether a database is safe to seed. Pure. |
| `apps/server/src/modules/time/services/categories.ts` | *(exists, Phase 0)* the 19-row seed constant. |
| `apps/server/src/modules/time/services/rowMappers.ts` | Map DB rows to `@argos/types` shapes. Pure. |
| `apps/server/src/modules/time/services/categoriesRepo.ts` | Read the seeded categories. |
| `apps/server/src/modules/time/services/profiles.ts` | Read profiles and their effective rate. |
| `apps/server/src/modules/time/services/entityConfig.ts` | Read entity billability config. |
| `apps/server/src/modules/time/controller.ts` | Request handling, capability gating, response envelope. |
| `apps/server/src/modules/time/redactRates.ts` | Zero cost fields for callers without `canViewCost`. Pure. |
| `apps/server/src/modules/time/localToday.ts` | Server-local today as a `LocalDate`. Pure. |
| `apps/server/src/modules/time/parseLocalDateParam.ts` | Validate a `?asOf=` style date param. Pure. |
| `apps/server/tsconfig.check.json` | No-emit typecheck covering tests and scripts. |
| `apps/server/src/modules/time/routes.ts` | The module's router. |
| `apps/server/src/routes/index.ts` | Mount point. One line. |
| `apps/server/scripts/seed-time-foundation.ts` | Runnable, idempotent seeder with a production guard. |
| `apps/client/src/modules/time/module.tsx` | Self-registration. |
| `apps/client/src/config/moduleLoader.ts` | One import line. |
| `apps/client/src/modules/time/setup/TimeSetup.tsx` | Read-only screen proving the whole stack. |

---

### Task 1: Capability resolution from a request

Wires the Phase 0 `resolveCapabilities` to real users. The testable seam is a pure function over the permission map; the async part that fetches the map is a thin wrapper.

**Files:**
- Create: `apps/server/src/modules/time/services/requestCapabilities.ts`
- Create: `apps/server/src/modules/time/services/requestCapabilities.test.ts`
- Create: `apps/server/src/types/express.d.ts`

**Interfaces:**
- Consumes: `resolveCapabilities(permission: { access: boolean; admin: boolean }): TimeCapabilities` and `TimeCapabilities` from Phase 0.
- Produces:
  - `capabilitiesFromPermissionMap(map: Map<number, { access: boolean; admin: boolean }>, moduleId: number | undefined): TimeCapabilities`
  - `capabilitiesForUser(userId: string): Promise<TimeCapabilities>`
  - `attachTimeCapabilities: RequestHandler` — sets `req.timeCapabilities`, 401 if unauthenticated
  - `TIME_MODULE_SLUG = 'time'`

- [ ] **Step 1: Create the branch**

Phase 1 imports Phase 0, and Phase 0 has not landed on `main` — it lives on `feature/time-tracking-spec`. Branch from there, not from `main`, or every import in this phase fails to resolve.

```bash
git checkout feature/time-tracking-spec
git checkout -b feature/time-tracking-phase-1
git branch --show-current
ls apps/server/src/modules/time/services/capabilities.ts
```

Expected: `feature/time-tracking-phase-1`, and the Phase 0 file exists.

- [ ] **Step 2: Write the failing test**

Create `apps/server/src/modules/time/services/requestCapabilities.test.ts`:

```ts
// apps/server/src/modules/time/services/requestCapabilities.test.ts
import { describe, it, expect } from 'vitest';
import { capabilitiesFromPermissionMap } from './requestCapabilities';

const TIME_MODULE_ID = 14;

describe('capabilitiesFromPermissionMap', () => {
  it('grants a team member baseline access and nothing restricted', () => {
    const map = new Map([[TIME_MODULE_ID, { access: true, admin: false }]]);
    const caps = capabilitiesFromPermissionMap(map, TIME_MODULE_ID);

    expect(caps.canViewTime).toBe(true);
    expect(caps.canViewCost).toBe(false);
    expect(caps.canManageProfiles).toBe(false);
  });

  it('grants an admin every capability', () => {
    const map = new Map([[TIME_MODULE_ID, { access: true, admin: true }]]);
    expect(Object.values(capabilitiesFromPermissionMap(map, TIME_MODULE_ID)).every(Boolean)).toBe(true);
  });

  it('grants nothing when the user has no row for the module', () => {
    const map = new Map([[2, { access: true, admin: true }]]);
    const caps = capabilitiesFromPermissionMap(map, TIME_MODULE_ID);
    expect(Object.values(caps).some(Boolean)).toBe(false);
  });

  it('grants nothing when the module could not be resolved', () => {
    // moduleService returns undefined for an unknown slug; that must deny,
    // not throw and not accidentally match module 0.
    const map = new Map([[TIME_MODULE_ID, { access: true, admin: true }]]);
    const caps = capabilitiesFromPermissionMap(map, undefined);
    expect(Object.values(caps).some(Boolean)).toBe(false);
  });

  it('grants nothing on an empty permission map', () => {
    const caps = capabilitiesFromPermissionMap(new Map(), TIME_MODULE_ID);
    expect(Object.values(caps).some(Boolean)).toBe(false);
  });

  it('treats admin without access as no access at all', () => {
    const map = new Map([[TIME_MODULE_ID, { access: false, admin: true }]]);
    const caps = capabilitiesFromPermissionMap(map, TIME_MODULE_ID);
    expect(Object.values(caps).some(Boolean)).toBe(false);
  });
});
```

- [ ] **Step 3: Run the test and verify it fails**

```bash
pnpm --filter @argos/server test
```

Expected: FAIL — `Failed to resolve import "./requestCapabilities"`.

- [ ] **Step 4: Write the implementation**

Create `apps/server/src/modules/time/services/requestCapabilities.ts`:

```ts
// apps/server/src/modules/time/services/requestCapabilities.ts
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type { TimeCapabilities } from '@argos/types';
import { resolveCapabilities } from './capabilities';
import { permissionService } from '../../admin/modulePermissions/service';
import { moduleService } from '../../../services/moduleService';

/** The module's slug. Resolve the numeric id from this; never hardcode it. */
export const TIME_MODULE_SLUG = 'time';

/**
 * Capabilities implied by a user's permission map.
 *
 * Split out from the fetch so it can be tested without a database. An absent
 * module id or an absent row both deny everything — a user with no row for the
 * module is exactly a user with no access.
 */
export function capabilitiesFromPermissionMap(
  map: Map<number, { access: boolean; admin: boolean }>,
  moduleId: number | undefined,
): TimeCapabilities {
  const permission = moduleId === undefined ? undefined : map.get(moduleId);

  return resolveCapabilities({
    access: permission?.access ?? false,
    admin: permission?.admin ?? false,
  });
}

/** Capabilities for a user id, resolving the module by slug. */
export async function capabilitiesForUser(userId: string): Promise<TimeCapabilities> {
  const [moduleId, permissions] = await Promise.all([
    moduleService.getModuleIdBySlug(TIME_MODULE_SLUG),
    permissionService.getUserModulePermissions(userId),
  ]);

  return capabilitiesFromPermissionMap(permissions, moduleId);
}

/**
 * Attach capabilities to the request.
 *
 * Every route in this module reads `req.timeCapabilities` rather than checking
 * the admin flag itself, so a future third permission tier is a change in
 * `capabilities.ts` alone.
 */
export const attachTimeCapabilities: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  if (!req.isAuthenticated?.() || !req.user?.id) {
    return res.status(401).json({ success: false, error: 'Not authenticated' });
  }

  try {
    req.timeCapabilities = await capabilitiesForUser(String(req.user.id));
    return next();
  } catch (error) {
    console.error('[time] failed to resolve capabilities:', error);
    return res.status(500).json({ success: false, error: 'Failed to resolve permissions' });
  }
};
```

- [ ] **Step 5: Declare the request property**

Create `apps/server/src/types/express.d.ts`:

```ts
// apps/server/src/types/express.d.ts
import type { TimeCapabilities } from '@argos/types';

declare global {
  namespace Express {
    interface Request {
      /** Set by attachTimeCapabilities on every /api/time route. */
      timeCapabilities?: TimeCapabilities;
    }
  }
}
```

- [ ] **Step 6: Run the tests and verify they pass**

```bash
pnpm build:types
pnpm --filter @argos/server test
```

Expected: PASS, 150 tests (144 from Phase 0 plus 6).

- [ ] **Step 7: Verify the build**

```bash
pnpm --filter @argos/server build
```

Expected: exits 0 with no TypeScript errors. If `req.timeCapabilities` is reported as unknown, `src/types` is already in `typeRoots` — check the file name is exactly `express.d.ts`.

- [ ] **Step 8: Commit**

```bash
git add apps/server/src/modules/time/services/requestCapabilities.ts apps/server/src/modules/time/services/requestCapabilities.test.ts apps/server/src/types/express.d.ts
git commit -m "feat(time): resolve capabilities from a request"
```

---

### Task 2: Category seed

Fills `time_category` with the 19 rows from the Phase 0 constant. The upsert statement is built by a pure function so it can be asserted without a database.

**Files:**
- Create: `apps/server/src/modules/time/services/seed/categorySeed.ts`
- Create: `apps/server/src/modules/time/services/seed/categorySeed.test.ts`

**Interfaces:**
- Consumes: `TIME_CATEGORY_SEED`, `TimeCategorySeed` from `../categories` (Phase 0).
- Produces: `buildCategoryUpsert(seed: readonly TimeCategorySeed[]): { sql: string; params: unknown[] }`

- [ ] **Step 1: Write the failing test**

Create `apps/server/src/modules/time/services/seed/categorySeed.test.ts`:

```ts
// apps/server/src/modules/time/services/seed/categorySeed.test.ts
import { describe, it, expect } from 'vitest';
import { TIME_CATEGORY_SEED } from '../categories';
import { buildCategoryUpsert } from './categorySeed';

describe('buildCategoryUpsert', () => {
  const { sql, params } = buildCategoryUpsert(TIME_CATEGORY_SEED);

  it('writes one placeholder group per category', () => {
    expect(sql.match(/\(\?, \?, \?, \?, \?, \?\)/g)).toHaveLength(19);
  });

  it('passes six parameters per category and nothing more', () => {
    expect(params).toHaveLength(19 * 6);
  });

  it('never interpolates a value into the statement', () => {
    // Every value must arrive as a parameter. Category names contain
    // apostrophes and ampersands, so interpolation would be a live injection
    // risk as well as a quoting bug.
    expect(sql).not.toContain('Business Development');
    expect(sql).not.toContain('unclassified_legacy');
  });

  it('upserts on the code, so re-running updates rather than duplicating', () => {
    expect(sql).toContain('ON DUPLICATE KEY UPDATE');
    expect(sql).toContain('display_name = VALUES(display_name)');
    expect(sql).toContain('is_selectable = VALUES(is_selectable)');
  });

  it('never updates the code column, which is the identity being matched on', () => {
    expect(sql).not.toMatch(/code\s*=\s*VALUES\(code\)/);
  });

  it('orders parameters to match the column list', () => {
    // First category is business_development at display_order 10.
    expect(params.slice(0, 6)).toEqual([
      'business_development', 'Business Development', 'module', 'Inputs', 1, 10,
    ]);
  });

  it('passes is_selectable as 1/0 rather than a boolean', () => {
    // TINYINT(1) accepts booleans through mysql2, but 1/0 keeps the stored
    // value unambiguous and matches every other write in this codebase.
    const legacy = params.slice(-6);
    expect(legacy[0]).toBe('unclassified_legacy');
    expect(legacy[4]).toBe(0);
  });

  it('throws on an empty seed rather than producing invalid SQL', () => {
    expect(() => buildCategoryUpsert([])).toThrow('no categories to seed');
  });
});
```

- [ ] **Step 2: Run the test and verify it fails**

```bash
pnpm --filter @argos/server test
```

Expected: FAIL — `Failed to resolve import "./categorySeed"`.

- [ ] **Step 3: Write the implementation**

Create `apps/server/src/modules/time/services/seed/categorySeed.ts`:

```ts
// apps/server/src/modules/time/services/seed/categorySeed.ts
import type { TimeCategorySeed } from '../categories';

/**
 * Build the `time_category` upsert.
 *
 * Matched on `code`, which has a UNIQUE key. Re-running refreshes the display
 * name, area, selectability and order while leaving the assigned `id` — and
 * therefore every `time_entry.category_id` pointing at it — untouched. `code`
 * itself is never updated: it is the identity being matched on, and renaming
 * one would silently create a second category rather than rename the first.
 */
export function buildCategoryUpsert(
  seed: readonly TimeCategorySeed[],
): { sql: string; params: unknown[] } {
  if (seed.length === 0) {
    throw new Error('no categories to seed');
  }

  const values = seed.map(() => '(?, ?, ?, ?, ?, ?)').join(',\n         ');
  const params: unknown[] = [];

  for (const category of seed) {
    params.push(
      category.code,
      category.displayName,
      category.categoryType,
      category.systemArea,
      category.isSelectable ? 1 : 0,
      category.displayOrder,
    );
  }

  const sql = `
    INSERT INTO time_category
      (code, display_name, category_type, system_area, is_selectable, display_order)
    VALUES ${values}
    ON DUPLICATE KEY UPDATE
      display_name  = VALUES(display_name),
      category_type = VALUES(category_type),
      system_area   = VALUES(system_area),
      is_selectable = VALUES(is_selectable),
      display_order = VALUES(display_order)
  `;

  return { sql, params };
}
```

- [ ] **Step 4: Run the tests and verify they pass**

```bash
pnpm --filter @argos/server test
```

Expected: PASS, 158 tests.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/modules/time/services/seed/categorySeed.ts apps/server/src/modules/time/services/seed/categorySeed.test.ts
git commit -m "feat(time): build the time_category upsert"
```

---

### Task 3: Entity billability seed

`time_entity_config` needs one row per client. The default is derived from `clients.entity_type`, which already carries the answer — so this needs no spreadsheet and can run now. BA-6 later refines individual rows through the admin screen.

**Files:**
- Create: `apps/server/src/modules/time/services/seed/entityConfigSeed.ts`
- Create: `apps/server/src/modules/time/services/seed/entityConfigSeed.test.ts`

**Interfaces:**
- Consumes: `EntityType` from `@argos/types`.
- Produces:
  - `defaultBillableFor(entityType: EntityType): boolean`
  - `buildEntityConfigUpsert(clients: Array<{ recordId: number; entityType: EntityType }>): { sql: string; params: unknown[] }`

- [ ] **Step 1: Write the failing test**

Create `apps/server/src/modules/time/services/seed/entityConfigSeed.test.ts`:

```ts
// apps/server/src/modules/time/services/seed/entityConfigSeed.test.ts
import { describe, it, expect } from 'vitest';
import { defaultBillableFor, buildEntityConfigUpsert } from './entityConfigSeed';

describe('defaultBillableFor', () => {
  it('makes external clients billable', () => {
    expect(defaultBillableFor('external')).toBe(true);
  });

  it('makes StatBid itself nonbillable', () => {
    expect(defaultBillableFor('internal')).toBe(false);
  });

  it('makes the Poolaroo lab nonbillable', () => {
    expect(defaultBillableFor('lab')).toBe(false);
  });
});

describe('buildEntityConfigUpsert', () => {
  const clients = [
    { recordId: 168, entityType: 'external' as const },
    { recordId: 179, entityType: 'lab' as const },
    { recordId: 323, entityType: 'internal' as const },
  ];

  it('writes one row per client', () => {
    const { sql, params } = buildEntityConfigUpsert(clients);
    expect(sql.match(/\(\?, \?\)/g)).toHaveLength(3);
    expect(params).toHaveLength(6);
  });

  it('pairs each record id with its derived billability as 1/0', () => {
    const { params } = buildEntityConfigUpsert(clients);
    expect(params).toEqual([168, 1, 179, 0, 323, 0]);
  });

  it('does not overwrite a billability an admin has already set', () => {
    // BA-6 refinements are made through the admin screen. Re-running the
    // seeder must not silently revert them, so existing rows are left alone.
    const { sql } = buildEntityConfigUpsert(clients);
    expect(sql).toContain('ON DUPLICATE KEY UPDATE');
    expect(sql).toContain('client_record_id = VALUES(client_record_id)');
    expect(sql).not.toContain('default_billable = VALUES(default_billable)');
  });

  it('never interpolates a record id', () => {
    const { sql } = buildEntityConfigUpsert(clients);
    expect(sql).not.toContain('168');
  });

  it('throws on an empty client list rather than producing invalid SQL', () => {
    expect(() => buildEntityConfigUpsert([])).toThrow('no clients to seed');
  });
});
```

- [ ] **Step 2: Run the test and verify it fails**

```bash
pnpm --filter @argos/server test
```

Expected: FAIL — `Failed to resolve import "./entityConfigSeed"`.

- [ ] **Step 3: Write the implementation**

Create `apps/server/src/modules/time/services/seed/entityConfigSeed.ts`:

```ts
// apps/server/src/modules/time/services/seed/entityConfigSeed.ts
import type { EntityType } from '@argos/types';

/**
 * The billability an entity starts with (BL-02).
 *
 * External clients are billable; StatBid and the Poolaroo lab are not. An admin
 * can override any individual entity afterwards, which is what BL-01 means by
 * administratively managed.
 */
export function defaultBillableFor(entityType: EntityType): boolean {
  return entityType === 'external';
}

/**
 * Build the `time_entity_config` upsert: one row per client.
 *
 * Every client is seeded, including inactive ones, so an entry against a
 * historically inactive client still resolves a default rather than falling
 * through to a rule that does not exist.
 *
 * The `ON DUPLICATE KEY UPDATE` clause deliberately does not touch
 * `default_billable` — it assigns the key to itself, which is the idiomatic
 * MySQL no-op. Re-running therefore inserts rows for new clients without
 * reverting a billability an admin has changed.
 */
export function buildEntityConfigUpsert(
  clients: Array<{ recordId: number; entityType: EntityType }>,
): { sql: string; params: unknown[] } {
  if (clients.length === 0) {
    throw new Error('no clients to seed');
  }

  const values = clients.map(() => '(?, ?)').join(',\n         ');
  const params: unknown[] = [];

  for (const client of clients) {
    params.push(client.recordId, defaultBillableFor(client.entityType) ? 1 : 0);
  }

  const sql = `
    INSERT INTO time_entity_config (client_record_id, default_billable)
    VALUES ${values}
    ON DUPLICATE KEY UPDATE
      client_record_id = VALUES(client_record_id)
  `;

  return { sql, params };
}
```

- [ ] **Step 4: Run the tests and verify they pass**

```bash
pnpm --filter @argos/server test
```

Expected: PASS, 166 tests.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/modules/time/services/seed/entityConfigSeed.ts apps/server/src/modules/time/services/seed/entityConfigSeed.test.ts
git commit -m "feat(time): derive entity billability defaults from entity_type"
```

---

### Task 4: Row mappers and read services

Everything that reads a table. The mapping from DB row to typed shape is pure and tested; the query wrappers are thin.

**Files:**
- Create: `apps/server/src/modules/time/services/rowMappers.ts`
- Create: `apps/server/src/modules/time/services/rowMappers.test.ts`
- Create: `apps/server/src/modules/time/services/categoriesRepo.ts`
- Create: `apps/server/src/modules/time/services/entityConfig.ts`
- Create: `apps/server/src/modules/time/services/profiles.ts`
- Modify: `packages/types/src/time/index.ts`

**Interfaces:**
- Consumes: `TimeCategory`, `TimeProfile`, `TimeProfileRate`, `EntityType`, `LocalDate` from `@argos/types`; `resolveRateFor` from Phase 0's `rates.ts`.
- Produces:
  - `mapCategoryRow(row: RowDataPacket): TimeCategory`
  - `mapProfileRow(row: RowDataPacket): TimeProfile`
  - `mapRateRow(row: RowDataPacket): TimeProfileRate`
  - `listCategories(): Promise<TimeCategory[]>`
  - `listEntityConfig(): Promise<EntityConfigEntry[]>`
  - `listProfiles(asOf: LocalDate): Promise<ProfileWithRate[]>`
  - New types `EntityConfigEntry` and `ProfileWithRate` in `@argos/types`.

- [ ] **Step 1: Add the response types**

Append to `packages/types/src/time/index.ts`:

```ts
/** A client with its time-tracking billability default, for the admin screen. */
export interface EntityConfigEntry {
  clientRecordId: number;
  clientName: string;
  clientStatus: string | null;
  entityType: EntityType;
  defaultBillable: boolean;
  /** False when no time_entity_config row exists yet for this client. */
  configured: boolean;
}

/** A profile plus the rate row in effect on a given date. */
export interface ProfileWithRate {
  profile: TimeProfile;
  /** Null when the profile has no rate effective on or before that date. */
  effectiveRate: TimeProfileRate | null;
}
```

- [ ] **Step 2: Write the failing test**

Create `apps/server/src/modules/time/services/rowMappers.test.ts`:

```ts
// apps/server/src/modules/time/services/rowMappers.test.ts
import { describe, it, expect } from 'vitest';
import type { RowDataPacket } from 'mysql2/promise';
import { mapCategoryRow, mapProfileRow, mapRateRow } from './rowMappers';

const row = (o: Record<string, unknown>) => o as RowDataPacket;

describe('mapCategoryRow', () => {
  it('maps snake_case columns to the typed shape', () => {
    expect(mapCategoryRow(row({
      id: 3, code: 'seo_module', display_name: 'SEO Module',
      category_type: 'module', system_area: 'Core service',
      is_selectable: 1, display_order: 80,
    }))).toEqual({
      id: 3, code: 'seo_module', displayName: 'SEO Module',
      categoryType: 'module', systemArea: 'Core service',
      isSelectable: true, displayOrder: 80,
    });
  });

  it('converts TINYINT 0 to false rather than leaving it truthy', () => {
    expect(mapCategoryRow(row({
      id: 19, code: 'unclassified_legacy', display_name: 'Unclassified Legacy',
      category_type: 'legacy', system_area: null, is_selectable: 0, display_order: 900,
    })).isSelectable).toBe(false);
  });

  it('keeps a null system_area null rather than coercing to empty string', () => {
    expect(mapCategoryRow(row({
      id: 19, code: 'unclassified_legacy', display_name: 'Unclassified Legacy',
      category_type: 'legacy', system_area: null, is_selectable: 0, display_order: 900,
    })).systemArea).toBeNull();
  });
});

describe('mapProfileRow', () => {
  it('maps a profile with a linked user', () => {
    expect(mapProfileRow(row({
      id: 7, user_id: 5, display_name: 'Andrew Flicker',
      timezone: 'America/Los_Angeles', is_paid_hourly: 0, is_active: 1,
      tracking_start_date: '2026-09-01',
    }))).toEqual({
      id: 7, userId: 5, displayName: 'Andrew Flicker',
      timezone: 'America/Los_Angeles', isPaidHourly: false, isActive: true,
      trackingStartDate: '2026-09-01',
    });
  });

  it('keeps user_id null for a history-only profile', () => {
    // Nine people in the Harvest export have no Argos account (HM-01).
    expect(mapProfileRow(row({
      id: 8, user_id: null, display_name: 'Kyryl Dubinin',
      timezone: 'UTC', is_paid_hourly: 1, is_active: 0, tracking_start_date: null,
    }))).toEqual({
      id: 8, userId: null, displayName: 'Kyryl Dubinin',
      timezone: 'UTC', isPaidHourly: true, isActive: false, trackingStartDate: null,
    });
  });

  it('formats a Date from the driver as a YYYY-MM-DD string', () => {
    // mysql2 returns DATE columns as Date objects unless configured otherwise;
    // the rest of the module treats local dates as strings.
    const mapped = mapProfileRow(row({
      id: 9, user_id: 5, display_name: 'X', timezone: 'UTC',
      is_paid_hourly: 0, is_active: 1,
      tracking_start_date: new Date(Date.UTC(2026, 8, 1)),
    }));
    expect(mapped.trackingStartDate).toBe('2026-09-01');
  });
});

describe('mapRateRow', () => {
  it('maps a rate row and coerces DECIMAL strings to numbers', () => {
    // mysql2 returns DECIMAL as a string to avoid float loss.
    expect(mapRateRow(row({
      id: 2, profile_id: 7, effective_from: '2026-09-01', role_name: 'Strategist',
      expected_weekly_hours: '40.00', cost_rate: '100.00', billable_rate: '150.00',
    }))).toEqual({
      id: 2, profileId: 7, effectiveFrom: '2026-09-01', roleName: 'Strategist',
      expectedWeeklyHours: 40, costRate: 100, billableRate: 150,
    });
  });

  it('formats a Date effective_from as a string', () => {
    expect(mapRateRow(row({
      id: 3, profile_id: 7, effective_from: new Date(Date.UTC(2026, 0, 1)),
      role_name: 'Analyst', expected_weekly_hours: '20.00',
      cost_rate: '50.00', billable_rate: '0.00',
    })).effectiveFrom).toBe('2026-01-01');
  });
});
```

- [ ] **Step 3: Run the test and verify it fails**

```bash
pnpm --filter @argos/server test
```

Expected: FAIL — `Failed to resolve import "./rowMappers"`.

- [ ] **Step 4: Write the mappers**

Create `apps/server/src/modules/time/services/rowMappers.ts`:

```ts
// apps/server/src/modules/time/services/rowMappers.ts
import type { RowDataPacket } from 'mysql2/promise';
import type {
  LocalDate, TimeCategory, TimeCategoryType, TimeProfile, TimeProfileRate,
} from '@argos/types';

/**
 * A DATE column as a LocalDate string.
 *
 * mysql2 returns a DATE column as a JS Date at LOCAL midnight, because
 * config/database.ts sets neither `timezone` nor `dateStrings`. Formatting via
 * toISOString() would render the UTC instant and shift the calendar date back
 * a day in positive-UTC-offset timezones — the same bug documented in
 * apps/server/src/modules/sem/weekly-recap/services/SnapshotRepository.ts.
 * Build from local components instead.
 */
function toLocalDate(value: unknown): LocalDate | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(value);
}

/** A DECIMAL column as a number. mysql2 returns these as strings. */
function toNumber(value: unknown): number {
  return typeof value === 'number' ? value : Number(value);
}

export function mapCategoryRow(row: RowDataPacket): TimeCategory {
  return {
    id: Number(row.id),
    code: String(row.code),
    displayName: String(row.display_name),
    categoryType: String(row.category_type) as TimeCategoryType,
    systemArea: row.system_area === null ? null : String(row.system_area),
    isSelectable: Boolean(row.is_selectable),
    displayOrder: Number(row.display_order),
  };
}

export function mapProfileRow(row: RowDataPacket): TimeProfile {
  return {
    id: Number(row.id),
    userId: row.user_id === null ? null : Number(row.user_id),
    displayName: String(row.display_name),
    timezone: String(row.timezone),
    isPaidHourly: Boolean(row.is_paid_hourly),
    isActive: Boolean(row.is_active),
    trackingStartDate: toLocalDate(row.tracking_start_date),
  };
}

export function mapRateRow(row: RowDataPacket): TimeProfileRate {
  const effectiveFrom = toLocalDate(row.effective_from);
  if (effectiveFrom === null) {
    throw new Error('time_profile_rate.effective_from must not be null');
  }
  return {
    id: Number(row.id),
    profileId: Number(row.profile_id),
    effectiveFrom,
    roleName: String(row.role_name),
    expectedWeeklyHours: toNumber(row.expected_weekly_hours),
    costRate: toNumber(row.cost_rate),
    billableRate: toNumber(row.billable_rate),
  };
}
```

- [ ] **Step 5: Run the tests and verify they pass**

```bash
pnpm build:types
pnpm --filter @argos/server test
```

Expected: PASS, 177 tests (174 plus 3 added by the Task 4 date-bug fix).

- [ ] **Step 6: Write the read services**

Create `apps/server/src/modules/time/services/categoriesRepo.ts`:

```ts
// apps/server/src/modules/time/services/categoriesRepo.ts
import type { RowDataPacket } from 'mysql2/promise';
import type { TimeCategory } from '@argos/types';
import { argosPool } from '../../../config/database';
import { mapCategoryRow } from './rowMappers';

/** Every category, in display order. Includes non-selectable ones for reporting. */
export async function listCategories(): Promise<TimeCategory[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT id, code, display_name, category_type, system_area,
              is_selectable, display_order
         FROM time_category
        ORDER BY display_order, display_name`,
    );
    return rows.map(mapCategoryRow);
  } finally {
    connection.release();
  }
}
```

Create `apps/server/src/modules/time/services/entityConfig.ts`:

```ts
// apps/server/src/modules/time/services/entityConfig.ts
import type { RowDataPacket } from 'mysql2/promise';
import type { EntityConfigEntry, EntityType } from '@argos/types';
import { argosPool } from '../../../config/database';
import { defaultBillableFor } from './seed/entityConfigSeed';

/**
 * Every client with its billability default.
 *
 * LEFT JOIN, not INNER: a client with no config row must still appear, flagged
 * unconfigured, or a newly added client would be invisible in the admin screen
 * and silently default to billable at entry time.
 */
export async function listEntityConfig(): Promise<EntityConfigEntry[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT c.record_id, c.name, c.status, c.entity_type,
              tec.default_billable
         FROM clients c
         LEFT JOIN time_entity_config tec ON tec.client_record_id = c.record_id
        ORDER BY c.name`,
    );

    return rows.map((row) => {
      const entityType = String(row.entity_type) as EntityType;
      return {
        clientRecordId: Number(row.record_id),
        clientName: String(row.name ?? ''),
        clientStatus: row.status === null ? null : String(row.status),
        entityType,
        // An unconfigured client reads as billable (BL-02), but `configured`
        // tells the screen it is a derived default rather than a decision.
        // An explicitly configured row always wins over the derived default.
        // Call the tested pure rule rather than restating it: a second
        // expression of BL-02 here would drift from the seed path.
        defaultBillable: row.default_billable === null
          ? defaultBillableFor(entityType)
          : Boolean(row.default_billable),
        configured: row.default_billable !== null,
      };
    });
  } finally {
    connection.release();
  }
}
```

Create `apps/server/src/modules/time/services/profiles.ts`:

```ts
// apps/server/src/modules/time/services/profiles.ts
import type { RowDataPacket } from 'mysql2/promise';
import type { LocalDate, ProfileWithRate } from '@argos/types';
import { argosPool } from '../../../config/database';
import { mapProfileRow, mapRateRow } from './rowMappers';
import { resolveRateFor } from './rates';

/**
 * Every profile with the rate effective on `asOf`.
 *
 * Rates are resolved in application code by `resolveRateFor` rather than with a
 * correlated subquery, so the "greatest effective_from at or before the date"
 * rule lives in one tested place instead of being restated in SQL.
 */
export async function listProfiles(asOf: LocalDate): Promise<ProfileWithRate[]> {
  const connection = await argosPool.getConnection();
  try {
    const [profileRows] = await connection.execute<RowDataPacket[]>(
      `SELECT id, user_id, display_name, timezone, is_paid_hourly,
              is_active, tracking_start_date
         FROM time_profile
        ORDER BY is_active DESC, display_name`,
    );

    const [rateRows] = await connection.execute<RowDataPacket[]>(
      `SELECT id, profile_id, effective_from, role_name,
              expected_weekly_hours, cost_rate, billable_rate
         FROM time_profile_rate`,
    );

    const rates = rateRows.map(mapRateRow);

    return profileRows.map((row) => {
      const profile = mapProfileRow(row);
      return {
        profile,
        effectiveRate: resolveRateFor(
          rates.filter((r) => r.profileId === profile.id),
          asOf,
        ),
      };
    });
  } finally {
    connection.release();
  }
}
```

- [ ] **Step 7: Verify the build**

```bash
pnpm --filter @argos/server build
```

Expected: exits 0. Under `noUncheckedIndexedAccess`, indexing a row must be guarded — the mappers take a row rather than an array, so no indexing occurs here.

- [ ] **Step 8: Commit**

```bash
git add apps/server/src/modules/time/services/rowMappers.ts apps/server/src/modules/time/services/rowMappers.test.ts apps/server/src/modules/time/services/categoriesRepo.ts apps/server/src/modules/time/services/entityConfig.ts apps/server/src/modules/time/services/profiles.ts packages/types/src/time/index.ts
git commit -m "feat(time): add row mappers and foundation read services"
```

---

### Task 5: Routes and controller

Exposes the three reads. Cost data is not part of Phase 1, but `listProfiles` returns rate rows containing `costRate`, so the controller must strip them for callers without `canViewCost` — enforced by omission, before the response is built.

**Files:**
- Create: `apps/server/src/modules/time/controller.ts`
- Create: `apps/server/src/modules/time/controller.test.ts`
- Create: `apps/server/src/modules/time/routes.ts`
- Modify: `apps/server/src/routes/index.ts`

**Interfaces:**
- Consumes: `listCategories`, `listEntityConfig`, `listProfiles`, `attachTimeCapabilities`, `TimeCapabilities`, `ProfileWithRate`.
- Produces:
  - `redactProfileRates(profiles: ProfileWithRate[], capabilities: TimeCapabilities): ProfileWithRate[]`
  - `timeRoutes: Router` mounted at `/api/time`

- [ ] **Step 1: Write the failing test**

Create `apps/server/src/modules/time/controller.test.ts`:

```ts
// apps/server/src/modules/time/controller.test.ts
import { describe, it, expect } from 'vitest';
import type { ProfileWithRate, TimeCapabilities } from '@argos/types';
import { redactProfileRates } from './controller';

const caps = (over: Partial<TimeCapabilities> = {}): TimeCapabilities => ({
  canViewTime: true, canViewCost: false, canViewSubmissions: false,
  canLockPayment: false, canEditOthersTime: false,
  canOverrideBillability: false, canManageProfiles: false, ...over,
});

const profiles: ProfileWithRate[] = [
  {
    profile: {
      id: 1, userId: 5, displayName: 'Andrew Flicker',
      timezone: 'America/Los_Angeles', isPaidHourly: false,
      isActive: true, trackingStartDate: '2026-09-01',
    },
    effectiveRate: {
      id: 1, profileId: 1, effectiveFrom: '2026-09-01', roleName: 'Strategist',
      expectedWeeklyHours: 40, costRate: 100, billableRate: 150,
    },
  },
];

describe('redactProfileRates', () => {
  it('keeps rates intact for a caller who may view cost', () => {
    const out = redactProfileRates(profiles, caps({ canViewCost: true }));
    expect(out[0]!.effectiveRate!.costRate).toBe(100);
    expect(out[0]!.effectiveRate!.billableRate).toBe(150);
  });

  it('removes cost and billable rates for a caller who may not', () => {
    const out = redactProfileRates(profiles, caps());
    expect(out[0]!.effectiveRate!.costRate).toBe(0);
    expect(out[0]!.effectiveRate!.billableRate).toBe(0);
  });

  it('keeps expected weekly hours, which are not cost data', () => {
    // Utilization needs the denominator, and it is not compensation.
    const out = redactProfileRates(profiles, caps());
    expect(out[0]!.effectiveRate!.expectedWeeklyHours).toBe(40);
    expect(out[0]!.effectiveRate!.roleName).toBe('Strategist');
  });

  it('does not mutate the caller array', () => {
    redactProfileRates(profiles, caps());
    expect(profiles[0]!.effectiveRate!.costRate).toBe(100);
  });

  it('handles a profile with no effective rate', () => {
    const none: ProfileWithRate[] = [{ profile: profiles[0]!.profile, effectiveRate: null }];
    expect(redactProfileRates(none, caps())[0]!.effectiveRate).toBeNull();
  });
});
```

- [ ] **Step 2: Run the test and verify it fails**

```bash
pnpm --filter @argos/server test
```

Expected: FAIL — `Failed to resolve import "./controller"`.

- [ ] **Step 3: Write the controller**

Create `apps/server/src/modules/time/controller.ts`:

```ts
// apps/server/src/modules/time/controller.ts
import type { Request, Response } from 'express';
import type { ProfileWithRate, TimeCapabilities } from '@argos/types';
import { listCategories } from './services/categoriesRepo';
import { listEntityConfig } from './services/entityConfig';
import { listProfiles } from './services/profiles';

/**
 * Strip cost and billable rates from profiles for a caller who may not see them.
 *
 * Cost restriction is enforced by omission: the values are zeroed before the
 * response is constructed rather than hidden in the client. Expected weekly
 * hours and role stay — those are not compensation, and utilization needs them.
 *
 * Zeroing rather than deleting keeps the response shape stable, so the client
 * needs no optional-field handling for a difference it cannot act on.
 */
export function redactProfileRates(
  profiles: ProfileWithRate[],
  capabilities: TimeCapabilities,
): ProfileWithRate[] {
  if (capabilities.canViewCost) return profiles;

  return profiles.map((entry) => ({
    profile: entry.profile,
    effectiveRate: entry.effectiveRate === null
      ? null
      : { ...entry.effectiveRate, costRate: 0, billableRate: 0 },
  }));
}

// `today` lives in ./localToday, a pure module importing nothing that reaches
// config/database, so it can be unit tested. It is SERVER-local, and is only a
// default for this admin read — not the member-timezone "today" that ME-02
// requires for the daily log.

export const timeController = {
  async getCategories(_req: Request, res: Response): Promise<void> {
    try {
      res.json({ success: true, data: await listCategories() });
    } catch (error) {
      console.error('[time] getCategories failed:', error);
      res.status(500).json({ success: false, error: 'Failed to load categories' });
    }
  },

  async getEntityConfig(_req: Request, res: Response): Promise<void> {
    try {
      res.json({ success: true, data: await listEntityConfig() });
    } catch (error) {
      console.error('[time] getEntityConfig failed:', error);
      res.status(500).json({ success: false, error: 'Failed to load entity config' });
    }
  },

  async getProfiles(req: Request, res: Response): Promise<void> {
    const capabilities = req.timeCapabilities;
    if (!capabilities) {
      res.status(500).json({ success: false, error: 'Capabilities not resolved' });
      return;
    }

    const asOf = typeof req.query.asOf === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.asOf)
      ? req.query.asOf
      : today();

    try {
      const profiles = await listProfiles(asOf);
      res.json({ success: true, data: redactProfileRates(profiles, capabilities) });
    } catch (error) {
      console.error('[time] getProfiles failed:', error);
      res.status(500).json({ success: false, error: 'Failed to load profiles' });
    }
  },
};
```

- [ ] **Step 4: Write the router**

Create `apps/server/src/modules/time/routes.ts`:

```ts
// apps/server/src/modules/time/routes.ts
import { Router } from 'express';
import { timeController } from './controller';
import { attachTimeCapabilities } from './services/requestCapabilities';

const router: Router = Router();

// Every route needs capabilities. Module access itself is checked at the mount
// point in routes/index.ts, the same way sem, seo and clients are.
router.use(attachTimeCapabilities);

router.get('/categories', timeController.getCategories);
router.get('/entity-config', timeController.getEntityConfig);
router.get('/profiles', timeController.getProfiles);

export const timeRoutes: Router = router;
```

- [ ] **Step 5: Mount it**

In `apps/server/src/routes/index.ts`, add the import beside the other module routers:

```ts
import { timeRoutes } from '../modules/time/routes';
```

Then add the mount next to the other protected modules, immediately after the `/clients` line:

```ts
router.use('/time', checkModulePermission('time', 'access'), timeRoutes);
```

- [ ] **Step 6: Run the tests and verify they pass**

```bash
pnpm --filter @argos/server test
pnpm --filter @argos/server build
```

Expected: PASS, 183 tests; build exits 0 (182 plus 1 for the localToday fix).

- [ ] **Step 7: Commit**

```bash
git add apps/server/src/modules/time/controller.ts apps/server/src/modules/time/controller.test.ts apps/server/src/modules/time/routes.ts apps/server/src/routes/index.ts
git commit -m "feat(time): expose categories, entity config and profiles"
```

---

### Task 6: Seeder script

A runnable, idempotent seeder with a pre-write guard. The guard checks that the target actually looks like the live database — the `time` module row is present and jobs have run recently — because a successful connection says nothing about *which* database answered, and a seeder that writes reference data into the wrong place is quiet about it.

The guard's decision is a pure function, so it is unit tested rather than proved by pointing the script at a database that fails it.

**Files:**
- Create: `apps/server/src/modules/time/services/seed/seedTarget.ts`
- Create: `apps/server/src/modules/time/services/seed/seedTarget.test.ts`
- Create: `apps/server/src/modules/time/services/seed/runSeed.ts`
- Create: `apps/server/scripts/seed-time-foundation.ts`
- Modify: `packages/types/src/time/index.ts`

**Interfaces:**
- Consumes: `buildCategoryUpsert`, `buildEntityConfigUpsert`, `TIME_CATEGORY_SEED`.
- Produces:
  - `checkSeedTarget(state: SeedTargetState, nowMs: number): { ok: true } | { ok: false; reason: string }`
  - `seedTimeFoundation(): Promise<{ categories: number; entities: number }>`
  - `SeedTargetState` in `@argos/types`

- [ ] **Step 1: Add the guard state type**

Append to `packages/types/src/time/index.ts`:

```ts
/** What the seeder inspects before writing, to confirm the target is the live database. */
export interface SeedTargetState {
  /** Newest job_execution_logs timestamp, or null if the table is empty. */
  newestJobAtMs: number | null;
  /** Count of module rows with slug 'time'. Should be exactly 1. */
  timeModuleRows: number;
}
```

- [ ] **Step 2: Write the failing guard test**

Create `apps/server/src/modules/time/services/seed/seedTarget.test.ts`:

```ts
// apps/server/src/modules/time/services/seed/seedTarget.test.ts
import { describe, it, expect } from 'vitest';
import { checkSeedTarget, MAX_JOB_AGE_HOURS } from './seedTarget';

const NOW = Date.UTC(2026, 7, 17, 20, 0, 0);
const hoursAgo = (h: number) => NOW - h * 3_600_000;

describe('checkSeedTarget', () => {
  it('accepts a live target', () => {
    expect(checkSeedTarget({ newestJobAtMs: hoursAgo(2), timeModuleRows: 1 }, NOW))
      .toEqual({ ok: true });
  });

  it('accepts a job log right at the age limit', () => {
    const result = checkSeedTarget(
      { newestJobAtMs: hoursAgo(MAX_JOB_AGE_HOURS - 0.1), timeModuleRows: 1 }, NOW);
    expect(result.ok).toBe(true);
  });

  it('rejects a target whose jobs stopped running', () => {
    const result = checkSeedTarget({ newestJobAtMs: hoursAgo(24 * 9), timeModuleRows: 1 }, NOW);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toMatch(/216h old/);
  });

  it('rejects a target with no job history at all', () => {
    const result = checkSeedTarget({ newestJobAtMs: null, timeModuleRows: 1 }, NOW);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toMatch(/no job executions/);
  });

  it('rejects a target where the time module row is missing', () => {
    // Reference data cannot be seeded before the module exists, and its absence
    // is a strong signal the setup SQL has not been run here.
    const result = checkSeedTarget({ newestJobAtMs: hoursAgo(1), timeModuleRows: 0 }, NOW);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toMatch(/time` module row/);
  });

  it('reports the module problem before the freshness problem', () => {
    // Both wrong: the missing module is the more actionable message.
    const result = checkSeedTarget({ newestJobAtMs: null, timeModuleRows: 0 }, NOW);
    expect(result.ok === false && result.reason).toMatch(/time` module row/);
  });
});
```

- [ ] **Step 3: Run the test and verify it fails**

```bash
pnpm --filter @argos/server test
```

Expected: FAIL — `Failed to resolve import "./seedTarget"`.

- [ ] **Step 4: Write the guard**

Create `apps/server/src/modules/time/services/seed/seedTarget.ts`:

```ts
// apps/server/src/modules/time/services/seed/seedTarget.ts
import type { SeedTargetState } from '@argos/types';

/** A target whose jobs have not run this recently is not the live database. */
export const MAX_JOB_AGE_HOURS = 48;

export type SeedTargetVerdict = { ok: true } | { ok: false; reason: string };

/**
 * Whether it is safe to write reference data to this target.
 *
 * `nowMs` is a parameter rather than read from the clock so the rule is
 * testable. Checks the module row first: it is the more actionable failure, and
 * seeding categories into a database with no `time` module means the setup SQL
 * was never run there.
 */
export function checkSeedTarget(state: SeedTargetState, nowMs: number): SeedTargetVerdict {
  if (state.timeModuleRows !== 1) {
    return {
      ok: false,
      reason: 'the `time` module row is missing — run the setup SQL against this database first',
    };
  }

  if (state.newestJobAtMs === null) {
    return { ok: false, reason: 'no job executions recorded — this does not look like the live database' };
  }

  const ageHours = (nowMs - state.newestJobAtMs) / 3_600_000;
  if (!(ageHours < MAX_JOB_AGE_HOURS)) {
    return {
      ok: false,
      reason: `newest job execution is ${ageHours.toFixed(0)}h old, expected under ${MAX_JOB_AGE_HOURS}h — ` +
              'this does not look like the live database',
    };
  }

  return { ok: true };
}
```

- [ ] **Step 5: Run the tests and verify they pass**

```bash
pnpm build:types
pnpm --filter @argos/server test
```

Expected: PASS, 192 tests (the final review's fix wave later raised this to 200).

- [ ] **Step 6: Write the seeder**

Create `apps/server/src/modules/time/services/seed/runSeed.ts`:

```ts
// apps/server/src/modules/time/services/seed/runSeed.ts
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { EntityType } from '@argos/types';
import { argosPool } from '../../../../config/database';
import { TIME_CATEGORY_SEED } from '../categories';
import { buildCategoryUpsert } from './categorySeed';
import { buildEntityConfigUpsert } from './entityConfigSeed';

/**
 * Seed time_category and time_entity_config. Idempotent.
 *
 * Both statements run in one transaction: a half-seeded reference table would
 * let entries be created against some categories and not others.
 */
export async function seedTimeFoundation(): Promise<{ categories: number; entities: number }> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const categories = buildCategoryUpsert(TIME_CATEGORY_SEED);
    const [categoryResult] = await connection.execute<ResultSetHeader>(
      categories.sql, categories.params,
    );

    const [clientRows] = await connection.execute<RowDataPacket[]>(
      'SELECT record_id, entity_type FROM clients',
    );
    const clients = clientRows.map((row) => ({
      recordId: Number(row.record_id),
      entityType: String(row.entity_type) as EntityType,
    }));

    const entities = buildEntityConfigUpsert(clients);
    const [entityResult] = await connection.execute<ResultSetHeader>(
      entities.sql, entities.params,
    );

    await connection.commit();

    return {
      categories: categoryResult.affectedRows,
      entities: entityResult.affectedRows,
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
```

- [ ] **Step 7: Write the script**

Create `apps/server/scripts/seed-time-foundation.ts`:

```ts
// apps/server/scripts/seed-time-foundation.ts
//
// Seeds time_category (19 rows) and time_entity_config (one row per client).
// Idempotent: re-running refreshes category display data and adds config rows
// for new clients, without reverting a billability an admin has changed.
//
//   pnpm --filter @argos/server exec ts-node scripts/seed-time-foundation.ts
//
// Refuses to run unless the target looks like the live database: the `time`
// module row must exist and jobs must have run recently. Connecting proves
// nothing about which database answered, and this writes reference data the
// whole module depends on.

import 'dotenv/config';

import type { RowDataPacket } from 'mysql2/promise';
import { argosPool } from '../src/config/database';
import { seedTimeFoundation } from '../src/modules/time/services/seed/runSeed';
import { checkSeedTarget } from '../src/modules/time/services/seed/seedTarget';

async function assertTargetIsLive(): Promise<void> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.query<RowDataPacket[]>(
      `SELECT (SELECT MAX(created_at) FROM job_execution_logs) newest_job,
              (SELECT COUNT(*) FROM user)                      users,
              (SELECT COUNT(*) FROM clients)                   clients,
              (SELECT COUNT(*) FROM module WHERE slug='time')  time_module`,
    );
    const row = rows[0];
    if (!row) throw new Error('freshness query returned no rows');

    console.log(`  users=${row.users}  clients=${row.clients}  time module=${row.time_module}`);
    console.log(`  newest job execution: ${row.newest_job ?? 'none'}`);

    const verdict = checkSeedTarget(
      {
        newestJobAtMs: row.newest_job === null ? null : new Date(String(row.newest_job)).getTime(),
        timeModuleRows: Number(row.time_module),
      },
      Date.now(),
    );

    if (!verdict.ok) throw new Error(verdict.reason);
    console.log('  guard passed');
  } finally {
    connection.release();
  }
}

async function main(): Promise<void> {
  await assertTargetIsLive();

  const result = await seedTimeFoundation();
  console.log(`time_category      ${result.categories} row(s) affected`);
  console.log(`time_entity_config ${result.entities} row(s) affected`);

  const connection = await argosPool.getConnection();
  try {
    const [counts] = await connection.query<RowDataPacket[]>(
      `SELECT (SELECT COUNT(*) FROM time_category)                          categories,
              (SELECT COUNT(*) FROM time_category WHERE is_selectable = 1)  selectable,
              (SELECT COUNT(*) FROM time_entity_config)                     configured,
              (SELECT COUNT(*) FROM clients)                                clients,
              (SELECT COUNT(*) FROM time_entity_config WHERE default_billable = 0) nonbillable`,
    );
    const c = counts[0];
    if (!c) throw new Error('verification query returned no rows');

    console.log('\nverification');
    console.log(`  categories:        ${c.categories} (expect 19)`);
    console.log(`  selectable:        ${c.selectable} (expect 18)`);
    console.log(`  entity config:     ${c.configured} of ${c.clients} clients`);
    console.log(`  nonbillable:       ${c.nonbillable} (expect 2 — StatBid and Poolaroo)`);

    const problems: string[] = [];
    if (Number(c.categories) !== 19) problems.push(`expected 19 categories, found ${c.categories}`);
    if (Number(c.selectable) !== 18) problems.push(`expected 18 selectable, found ${c.selectable}`);
    if (Number(c.configured) !== Number(c.clients)) {
      problems.push(`${c.clients} clients but ${c.configured} config rows`);
    }
    if (problems.length) {
      console.error('\nVERIFICATION FAILED:');
      problems.forEach((p) => console.error('  - ' + p));
      process.exit(1);
    }
    console.log('\nverification passed');
  } finally {
    connection.release();
    await argosPool.end();
  }
}

main().catch((error) => {
  console.error('Seed failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
```

- [ ] **Step 8: Verify it compiles**

```bash
pnpm --filter @argos/server test
pnpm --filter @argos/server build
```

Expected: 192 tests pass; build exits 0.

- [ ] **Step 9: STOP — request approval before writing**

Do not run this without the project owner's explicit approval in this session. There is no second database to rehearse on, so this run is the first and only one.

Report to them: that it writes only `time_category` and `time_entity_config`, that both writes are upserts inside one transaction and neither deletes anything, that the guard runs before any write, and the expected verification figures — 19 categories, 18 selectable, one config row per client (103), and exactly 2 nonbillable.

- [ ] **Step 10: On approval, run the seeder and verify**

With a proxy to `argos-31415:us-west2:argos-db` and the credentials from the `argosCredentials` secret:

```bash
pnpm --filter @argos/server exec ts-node scripts/seed-time-foundation.ts
```

Expected: `guard passed`, then `verification passed` with 19 / 18 / 103 / 2.

If the guard aborts, do not work around it. Read the reason: either the setup SQL has not been run against this database, or the tunnel is not pointing where you think it is.

- [ ] **Step 11: Commit**

```bash
git add apps/server/src/modules/time/services/seed/seedTarget.ts apps/server/src/modules/time/services/seed/seedTarget.test.ts apps/server/src/modules/time/services/seed/runSeed.ts apps/server/scripts/seed-time-foundation.ts packages/types/src/time/index.ts
git commit -m "feat(time): add the foundation seeder with a stale-target guard"
```

---

### Task 7: Client module and setup screen

Registers the module and adds one read-only screen. Its purpose is to prove the whole path end to end — SSO session, module permission, capability resolution, routes, services, seeded data, rendering in both themes. Editing screens are Phase 1b.

**Files:**
- Create: `apps/client/src/modules/time/module.tsx`
- Create: `apps/client/src/modules/time/setup/TimeSetup.tsx`
- Modify: `apps/client/src/config/moduleLoader.ts`

**Interfaces:**
- Consumes: `TimeCategory`, `EntityConfigEntry` from `@argos/types`; `env.API_URL`; `ModulesConfig`, `moduleRegistry`.
- Produces: a route at `/time/setup`.

- [ ] **Step 1: Register the module**

Create `apps/client/src/modules/time/module.tsx`:

```tsx
// apps/client/src/modules/time/module.tsx
import { ModulesConfig, moduleRegistry } from '@argos/types';
import { Clock } from 'lucide-react';

import TimeSetup from './setup/TimeSetup';

// `slug` must match the module row's slug, which is how the server resolves
// permissions. The numeric id is never referenced.
const timeModule: ModulesConfig = {
  title: 'Time Tracking',
  slug: 'time',
  icon: Clock,
  basePath: '/time',
  features: [
    {
      name: 'Setup',
      path: '/setup',
      component: TimeSetup,
    },
  ],
};

moduleRegistry.register(timeModule);

export default timeModule;
```

- [ ] **Step 2: Load it**

Add to `apps/client/src/config/moduleLoader.ts`, beside the other module imports:

```ts
import '../modules/time/module';
```

- [ ] **Step 3: Write the screen**

Create `apps/client/src/modules/time/setup/TimeSetup.tsx`:

```tsx
// apps/client/src/modules/time/setup/TimeSetup.tsx
import { useEffect, useState } from 'react';
import type { EntityConfigEntry, TimeCategory } from '@argos/types';
import env from '@/config/env';
import { Clock, AlertCircle } from 'lucide-react';

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${env.API_URL}/api/time${path}`, { credentials: 'include' });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  const body = await res.json();
  if (!body.success) throw new Error(body.error || 'Request failed');
  return body.data as T;
}

const TYPE_LABEL: Record<string, string> = {
  module: 'Module',
  leave: 'Paid leave',
  legacy: 'Migration only',
};

const ENTITY_LABEL: Record<string, string> = {
  external: 'Client',
  internal: 'StatBid',
  lab: 'Lab',
};

export default function TimeSetup() {
  const [categories, setCategories] = useState<TimeCategory[]>([]);
  const [entities, setEntities] = useState<EntityConfigEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      getJson<TimeCategory[]>('/categories'),
      getJson<EntityConfigEntry[]>('/entity-config'),
    ])
      .then(([c, e]) => {
        if (cancelled) return;
        setCategories(c);
        setEntities(e);
      })
      .catch((err) => { if (!cancelled) setError(err.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  if (loading) {
    return <div className="p-6 text-gray-600 dark:text-gray-300">Loading…</div>;
  }

  if (error) {
    return (
      <div className="p-6">
        <div className="flex items-start gap-3 rounded-lg border border-red-300 bg-red-50 p-4
                        dark:border-red-800 dark:bg-red-950">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
          <div>
            <p className="font-medium text-red-800 dark:text-red-200">Could not load setup</p>
            <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
          </div>
        </div>
      </div>
    );
  }

  const nonbillable = entities.filter((e) => !e.defaultBillable);
  const unconfigured = entities.filter((e) => !e.configured);

  return (
    <div className="p-6 space-y-8">
      <header className="flex items-center gap-3">
        <Clock className="h-6 w-6" style={{ color: '#346ED9' }} />
        <div>
          <h1 className="text-xl font-semibold text-gray-900 dark:text-gray-50">
            Time Tracking Setup
          </h1>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Reference data the entry and reporting screens depend on.
          </p>
        </div>
      </header>

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide
                       text-gray-500 dark:text-gray-400">
          Categories ({categories.length})
        </h2>
        <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 dark:bg-gray-800">
              <tr>
                <th className="px-4 py-2 text-left font-medium text-gray-700 dark:text-gray-200">Category</th>
                <th className="px-4 py-2 text-left font-medium text-gray-700 dark:text-gray-200">Type</th>
                <th className="px-4 py-2 text-left font-medium text-gray-700 dark:text-gray-200">Area</th>
                <th className="px-4 py-2 text-left font-medium text-gray-700 dark:text-gray-200">Selectable</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
              {categories.map((c) => (
                <tr key={c.id} className="bg-white dark:bg-gray-900">
                  <td className="px-4 py-2 text-gray-900 dark:text-gray-100">{c.displayName}</td>
                  <td className="px-4 py-2 text-gray-600 dark:text-gray-400">
                    {TYPE_LABEL[c.categoryType] ?? c.categoryType}
                  </td>
                  <td className="px-4 py-2 text-gray-600 dark:text-gray-400">{c.systemArea ?? '—'}</td>
                  <td className="px-4 py-2">
                    {c.isSelectable
                      ? <span className="text-gray-600 dark:text-gray-400">Yes</span>
                      : <span className="font-medium text-amber-700 dark:text-amber-400">
                          No — historical only
                        </span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide
                       text-gray-500 dark:text-gray-400">
          Entities ({entities.length})
        </h2>
        <p className="mb-3 text-sm text-gray-600 dark:text-gray-400">
          {nonbillable.length} nonbillable
          {nonbillable.length > 0 && `: ${nonbillable.map((e) => e.clientName).join(', ')}`}
          {unconfigured.length > 0 && ` · ${unconfigured.length} not yet configured`}
        </p>
        <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 dark:bg-gray-800">
              <tr>
                <th className="px-4 py-2 text-left font-medium text-gray-700 dark:text-gray-200">Entity</th>
                <th className="px-4 py-2 text-left font-medium text-gray-700 dark:text-gray-200">Kind</th>
                <th className="px-4 py-2 text-left font-medium text-gray-700 dark:text-gray-200">Status</th>
                <th className="px-4 py-2 text-left font-medium text-gray-700 dark:text-gray-200">Default billable</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
              {entities.map((e) => (
                <tr key={e.clientRecordId} className="bg-white dark:bg-gray-900">
                  <td className="px-4 py-2 text-gray-900 dark:text-gray-100">{e.clientName}</td>
                  <td className="px-4 py-2 text-gray-600 dark:text-gray-400">
                    {ENTITY_LABEL[e.entityType] ?? e.entityType}
                  </td>
                  <td className="px-4 py-2 text-gray-600 dark:text-gray-400">{e.clientStatus ?? '—'}</td>
                  <td className="px-4 py-2 text-gray-600 dark:text-gray-400">
                    {e.defaultBillable ? 'Billable' : 'Nonbillable'}
                    {!e.configured && (
                      <span className="ml-2 text-xs text-amber-700 dark:text-amber-400">(default)</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
```

- [ ] **Step 4: Build the client**

```bash
pnpm --filter @argos/client build
```

Expected: builds clean. The pre-existing chunk-size warning is unrelated.

- [ ] **Step 5: Verify end to end**

Start the proxy, then `pnpm dev` from the repo root. Sign in and check:

1. **Time Tracking** appears in the sidebar.
2. `/time/setup` lists **19 categories**, with *Unclassified Legacy* marked "No — historical only".
3. The entity table lists every client, with **StatBid and Poolaroo shown Nonbillable**.
4. Toggle the theme — both tables stay legible in light and dark.
5. In the Permission Manager, remove your own access to Time Tracking, reload, and confirm the module disappears and `/api/time/categories` returns 403. Restore it afterwards.

Step 5 is the real test of this task: it exercises the permission chain the whole module depends on.

- [ ] **Step 6: Commit**

```bash
git add apps/client/src/modules/time/module.tsx apps/client/src/modules/time/setup/TimeSetup.tsx apps/client/src/config/moduleLoader.ts
git commit -m "feat(time): register the module and add a read-only setup screen"
```

---

## Phase 1 exit criteria

- [ ] `pnpm --filter @argos/server test` passes with 200 tests.
- [ ] `pnpm --filter @argos/server build` and `pnpm --filter @argos/client build` both exit 0.
- [ ] The seeder's guard passes against the live database, and its decision logic is covered by unit tests.
- [ ] The database holds 19 categories, 18 selectable, one `time_entity_config` row per client, exactly 2 nonbillable.
- [ ] A signed-in team member sees Time Tracking and can load `/time/setup`.
- [ ] Removing module access hides the module and makes `/api/time/*` return 403.
- [ ] No file under `apps/server/src/modules/time/` references `dataPool` or `poolarooPool`.

## Deliberately not in Phase 1

**Editing screens (Phase 1b).** Changing an entity's billability, and creating or editing profiles and rates, all need write endpoints, optimistic UI and audit events. The read path has to be trustworthy first.

**Profile data.** `time_profile` and `time_profile_rate` stay empty. Populating them needs BA-4 (person → Argos user) and BA-8 (role, timezone, expected hours, rates) confirmed, and BA-8 contains compensation data that should not pass through a spreadsheet in the repo. The read services and screens work correctly against an empty table.

**Cost display.** `redactProfileRates` zeroes cost for callers without `canViewCost`, and Phase 1 has no screen that shows it. The full permission-aware reporting surface is Phase 4.


---

## Deviations applied during execution

Recorded so Phase 2 inherits the contracts that exist rather than the ones this plan originally specified. Each was ruled on during execution with the spec as the binding authority.

| What the plan said | What was built | Why |
| --- | --- | --- |
| Branch off `main` | Branched off `feature/time-tracking-spec` | Phase 0 never landed on `main`, so every import would have failed to resolve. |
| Pure and thin code share a file | Pure logic lives in its own file, re-exported from its thin partner: `permissionMap.ts`, `redactRates.ts`, `localToday.ts`, `seedTarget.ts`, `parseLocalDateParam.ts` | `config/env.ts` calls `process.exit(1)` at import time, so a test importing anything that reaches `config/database` kills the whole vitest run. The rule: a pure sibling lives beside its thin partner. |
| `toISOString().slice(0, 10)` to format a DATE | Built from local components | mysql2 returns DATE at local midnight; `toISOString` shifts the date back a day in positive-UTC-offset timezones. `weeks.ts` and `parseLocalDateParam.ts` still use `toISOString` legitimately, because their `Date`s are UTC-anchored via `Date.UTC`. All four formatters cross-reference each other. |
| `GET /profiles`, module access | `GET /admin/profiles`, `canManageProfiles` | Spec §7. The plan's gate would have let any team member list every profile including `isPaidHourly`. |
| Invalid `asOf` silently falls back to today | Missing falls back; present-but-invalid returns 400 | `?asOf=2026-02-30` passed the old regex and returned today's rates on a compensation-adjacent read. |
| `defaultBillableFor` in `seed/entityConfigSeed.ts` | In `services/billability.ts` | BL-02 belongs beside `deriveBillable`; a read service was importing it out of the seed subtree. |
| `EntityConfigEntry.clientName: string` | `string \| null` | A null name collapsed to `''` and rendered as an unlabeled row. |
| Tests and `scripts/` typechecked by nothing | `tsconfig.check.json` plus a `typecheck` script | The seeder writes production reference data and was covered by no typecheck. Adding the pass immediately surfaced 13 real errors in `parseHarvest.test.ts`. |

### Carried into Phase 2

- **Cost omission is not implemented.** `redactProfileRates` zeroes `costRate`/`billableRate`; `services/profiles.ts` selects them unconditionally. Spec §2.2 requires the columns never enter the `SELECT`. Both halves must change together, and the response needs a type where cost is absent rather than `0`, since `TimeProfileRate.costRate` is a non-optional `number`. Safe only while `time_profile_rate` is empty — Phase 2 ends that.
- **`localToday.today()` is server-local.** ME-02 requires member-timezone today for the daily log; `time_profile.timezone` exists for it.
- **`/admin/entity-config` (write) still owes `canManageProfiles`.** The Phase 1 read at `/entity-config` is deliberately access-level, because this phase's goal is a team member seeing entity billability.
- **The unconfigured-client billable fallback in `entityConfig.ts` is display-only.** Spec §3.2 deliberately has no "missing row means billable" rule; the write path must fail or create a row instead.
- **`listProfiles` reads all of `time_profile_rate` with no `WHERE`** and filters in JS. Fine at current scale; O(profiles x rate-history) as rates accumulate.
