// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/bulk-generate.ts
//
// Bulk draft generation over SSE — resolves the target rows (cache slice,
// id lookup, or full scan), fans out to the LLM under a concurrency cap, and
// appends each draft to its activity-log entry as it lands.

import type { Response } from 'express';
import { classifyRows, normaliseIssueIdentifier, rowMatchesAny, ISSUE_LABELS } from '../seo-rules';
import {
  brandFromShopDomain,
  cleanBrandName,
  createLimit,
  formatPageTypesLabel,
  withOpenAiRetry,
} from './support';
import {
  buildPageTemplateTitle,
  buildTemplateDescription,
  buildTemplateTitle,
  normaliseBrandSuffix,
  resolveDomainSuffix,
} from './template';
import { getStoreById, getStoreByShop } from './core';
import { selectRowsByIds, selectAllRowsWithDetail, upsertFetchedRows } from './resource-store';
import { getShopMeta } from './scanners';
import { fetchRowsByIds } from './scanners-full';
import { scanFullAndCache } from './scan';
import {
  appendActivityLogDraft,
  createActivityLogEntry,
  getActivityLogEntry,
  deleteActivityLogEntry,
  updateActivityLogEntry,
} from './activity-log';
import { selectEntryDrafts } from './draft-store';
import { generateSEO } from './generate';
import type { IssueKey, ActivityLogDraftItem, GenerateSeoOptions, SeoResourceType, SeoRowFull } from '@argos/types';
import env from '../../../../../config/env';
import { log } from '../../../../../utils/log';

