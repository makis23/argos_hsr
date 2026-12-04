// apps/server/src/modules/dev-tools/shopify-api/controller.ts

import type { Request, Response } from 'express';
import { shopifyApiService } from './service';
import { log } from '../../../../utils/log';

class ShopifyApiController {
  async getStores(req: Request, res: Response): Promise<void> {
    try {
      const result = await shopifyApiService.getStores();
      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getStores:', error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  async getProducts(req: Request, res: Response): Promise<void> {
    try {
      const storeId = req.query.storeId ? parseInt(req.query.storeId as string) : undefined;
      if (!storeId) {
        res.status(400).json({ success: false, error: { message: 'storeId is required' } });
        return;
      }
      const limit = parseInt(req.query.limit as string) || 50;
      const result = await shopifyApiService.getProducts(storeId, limit);
      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getProducts:', error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  async getInventory(req: Request, res: Response): Promise<void> {
    try {
      const storeId = req.query.storeId ? parseInt(req.query.storeId as string) : undefined;
      if (!storeId) {
        res.status(400).json({ success: false, error: { message: 'storeId is required' } });
        return;
      }
      const result = await shopifyApiService.getInventoryLevels(storeId);
      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getInventory:', error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  async getProductFeeds(req: Request, res: Response): Promise<void> {
    try {
      const storeId = req.query.storeId ? parseInt(req.query.storeId as string) : undefined;
      if (!storeId) {
        res.status(400).json({ success: false, error: { message: 'storeId is required' } });
        return;
      }
      const result = await shopifyApiService.getProductFeeds(storeId);
      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getProductFeeds:', error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  // UPDATED: Handles the SSE streaming request with mandatory storeId and seoType
  async streamProductFeeds(req: Request, res: Response): Promise<void> {
    const storeId = req.query.storeId ? parseInt(req.query.storeId as string) : undefined;
    const seoType = (req.query.seoType as string) || 'Product';

    if (!storeId) {
      res.status(400).json({ success: false, error: { message: 'storeId is required' } });
      return;
    }

    // Set headers required for Server-Sent Events
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders(); // Establish the connection immediately

    try {
      await shopifyApiService.streamProductsToResponse(res, storeId, seoType);
    } catch (error) {
      log.error('test-api-calls', 'Error in streamProductFeeds:', error);
      res.write(
        `data: ${JSON.stringify({ type: 'error', message: error instanceof Error ? error.message : 'Stream failed' })}\n\n`,
      );
      res.end();
    }
  }

  async getPrompt(req: Request, res: Response): Promise<void> {
    try {
      const storeId = req.query.storeId ? parseInt(req.query.storeId as string) : undefined;
      const promptType = req.query.promptType as string;

      if (!storeId || !promptType) {
        res
          .status(400)
          .json({ success: false, error: { message: 'storeId and promptType are required' } });
        return;
      }

      const result = await shopifyApiService.getStorePrompt(storeId, promptType);
      res.status(result.success ? 200 : 500).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getPrompt:', error);
      res.status(500).json({ success: false, error: { message: 'Internal server error' } });
    }
  }

  async savePrompt(req: Request, res: Response): Promise<void> {
    try {
      const { storeId, promptType, promptText } = req.body;

      if (!storeId || !promptType || promptText === undefined) {
        res.status(400).json({
          success: false,
          error: { message: 'storeId, promptType and promptText are required' },
        });
        return;
      }

      const result = await shopifyApiService.saveStorePrompt(storeId, promptType, promptText);
      res.status(result.success ? 200 : 500).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in savePrompt:', error);
      res.status(500).json({ success: false, error: { message: 'Internal server error' } });
    }
  }

  async generateSEO(req: Request, res: Response): Promise<void> {
    try {
      const {
        storeId,
        type,
        itemData,
        // New tuning fields — all optional. Mirrors the Generate-drafts modal.
        tone,
        writingSample,
        targetAudience,
        keywords,
        extraInfo,
        issueTypes,
        valueProposition,
      } = req.body;

      if (!storeId || !type || !itemData) {
        res
          .status(400)
          .json({ success: false, error: { message: 'storeId, type and itemData are required' } });
        return;
      }

      const options = {
        tone,
        writingSample,
        targetAudience,
        keywords: Array.isArray(keywords) ? keywords : undefined,
        extraInfo,
        // Accept either a ready-made array or a single label string.
        issueTypes: Array.isArray(issueTypes)
          ? issueTypes
          : typeof issueTypes === 'string' && issueTypes.trim()
            ? [issueTypes.trim()]
            : undefined,
        valueProposition:
          typeof valueProposition === 'string' && valueProposition.trim()
            ? valueProposition.trim()
            : undefined,
      };

      const result = await shopifyApiService.generateSEO(storeId, type, itemData, options);
      res.status(result.success ? 200 : 500).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in generateSEO:', error);
      res.status(500).json({ success: false, error: { message: 'Internal server error' } });
    }
  }

  // ---------------------------------------------------------------------------
  // Activity log — draft-generation runs + publish events. Consumed by the
  // dashboard Activity-log table and the Published-view page.
  // ---------------------------------------------------------------------------
  async createActivityLog(req: Request, res: Response): Promise<void> {
    const t0 = Date.now();
    try {
      const {
        storeId,
        shop,
        issueTypes,
        pageTypes,
        tone,
        writingSample,
        targetAudience,
        keywords,
        extraInfo,
        draftsCount,
        publishedCount,
        status,
        drafts,
      } = req.body || {};
      log.info('shopify-api', `POST /activity-log shop=${shop ?? '?'} storeId=${storeId ?? '?'} drafts=${Array.isArray(drafts) ? drafts.length : 0} status=${status ?? 'saved'}`);

      let resolvedStoreId: number | undefined;
      if (typeof storeId === 'number') {
        resolvedStoreId = storeId;
      } else if (typeof shop === 'string' && shop.trim()) {
        const store = await shopifyApiService.getStoreByShop(shop.trim());
        resolvedStoreId = store?.id;
      }

      if (!resolvedStoreId) {
        res.status(400).json({
          success: false,
          error: { message: 'Either storeId or a resolvable shop is required' },
        });
        return;
      }

      if (!issueTypes || !pageTypes) {
        res.status(400).json({
          success: false,
          error: { message: 'issueTypes and pageTypes are required' },
        });
        return;
      }

      const result = await shopifyApiService.createActivityLogEntry({
        storeId: resolvedStoreId,
        issueTypes: Array.isArray(issueTypes) ? issueTypes : [issueTypes],
        pageTypes,
        tone,
        writingSample,
        targetAudience,
        keywords: Array.isArray(keywords) ? keywords : undefined,
        extraInfo,
        draftsCount: Number(draftsCount) || 0,
        publishedCount: Number(publishedCount) || 0,
        status: status || 'saved',
        drafts: Array.isArray(drafts) ? drafts : [],
      });
      log.info('shopify-api', `POST /activity-log done ok=${result.success} id=${result.data?.id ?? '-'} elapsed=${Date.now() - t0}ms`);
      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('shopify-api', `POST /activity-log FAILED elapsed=${Date.now() - t0}ms`, error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  async listActivityLog(req: Request, res: Response): Promise<void> {
    const t0 = Date.now();
    try {
      const storeIdRaw = req.query.storeId as string | undefined;
      const shop = (req.query.shop as string | undefined)?.trim();
      const bucketRaw = req.query.bucket as string | undefined;
      const bucket = bucketRaw === 'drafts' || bucketRaw === 'published' ? bucketRaw : undefined;

      // Bulk detail fetch: ?ids=1,2,3 returns those entries WITH their
      // drafts in one `WHERE id IN (…)` query (the Manager dashboard's
      // batch-view prefetch). Takes precedence over the store listing;
      // shop/bucket are ignored on this path — like GET /activity-log/:id,
      // ids are global.
      const idsRaw = (req.query.ids as string | undefined)?.trim();
      if (idsRaw) {
        const ids = idsRaw.split(',').map((s) => parseInt(s.trim(), 10));
        const result = await shopifyApiService.getActivityLogEntries(ids);
        const count = Array.isArray(result.data) ? result.data.length : 0;
        log.info('shopify-api', `GET /activity-log ids=[${idsRaw}] count=${count} elapsed=${Date.now() - t0}ms`);
        res.status(result.success ? 200 : result.error?.status || 500).json(result);
        return;
      }

      const storeId = storeIdRaw ? parseInt(storeIdRaw) : undefined;
      if (!storeId && !shop) {
        res.status(400).json({
          success: false,
          error: { message: 'Either storeId or shop is required' },
        });
        return;
      }

      // Paging (batch-view infinite scroll): ?limit=N&beforeId=<cursor>
      // [&includeId=<id>]. Without `limit` the whole list comes back.
      const intParam = (name: string): number | undefined => {
        const raw = req.query[name];
        if (raw == null || !/^\d+$/.test(String(raw))) return undefined;
        const n = parseInt(String(raw), 10);
        return n > 0 ? n : undefined;
      };
      const limit = intParam('limit');
      const beforeId = intParam('beforeId');
      const includeId = intParam('includeId');

      const result = await shopifyApiService.listActivityLogEntries({
        storeId,
        shop,
        bucket,
        limit,
        beforeId,
        includeId,
      });
      const count = Array.isArray(result.data) ? result.data.length : 0;
      log.info('shopify-api', `GET /activity-log shop=${shop ?? '?'} bucket=${bucket ?? 'all'} count=${count}${
          limit ? ` limit=${limit} beforeId=${beforeId ?? '-'} includeId=${includeId ?? '-'} total=${result.page?.total ?? '?'} hasMore=${result.page?.hasMore ?? '?'}` : ''
        } elapsed=${Date.now() - t0}ms`);
      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('shopify-api', `GET /activity-log FAILED elapsed=${Date.now() - t0}ms`, error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  async getActivityLog(req: Request, res: Response): Promise<void> {
    const t0 = Date.now();
    try {
      const id = parseInt(req.params.id as string);
      if (!id) {
        res.status(400).json({
          success: false,
          error: { message: 'Valid activity log id is required' },
        });
        return;
      }
      // `?unpublished=1` filters the draft rows in SQL — the review page
      // only shows pending drafts, so don't ship the published majority of
      // a partially-published entry just to be filtered client-side.
      const unpublishedOnly = req.query.unpublished === '1';
      const result = await shopifyApiService.getActivityLogEntry(id, { unpublishedOnly });
      const draftsCount = result.data?.drafts?.length ?? 0;
      log.info('shopify-api', `GET /activity-log/${id} ok=${result.success} drafts=${draftsCount} unpublishedOnly=${unpublishedOnly} elapsed=${Date.now() - t0}ms`);
      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('shopify-api', `GET /activity-log/${req.params.id} FAILED elapsed=${Date.now() - t0}ms`, error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  async updateActivityLog(req: Request, res: Response): Promise<void> {
    const t0 = Date.now();
    try {
      const id = parseInt(req.params.id as string);
      if (!id) {
        res.status(400).json({
          success: false,
          error: { message: 'Valid activity log id is required' },
        });
        return;
      }
      // The frontend explicitly sends `draftsCount` when trimming the drafts
      // array (e.g. discarding 3 of 6 → posts { drafts: [...3 items],
      // draftsCount: 3 }). We forward it to the service which enforces the
      // drafts.length invariant — when both are present, the array wins.
      const { status, publishedCount, drafts, draftsCount } = req.body || {};
      // Log only the patch shape, not the full body — drafts can be a big
      // array we don't want to dump per request.
      log.info('shopify-api', `PATCH /activity-log/${id} status=${status ?? '-'} publishedCount=${publishedCount ?? '-'} drafts=${Array.isArray(drafts) ? drafts.length : '-'} draftsCount=${draftsCount ?? '-'}`);
      const result = await shopifyApiService.updateActivityLogEntry(id, {
        status,
        publishedCount,
        drafts,
        draftsCount,
      });
      log.info('shopify-api', `PATCH /activity-log/${id} done ok=${result.success} elapsed=${Date.now() - t0}ms`);
      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('shopify-api', `PATCH /activity-log/${req.params.id} FAILED elapsed=${Date.now() - t0}ms`, error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  // GET /activity-log/draft-type-counts?shop=<>&bucket=drafts|published —
  // per-entry per-type draft counts (batch-view pills / group visibility).
  async listDraftTypeCounts(req: Request, res: Response): Promise<void> {
    const shop = String(req.query.shop ?? '');
    const bucket = req.query.bucket === 'published' ? 'published' : 'drafts';
    if (!shop) {
      res.status(400).json({ error: 'shop is required' });
      return;
    }
    const result = await shopifyApiService.listDraftTypeCounts({ shop, bucket });
    if (result.success) res.json(result.data);
    else res.status(result.error?.status ?? 500).json({ error: result.error?.message });
  }

  // PATCH /activity-log/:id/drafts — per-draft suggested-field edits.
  // Body: { edits: { [resourceId]: { suggestedTitle?, suggestedDescription? } } }
  async editActivityLogDrafts(req: Request, res: Response): Promise<void> {
    const id = parseInt(req.params.id ?? '', 10);
    const edits = req.body?.edits;
    if (!Number.isFinite(id) || id <= 0 || !edits || typeof edits !== 'object') {
      res.status(400).json({ error: 'id and edits are required' });
      return;
    }
    const result = await shopifyApiService.editActivityLogDrafts(id, edits);
    if (result.success) res.json(result.data);
    else res.status(result.error?.status ?? 500).json({ error: result.error?.message });
  }

  // POST /activity-log/:id/drafts/discard — delete unpublished drafts.
  // Body: { resourceIds: string[] } — empty/absent discards every
  // unpublished draft. Published drafts are never deleted.
  async discardActivityLogDrafts(req: Request, res: Response): Promise<void> {
    const id = parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ error: 'id is required' });
      return;
    }
    const raw = req.body?.resourceIds;
    const resourceIds = Array.isArray(raw) ? raw.map((v: any) => String(v)) : null;
    const result = await shopifyApiService.discardActivityLogDrafts(id, resourceIds);
    if (result.success) res.json(result.data);
    else res.status(result.error?.status ?? 500).json({ error: result.error?.message });
  }

  /**
   * DELETE /api/shopify/activity-log/:id
   *
   * Used by the frontend in the all-drafts-discarded case where the entire
   * entry row should disappear (no drafts left to review or publish, so the
   * row would be dead weight on the dashboard). The service-layer
   * `deleteActivityLogEntry` is the same helper used internally by
   * bulkGenerateDrafts' finalize() path when a run produced zero drafts.
   */
  async deleteActivityLog(req: Request, res: Response): Promise<void> {
    const t0 = Date.now();
    try {
      const id = parseInt(req.params.id as string);
      if (!id) {
        res.status(400).json({
          success: false,
          error: { message: 'Valid activity log id is required' },
        });
        return;
      }
      log.info('shopify-api', `DELETE /activity-log/${id}`);
      const result = await shopifyApiService.deleteActivityLogEntry(id);
      log.info('shopify-api', `DELETE /activity-log/${id} done ok=${result.success} elapsed=${Date.now() - t0}ms`);
      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('shopify-api', `DELETE /activity-log/${req.params.id} FAILED elapsed=${Date.now() - t0}ms`, error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  async updateSEO(req: Request, res: Response): Promise<void> {
    try {
      const { storeId, type, itemId, seoData } = req.body;
      if (!storeId || !type || !itemId || !seoData) {
        res.status(400).json({
          success: false,
          error: { message: 'storeId, type, itemId and seoData are required' },
        });
        return;
      }
      const result = await shopifyApiService.updateShopifySEO(storeId, type, itemId, seoData);
      res.status(result.success ? 200 : 500).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in updateSEO:', error);
      res.status(500).json({ success: false, error: { message: 'Internal server error' } });
    }
  }

  async bulkOptimizeSEO(req: Request, res: Response): Promise<void> {
    const storeId = req.query.storeId ? parseInt(req.query.storeId as string) : undefined;
    const type = (req.query.type as string) || 'Product';
    const limit = parseInt(req.query.limit as string) || 50;
    const missingOnly = req.query.missingOnly === 'true';

    if (!storeId) {
      res.status(400).json({ success: false, error: { message: 'storeId is required' } });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    try {
      await shopifyApiService.bulkOptimizeSEO(res, storeId, type, limit, missingOnly);
    } catch (error) {
      log.error('test-api-calls', 'Error in bulkOptimizeSEO:', error);
      res.write(
        `data: ${JSON.stringify({ type: 'error', message: error instanceof Error ? error.message : 'Bulk optimization failed' })}\n\n`,
      );
      res.end();
    }
  }

  // ---------------------------------------------------------------------------
  // SEO scan endpoints — used by the statbid-meta-seo "Published activity log
  // view" page (and sibling routes). Accepts either ?storeId=<id> (dev-tools
  // UI) or ?shop=<shop-domain> (Shopify embedded app).
  // ---------------------------------------------------------------------------
  async seoScan(req: Request, res: Response): Promise<void> {
    const t0 = Date.now();
    try {
      const storeIdRaw = req.query.storeId as string | undefined;
      const shop = (req.query.shop as string | undefined)?.trim();
      const publishedOnly = req.query.publishedOnly === 'true';
      // The Shopify app's "Rescan" button sends ?forceRefresh=true to bypass
      // the cached scan row and run a live Shopify scan.
      const forceRefresh = req.query.forceRefresh === 'true';

      const storeId = storeIdRaw ? parseInt(storeIdRaw) : undefined;
      log.info('shopify-api', `GET /seo-scan shop=${shop ?? '?'} storeId=${storeId ?? '?'} publishedOnly=${publishedOnly} forceRefresh=${forceRefresh}`);
      if (!storeId && !shop) {
        res.status(400).json({
          success: false,
          error: { message: 'Either storeId or shop is required' },
        });
        return;
      }

      const result = publishedOnly
        ? await shopifyApiService.getPublishedSeoItems({ storeId, shop, forceRefresh })
        : await shopifyApiService.scanSeoData({ storeId, shop, forceRefresh });

      const counts =
        result.success && result.data
          ? `p=${result.data.products?.length ?? 0} c=${result.data.collections?.length ?? 0} pg=${result.data.pages?.length ?? 0}`
          : 'no-data';
      log.info('shopify-api', `GET /seo-scan done shop=${shop ?? '?'} ok=${result.success} ${counts} elapsed=${Date.now() - t0}ms`);

      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('shopify-api', `GET /seo-scan FAILED elapsed=${Date.now() - t0}ms`, error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  // ---------------------------------------------------------------------------
  // GET /api/shopify/seo-scan/cache-status?shop=<shop-domain>
  //   → { cached, stale, scannedAt }
  //
  // One indexed row, timestamp columns only — never the `data` blob. The
  // Shopify app's dashboard loader awaits this on every open to decide
  // between the streamed dashboard (a row exists, fresh or stale) and the
  // first-scan screen (no row: first open after install, where the old
  // behaviour was a 45 s render timeout). Deliberately NOT folded into
  // /seo-scan/stream as a mode — that endpoint keeps its one meaning,
  // force-scan.
  // ---------------------------------------------------------------------------
  async seoScanCacheStatus(req: Request, res: Response): Promise<void> {
    try {
      const storeIdRaw = req.query.storeId as string | undefined;
      const shop = (req.query.shop as string | undefined)?.trim();
      if (!storeIdRaw && !shop) {
        res.status(400).json({
          success: false,
          error: { message: 'Either storeId or shop is required' },
        });
        return;
      }

      const result = await shopifyApiService.seoScanCacheStatus({
        storeId: storeIdRaw ? parseInt(storeIdRaw) : undefined,
        shop,
      });
      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('shopify-api', 'GET /seo-scan/cache-status FAILED', error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  // ---------------------------------------------------------------------------
  // GET /api/shopify/seo-scan/page — server-side paginated + aggregated scan
  // for the redesigned dashboard. Returns store-wide aggregates (`index`) plus
  // ONE filtered page of enriched rows, so the client never holds the whole
  // catalog. Query params:
  //   shop|storeId, resourceType=product|collection|page|article|all,
  //   page, pageSize, search, severity=critical|needsWork|good|all,
  //   issueType=<IssueKey or label>, status=live|inactive|all
  // ---------------------------------------------------------------------------
  async seoScanPaginated(req: Request, res: Response): Promise<void> {
    const t0 = Date.now();
    try {
      const storeIdRaw = req.query.storeId as string | undefined;
      const shop = (req.query.shop as string | undefined)?.trim();
      const storeId = storeIdRaw ? parseInt(storeIdRaw) : undefined;
      if (!storeId && !shop) {
        res.status(400).json({
          success: false,
          error: { message: 'Either storeId or shop is required' },
        });
        return;
      }

      const num = (v: unknown): number | undefined => {
        const n = parseInt(String(v ?? ''), 10);
        return Number.isFinite(n) ? n : undefined;
      };

      const statusRaw = req.query.status as string | undefined;
      const status =
        statusRaw === 'live' || statusRaw === 'inactive' || statusRaw === 'all'
          ? statusRaw
          : undefined;

      const resolutionRaw = req.query.resolution as string | undefined;
      const resolution =
        resolutionRaw === 'unresolved' ||
        resolutionRaw === 'published' ||
        resolutionRaw === 'all'
          ? resolutionRaw
          : undefined;

      const result = await shopifyApiService.scanSeoDataPaginated({
        storeId,
        shop,
        resourceType: req.query.resourceType as any,
        page: num(req.query.page),
        pageSize: num(req.query.pageSize),
        search: (req.query.search as string | undefined)?.trim() || undefined,
        severity: req.query.severity as any,
        issueType: (req.query.issueType as string | undefined)?.trim() || undefined,
        status,
        resolution,
      });

      log.info('shopify-api', `GET /seo-scan/page shop=${shop ?? '?'} type=${req.query.resourceType ?? 'all'} page=${req.query.page ?? 1} ok=${result.success} total=${result.data?.total ?? '?'} elapsed=${Date.now() - t0}ms`);
      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('shopify-api', `GET /seo-scan/page FAILED elapsed=${Date.now() - t0}ms`, error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  // ---------------------------------------------------------------------------
  // POST /api/shopify/generate-one — single-resource, field-scoped generate
  // for the dashboard's per-row / per-field "Generate" buttons.
  // Body: { shop|storeId, resourceId, fields: 'title'|'description'|'both',
  //         tone?, brandSuffix?, keywords?, issueTypes? }
  // ---------------------------------------------------------------------------
  async generateOne(req: Request, res: Response): Promise<void> {
    const t0 = Date.now();
    try {
      const body = req.body ?? {};
      const storeId = body.storeId ? parseInt(String(body.storeId), 10) : undefined;
      const shop =
        typeof body.shop === 'string' ? body.shop.trim() : undefined;
      const resourceId =
        typeof body.resourceId === 'string' ? body.resourceId.trim() : '';
      const fields = body.fields;

      if (!storeId && !shop) {
        res.status(400).json({
          success: false,
          error: { message: 'Either storeId or shop is required' },
        });
        return;
      }
      if (!resourceId) {
        res
          .status(400)
          .json({ success: false, error: { message: 'resourceId is required' } });
        return;
      }
      if (fields !== 'title' && fields !== 'description' && fields !== 'both') {
        res.status(400).json({
          success: false,
          error: { message: "fields must be 'title', 'description', or 'both'" },
        });
        return;
      }

      const toArr = (v: unknown): string[] | undefined =>
        Array.isArray(v)
          ? v.map(String)
          : typeof v === 'string' && v.trim()
            ? [v.trim()]
            : undefined;

      // Optional-AI toggle — same parsing as bulk: "0"/"false"/false →
      // template-only (products); absent → true (AI on template base).
      const useAi =
        body.useAi === undefined || body.useAi === null
          ? true
          : !['0', 'false'].includes(String(body.useAi).toLowerCase());

      const result = await shopifyApiService.generateOne({
        storeId,
        shop,
        resourceId,
        fields,
        tone: typeof body.tone === 'string' ? body.tone : undefined,
        brandSuffix:
          typeof body.brandSuffix === 'string' ? body.brandSuffix : undefined,
        keywords: toArr(body.keywords),
        issueTypes: toArr(body.issueTypes),
        useAi,
        valueProposition:
          typeof body.valueProposition === 'string' && body.valueProposition.trim()
            ? body.valueProposition.trim()
            : undefined,
      });

      log.info('shopify-api', `POST /generate-one shop=${shop ?? '?'} fields=${fields} useAi=${useAi} ok=${result.success} elapsed=${Date.now() - t0}ms`);
      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('shopify-api', `POST /generate-one FAILED elapsed=${Date.now() - t0}ms`, error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  async publishedSeoItems(req: Request, res: Response): Promise<void> {
    const t0 = Date.now();
    try {
      const storeIdRaw = req.query.storeId as string | undefined;
      const shop = (req.query.shop as string | undefined)?.trim();

      const storeId = storeIdRaw ? parseInt(storeIdRaw) : undefined;
      log.info('shopify-api', `GET /seo-scan/published shop=${shop ?? '?'} storeId=${storeId ?? '?'}`);
      if (!storeId && !shop) {
        res.status(400).json({
          success: false,
          error: { message: 'Either storeId or shop is required' },
        });
        return;
      }

      const result = await shopifyApiService.getPublishedSeoItems({ storeId, shop });
      log.info('shopify-api', `GET /seo-scan/published done shop=${shop ?? '?'} ok=${result.success} elapsed=${Date.now() - t0}ms`);
      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('shopify-api', `GET /seo-scan/published FAILED elapsed=${Date.now() - t0}ms`, error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Drop every cached scan row for a shop. Called from the statbid-meta-seo
  // Shopify app's `webhooks/resource/changed` handler when Shopify reports
  // that a product/collection/page in this shop was edited, created, or
  // deleted. Always returns 200 so a misconfigured shop never breaks the
  // webhook delivery loop.
  //
  //   POST /api/shopify/seo-scan/invalidate
  //   Body or query: { shop: string }
  // ---------------------------------------------------------------------------
  async invalidateSeoScan(req: Request, res: Response): Promise<void> {
    const t0 = Date.now();
    try {
      const shop =
        (req.body?.shop as string | undefined)?.trim() ||
        (req.query.shop as string | undefined)?.trim();
      // `mode` was a scan-cache concept ('all' | 'full' | 'published') and no
      // longer exists — one row per resource replaced the per-mode blobs.
      // Still accepted and logged so the external app's existing calls keep
      // working; invalidation is always store-wide now.
      const legacyMode = (req.body?.mode ?? req.query.mode) as string | undefined;
      log.info('shopify-api', `POST /seo-scan/invalidate shop=${shop ?? '?'}${
          legacyMode ? ` (ignoring legacy mode=${legacyMode})` : ''
        }`);
      if (!shop) {
        res.status(400).json({
          success: false,
          error: { message: 'shop is required' },
        });
        return;
      }
      const result = await shopifyApiService.invalidateScanCacheForShop(shop);
      log.info('shopify-api', `POST /seo-scan/invalidate done shop=${shop} deleted=${result.deleted} elapsed=${Date.now() - t0}ms`);
      res.status(200).json({ success: true, data: result });
    } catch (error) {
      log.error('shopify-api', `POST /seo-scan/invalidate FAILED elapsed=${Date.now() - t0}ms`, error);
      // Still 200 — webhook deliveries should not retry-loop on a transient
      // backend hiccup. Surface the message in the body for ops debugging.
      res.status(200).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  // ---------------------------------------------------------------------------
  // POST /api/shopify/seo-scan/refresh-item — surgically refresh ONE resource
  // in the cache (the Shopify app fires this from its resource-changed webhook)
  // instead of wiping the whole scan. Body: { shop, resourceId, deleted? }.
  // ---------------------------------------------------------------------------
  async refreshSeoScanItem(req: Request, res: Response): Promise<void> {
    const t0 = Date.now();
    try {
      const shop =
        (req.body?.shop as string | undefined)?.trim() ||
        (req.query.shop as string | undefined)?.trim();
      const resourceId =
        (req.body?.resourceId as string | undefined)?.trim() ||
        (req.query.resourceId as string | undefined)?.trim();
      const deleted =
        req.body?.deleted === true ||
        req.body?.deleted === 'true' ||
        req.query.deleted === 'true';
      log.info('shopify-api', `POST /seo-scan/refresh-item shop=${shop ?? '?'} id=${resourceId ?? '?'} deleted=${deleted}`);
      if (!shop || !resourceId) {
        res.status(400).json({
          success: false,
          error: { message: 'shop and resourceId are required' },
        });
        return;
      }
      const result = await shopifyApiService.refreshCachedItem(shop, resourceId, deleted);
      log.info('shopify-api', `POST /seo-scan/refresh-item done shop=${shop} id=${resourceId} ok=${result.ok} elapsed=${Date.now() - t0}ms`);
      res.status(200).json({ success: true, data: result });
    } catch (error) {
      log.error('shopify-api', `POST /seo-scan/refresh-item FAILED elapsed=${Date.now() - t0}ms`, error);
      // Still 200 — webhook deliveries should not retry-loop on a transient hiccup.
      res.status(200).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Bulk generate drafts — SSE. Scans store + generates SEO via LLM for every
  // matching item + saves one activity-log entry at the end. All I/O stays on
  // the backend (LLM, Shopify, DB).
  // ---------------------------------------------------------------------------
  async bulkGenerateDrafts(req: Request, res: Response): Promise<void> {
    // Accept params via either query (GET/EventSource) or body (POST).
    const src: any = req.method === 'POST' ? req.body || {} : req.query || {};

    const storeIdRaw = src.storeId as string | number | undefined;
    const shop = typeof src.shop === 'string' ? src.shop.trim() : undefined;
    const storeId =
      typeof storeIdRaw === 'number'
        ? storeIdRaw
        : storeIdRaw
          ? parseInt(String(storeIdRaw))
          : undefined;

    if (!storeId && !shop) {
      res.status(400).json({
        success: false,
        error: { message: 'Either storeId or shop is required' },
      });
      return;
    }

    // Issue types may arrive as a JSON-encoded string (via EventSource query)
    // or as a ready-made array (via POST).
    let issueTypes: string[] = [];
    if (Array.isArray(src.issueTypes)) {
      issueTypes = src.issueTypes;
    } else if (typeof src.issueTypes === 'string') {
      try {
        const parsed = JSON.parse(src.issueTypes);
        if (Array.isArray(parsed)) issueTypes = parsed;
        else
          issueTypes = String(src.issueTypes)
            .split(',')
            .map((s) => s.trim());
      } catch {
        issueTypes = String(src.issueTypes)
          .split(',')
          .map((s) => s.trim());
      }
    }
    if (issueTypes.length === 0) {
      res.status(400).json({
        success: false,
        error: { message: 'issueTypes is required (array or comma list)' },
      });
      return;
    }

    let keywords: string[] | undefined;
    if (Array.isArray(src.keywords)) keywords = src.keywords;
    else if (typeof src.keywords === 'string') {
      try {
        const parsed = JSON.parse(src.keywords);
        keywords = Array.isArray(parsed)
          ? parsed
          : String(src.keywords)
              .split(',')
              .map((s: string) => s.trim());
      } catch {
        keywords = String(src.keywords)
          .split(',')
          .map((s: string) => s.trim());
      }
    }

    // Optional explicit subset of Shopify GIDs. Parsed the same way as
    // keywords/issueTypes — accepts a JSON-stringified array or a CSV.
    let resourceIds: string[] | undefined;
    if (Array.isArray(src.resourceIds)) {
      resourceIds = src.resourceIds.map(String).filter(Boolean);
    } else if (typeof src.resourceIds === 'string' && src.resourceIds.length > 0) {
      try {
        const parsed = JSON.parse(src.resourceIds);
        resourceIds = Array.isArray(parsed)
          ? parsed.map(String).filter(Boolean)
          : String(src.resourceIds)
              .split(',')
              .map((s: string) => s.trim())
              .filter(Boolean);
      } catch {
        resourceIds = String(src.resourceIds)
          .split(',')
          .map((s: string) => s.trim())
          .filter(Boolean);
      }
    }

    const limit = src.limit ? parseInt(String(src.limit)) : undefined;
    // Regenerate-in-place: overwrite an existing entry's unpublished drafts
    // (for the given resourceIds) instead of creating a new entry.
    const entryIdRaw = src.entryId;
    const entryId =
      entryIdRaw != null && /^\d+$/.test(String(entryIdRaw))
        ? parseInt(String(entryIdRaw), 10)
        : undefined;

    // Optional-AI toggle: "0"/"false" (query) or boolean false (POST body)
    // → template-only mode. Absent → true, so existing callers keep full AI
    // behaviour.
    const useAiRaw = src.useAi;
    const useAi =
      useAiRaw === undefined || useAiRaw === null
        ? true
        : !['0', 'false'].includes(String(useAiRaw).toLowerCase());
    const valueProposition =
      typeof src.valueProposition === 'string' && src.valueProposition.trim()
        ? src.valueProposition.trim()
        : undefined;

    const t0 = Date.now();
    log.info('shopify-api', `SSE /bulk-generate-drafts/stream start shop=${shop ?? '?'} storeId=${storeId ?? '?'} issueTypes=${issueTypes.length} resourceIds=${resourceIds?.length ?? 0} pageTypes=${src.pageTypes ?? 'all'} limit=${limit ?? 'none'} useAi=${useAi}`);

    // SSE headers — note `X-Accel-Buffering: no` which tells nginx,
    // Cloudflare, and App Engine fronts NOT to buffer the response, so
    // individual `res.write(...)` calls reach the browser immediately and we
    // don't trip Cloudflare's 100 s origin-silence timeout (error 524).
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    // Disable Nagle so the tiny SSE frames go out as soon as `res.write`
    // returns, without being coalesced into larger packets.
    try {
      res.socket?.setNoDelay?.(true);
    } catch {
      /* non-fatal — older or proxied sockets may not expose setNoDelay */
    }

    // Immediate bytes on wire so any buffering proxy opens its pipe to the
    // client right now, long before the GraphQL scan or LLM work starts.
    // Comments (lines beginning with `:`) are silently ignored by EventSource.
    res.write(': ready\n\n');

    // Keep-alive heartbeat every 15 s. Same trick — a comment frame that the
    // frontend ignores but keeps intermediaries from closing an idle socket.
    const heartbeat: NodeJS.Timeout = setInterval(() => {
      if (res.writableEnded || res.destroyed) return;
      try {
        res.write(': heartbeat\n\n');
      } catch {
        /* socket gone — the close handler will clean up */
      }
    }, 15000);

    // Track client disconnect. If the EventSource closes (tab closed, user
    // navigated away, Cloudflare cut the connection), flip `cancelled` so
    // the service loop can bail out before the next LLM call.
    let cancelled = false;
    req.on('close', () => {
      cancelled = true;
      clearInterval(heartbeat);
      log.info('shopify-api', `SSE /bulk-generate-drafts/stream client disconnect shop=${shop ?? '?'} elapsed=${Date.now() - t0}ms`);
    });

    try {
      await shopifyApiService.bulkGenerateDrafts(res, () => cancelled, {
        storeId,
        shop,
        issueTypes,
        pageTypes: src.pageTypes,
        tone: src.tone,
        writingSample: src.writingSample,
        targetAudience: src.targetAudience,
        brandSuffix: src.brandSuffix,
        keywords,
        extraInfo: src.extraInfo,
        limit,
        resourceIds,
        useAi,
        entryId,
        valueProposition,
      });
      log.info('shopify-api', `SSE /bulk-generate-drafts/stream done shop=${shop ?? '?'} elapsed=${Date.now() - t0}ms`);
    } catch (error) {
      log.error('shopify-api', `SSE /bulk-generate-drafts/stream FAILED shop=${shop ?? '?'} elapsed=${Date.now() - t0}ms`, error);
      if (!res.writableEnded && !res.destroyed) {
        try {
          res.write(
            `data: ${JSON.stringify({
              type: 'error',
              message: error instanceof Error ? error.message : 'Bulk generate failed',
            })}\n\n`,
          );
        } catch {
          /* ignore */
        }
      }
      if (!res.writableEnded) res.end();
    } finally {
      clearInterval(heartbeat);
    }
  }

  async publishActivityLog(req: Request, res: Response): Promise<void> {
    const t0 = Date.now();
    try {
      const id = parseInt(req.params.id as string);
      if (!id) {
        res.status(400).json({
          success: false,
          error: { message: 'Valid activity log id is required' },
        });
        return;
      }
      const { draftIds } = req.body || {};
      const draftIdsArr = Array.isArray(draftIds) ? draftIds : undefined;
      log.info('shopify-api', `POST /activity-log/${id}/publish draftIds=${draftIdsArr?.length ?? 'all'}`);
      const result = await shopifyApiService.publishActivityLogEntry(id, {
        draftIds: draftIdsArr,
      });
      log.info('shopify-api', `POST /activity-log/${id}/publish done ok=${result.success} elapsed=${Date.now() - t0}ms`);
      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('shopify-api', `POST /activity-log/${req.params.id}/publish FAILED elapsed=${Date.now() - t0}ms`, error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Streaming publish — SSE sibling of publishActivityLog.
  //
  // The non-streaming POST returns a single JSON body only after every draft
  // has been pushed to Shopify, which blows past Cloudflare Tunnel's 100 s
  // origin-silence timeout on larger batches. This endpoint emits the same
  // per-item progress format as bulk-generate-drafts so the review-drafts
  // page can show live progress AND keep the connection alive via heartbeats.
  //
  //   GET /api/shopify/activity-log/:id/publish/stream
  //   Query:
  //     draftIds  — JSON-encoded string[] of resource GIDs (optional; omit
  //                 to publish every unpublished draft in the entry).
  //
  //   SSE events:
  //     start    { total }
  //     progress { current, total, success, failed, itemId, error? }
  //     done     { entryId, publishedNow, failed, totalPublished, status }
  //     error    { message }
  // ---------------------------------------------------------------------------
  async publishActivityLogStream(req: Request, res: Response): Promise<void> {
    await this.runActivityLogStream(req, res, 'publish', (id, isCancelled, draftIds) =>
      shopifyApiService.publishActivityLogEntryStreaming(res, isCancelled, id, { draftIds }),
    );
  }

  // ---------------------------------------------------------------------------
  // Streaming revert — inverse of the publish stream.
  //
  //   GET /api/shopify/activity-log/:id/revert/stream
  //   Query:
  //     draftIds  — JSON-encoded string[] of resource GIDs (optional; omit
  //                 to revert every published draft in the entry).
  //
  //   SSE events: same shapes as publish; `done` carries `revertedNow`
  //   instead of `publishedNow`.
  // ---------------------------------------------------------------------------
  async revertActivityLogStream(req: Request, res: Response): Promise<void> {
    await this.runActivityLogStream(req, res, 'revert', (id, isCancelled, draftIds) =>
      shopifyApiService.revertActivityLogEntryStreaming(res, isCancelled, id, { draftIds }),
    );
  }

  /**
   * Shared SSE scaffold for the per-entry publish / revert streams: id
   * validation, `draftIds` parsing, stream headers, 15 s heartbeat,
   * client-disconnect cancellation, and the error frame on a thrown run.
   */
  private async runActivityLogStream(
    req: Request,
    res: Response,
    label: 'publish' | 'revert',
    run: (id: number, isCancelled: () => boolean, draftIds: string[] | undefined) => Promise<void>,
  ): Promise<void> {
    const t0 = Date.now();
    const id = parseInt(req.params.id as string);
    if (!id) {
      res.status(400).json({
        success: false,
        error: { message: 'Valid activity log id is required' },
      });
      return;
    }

    // draftIds can arrive either as a JSON-encoded string (the common case —
    // the frontend proxy forwards query params verbatim) or as a repeated
    // param (?draftIds=a&draftIds=b). Accept both.
    let draftIds: string[] | undefined;
    const raw = req.query.draftIds;
    if (Array.isArray(raw)) {
      draftIds = raw.map((v) => String(v));
    } else if (typeof raw === 'string' && raw.length > 0) {
      try {
        const parsed = JSON.parse(raw);
        draftIds = Array.isArray(parsed) ? parsed.map(String) : undefined;
      } catch {
        draftIds = raw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      }
    }

    // SSE headers — matches bulkGenerateDrafts so a Cloudflare/nginx/App
    // Engine front never buffers the stream.
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    try {
      res.socket?.setNoDelay?.(true);
    } catch {
      /* non-fatal */
    }
    res.write(': ready\n\n');

    const heartbeat: NodeJS.Timeout = setInterval(() => {
      if (res.writableEnded || res.destroyed) return;
      try {
        res.write(': heartbeat\n\n');
      } catch {
        /* socket gone */
      }
    }, 15000);

    const tag = `[shopify-api] SSE /activity-log/${id}/${label}/stream`;
    log.info('test-api-calls', `${tag} start draftIds=${draftIds?.length ?? 'all'}`);

    let cancelled = false;
    req.on('close', () => {
      cancelled = true;
      clearInterval(heartbeat);
      log.info('test-api-calls', `${tag} client disconnect elapsed=${Date.now() - t0}ms`);
    });

    try {
      await run(id, () => cancelled, draftIds);
      log.info('test-api-calls', `${tag} done elapsed=${Date.now() - t0}ms`);
    } catch (error) {
      log.error('test-api-calls', `${tag} FAILED elapsed=${Date.now() - t0}ms`, error);
      if (!res.writableEnded && !res.destroyed) {
        try {
          res.write(
            `data: ${JSON.stringify({
              type: 'error',
              message: error instanceof Error ? error.message : `${label} stream failed`,
            })}\n\n`,
          );
        } catch {
          /* ignore */
        }
      }
      if (!res.writableEnded) res.end();
    } finally {
      clearInterval(heartbeat);
    }
  }

  // ---------------------------------------------------------------------------
  // Streaming forced rescan — SSE.
  //
  //   GET /seo-scan/stream?shop=<shop-domain>
  //
  // The dashboard's Rescan button. Bypasses the cache, emits real
  // start/progress/done/error data frames (see service.rescanAllStreaming),
  // and busts the 'full' cache row at the end. Same SSE plumbing as the
  // publish / bulk-generate streams: heartbeats every 15 s, disconnect
  // cleanup via req.on('close').
  // ---------------------------------------------------------------------------
  async seoScanStream(req: Request, res: Response): Promise<void> {
    const t0 = Date.now();
    const shop =
      typeof req.query.shop === 'string' ? req.query.shop.trim() : undefined;

    if (!shop) {
      res.status(400).json({
        success: false,
        error: { message: 'shop query param is required' },
      });
      return;
    }

    // SSE headers — matches the other streams so no front buffers it.
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    try {
      res.socket?.setNoDelay?.(true);
    } catch {
      /* non-fatal */
    }
    // Padding burst — a ~4 KB comment flushed up front. Unlike the other SSE
    // endpoints, the rescan emits a tiny burst of frames (~300 B) and then
    // goes silent for the whole products scan (the bulk job runs server-side
    // on Shopify). A threshold-buffering front (App Engine's GFE) holds that
    // sub-threshold burst until more bytes arrive, so the browser sees the
    // early `start`/`progress` frames only at the very end — the "indefinite
    // bar, everything at once" symptom. 4 KB exceeds the typical proxy buffer
    // so the pipe flushes immediately and every later frame streams through.
    // (`X-Accel-Buffering: no` alone isn't honoured by every front.)
    res.write(`:${' '.repeat(4096)}\n\n`);
    res.write(': ready\n\n');

    // Heartbeat every 10 s (tighter than the 15 s on the other streams) so an
    // idle-flush front never sees a gap long enough to stall the pipe even if
    // a phase between progress frames runs quiet.
    const heartbeat: NodeJS.Timeout = setInterval(() => {
      if (res.writableEnded || res.destroyed) return;
      try {
        res.write(': heartbeat\n\n');
      } catch {
        /* socket gone */
      }
    }, 10000);

    log.info('shopify-api', `SSE /seo-scan/stream start shop=${shop}`);

    let cancelled = false;
    req.on('close', () => {
      cancelled = true;
      clearInterval(heartbeat);
      log.info('shopify-api', `SSE /seo-scan/stream client disconnect elapsed=${Date.now() - t0}ms`);
    });

    try {
      await shopifyApiService.rescanAllStreaming(res, () => cancelled, { shop });
      log.info('shopify-api', `SSE /seo-scan/stream done elapsed=${Date.now() - t0}ms`);
    } catch (error) {
      log.error('shopify-api', `SSE /seo-scan/stream FAILED elapsed=${Date.now() - t0}ms`, error);
      if (!res.writableEnded && !res.destroyed) {
        try {
          res.write(
            `data: ${JSON.stringify({
              type: 'error',
              message:
                error instanceof Error ? error.message : 'Rescan stream failed',
            })}\n\n`,
          );
        } catch {
          /* ignore */
        }
      }
      if (!res.writableEnded) res.end();
    } finally {
      clearInterval(heartbeat);
    }
  }

  // ---------------------------------------------------------------------------
  // SEO update — the frontend contract.
  //
  //   POST /seo-update       { shop | storeId, id (gid), type, title, description }
  //   POST /seo-update/bulk  { shop | storeId, items: [...] }
  //
  // Backend routes to productUpdate / collectionUpdate / pageUpdate via
  // GraphQL. Shopify writes live here — the app never calls Shopify directly.
  // ---------------------------------------------------------------------------
  async seoUpdate(req: Request, res: Response): Promise<void> {
    const t0 = Date.now();
    try {
      const body = req.body || {};
      const shop = typeof body.shop === 'string' ? body.shop.trim() : undefined;
      const storeId =
        typeof body.storeId === 'number'
          ? body.storeId
          : body.storeId
            ? parseInt(String(body.storeId))
            : undefined;
      const { id, type, title, description } = body;
      log.info('shopify-api', `POST /seo-update shop=${shop ?? '?'} storeId=${storeId ?? '?'} type=${type ?? '?'} id=${id ?? '?'}`);

      if (!storeId && !shop) {
        res.status(400).json({
          success: false,
          error: { message: 'Either storeId or shop is required' },
        });
        return;
      }
      if (!id || !type) {
        res.status(400).json({
          success: false,
          error: { message: 'id and type are required' },
        });
        return;
      }
      if (
        type !== 'product' &&
        type !== 'collection' &&
        type !== 'page' &&
        type !== 'article'
      ) {
        res.status(400).json({
          success: false,
          error: {
            message:
              'type must be one of "product", "collection", "page", "article"',
          },
        });
        return;
      }

      const result = await shopifyApiService.seoUpdate({
        storeId,
        shop,
        id,
        type,
        title: title ?? null,
        description: description ?? null,
      });
      log.info('shopify-api', `POST /seo-update done ok=${result.success} elapsed=${Date.now() - t0}ms`);
      // NOTE: no cache wipe here — service.seoUpdate now surgically patches the
      // cached 'all' + 'full' rows in place (and the resource-changed webhook
      // re-patches too). Wiping would undo that patch and force a full re-scan.
      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('shopify-api', `POST /seo-update FAILED elapsed=${Date.now() - t0}ms`, error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  async seoUpdateBulk(req: Request, res: Response): Promise<void> {
    const t0 = Date.now();
    try {
      const body = req.body || {};
      const shop = typeof body.shop === 'string' ? body.shop.trim() : undefined;
      const storeId =
        typeof body.storeId === 'number'
          ? body.storeId
          : body.storeId
            ? parseInt(String(body.storeId))
            : undefined;
      const items = Array.isArray(body.items) ? body.items : null;
      log.info('shopify-api', `POST /seo-update/bulk shop=${shop ?? '?'} storeId=${storeId ?? '?'} items=${items?.length ?? 0}`);

      if (!storeId && !shop) {
        res.status(400).json({
          success: false,
          error: { message: 'Either storeId or shop is required' },
        });
        return;
      }
      if (!items) {
        res.status(400).json({
          success: false,
          error: { message: 'items[] is required' },
        });
        return;
      }

      const normalised = items.map((i: any) => ({
        id: i?.id,
        type: i?.type,
        title: i?.title ?? null,
        description: i?.description ?? null,
      }));

      const result = await shopifyApiService.seoUpdateBulk({
        storeId,
        shop,
        items: normalised,
      });
      log.info('shopify-api', `POST /seo-update/bulk done ok=${result.success} items=${items.length} elapsed=${Date.now() - t0}ms`);
      // NOTE: no cache wipe here — service.seoUpdateBulk now surgically patches
      // the cached rows in place (and the webhook re-patches). Wiping would undo
      // the patch and force a full re-scan.
      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('shopify-api', `POST /seo-update/bulk FAILED elapsed=${Date.now() - t0}ms`, error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  async saveShopifyAppClient(req: Request, res: Response): Promise<void> {
    try {
      const { shop, accessToken, clientId } = req.body;

      if (!shop || !accessToken) {
        res
          .status(400)
          .json({ success: false, error: { message: 'shop and accessToken are required' } });
        return;
      }

      const result = await shopifyApiService.saveShopifyAppClient(shop, accessToken, clientId);
      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in saveShopifyAppClient:', error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  // The app's `afterAuth` hook is the only caller, so this is our "the
  // merchant just (re)authenticated" signal - the one point where the cached
  // shop name / storefront domain is worth re-checking. Kicked off AFTER the
  // response so the install flow never waits on Shopify.
  async sync(req: Request, res: Response): Promise<void> {
    await this.saveShopifyAppClient(req, res);
    const { shop, accessToken } = req.body ?? {};
    if (shop && accessToken) {
      shopifyApiService.refreshShopMetaInBackground(shop, accessToken);
    }
  }

  async markAsUninstalled(req: Request, res: Response): Promise<void> {
    try {
      const { shop } = req.body;
      if (!shop) {
        res.status(400).json({ success: false, error: { message: 'shop is required' } });
        return;
      }
      const result = await shopifyApiService.markAsUninstalled(shop);
      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in markAsUninstalled:', error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  async getAllShops(req: Request, res: Response): Promise<void> {
    try {
      const result = await shopifyApiService.getAllShops();
      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getAllShops:', error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  // --- Session Handlers ---

  async storeSession(req: Request, res: Response): Promise<void> {
    try {
      const session = req.body;
      const result = await shopifyApiService.storeSession(session);
      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in storeSession:', error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  // RAW response on purpose — the Shopify `SessionStorage` adapter on the
  // frontend expects a bare session row (or HTTP 404) from this endpoint,
  // NOT the standard `{success,data,error}` envelope. Do not wrap.
  async loadSession(req: Request, res: Response): Promise<void> {
    try {
      const id = req.params.id as string;
      if (!id) {
        res.status(400).json({ error: 'Session ID is required' });
        return;
      }
      const result = await shopifyApiService.loadSession(id);
      if (result.success) {
        res.status(200).json(result.data);
      } else {
        res.status(result.error?.status || 500).json(null);
      }
    } catch (error) {
      log.error('test-api-calls', 'Error in loadSession:', error);
      res
        .status(500)
        .json({ error: error instanceof Error ? error.message : 'Internal server error' });
    }
  }

  async deleteSession(req: Request, res: Response): Promise<void> {
    try {
      const id = req.params.id as string;
      if (!id) {
        res.status(400).json({ success: false, error: { message: 'Session ID is required' } });
        return;
      }
      const result = await shopifyApiService.deleteSession(id);
      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in deleteSession:', error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  async deleteManySessions(req: Request, res: Response): Promise<void> {
    try {
      const { ids } = req.body;
      const result = await shopifyApiService.deleteManySessions(ids);
      res.status(result.success ? 200 : result.error?.status || 500).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in deleteManySessions:', error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' },
      });
    }
  }

  // RAW response on purpose — the Shopify `SessionStorage` adapter expects
  // a bare Session[] (or empty array) from this endpoint, NOT the standard
  // `{success,data,error}` envelope. Do not wrap.
  async findSessionsByShop(req: Request, res: Response): Promise<void> {
    try {
      const shop = req.params.shop as string;
      if (!shop) {
        res.status(400).json({ error: 'Shop domain is required' });
        return;
      }
      const result = await shopifyApiService.findSessionsByShop(shop);
      if (result.success) {
        res.status(200).json(result.data);
      } else {
        res.status(result.error?.status || 500).json([]);
      }
    } catch (error) {
      log.error('test-api-calls', 'Error in findSessionsByShop:', error);
      res
        .status(500)
        .json({ error: error instanceof Error ? error.message : 'Internal server error' });
    }
  }
}

export const shopifyApiController = new ShopifyApiController();
