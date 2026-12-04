// apps/server/src/modules/dev-tools/feed-data-tool/pipelines/staging-delta.test.ts

import { describe, expect, it } from 'vitest';
import { StagingDiff, chooseApplyStrategy, resolveIncrementalStagingMode } from './staging-delta';

const live = (rows: Array<[number, string, string | null]>) =>
  rows.map(([stagingId, key, hash]) => ({ stagingId, key, hash }));

function diffOf(liveRows: Array<[number, string, string | null]>, incoming: Array<[string, string]>) {
  const diff = new StagingDiff(live(liveRows));
  const written = incoming.filter(([key, hash]) => diff.observe(key, hash));
  return { written, result: diff.finish() };
}

describe('StagingDiff', () => {
  it('writes nothing when the source matches staging, in any order', () => {
    const { written, result } = diffOf(
      [[1, 'a', 'h1'], [2, 'b', 'h2'], [3, 'c', 'h3']],
      [['c', 'h3'], ['a', 'h1'], ['b', 'h2']]
    );
    expect(written).toEqual([]);
    expect(result.rowsSeen).toBe(3);
    expect(result.rowsChanged).toBe(0);
    expect(result.removedIds).toEqual([]);
    expect([...result.keptIds].sort()).toEqual([1, 2, 3]);
    expect(chooseApplyStrategy(result)).toBe('unchanged');
  });

  it('replaces a changed row: the new version is written, the old one removed', () => {
    const { written, result } = diffOf(
      [[1, 'a', 'h1'], [2, 'b', 'h2'], [3, 'c', 'h3']],
      [['a', 'h1'], ['b', 'h2-new'], ['c', 'h3']]
    );
    expect(written).toEqual([['b', 'h2-new']]);
    expect(result.removedIds).toEqual([2]);
    expect(chooseApplyStrategy(result)).toBe('append');
  });

  it('removes rows the source no longer has and writes new ones', () => {
    const { written, result } = diffOf(
      [[1, 'a', 'h1'], [2, 'b', 'h2'], [3, 'c', 'h3'], [4, 'd', 'h4']],
      [['a', 'h1'], ['b', 'h2'], ['c', 'h3'], ['e', 'h5']]
    );
    expect(written).toEqual([['e', 'h5']]);
    expect(result.removedIds).toEqual([4]);
    expect(result.keptIds).toHaveLength(3);
  });

  it('matches repeated keys as a multiset, one live row per incoming row', () => {
    // Two identical rows live, three arrive: one is new.
    const more = diffOf([[1, 'k', 'h'], [2, 'k', 'h']], [['k', 'h'], ['k', 'h'], ['k', 'h']]);
    expect(more.written).toEqual([['k', 'h']]);
    expect(more.result.removedIds).toEqual([]);

    // Three live, two arrive: one is removed.
    const fewer = diffOf([[1, 'k', 'h'], [2, 'k', 'h'], [3, 'k', 'h']], [['k', 'h'], ['k', 'h']]);
    expect(fewer.written).toEqual([]);
    expect(fewer.result.removedIds).toHaveLength(1);
    expect(fewer.result.keptIds).toHaveLength(2);
  });

  it('needs key and hash to match — the same content under another key is a change', () => {
    const { written, result } = diffOf([[1, 'a', 'h1']], [['b', 'h1']]);
    expect(written).toEqual([['b', 'h1']]);
    expect(result.removedIds).toEqual([1]);
  });

  it('never matches a live row that has no stored hash', () => {
    const { written, result } = diffOf([[1, 'a', null]], [['a', 'h1']]);
    expect(written).toEqual([['a', 'h1']]);
    expect(result.removedIds).toEqual([1]);
  });

  it('treats an empty source as removing every live row', () => {
    const { result } = diffOf([[1, 'a', 'h1'], [2, 'b', 'h2']], []);
    expect(result.removedIds.sort()).toEqual([1, 2]);
    expect(chooseApplyStrategy(result)).toBe('swap');
  });

  it('writes everything on the first run, when staging is empty', () => {
    const { written, result } = diffOf([], [['a', 'h1'], ['b', 'h2']]);
    expect(written).toHaveLength(2);
    expect(chooseApplyStrategy(result)).toBe('swap');
  });
});

describe('chooseApplyStrategy', () => {
  const result = (rowsChanged: number, removed: number, kept: number) => ({
    rowsSeen: rowsChanged + kept,
    rowsChanged,
    removedIds: Array.from({ length: removed }, (_, i) => i),
    keptIds: Array.from({ length: kept }, (_, i) => 1000 + i),
  });

  it('appends while the delta is no bigger than what stays', () => {
    expect(chooseApplyStrategy(result(10, 10, 980))).toBe('append');
    expect(chooseApplyStrategy(result(50, 50, 100))).toBe('append');
  });

  it('swaps once the delta outweighs what stays', () => {
    expect(chooseApplyStrategy(result(60, 50, 100))).toBe('swap');
    expect(chooseApplyStrategy(result(0, 900, 100))).toBe('swap');
  });
});

describe('resolveIncrementalStagingMode', () => {
  it('reads off and on, and defaults everything else to shadow', () => {
    expect(resolveIncrementalStagingMode('off')).toBe('off');
    expect(resolveIncrementalStagingMode('on')).toBe('on');
    expect(resolveIncrementalStagingMode('shadow')).toBe('shadow');
    expect(resolveIncrementalStagingMode(undefined)).toBe('shadow');
    expect(resolveIncrementalStagingMode('ON')).toBe('shadow');
  });
});
