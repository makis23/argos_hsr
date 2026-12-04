// apps/server/scripts/verify-resource-store.ts
/* Verification harness for service/resource-store.ts — run after any change
   to the access layer, and as the chunk-2 gate before flipping reads.

   Uses synthetic store_id 999999 (never a real store) and clears it on exit.

   Run from apps/server:
     pnpm dlx tsx --env-file=.env scripts/verify-resource-store.ts   (from apps/server)
   Expects: ALL SMOKE CHECKS PASSED */
import * as rs from '../src/modules/dev-tools/test-api-calls/shopify-api/service/resource-store';
import { ISSUE_BIT } from '../src/modules/dev-tools/test-api-calls/shopify-api/seo-rules';
import { argosPool } from '../src/config/database';

const S = 999999;
const T = (n: number) => 'x'.repeat(n);
const row = (id: string, name: string, t: string, d: string, live = 'live') => ({
  id,
  type: 'product' as const,
  name,
  handle: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  url: '',
  metaTitle: t,
  metaDescription: d,
  updatedAt: '2026-08-01T10:00:00Z',
  liveStatus: live as any,
});

(async () => {
  const fail: string[] = [];
  const ok = (c: boolean, m: string) => {
    console.log((c ? 'PASS  ' : 'FAIL  ') + m);
    if (!c) fail.push(m);
  };
  try {
    await rs.clearStore(S);
    const e1 = await rs.nextScanEpoch(S);
    const e2 = await rs.nextScanEpoch(S);
    ok(e2 > e1, 'nextScanEpoch monotonic (' + e1 + ' -> ' + e2 + ')');

    const rows = [
      row('gid://shopify/Product/1', 'Alpha', T(60), T(150)),
      row('gid://shopify/Product/2', 'Bravo', T(60), T(150)),
      row('gid://shopify/Product/3', 'Charlie', '', ''),
      row('gid://shopify/Product/4', 'Delta', T(55), T(145), 'inactive'),
      row('gid://shopify/Product/5', 'Emoji party', T(58) + '\u{1F389}', T(148)),
      // desc must be UNIQUE across the fixture (T(146), not T(150)) or
      // Product/1 stays a description-duplicate of this row and the
      // un-duplication assertions below test the wrong thing.
      row('gid://shopify/Product/6', 'Long', T(900), T(146)),
    ];
    const n = await rs.upsertLightRows(S, 'product', rows, e2);
    ok(n === 6, 'upsertLightRows wrote ' + n + '/6 (utf8mb4 + truncation under strict mode)');

    await rs.upsertDetailRows(S, 'product', [
      { ...rows[0], bodyHtml: '<p>body \u{1F389}</p>', vendor: 'Acme', productType: 'Widget' },
    ]);

    await rs.recomputeDuplicates(S);
    const [d1]: any = await argosPool.query(
      'SELECT resource_id, is_dup_title, severity, issue_mask FROM shopify_product WHERE store_id=?',
      [S],
    );
    const m = new Map<string, any>(d1.map((r: any) => [r.resource_id, r]));
    ok(
      m.get('gid://shopify/Product/1').is_dup_title === 1 &&
        m.get('gid://shopify/Product/2').is_dup_title === 1,
      'duplicate_title flagged on both sharers',
    );
    ok(m.get('gid://shopify/Product/4').is_dup_title === 0, 'non-duplicate not flagged');
    ok(m.get('gid://shopify/Product/3').severity === 'critical', 'missing_all -> critical (generated col)');
    ok(m.get('gid://shopify/Product/1').severity === 'needsWork', 'duplicate -> needsWork (generated col)');
    ok(m.get('gid://shopify/Product/4').severity === 'good', 'in-range unique -> good');
    ok(
      (m.get('gid://shopify/Product/1').issue_mask & ISSUE_BIT.good_title) === 0,
      'good_title bit cleared when duplicated',
    );

    await rs.refreshStoreRollup(S, ['product']);
    const roll = await rs.readStoreRollup(S);
    ok(!!roll && roll.totalsByType.products === 6, 'rollup total = ' + roll?.totalsByType.products + '/6');
    ok(roll!.issueTotals.duplicate_title.total === 2, 'rollup i_dup_title = ' + roll!.issueTotals.duplicate_title.total + '/2');
    ok(
      roll!.statusCounts.live === 5 && roll!.statusCounts.inactive === 1,
      'rollup live/inactive = ' + roll!.statusCounts.live + '/' + roll!.statusCounts.inactive,
    );

    const page = await rs.selectRowsPage({ storeId: S, resourceType: 'product' }, 1, 25, 'https://ex.com');
    ok(page.length === 6, 'selectRowsPage -> ' + page.length + '/6');
    ok(page[0].name === 'Alpha' && page[5].name === 'Long', 'sorted by name');
    ok(page[0].url === 'https://ex.com/products/alpha', 'url derived: ' + page[0].url);
    ok(page.find((r) => r.id.endsWith('/1'))!.issues.includes('duplicate_title'), 'issues[] carries duplicate_title');
    ok(page.find((r) => r.id.endsWith('/6'))!.metaTitle.length === 512, 'oversize title truncated to 512');
    ok(page.find((r) => r.id.endsWith('/5'))!.metaTitle.includes('\u{1F389}'), 'emoji round-trips');

    const dupOnly = await rs.selectRowsPage(
      { storeId: S, resourceType: 'product', issueKeys: ['duplicate_title'] }, 1, 25, '');
    ok(dupOnly.length === 2, 'issueKeys=[duplicate_title] -> ' + dupOnly.length + '/2');
    const goodOnly = await rs.selectRowsPage(
      { storeId: S, resourceType: 'product', issueKeys: ['good_title'] }, 1, 25, '');
    ok(goodOnly.length === 2, 'issueKeys=[good_title] -> ' + goodOnly.length + '/2 (dup rows suppressed)');

    const counts = await rs.countRowsByType({ storeId: S });
    ok(counts.products === 6, 'countRowsByType = ' + counts.products + '/6');
    const searched = await rs.countRows({ storeId: S, resourceType: 'product', search: 'Alph' });
    ok(searched === 1, 'countRows(search) = ' + searched + '/1');
    const badge = await rs.countRowsByType({ storeId: S, search: 'Alph' });
    ok(badge.products === 6, 'badge counts ignore search = ' + badge.products + '/6');

    const byIds = await rs.selectRowsByIds(S, ['gid://shopify/Product/1', 'gid://shopify/Product/3'], {
      withDetail: true,
      shopDomain: 'https://ex.com',
    });
    const r1 = byIds.find((r) => r.id.endsWith('/1'))!;
    ok(byIds.length === 2, 'selectRowsByIds -> ' + byIds.length + '/2');
    ok(r1.bodyHtml === '<p>body \u{1F389}</p>' && r1.vendor === 'Acme', 'detail join returns body_html + vendor');
    ok(r1.detailFresh === true, 'detailFresh true when detail newer than shopify_updated_at');
    ok(byIds.find((r) => r.id.endsWith('/3'))!.detailFresh === false, 'detailFresh false with no detail row');

    await rs.replaceCollectionMembers(S, 'gid://shopify/Collection/9', [
      'gid://shopify/Product/4',
      'gid://shopify/Product/1',
    ], e2);
    let sample = await rs.selectCollectionSample(S, 'gid://shopify/Collection/9', 10);
    ok(sample.length === 2, 'collection sample -> ' + sample.length + '/2');
    ok(sample[0].vendor === 'Acme', 'detail-complete member sorted first');
    await rs.replaceCollectionMembers(S, 'gid://shopify/Collection/9', ['gid://shopify/Product/4'], e2);
    sample = await rs.selectCollectionSample(S, 'gid://shopify/Collection/9', 10);
    ok(sample.length === 1, 'shrunk collection leaves no stale rows -> ' + sample.length + '/1');

    const { touchedHashes } = await rs.applyMetaUpdates(
      S,
      new Map([
        ['gid://shopify/Product/2', { type: 'product' as const, metaTitle: T(52) + 'unique', metaDescription: T(150) }],
      ]),
    );
    await rs.recomputeDuplicates(S, { hashes: touchedHashes });
    const [d2]: any = await argosPool.query(
      'SELECT resource_id, is_dup_title, is_dup_desc, severity FROM shopify_product WHERE store_id=? AND resource_id=?',
      [S, 'gid://shopify/Product/1'],
    );
    ok(d2[0].is_dup_title === 0, 'survivor un-duplicated (title) after scoped recompute');
    // Only the TITLE was made unique — the two rows still share a description,
    // so the row must stay needsWork. Un-duplicating one field must not
    // wrongly clear the other.
    ok(d2[0].is_dup_desc === 1, 'description still duplicated (independent of title)');
    ok(d2[0].severity === 'needsWork', 'severity still needsWork while desc duplicated');

    const upd2 = await rs.applyMetaUpdates(
      S,
      new Map([
        ['gid://shopify/Product/2', { type: 'product' as const, metaTitle: T(52) + 'unique', metaDescription: T(142) + 'unique' }],
      ]),
    );
    await rs.recomputeDuplicates(S, { hashes: upd2.touchedHashes });
    const [d3]: any = await argosPool.query(
      'SELECT is_dup_title, is_dup_desc, severity FROM shopify_product WHERE store_id=? AND resource_id=?',
      [S, 'gid://shopify/Product/1'],
    );
    ok(d3[0].is_dup_desc === 0, 'survivor un-duplicated (description)');
    ok(d3[0].severity === 'good', 'severity recovers to good once fully unique');

    await rs.markAppPublished(S, [{ id: 'gid://shopify/Product/1', type: 'product' }]);
    const unres = await rs.selectRowsPage({ storeId: S, resourceType: 'product', resolution: 'unresolved' }, 1, 25, '');
    const pub = await rs.selectRowsPage({ storeId: S, resourceType: 'product', resolution: 'published' }, 1, 25, '');
    ok(unres.length === 5 && pub.length === 1, 'resolution split = ' + unres.length + ' unresolved / ' + pub.length + ' published');

    await rs.upsertLightRows(S, 'product', [row('gid://shopify/Product/7', 'Zulu', T(60), T(150))], e2 - 5);
    const swept = await rs.sweepEpoch(S, 'product', e2);
    ok(swept === 1, 'sweepEpoch removed ' + swept + '/1 stale row');
    const [surv]: any = await argosPool.query('SELECT COUNT(*) n FROM shopify_product WHERE store_id=?', [S]);
    ok(surv[0].n === 6, 'current-epoch rows survive sweep: ' + surv[0].n + '/6');

    await rs.commitScanState(S, 'https://ex.com', new Date());
    const st = await rs.readScanState(S);
    ok(!!st && st.shopDomain === 'https://ex.com' && !st.isStale, 'scan state written, not stale');

    await rs.upsertLightRows(S, 'collection', [
      { ...row('gid://shopify/Collection/1', 'Aardvark', T(60), T(150)), type: 'collection' as const },
    ], e2);
    const all = await rs.selectRowsPage({ storeId: S, resourceType: 'all' }, 1, 25, '');
    ok(all.length === 7, 'type-less merge -> ' + all.length + '/7');
    ok(all[0].name === 'Aardvark', 'merge sorted across tables');
    // Collation regression guard. MySQL's ci collation must own the merge
    // order: ci puts 'aardwolf' right after 'Aardvark' (page 1), while a JS
    // UTF-16 re-sort would put every capitalized name first and push
    // 'aardwolf' to the last page.
    await rs.upsertLightRows(S, 'product', [row('gid://shopify/Product/8', 'aardwolf', T(59), T(151))], e2);
    const firstPage = await rs.selectRowsPage({ storeId: S, resourceType: 'all' }, 1, 3, '');
    const secondPage = await rs.selectRowsPage({ storeId: S, resourceType: 'all' }, 2, 3, '');
    const seenIds = new Set([...firstPage, ...secondPage].map((r) => r.id));
    ok(
      firstPage.length === 3 && secondPage.length === 3 && seenIds.size === 6,
      'type-less pages 1+2 have no overlap or gap (collation-ordered window)',
    );
    ok(
      firstPage.some((r) => r.name === 'aardwolf'),
      'lowercase name sorts by ci collation into page 1 (not UTF-16 order)',
    );

    // Rollup must survive a type with ZERO rows (SUM over empty set is NULL;
    // strict mode rejects NULL into the NOT NULL counters).
    await rs.refreshStoreRollup(S, ['article']);
    const rollWithEmpty = await rs.readStoreRollup(S);
    ok(
      !!rollWithEmpty && rollWithEmpty.totalsByType.articles === 0,
      'rollup handles empty resource type (COALESCE guard)',
    );

    // Search must match literally — % _ \ are data, not wildcards.
    await rs.upsertLightRows(S, 'product', [row('gid://shopify/Product/9', 'a_c literal', T(57), T(152))], e2);
    const wildcardHits = await rs.countRows({ storeId: S, resourceType: 'product', search: 'a_c' });
    ok(wildcardHits === 1, 'LIKE wildcard escaped: search "a_c" matches only the literal row');

    // Blanking a duplicated field must clear its stale duplicate flag even
    // though a NULL hash is unreachable by the scoped recompute.
    await rs.upsertLightRows(
      S,
      'product',
      [
        row('gid://shopify/Product/10', 'DupA', T(61), T(153)),
        row('gid://shopify/Product/11', 'DupB', T(61), T(153)),
      ],
      e2,
    );
    await rs.recomputeDuplicates(S);
    const blanked = await rs.applyMetaUpdates(
      S,
      new Map([['gid://shopify/Product/10', { type: 'product' as const, metaTitle: '', metaDescription: T(153) }]]),
    );
    await rs.recomputeDuplicates(S, { hashes: blanked.touchedHashes });
    const [blankedRow]: any = await argosPool.query(
      'SELECT is_dup_title FROM shopify_product WHERE store_id=? AND resource_id=?',
      [S, 'gid://shopify/Product/10'],
    );
    ok(blankedRow[0].is_dup_title === 0, 'blanked title clears its stale duplicate flag');

    // deleteRows cascades to the detail table.
    await rs.deleteRows(S, [{ id: 'gid://shopify/Product/1', type: 'product' }]);
    const [detailLeft]: any = await argosPool.query(
      'SELECT COUNT(*) n FROM shopify_resource_detail WHERE store_id=? AND resource_id=?',
      [S, 'gid://shopify/Product/1'],
    );
    ok(detailLeft[0].n === 0, 'deleteRows cascades to shopify_resource_detail');

    // selectAllRows serves the GET /seo-scan envelope shape.
    const catalog = await rs.selectAllRows(S, 'https://ex.com');
    ok(
      catalog.product.length > 0 && catalog.collection.length === 1,
      'selectAllRows returns per-type arrays',
    );
  } catch (e: any) {
    console.log('THREW: ' + (e?.message ?? e));
    fail.push('exception: ' + (e?.message ?? e));
  } finally {
    await rs.clearStore(S);
    const [left]: any = await argosPool.query('SELECT COUNT(*) n FROM shopify_product WHERE store_id=?', [S]);
    console.log('cleanup: ' + left[0].n + ' synthetic rows remaining (want 0)');
    console.log(fail.length === 0 ? '\nALL SMOKE CHECKS PASSED' : '\n' + fail.length + ' FAILURES:\n - ' + fail.join('\n - '));
    await argosPool.end();
  }
})();
