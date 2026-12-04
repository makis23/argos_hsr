// apps/server/scripts/audit-permissions.ts
//
// Read-only audit of module permissions. Changes nothing.
//
//   pnpm --filter @argos/server exec ts-node scripts/audit-permissions.ts
//
// Answers three questions:
//   1. Who currently holds access and admin on each module?
//   2. What would each user actually lose if their admin flag were revoked?
//   3. Who is affected by Client Management moving from Admin to Clients?

// Populate process.env from apps/server/.env before anything imports
// src/config/env.ts, which validates the whole environment synchronously at
// import time. This mirrors bootstrap.ts, which loads secrets from GCP Secret
// Manager before importing any other module.
import 'dotenv/config';

import type { RowDataPacket } from 'mysql2/promise';
// Imported after 'dotenv/config' on purpose — these run in source order, and
// src/config/env.ts validates the whole environment the moment it is loaded.
import { argosPool } from '../src/config/database';

/**
 * What the `admin` flag unlocks, per module.
 *
 * Derived by finding every checkModulePermission(..., 'admin') call in
 * apps/server/src. Access-level routes are excluded — revoking `admin` never
 * affects those. Keep this in step with the code if new admin routes are added.
 */
const ADMIN_FLAG_UNLOCKS: Record<string, string[]> = {
  admin: [
    'Permission Manager — read all users, grant/revoke permissions',
    'Account Status (accountStatus/routes.ts)',
    'Module Manager — create, update, delete modules (moduleManager/routes.ts)',
    'Monitoring (monitoring/routes.ts)',
  ],
  reports: [
    'Reports cache rebuild (reports/cache/cacheRoutes.ts, storeCacheRoutes.ts)',
  ],
  sem: [
    'Weekly recap generation (sem/weekly-recap/routes.ts)',
  ],
};

interface GrantRow extends RowDataPacket {
  user_id: number;
  name: string;
  email: string;
  slug: string;
  permission_access: number;
  permission_admin: number;
}

function heading(text: string): void {
  console.log(`\n${'='.repeat(78)}\n${text}\n${'='.repeat(78)}`);
}

async function main(): Promise<void> {
  const connection = await argosPool.getConnection();
  try {
    const [grants] = await connection.execute<GrantRow[]>(
      `SELECT r.user_id, u.name, u.email, m.slug,
              r.permission_access, r.permission_admin
         FROM module_user_rel r
         JOIN module m ON m.id = r.module_id
         JOIN user   u ON u.id = r.user_id
        ORDER BY u.name, m.slug`,
    );

    // ---- 1. Totals per module -------------------------------------------
    heading('1. Grants per module');
    const perModule = new Map<string, { access: number; admin: number }>();
    for (const g of grants) {
      const m = perModule.get(g.slug) ?? { access: 0, admin: 0 };
      m.access += g.permission_access;
      m.admin += g.permission_admin;
      perModule.set(g.slug, m);
    }
    console.log('  module        access  admin   admin flag unlocks');
    for (const [slug, m] of [...perModule.entries()].sort()) {
      const unlocks = ADMIN_FLAG_UNLOCKS[slug];
      const note = unlocks ? `${unlocks.length} feature(s)` : 'nothing — no admin-gated routes';
      console.log(
        `  ${slug.padEnd(12)}${String(m.access).padStart(6)}${String(m.admin).padStart(7)}   ${note}`,
      );
    }

    // ---- 2. Per-user admin holdings and their real cost ------------------
    heading('2. Who holds an admin flag, and what revoking it would cost');
    const admins = new Map<string, { email: string; modules: string[] }>();
    for (const g of grants) {
      if (!g.permission_admin) continue;
      const entry = admins.get(g.name) ?? { email: g.email, modules: [] as string[] };
      entry.modules.push(g.slug);
      admins.set(g.name, entry);
    }

    if (admins.size === 0) {
      console.log('  (nobody holds an admin flag)');
    }
    for (const [name, entry] of [...admins.entries()].sort()) {
      console.log(`\n  ${name} <${entry.email}>`);
      for (const slug of entry.modules.sort()) {
        const unlocks = ADMIN_FLAG_UNLOCKS[slug];
        if (!unlocks) {
          console.log(`    ${slug}: no admin-gated routes — the flag is inert, safe to revoke`);
          continue;
        }
        console.log(`    ${slug}: revoking would remove —`);
        unlocks.forEach((u) => console.log(`      - ${u}`));
      }
    }

    // ---- 3. Client Management move ---------------------------------------
    heading('3. Client Management: moved from the Admin module to Clients');
    const byUser = new Map<number, { name: string; email: string; admin: boolean; clients: boolean }>();
    for (const g of grants) {
      const u = byUser.get(g.user_id) ?? { name: g.name, email: g.email, admin: false, clients: false };
      if (g.slug === 'admin' && g.permission_access) u.admin = true;
      if (g.slug === 'clients' && g.permission_access) u.clients = true;
      byUser.set(g.user_id, u);
    }

    const losing = [...byUser.values()].filter((u) => u.admin && !u.clients);
    const gaining = [...byUser.values()].filter((u) => !u.admin && u.clients);

    console.log(`\n  Lose access (had admin, lack clients): ${losing.length}`);
    losing.forEach((u) => console.log(`    ${u.name} <${u.email}>`));

    console.log(`\n  Gain access (lack admin, have clients): ${gaining.length}`);
    gaining.forEach((u) => console.log(`    ${u.name} <${u.email}>`));
    if (gaining.length) {
      console.log(
        '\n  Review these in the Permission Manager. They can now reach Client\n' +
        '  Management, which edits shared client records.',
      );
    }

    heading('Done — nothing was modified');
  } finally {
    connection.release();
    await argosPool.end();
  }
}

main().catch((error) => {
  console.error('Audit failed:', error);
  process.exit(1);
});