// -------------------------------------------------------------------------
// Bulk draft generation — SSE. Scans the store, filters to rows matching
// the requested issue types, generates SEO for each via the LLM, then
// persists everything as a single activity-log entry.
//
// Nothing is pushed to Shopify here — publishing happens via
// publishActivityLogEntry so the UI can show a review screen first.
// -------------------------------------------------------------------------
export async function bulkGenerateDrafts(
  res: Response,
  isCancelled: () => boolean,
  params: {
    storeId?: number;
    shop?: string;
    issueTypes: string[];
    pageTypes?: string;
    tone?: string;
    writingSample?: string;
    targetAudience?: string;
    /** Brand string appended to every generated title (see applyBrandSuffix). */
    brandSuffix?: string;
    keywords?: string[];
    extraInfo?: string;
    limit?: number;
    /**
     * Optional-AI toggle. `false` → template-only mode: drafts come straight
     * from the deterministic templates in template.ts, no LLM call at all,
     * and the working set is restricted to the types those templates cover
     * (products, plus pages on title runs). Absent/`true` → full AI
     * behaviour, with the template output passed to the LLM as the baseline.
     */
    useAi?: boolean;
    /**
     * Merchant-typed value proposition for the template description
     * ("Save on {name} from {brand}. {value proposition}"). Per-run modal
     * input — not persisted anywhere.
     */
    valueProposition?: string;
    /**
     * Optional explicit subset of Shopify GIDs to draft. When provided,
     * classification/issue-type filtering is bypassed and we draft exactly
     * these items (subject to them being reachable by the configured
     * `pageTypes` scan). Used by the frontend when the user has already
     * hand-picked rows (e.g. checked specific items on an issue-detail
     * page) and wants to override the "draft every matching row" default.
     */
    resourceIds?: string[];
    /**
     * Regenerate-in-place. When set, no new entry is created: the drafts
     * land in THIS entry (upsert per resource), only for resources that are
     * not already published there, and the entry is never deleted at the
     * end even if nothing was produced. The frontend's Drafts-group
     * "Regenerate" sends the batch's unpublished resourceIds with it.
     */
    entryId?: number;
  },
): Promise<void> {
  // Tracked so the `finalize` helper can decide whether to flip an
  // abandoned row to 'saved' (some drafts landed) or DELETE it (nothing
  // worth preserving).
  let entryId: number | null = null;
  let draftsCountLocal = 0;
  let finalized = false;
  /** True when writing into a caller-supplied entry (see params.entryId). */
  let regenerate = false;

  const safeWrite = (payload: string) => {
    // Don't try to write after a client disconnect — res.write on a
    // destroyed socket throws ERR_STREAM_DESTROYED.
    if (isCancelled() || res.writableEnded || res.destroyed) return;
    try {
      res.write(payload);
    } catch (e) {
      /* socket already torn down — swallow */
    }
  };

  const finalize = async (): Promise<void> => {
    if (finalized) return;
    finalized = true;
    if (entryId === null) return;
    // A regenerate reuses an existing entry: its status already reflects its
    // published/unpublished mix, and an empty run must not delete a batch
    // that still holds published rows. Leave it as it is.
    if (regenerate) return;
    try {
      if (draftsCountLocal > 0) {
        await updateActivityLogEntry(entryId, { status: 'saved' });
      } else {
        await deleteActivityLogEntry(entryId);
        entryId = null;
      }
    } catch (e) {
      log.error('bulkGenerateDrafts', 'finalize failed:', e);
    }
  };

  try {
    const store = params.storeId
      ? await getStoreById(params.storeId)
      : params.shop
        ? await getStoreByShop(params.shop)
        : null;
    if (!store) throw new Error('Store not found');
    const storeId: number = store.id ?? params.storeId;
    const storeUrl: string = store.shop;
    const accessToken: string = store.access_token;

    const requestedKeys = new Set<IssueKey>();
    for (const raw of params.issueTypes || []) {
      const k = normaliseIssueIdentifier(raw);
      if (k) requestedKeys.add(k);
    }
    if (requestedKeys.size === 0) {
      safeWrite(`data: ${JSON.stringify({ type: 'error', message: 'No valid issueTypes' })}\n\n`);
      if (!res.writableEnded) res.end();
      return;
    }

    // Scope the generated draft to ONLY the fields the merchant actually
    // asked to fix. The LLM call returns both title and description on
    // every invocation, but if the merchant opened "Missing meta
    // description" and ticked one product, only the description should
    // change — the existing title (if any) stays untouched. Without this,
    // the review page would surface a "New" badge on a title field the
    // user never asked for.
    //
    // "missing_all" is the only key that intentionally targets both.
    const wantsTitle =
      requestedKeys.has('missing_title') ||
      requestedKeys.has('missing_all') ||
      requestedKeys.has('title_too_short_or_long') ||
      requestedKeys.has('title_extreme_length') ||
      requestedKeys.has('title_name_mismatch') ||
      requestedKeys.has('duplicate_title') ||
      requestedKeys.has('good_title');
    const wantsDescription =
      requestedKeys.has('missing_description') ||
      requestedKeys.has('missing_all') ||
      requestedKeys.has('description_too_short_or_long') ||
      requestedKeys.has('description_extreme_length') ||
      requestedKeys.has('duplicate_description') ||
      requestedKeys.has('good_description');

    const allowedPageTypes = new Set<SeoResourceType>();
    const pageTypesRaw = (params.pageTypes || 'all').toLowerCase();
    if (pageTypesRaw === 'all' || pageTypesRaw.includes('product')) allowedPageTypes.add('product');
    if (pageTypesRaw === 'all' || pageTypesRaw.includes('collection'))
      allowedPageTypes.add('collection');
    if (pageTypesRaw === 'all' || pageTypesRaw.includes('page')) allowedPageTypes.add('page');
    if (pageTypesRaw === 'all' || pageTypesRaw.includes('article'))
      allowedPageTypes.add('article');

    // Template-only mode (AI off) covers what the deterministic templates
    // actually produce: products (title + description) and PAGE / ARTICLE
    // TITLES. Collections have no template, and pages/articles drop out of a
    // run that isn't targeting titles — their description has no template, so
    // such a run would draft nothing. The modal greys out the same types
    // client-side; this is the server-side guard (it also covers the
    // resourceIds path below, which applies the same set).
    const useAi = params.useAi !== false;
    if (!useAi) {
      const templated = new Set<SeoResourceType>(['product']);
      if (wantsTitle) {
        templated.add('page');
        templated.add('article');
      }
      for (const t of Array.from(allowedPageTypes)) {
        if (!templated.has(t)) allowedPageTypes.delete(t);
      }
    }

    const pageTypesLabel = formatPageTypesLabel(allowedPageTypes);
    const issueTypeLabels = Array.from(requestedKeys).map(
      (k: IssueKey) => ISSUE_LABELS[k] ?? String(k),
    );

    // ── Create the entry BEFORE any expensive work so a mid-scan / mid-loop
    // disconnect leaves a row we can recover, not orphaned LLM spend.
    /** Resources already published in the reused entry — never overwritten
     *  (the per-resource upsert would otherwise flip them back to draft). */
    const alreadyPublished = new Set<string>();
    if (params.entryId != null) {
      const existing = await getActivityLogEntry(params.entryId, { withDrafts: false });
      if (!existing.success || !existing.data) {
        throw new Error(existing.error?.message || 'Entry not found for regenerate');
      }
      if (existing.data.storeId !== storeId) {
        throw new Error('Entry does not belong to this store');
      }
      if (!params.resourceIds || params.resourceIds.length === 0) {
        throw new Error('Regenerate requires resourceIds');
      }
      regenerate = true;
      entryId = params.entryId;
      const published =
        (await selectEntryDrafts([entryId], { publishedOnly: true })).get(entryId) ?? [];
      for (const d of published) alreadyPublished.add(d.resourceId);
      log.info('bulk-generate', `regenerate into entry id=${entryId} store=${storeId} keptPublished=${alreadyPublished.size} resourceIds=${params.resourceIds?.length ?? 0}`);
    } else {
      const created = await createActivityLogEntry({
        storeId,
        issueTypes: issueTypeLabels,
        pageTypes: pageTypesLabel,
        tone: params.tone,
        writingSample: params.writingSample,
        targetAudience: params.targetAudience,
        keywords: params.keywords,
        extraInfo: params.extraInfo,
        draftsCount: 0,
        publishedCount: 0,
        status: 'in_progress',
        drafts: [],
      });
      if (!created.success || !created.data?.id) {
        throw new Error(created.error?.message || 'Failed to create activity log entry');
      }
      entryId = created.data.id as number;
    }
    log.info('bulk-generate', `entry created id=${entryId} store=${storeId} shop=${storeUrl} issueTypes=[${issueTypeLabels.join(',')}] pageTypes=${pageTypesLabel} resourceIds=${params.resourceIds?.length ?? 0}`);

    // ── Early `start` event — emitted BEFORE the GraphQL scan so the
    // client sees a real data frame the moment auth/validation is done.
    // `total: 0` here is a sentinel meaning "scan in progress, real total
    // coming in the second start event below". The frontend treats the
    // first start as the scan-phase signal.
    safeWrite(`data: ${JSON.stringify({ type: 'start', total: 0 })}\n\n`);

    // ── Scan phase. Bytes flow via the heartbeat the controller set up
    // (no response writes happen in here until the loop starts).
    // Pull the primary domain AND the merchant-set storefront name from
    // a single GraphQL call so we can use the real brand (e.g.
    // "MyBinding") in LLM prompts, falling back to the slug-derived
    // name only when shop.name is empty or the call fails.
    const shopMeta = await getShopMeta(storeUrl, accessToken);
    const shopDomain = shopMeta.domain;
    // Cleaned display brand for the deterministic templates ("Name | Brand",
    // "Save on … from Brand."). generateSEO cleans its own copy for prompts;
    // this one feeds template.ts directly.
    const displayBrand = cleanBrandName(shopMeta.name ?? brandFromShopDomain(storeUrl));
    // A merchant-configured brand suffix supplies the brand the template
    // shape is built around, so template-only and AI runs both produce the
    // wording they asked for (and match generateOne's single-item path).
    const templateBrand = normaliseBrandSuffix(params.brandSuffix) || displayBrand;
    // Page titles end with the customer-facing domain instead of the store
    // name ("Name - MyBinding.com"), same resolution as collection titles.
    const pageSuffix = resolveDomainSuffix(params.brandSuffix, shopDomain, displayBrand);
    if (isCancelled()) {
      await finalize();
      return;
    }

    // ── Source the working set. Three paths:
    //
    //   A. resourceIds + cached 'full' scan available → reuse the cache,
    //      filter to the requested ids. Cheap, accurate (duplicate
    //      detection works against the full corpus).
    //
    //   B. resourceIds + no cache → fetch only those rows via
    //      nodes(ids: […]). Skips the full scan entirely. Duplicate-issue
    //      classification is limited to the partial set, which is fine
    //      because the caller already pre-selected this exact list.
    //
    //   C. no resourceIds → cached full scan if fresh, otherwise scan
    //      the store and cache it. Classification picks the working set.
    let scanned: SeoRowFull[] = [];

    if (params.resourceIds && params.resourceIds.length > 0) {
      // Published-in-this-entry resources are never redone — drop them
      // here so they don't cost a Shopify lookup only to be filtered later.
      const wanted = Array.from(new Set(params.resourceIds)).filter(
        (id) => !alreadyPublished.has(id),
      );
      // Path A — read exactly the requested rows by PK. The blob forced a
      // whole-catalog load to slice out a handful of ids; this reads only
      // what was asked for.
      const stored = await selectRowsByIds(storeId, wanted, { withDetail: true });
      const fresh = stored.filter((r) => r.detailFresh);
      const missingIds = wanted.filter((id) => !fresh.some((r) => r.id === id));
      scanned = fresh;

      if (missingIds.length > 0) {
        // Path B — whatever lacked usable detail is fetched live via
        // nodes(ids:), so the user is served now; the store's detail refresh
        // runs in the background so the next generate is a pure table read.
        log.info('bulkGenerateDrafts', `store ${storeId}: ${fresh.length} from tables, ${missingIds.length} fetched live`);
        const fetched = await fetchRowsByIds(storeUrl, accessToken, shopDomain, missingIds);
        scanned = [...fresh, ...fetched];
        // PERSIST the WHOLE rows, grouped by type. The fetch returned light
        // columns and detail in one payload, so writing both keeps the
        // dashboard current AND stops the next run re-fetching these ids.
        const fetchedByType = new Map<SeoResourceType, typeof fetched>();
        for (const fetchedRow of fetched) {
          const list = fetchedByType.get(fetchedRow.type) ?? [];
          list.push(fetchedRow);
          fetchedByType.set(fetchedRow.type, list);
        }
        await Promise.all(
          [...fetchedByType].map(([type, typeRows]) =>
            upsertFetchedRows(storeId, type, typeRows).catch((e: any) =>
              log.warn('bulkGenerateDrafts', 'row upsert failed (non-fatal):', e?.message ?? e),
            ),
          ),
        );
        // No store-wide warm: the upserts above repaired exactly the rows
        // that were stale. Cold stores are warmed once off the light scan.
      } else {
        log.info('bulkGenerateDrafts', `store ${storeId}: all ${fresh.length} rows from tables`);
      }
    } else {
      // Path C — no selection: the working set is "every row matching the
      // requested issues". That filter runs in SQL (issue_mask + is_dup_*
      // are corpus-computed on the rows), so only the MATCHING rows — and
      // only their body_html — are ever loaded, instead of the whole
      // catalog. On a 69k-product store targeting one issue type this is
      // the difference between megabytes and the actual working set.
      const { rows: storedRows, staleDetailCount } = await selectAllRowsWithDetail(
        storeId,
        shopDomain,
        { issueKeys: [...requestedKeys], types: [...allowedPageTypes] },
      );
      // Stale detail is repaired PER ROW (same nodes(ids:) path as A/B) —
      // one stale row out of thousands must not force a whole-catalog
      // detail scan. The full scan remains only for a store with no rows at
      // all (cold install hit via API before any scan) or one whose detail
      // is stale near-wholesale, where a single bulk scan beats thousands
      // of 50-id chunked lookups.
      const STALE_REPAIR_MAX = 500;
      if (storedRows.length > 0 && staleDetailCount === 0) {
        scanned = storedRows;
        log.info('bulkGenerateDrafts', `store ${storeId}: ${scanned.length} rows from tables`);
      } else if (storedRows.length > 0 && staleDetailCount <= STALE_REPAIR_MAX) {
        const staleRows = storedRows.filter((r) => !r.detailFresh);
        log.info('bulkGenerateDrafts', `store ${storeId}: ${storedRows.length - staleRows.length} fresh from tables, repairing ${staleRows.length} stale live`);
        const fetched = await fetchRowsByIds(
          storeUrl,
          accessToken,
          shopDomain,
          staleRows.map((r) => r.id),
        );
        // Overlay ONLY the detail fields onto the stored rows: the stored
        // row keeps its corpus-computed `issues` (a live-fetched row has no
        // mask and would fall back to subset-scoped classification).
        const fetchedById = new Map(fetched.map((f) => [f.id, f]));
        scanned = storedRows.map((r) => {
          if (r.detailFresh) return r;
          const live = fetchedById.get(r.id);
          return live
            ? { ...r, bodyHtml: live.bodyHtml, vendor: live.vendor, productType: live.productType }
            : r;
        });
        // Persist the repairs so the next run is a pure table read.
        const fetchedByType = new Map<SeoResourceType, typeof fetched>();
        for (const fetchedRow of fetched) {
          const list = fetchedByType.get(fetchedRow.type) ?? [];
          list.push(fetchedRow);
          fetchedByType.set(fetchedRow.type, list);
        }
        await Promise.all(
          [...fetchedByType].map(([type, typeRows]) =>
            upsertFetchedRows(storeId, type, typeRows).catch((e: any) =>
              log.warn('bulkGenerateDrafts', 'row upsert failed (non-fatal):', e?.message ?? e),
            ),
          ),
        );
      } else {
        log.info('bulkGenerateDrafts', `store ${storeId}: detail scan (stored=${storedRows.length}, staleDetail=${staleDetailCount})`);
        scanned = await scanFullAndCache(storeId, storeUrl, accessToken, shopDomain);
      }
    }

    if (isCancelled()) {
      await finalize();
      return;
    }

    // Per-row issues. Rows read from the tables already CARRY their issues
    // (issue_mask + is_dup_*, computed corpus-wide by the scan) — use them
    // as-is; a JS re-classification over a subset would LOSE duplicate
    // verdicts whose partner row isn't in the subset. Only rows fetched
    // live from Shopify (paths B / stale-repair, always small sets) lack
    // the mask and go through classifyRows; duplicate tagging on those is
    // subset-scoped, which was always the accepted trade for selections.
    const issuesById = new Map<string, IssueKey[]>();
    const rowsNeedingClassification: SeoRowFull[] = [];
    for (const row of scanned) {
      const carried = (row as { issues?: IssueKey[] }).issues;
      if (carried) issuesById.set(row.id, carried);
      else rowsNeedingClassification.push(row);
    }
    for (const c of classifyRows(rowsNeedingClassification)) issuesById.set(c.row.id, c.issues);

    // Decide the working set of items to draft.
    //
    //   • resourceIds present → draft exactly those items.
    //   • resourceIds absent  → pick rows whose classified issues match any
    //     of the requested issue types.
    let targets: SeoRowFull[];
    if (params.resourceIds && params.resourceIds.length > 0) {
      const wanted = new Set(params.resourceIds);
      // The page-type filter applies here too. Without it the modal's
      // page-type checkboxes did nothing on this branch — and the dashboard
      // selection flow ALWAYS takes this branch — so unticking "Collections"
      // still drafted (and paid the LLM for) every selected collection.
      // `allowedPageTypes` is already narrowed to products in template-only
      // mode, so that case is covered by the same filter.
      targets = scanned.filter((s) => wanted.has(s.id) && allowedPageTypes.has(s.type));
    } else {
      // No explicit selection: pick rows whose issues match the requested
      // types, limited to the requested page types. The page-type filter
      // matters now that the warm 'full' cache holds ALL types (a 'product'
      // run must not draft collections/pages/articles).
      targets = scanned.filter(
        (row) =>
          allowedPageTypes.has(row.type) &&
          rowMatchesAny(issuesById.get(row.id) ?? [], requestedKeys),
      );
    }
    if (alreadyPublished.size > 0) {
      targets = targets.filter((t) => !alreadyPublished.has(t.id));
    }
    const limited = params.limit && params.limit > 0 ? targets.slice(0, params.limit) : targets;

    // ── Second `start` event — real total is now known. The client
    // switches from "scanning…" to "generating X of Y…" when it sees this.
    const total = limited.length;
    safeWrite(`data: ${JSON.stringify({ type: 'start', total })}\n\n`);
    log.info('bulk-generate', `working set ready id=${entryId} total=${total} scannedRows=${scanned.length}`);

    const options: GenerateSeoOptions = {
      tone: params.tone,
      writingSample: params.writingSample,
      targetAudience: params.targetAudience,
      brandSuffix: params.brandSuffix,
      keywords: params.keywords,
      extraInfo: params.extraInfo,
      // Pass the human labels into every per-item generateSEO call so the
      // LLM prompt's "Rules to follow" section is populated with the
      // definitions for the issues this run is targeting.
      issueTypes: issueTypeLabels,
      // Resolve the store-display brand once and pass it through so
      // each generateSEO call doesn't re-lookup the same row. Prefer
      // the Shopify-side `shop.name` (proper brand casing, e.g.
      // "MyBinding") and fall back to a slug derived from the
      // myshopify subdomain ("buybinding" → "Buybinding") when
      // shop.name is empty or the GraphQL call failed.
      shopBrand: shopMeta.name ?? brandFromShopDomain(storeUrl),
      // Collections build their "| MyBinding.com" title suffix from the
      // customer-facing primary domain.
      shopDomain,
      // Collections weave this into the description; products already get
      // it via the template base built per item below.
      valueProposition: params.valueProposition,
    };

    let success = 0;
    let failed = 0;
    let completed = 0;

    // Bounded worker pool. Concurrency 8 is a conservative default — well
    // within OpenAI's RPM budget for chat-completion models on most plan
    // tiers. Each worker uses withOpenAiRetry to honour Retry-After +
    // exponential backoff with jitter on 429 / 5xx.
    //
    // To speed up large bulk runs, raise OPENAI_BULK_CONCURRENCY in the
    // env AFTER confirming the account's OpenAI rate-limit tier (per the
    // "verify vendor limits before changing" rule). Default stays 8 so
    // behaviour is unchanged until that knob is set.
    const CONCURRENCY =
      Number(env.OPENAI_BULK_CONCURRENCY) > 0
        ? Number(env.OPENAI_BULK_CONCURRENCY)
        : 8;
    const limit = createLimit(CONCURRENCY);
    const tPoolStart = Date.now();
    log.info('bulk-generate', `pool start id=${entryId} total=${total} concurrency=${CONCURRENCY}`);

    // Capture entryId in a local non-null binding so the closure below
    // doesn't have to re-check for null after every await.
    const localEntryId: number = entryId;

    const tasks = limited.map((item) =>
      limit(async () => {
        if (isCancelled()) return;

        // current is the number of items the user has seen finish (so
        // the progress bar moves monotonically even though tasks
        // complete out of order).
        let current: number;
        try {
          const typeLabel =
            item.type === 'product'
              ? 'Product'
              : item.type === 'collection'
                ? 'Collection'
                : item.type === 'article'
                  ? 'Article'
                  : 'Page';

          const itemData: any = {
            id: item.id,
            title: item.name,
            body_html: item.bodyHtml ?? '',
            vendor: item.vendor ?? '',
            product_type: item.productType ?? '',
            // Pages/articles: current meta = house-style reference, and the
            // only grounding when the page body is empty.
            meta_title: item.metaTitle ?? '',
            meta_description: item.metaDescription ?? '',
          };

          // Deterministic template base — products (title + description) and
          // page titles. Template-only runs use it AS the draft (no LLM
          // call); AI runs pass it to the LLM as the baseline to improve on.
          // Pages have no description template, so the baseline carries the
          // page's current one through untouched.
          const templateBase =
            item.type === 'product'
              ? {
                  title: buildTemplateTitle(item.name, templateBrand),
                  // No merchant value proposition → the lead alone. Nothing
                  // is synthesised from the product body (see template.ts).
                  description: buildTemplateDescription(
                    item.name,
                    templateBrand,
                    params.valueProposition,
                  ),
                }
              : item.type === 'page'
                ? {
                    title: buildPageTemplateTitle(item.name, pageSuffix),
                    description: item.metaDescription ?? '',
                  }
                : item.type === 'article'
                  ? {
                      // Articles take the brand, not the domain.
                      title: buildPageTemplateTitle(item.name, templateBrand),
                      description: item.metaDescription ?? '',
                    }
                  : null;

          let ai: { title: string; description: string };
          if (!useAi) {
            // Targets are filtered to templated types in template-only mode,
            // so templateBase is always set here — the throw is a type guard.
            if (!templateBase)
              throw new Error('Template mode covers products, pages and articles only');
            ai = templateBase;
          } else {
            const gen = await withOpenAiRetry(
              () =>
                generateSEO(
                  storeId,
                  typeLabel,
                  itemData,
                  templateBase ? { ...options, templateBase } : options,
                ),
              `generateSEO ${item.id}`,
            );
            if (!gen.success || !gen.data?.ai) {
              throw new Error(gen.error?.message || 'Generation failed');
            }
            ai = gen.data.ai;
          }

          // Tag this draft with the subset of the parent entry's
          // issueTypes that this specific row actually triggers.
          const rowIssues = new Set(issuesById.get(item.id) ?? []);
          const draftIssueLabels: string[] = [];
          for (const key of requestedKeys) {
            if (rowIssues.has(key)) {
              draftIssueLabels.push(ISSUE_LABELS[key] ?? String(key));
            }
          }

          // Apply field-scoping: only persist the generated value for the
          // field(s) the merchant explicitly asked to fix. Untargeted
          // fields keep their current Shopify value (or stay empty), so
          // the review page doesn't claim to be replacing copy the user
          // never asked about. See `wantsTitle` / `wantsDescription` above.
          const suggestedTitle = wantsTitle ? ai.title || '' : item.metaTitle || '';
          const suggestedDescription = wantsDescription
            ? ai.description || ''
            : item.metaDescription || '';

          const draft: ActivityLogDraftItem = {
            resourceId: item.id,
            resourceType: item.type,
            name: item.name,
            url: item.url,
            currentTitle: item.metaTitle || undefined,
            currentDescription: item.metaDescription || undefined,
            suggestedTitle,
            suggestedDescription,
            issueTypes: draftIssueLabels,
            published: false,
          };

          // Persist immediately so a disconnect after this point keeps
          // the draft. One indexed row INSERT per draft — safe from
          // multiple workers concurrently (the PK is per-resource, and
          // the drafts_count refresh recounts rather than increments).
          await appendActivityLogDraft(localEntryId, draft, storeId);
          draftsCountLocal++;
          success++;
          completed++;
          current = completed;

          safeWrite(
            `data: ${JSON.stringify({
              type: 'progress',
              current,
              total,
              success,
              failed,
              itemId: item.id,
              draft,
            })}\n\n`,
          );
        } catch (err: any) {
          failed++;
          completed++;
          current = completed;
          safeWrite(
            `data: ${JSON.stringify({
              type: 'progress',
              current,
              total,
              success,
              failed,
              itemId: item.id,
              error: err?.message || String(err),
            })}\n\n`,
          );
        }
      }),
    );

    await Promise.all(tasks);

    const poolElapsed = Date.now() - tPoolStart;
    const avgMs = total > 0 ? Math.round(poolElapsed / total) : 0;
    log.info('bulk-generate', `pool done id=${entryId} success=${success} failed=${failed} total=${total} elapsed=${poolElapsed}ms avg=${avgMs}ms/item`);

    // ── Normal completion path. Disconnect case drops out above without
    // reaching here; finally-block finalize() handles cleanup.
    if (isCancelled()) {
      await finalize();
      return;
    }

    await finalize();

    safeWrite(
      `data: ${JSON.stringify({
        type: 'done',
        entryId,
        success,
        failed,
        draftsCount: draftsCountLocal,
        message: `Generated ${success} drafts (${failed} failed).`,
      })}\n\n`,
    );
    if (!res.writableEnded) res.end();
  } catch (error: any) {
    log.error('test-api-calls', 'bulkGenerateDrafts fatal error:', error);
    await finalize();
    safeWrite(`data: ${JSON.stringify({ type: 'error', message: error.message })}\n\n`);
    if (!res.writableEnded) res.end();
  } finally {
    // Belt & braces — if we exited any other way without finalizing
    // (unexpected throw, cancel during an awaited call), clean up now.
    if (!finalized) await finalize();
  }
}
