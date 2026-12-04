// apps/server/src/modules/dev-tools/feed-data-tool/pipelines/staging-delta.ts

import type { IncrementalStagingMode, LiveStagingRow, StagingApplyStrategy, StagingDiffResult } from '@argos/types';

/**
 * Incremental staging: decide which source rows are already in live staging,
 * so Phase A writes only what changed instead of the whole feed.
 *
 * A source row is "already staged" when live staging holds a row with the same
 * external_row_key AND the same raw_hash. Matching is on the multiset of
 * (key, hash) pairs: keys are not unique (row-split and keyless sources repeat
 * them), so each live row can satisfy exactly one incoming row.
 *
 * Row order is deliberately not part of the comparison. That matches the
 * contract the rest of the pipeline already works to: the collection
 * fingerprint in staging-fingerprint.ts is order-independent because "source
 * adapters make no guarantee about row order", so a re-fetch that only
 * reorders rows already skips the materialize today.
 *
 * Pure logic, no database access: import-pipeline.service.ts feeds it.
 */

export class StagingDiff {
  // key → hash → staging ids still available to match.
  private readonly available = new Map<string, Map<string, number[]>>();
  // Live rows that can never match (no stored hash).
  private readonly unmatchable: number[] = [];
  private readonly keptIds: number[] = [];
  private rowsSeen = 0;
  private rowsChanged = 0;

  constructor(liveRows: Iterable<LiveStagingRow>) {
    for (const row of liveRows) this.addLive(row);
  }

  addLive(row: LiveStagingRow): void {
    if (!row.hash) {
      this.unmatchable.push(row.stagingId);
      return;
    }
    let byHash = this.available.get(row.key);
    if (!byHash) {
      byHash = new Map();
      this.available.set(row.key, byHash);
    }
    const ids = byHash.get(row.hash);
    if (ids) ids.push(row.stagingId); else byHash.set(row.hash, [row.stagingId]);
  }

  /** Records one incoming row. Returns true when it must be written to staging. */
  observe(key: string, hash: string): boolean {
    this.rowsSeen++;
    const ids = this.available.get(key)?.get(hash);
    const matched = ids?.pop();
    if (matched !== undefined) {
      this.keptIds.push(matched);
      return false;
    }
    this.rowsChanged++;
    return true;
  }

  /** Call once, after the last observe(). */
  finish(): StagingDiffResult {
    const removedIds = [...this.unmatchable];
    for (const byHash of this.available.values()) {
      for (const ids of byHash.values()) removedIds.push(...ids);
    }
    return {
      rowsSeen: this.rowsSeen,
      rowsChanged: this.rowsChanged,
      keptIds: this.keptIds,
      removedIds,
    };
  }
}

/**
 * How to make live staging match the source.
 *
 * - unchanged: nothing to write.
 * - append:    delete the removed rows from live staging and insert the changed
 *              ones. Costs one write per removed + changed row.
 * - swap:      copy the kept rows next to the changed ones in the shadow table
 *              and RENAME it live, as every import did before. Costs one write
 *              per kept row, so it wins once most of the feed changed.
 */
export function chooseApplyStrategy(diff: StagingDiffResult): StagingApplyStrategy {
  if (diff.rowsChanged === 0 && diff.removedIds.length === 0) return 'unchanged';
  return diff.rowsChanged + diff.removedIds.length <= diff.keptIds.length ? 'append' : 'swap';
}

/**
 * FEED_INCREMENTAL_STAGING on the worker:
 * - off:    every run rewrites staging in full (the behaviour before this change).
 * - shadow: same writes as 'off', plus the diff is computed and recorded in the
 *           run's metrics, so its decisions can be checked against real runs.
 * - on:     only changed rows are written.
 * Unset or unrecognised means 'shadow'.
 */
export function resolveIncrementalStagingMode(raw: string | undefined): IncrementalStagingMode {
  return raw === 'off' || raw === 'on' ? raw : 'shadow';
}
