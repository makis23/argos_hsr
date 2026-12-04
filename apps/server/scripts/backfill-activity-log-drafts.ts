// apps/server/scripts/backfill-activity-log-drafts.ts
//
// One-time backfill: copies every draft out of the shopify_activity_log.drafts
// JSON blobs into shopify_activity_log_draft (one row per draft), using the
// same replaceEntryDrafts primitive the dual-write path uses — so re-running
// converges instead of duplicating, and entries touched by dual-write since
// the last run are simply overwritten with the current blob state (the blob
// is the source of truth until the read flip).
//
// Run from apps/server (same env preamble as verify-resource-store.ts):
//   FEED_WORKER_URL=http://x FEED_TASKS_SERVICE_ACCOUNT=x@x.iam.gserviceaccount.com \
//   FEED_TASKS_PROJECT=x FEED_TASKS_LOCATION=us-central1 FEED_IMPORT_QUEUE=x \
//   FEED_EXPORT_QUEUE=x GOOGLE_OAUTH_CLIENT_ID=x \
//   npx tsx --env-file=.env scripts/backfill-activity-log-drafts.ts [--check]
//
//   --check   verify-only: compare blob draft counts against row counts and
//             report mismatches, writing nothing.
//
// Safe to interrupt: per-entry transactions, nothing partial survives.

import 'dotenv/config';
import { argosPool } from '../src/config/database';
import { replaceEntryDrafts } from '../src/modules/dev-tools/test-api-calls/shopify-api/service/draft-store';
import type { ActivityLogDraftItem } from '@argos/types';

const CHECK_ONLY = process.argv.includes('--check');
const PAGE = 50; // entries per page — blobs can be MBs each, keep memory bounded

function parseDrafts(raw: any): ActivityLogDraftItem[] {
  if (!raw) return [];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return Array.isArray(raw) ? raw : [];
}

async function main(): Promise<void> {
  const started = Date.now();
  let lastId = 0;
  let entries = 0;
  let draftsSeen = 0;
  let rowsWritten = 0;
  const mismatches: { id: number; blob: number; rows: number }[] = [];
  const parseFailures: number[] = [];

  for (;;) {
    const [page]: any = await argosPool.query(
      `SELECT id, store_id, drafts, drafts_count
         FROM shopify_activity_log
        WHERE id > ? AND drafts IS NOT NULL
        ORDER BY id
        LIMIT ?`,
      [lastId, PAGE],
    );
    if (page.length === 0) break;

    for (const entry of page) {
      lastId = entry.id;
      entries++;
      const items = parseDrafts(entry.drafts);
      if (items.length === 0 && entry.drafts_count > 0) parseFailures.push(entry.id);
      draftsSeen += items.length;

      if (CHECK_ONLY) {
        const [cnt]: any = await argosPool.execute(
          'SELECT COUNT(*) AS n FROM shopify_activity_log_draft WHERE entry_id = ?',
          [entry.id],
        );
        const n = Number(cnt[0]?.n ?? 0);
        // Drafts whose GID parses to no known resource type are skipped by
        // design, so rows <= blob; flag only real divergence.
        if (n !== items.length) mismatches.push({ id: entry.id, blob: items.length, rows: n });
      } else {
        rowsWritten += await replaceEntryDrafts(entry.id, entry.store_id, items);
      }
    }
    console.log(
      `[backfill-drafts] ${CHECK_ONLY ? 'checked' : 'migrated'} ${entries} entries, ` +
        `${draftsSeen} drafts (last id ${lastId})`,
    );
  }

  const secs = ((Date.now() - started) / 1000).toFixed(1);
  console.log('');
  console.log(`[backfill-drafts] DONE in ${secs}s — ${entries} entries, ${draftsSeen} blob drafts`);
  if (!CHECK_ONLY) console.log(`[backfill-drafts] rows written: ${rowsWritten}`);
  if (parseFailures.length) {
    console.warn(
      `[backfill-drafts] ${parseFailures.length} entries had drafts_count > 0 but an unparseable ` +
        `blob: ${parseFailures.slice(0, 20).join(', ')}${parseFailures.length > 20 ? ', …' : ''}`,
    );
  }
  if (CHECK_ONLY) {
    if (mismatches.length === 0) {
      console.log('[backfill-drafts] VERIFY PASSED — every entry`s row count matches its blob');
    } else {
      console.warn(`[backfill-drafts] VERIFY FAILED — ${mismatches.length} mismatched entries:`);
      for (const m of mismatches.slice(0, 30)) {
        console.warn(`  entry ${m.id}: blob=${m.blob} rows=${m.rows}`);
      }
      process.exitCode = 1;
    }
  }
  await argosPool.end();
}

main().catch((e) => {
  console.error('[backfill-drafts] fatal:', e);
  process.exit(1);
});
