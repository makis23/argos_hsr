// apps/server/src/modules/dev-tools/issue-analysis/routes.ts
//
// Mounted at /api/issue-analysis (gated on the dev-tools module, where the UI lives).

import { Router, Request, Response } from 'express';
import type { IssueAnalysisProvider, IssueListFilters, IssueStatus } from '@argos/types';
import {
  IssueAnalysisError,
  checkIssueLandingPage,
  getIssueDetail,
  getIssueProducts,
  listIssues,
  listProviders,
  rateIssueAnalysis,
  runIssueAnalysis,
  saveIssueCause,
} from './service';

const router = Router();

const STATUSES: IssueStatus[] = ['open', 'closed', 'stale'];
const FINGERPRINT = /^[0-9a-f]{64}$/;

function userId(req: Request): number | null {
  const id = Number((req.user as { id?: string } | undefined)?.id);
  return Number.isFinite(id) ? id : null;
}

function fingerprintParam(req: Request): string {
  const fingerprint = String(req.params.fingerprint ?? '');
  if (!FINGERPRINT.test(fingerprint)) throw new IssueAnalysisError(400, 'Invalid fingerprint');
  return fingerprint;
}

function parseFilters(query: Request['query']): IssueListFilters {
  const filters: IssueListFilters = {};
  if (typeof query.checkKey === 'string' && query.checkKey) filters.checkKey = query.checkKey;
  if (typeof query.websiteId === 'string' && query.websiteId) {
    const id = Number(query.websiteId);
    if (!Number.isInteger(id) || id <= 0) throw new IssueAnalysisError(400, 'Invalid websiteId');
    filters.websiteId = id;
  }
  if (typeof query.status === 'string' && query.status) {
    if (!STATUSES.includes(query.status as IssueStatus)) throw new IssueAnalysisError(400, 'Invalid status');
    filters.status = query.status as IssueStatus;
  }
  if (typeof query.search === 'string' && query.search.trim()) filters.search = query.search.trim().slice(0, 100);
  return filters;
}

type Handler = (req: Request, res: Response) => Promise<unknown>;

function handle(fn: Handler) {
  return async (req: Request, res: Response) => {
    try {
      const data = await fn(req, res);
      res.json({ success: true, data });
    } catch (error: any) {
      if (error instanceof IssueAnalysisError) {
        res.status(error.status).json({ success: false, error: error.message });
        return;
      }
      console.error('[IssueAnalysis]', req.method, req.originalUrl, error);
      res.status(500).json({ success: false, error: error?.message ?? 'Internal error' });
    }
  };
}

router.get('/providers', handle(() => listProviders()));

router.get('/issues', handle((req) => listIssues(parseFilters(req.query))));

router.get('/issues/:fingerprint', handle((req) => getIssueDetail(fingerprintParam(req))));

router.get('/issues/:fingerprint/products', handle((req) => getIssueProducts(fingerprintParam(req))));

router.post('/issues/:fingerprint/landing-check', handle((req) =>
  checkIssueLandingPage(fingerprintParam(req), req.body?.productId),
));

router.put('/issues/:fingerprint/cause', handle((req) =>
  saveIssueCause(fingerprintParam(req), req.body ?? {}, userId(req)),
));

router.post('/issues/:fingerprint/analyses', handle((req) => {
  const { provider, model } = req.body ?? {};
  return runIssueAnalysis(fingerprintParam(req), provider as IssueAnalysisProvider, model, userId(req));
}));

router.put('/analyses/:analysisId/rating', handle((req) => {
  const analysisId = Number(req.params.analysisId);
  if (!Number.isInteger(analysisId) || analysisId <= 0) throw new IssueAnalysisError(400, 'Invalid analysis id');
  return rateIssueAnalysis(analysisId, req.body ?? {}, userId(req));
}));

export const issueAnalysisRoutes = router;
