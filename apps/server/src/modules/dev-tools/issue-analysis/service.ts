// apps/server/src/modules/dev-tools/issue-analysis/service.ts
//
// Issue Analysis: list stored issues, show an issue's context, save the analyst's cause
// (issue_causes), run a model over the aliased context and store the run (issue_ai_analyses),
// and rate runs. Reads the platform tables; writes only issue_causes and issue_ai_analyses.
// Stored times use UTC_TIMESTAMP() explicitly, matching the issue tables.

import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type {
  IssueAliasEntry,
  IssueAnalysisAnswer,
  IssueAnalysisDetail,
  IssueAnalysisProvider,
  IssueAnalysisProviderInfo,
  IssueAnalysisRecord,
  IssueCause,
  IssueListFilters,
  IssueLandingPageCheck,
  IssueListResponse,
  IssueProductsResult,
  RateIssueAnalysisRequest,
  SaveIssueCauseRequest,
} from '@argos/types';
import { argosPool } from '../../../config/database';
import env from '../../../config/env';
import { aliasValue, buildAliasEntries, decodeText, decodeValue } from './aliases';
import { buildIssueContext, IssueNotFoundError, loadIssueProducts } from './context';
import { checkLandingPage } from './enrichment/landing-pages';
import { buildUserMessage, EXPLAIN_CAUSE_SCHEMA, EXPLAIN_CAUSE_SYSTEM, parseAnswer, PROMPT_VERSION } from './prompt';
import { estimateCost, getProvider, PROVIDERS } from './providers';

const UTC = `'%Y-%m-%dT%H:%i:%sZ'`;
const MAX_LIST = 3000;
const MAX_CAUSE_CHARS = 5000;
const MODEL_CACHE_MS = 10 * 60 * 1000;

export class IssueAnalysisError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function withConnection<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await argosPool.getConnection();
  try {
    return await fn(conn);
  } finally {
    conn.release();
  }
}

async function contextOrNotFound(fingerprint: string) {
  try {
    return await buildIssueContext(fingerprint);
  } catch (error) {
    if (error instanceof IssueNotFoundError) throw new IssueAnalysisError(404, error.message);
    throw error;
  }
}

function aliasSecret(): string {
  if (!env.ISSUE_ANALYSIS_ALIAS_SECRET) {
    throw new IssueAnalysisError(503, 'ISSUE_ANALYSIS_ALIAS_SECRET is not set on this server, so data cannot be aliased');
  }
  return env.ISSUE_ANALYSIS_ALIAS_SECRET;
}

// ── Issue list ───────────────────────────────────────────────────────────────

export async function listIssues(filters: IssueListFilters): Promise<IssueListResponse> {
  return withConnection(async (conn) => {
    const where: string[] = [];
    const params: Array<string | number | null> = [];
    if (filters.checkKey) { where.push('i.check_key = ?'); params.push(filters.checkKey); }
    if (filters.websiteId) { where.push('i.website_id = ?'); params.push(filters.websiteId); }
    if (filters.status) { where.push('i.status = ?'); params.push(filters.status); }
    if (filters.search) {
      where.push('(i.title LIKE ? OR w.name LIKE ? OR c.name LIKE ?)');
      const term = `%${filters.search}%`;
      params.push(term, term, term);
    }

    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT i.fingerprint, i.check_key, i.client_id, i.website_id, i.status, i.severity, i.title,
              i.entity_type, i.entity_id, i.occurrence_count, i.reopen_count,
              DATE_FORMAT(i.first_seen, ${UTC}) AS first_seen,
              DATE_FORMAT(i.last_seen, ${UTC}) AS last_seen,
              w.name AS website_name, c.name AS client_name,
              EXISTS(SELECT 1 FROM issue_causes ic WHERE ic.fingerprint = i.fingerprint) AS has_cause,
              (SELECT COUNT(*) FROM issue_ai_analyses a WHERE a.fingerprint = i.fingerprint) AS analysis_count
         FROM issues i
         LEFT JOIN websites w ON w.id = i.website_id
         LEFT JOIN clients c ON c.record_id = i.client_id
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY FIELD(i.status, 'open', 'stale', 'closed'), FIELD(i.severity, 'critical', 'high', 'medium', 'low'), i.last_seen DESC
        LIMIT ${MAX_LIST + 1}`,
      params,
    );

    const [checkRows] = await conn.execute<RowDataPacket[]>(`SELECT DISTINCT check_key FROM issues ORDER BY check_key`);
    const [siteRows] = await conn.execute<RowDataPacket[]>(
      `SELECT DISTINCT w.id, w.name FROM issues i JOIN websites w ON w.id = i.website_id ORDER BY w.name`,
    );

    return {
      truncated: rows.length > MAX_LIST,
      checkKeys: checkRows.map((r) => r.check_key),
      websites: siteRows.map((r) => ({ id: r.id, name: r.name })),
      issues: rows.slice(0, MAX_LIST).map((r) => ({
        fingerprint: r.fingerprint,
        checkKey: r.check_key,
        clientId: Number(r.client_id),
        websiteId: r.website_id ?? null,
        websiteName: r.website_name ?? null,
        clientName: r.client_name ?? null,
        status: r.status,
        severity: r.severity,
        title: r.title,
        entityType: r.entity_type,
        entityId: r.entity_id ?? null,
        firstSeen: r.first_seen,
        lastSeen: r.last_seen,
        occurrenceCount: Number(r.occurrence_count),
        reopenCount: Number(r.reopen_count),
        hasCause: Number(r.has_cause) === 1,
        analysisCount: Number(r.analysis_count),
      })),
    };
  });
}

// ── Detail ───────────────────────────────────────────────────────────────────

async function loadCause(conn: PoolConnection, fingerprint: string): Promise<IssueCause | null> {
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT ic.fingerprint, ic.cause_category, ic.cause_text, ic.updated_by, u.name AS updated_by_name,
            DATE_FORMAT(ic.updated_at, ${UTC}) AS updated_at
       FROM issue_causes ic
       LEFT JOIN user u ON u.id = ic.updated_by
      WHERE ic.fingerprint = ?`,
    [fingerprint],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    fingerprint: r.fingerprint,
    causeCategory: r.cause_category ?? null,
    causeText: r.cause_text,
    updatedBy: r.updated_by ?? null,
    updatedByName: r.updated_by_name ?? null,
    updatedAt: r.updated_at,
  };
}

function toRecord(r: RowDataPacket): IssueAnalysisRecord {
  const answer = typeof r.response_json === 'string' ? JSON.parse(r.response_json) : r.response_json;
  return {
    analysisId: Number(r.analysis_id),
    task: r.task,
    fingerprint: r.fingerprint ?? null,
    provider: r.provider,
    model: r.model,
    promptVersion: r.prompt_version,
    status: r.status,
    errorMessage: r.error_message ?? null,
    answer: (answer as IssueAnalysisAnswer | null) ?? null,
    responseText: r.response_text ?? null,
    inputTokens: r.input_tokens ?? null,
    outputTokens: r.output_tokens ?? null,
    // Runs stored before a model had a price get it estimated from their tokens.
    costUsd: r.cost_usd === null || r.cost_usd === undefined
      ? estimateCost(r.model, r.input_tokens ?? null, r.output_tokens ?? null)
      : Number(r.cost_usd),
    latencyMs: r.latency_ms ?? null,
    rating: {
      cause: r.rating_cause ?? null,
      grounded: r.rating_grounded === null || r.rating_grounded === undefined ? null : Number(r.rating_grounded) === 1,
      useful: r.rating_useful ?? null,
      notes: r.rating_notes ?? null,
      ratedBy: r.rated_by ?? null,
      ratedAt: r.rated_at ?? null,
    },
    createdBy: r.created_by ?? null,
    createdAt: r.created_at,
  };
}

const RECORD_COLUMNS = `analysis_id, task, fingerprint, provider, model, prompt_version, status, error_message,
  response_json, response_text, input_tokens, output_tokens, cost_usd, latency_ms,
  rating_cause, rating_grounded, rating_useful, rating_notes, rated_by,
  DATE_FORMAT(rated_at, ${UTC}) AS rated_at, created_by, DATE_FORMAT(created_at, ${UTC}) AS created_at`;

async function loadAnalyses(conn: PoolConnection, fingerprint: string): Promise<IssueAnalysisRecord[]> {
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT ${RECORD_COLUMNS} FROM issue_ai_analyses WHERE fingerprint = ? ORDER BY created_at DESC, analysis_id DESC`,
    [fingerprint],
  );
  return rows.map(toRecord);
}

async function loadAnalysis(conn: PoolConnection, analysisId: number): Promise<IssueAnalysisRecord> {
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT ${RECORD_COLUMNS} FROM issue_ai_analyses WHERE analysis_id = ?`,
    [analysisId],
  );
  if (!rows[0]) throw new IssueAnalysisError(404, `Analysis ${analysisId} not found`);
  return toRecord(rows[0]);
}

export async function getIssueDetail(fingerprint: string): Promise<IssueAnalysisDetail> {
  const { context, seeds } = await contextOrNotFound(fingerprint);

  let aliases: IssueAliasEntry[] = [];
  let aliasedContext = null;
  let aliasError: string | null = null;
  try {
    aliases = buildAliasEntries(seeds, aliasSecret());
    aliasedContext = aliasValue(context, aliases);
  } catch (error: any) {
    aliasError = error.message;
  }

  return withConnection(async (conn) => ({
    context,
    aliasedContext,
    aliases,
    aliasError,
    cause: await loadCause(conn, fingerprint),
    analyses: await loadAnalyses(conn, fingerprint),
  }));
}

// ── Affected products ────────────────────────────────────────────────────────

/** Real values (not aliased): this is for the analyst, never sent to a model. */
export async function getIssueProducts(fingerprint: string): Promise<IssueProductsResult> {
  try {
    return await loadIssueProducts(fingerprint);
  } catch (error) {
    if (error instanceof IssueNotFoundError) throw new IssueAnalysisError(404, error.message);
    throw error;
  }
}

/**
 * Checks one product's landing page. The URL is always the product's own link from the issue's
 * product list — a request can only name a product id, never a URL.
 */
export async function checkIssueLandingPage(fingerprint: string, productId: string): Promise<IssueLandingPageCheck> {
  if (!productId || typeof productId !== 'string') throw new IssueAnalysisError(400, 'productId is required');
  const { products } = await getIssueProducts(fingerprint);
  const product = products?.products.find((p) => p.productId === productId);
  if (!product) throw new IssueAnalysisError(404, `Product ${productId} is not part of this issue`);
  return checkLandingPage(product);
}

// ── Cause ────────────────────────────────────────────────────────────────────

export async function saveIssueCause(
  fingerprint: string,
  body: SaveIssueCauseRequest,
  userId: number | null,
): Promise<IssueCause> {
  const causeText = typeof body.causeText === 'string' ? body.causeText.trim() : '';
  if (!causeText) throw new IssueAnalysisError(400, 'causeText is required');
  if (causeText.length > MAX_CAUSE_CHARS) throw new IssueAnalysisError(400, `causeText is limited to ${MAX_CAUSE_CHARS} characters`);
  const category = typeof body.causeCategory === 'string' ? body.causeCategory.trim() : '';
  if (category.length > 40) throw new IssueAnalysisError(400, 'causeCategory is limited to 40 characters');

  return withConnection(async (conn) => {
    const [exists] = await conn.execute<RowDataPacket[]>(`SELECT 1 FROM issues WHERE fingerprint = ?`, [fingerprint]);
    if (!exists[0]) throw new IssueAnalysisError(404, `Issue ${fingerprint} not found`);

    await conn.execute(
      `INSERT INTO issue_causes (fingerprint, cause_category, cause_text, updated_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())
       ON DUPLICATE KEY UPDATE cause_category = VALUES(cause_category), cause_text = VALUES(cause_text),
                               updated_by = VALUES(updated_by), updated_at = UTC_TIMESTAMP()`,
      [fingerprint, category || null, causeText, userId],
    );
    return (await loadCause(conn, fingerprint))!;
  });
}

// ── Providers ────────────────────────────────────────────────────────────────

const modelCache = new Map<IssueAnalysisProvider, { at: number; info: IssueAnalysisProviderInfo }>();

export async function listProviders(): Promise<IssueAnalysisProviderInfo[]> {
  return Promise.all(
    PROVIDERS.map(async (adapter) => {
      const cached = modelCache.get(adapter.provider);
      if (cached && Date.now() - cached.at < MODEL_CACHE_MS) return cached.info;

      const info: IssueAnalysisProviderInfo = {
        provider: adapter.provider,
        label: adapter.label,
        configured: adapter.configured(),
        models: [],
        error: null,
      };
      if (info.configured) {
        try {
          info.models = await adapter.listModels();
        } catch (error: any) {
          info.error = error?.message ?? String(error);
          console.error(`[IssueAnalysis] listing ${adapter.provider} models failed:`, info.error);
        }
      }
      // Failures are not cached, so a fixed key shows up on the next load.
      if (!info.error) modelCache.set(adapter.provider, { at: Date.now(), info });
      return info;
    }),
  );
}

// ── Runs ─────────────────────────────────────────────────────────────────────

export async function runIssueAnalysis(
  fingerprint: string,
  provider: IssueAnalysisProvider,
  model: string,
  userId: number | null,
): Promise<IssueAnalysisRecord> {
  const adapter = getProvider(provider);
  if (!adapter) throw new IssueAnalysisError(400, `Unknown provider "${provider}"`);
  if (!adapter.configured()) throw new IssueAnalysisError(400, `${adapter.label} is not configured on this server`);
  if (!model || typeof model !== 'string' || model.length > 100) throw new IssueAnalysisError(400, 'model is required');

  const secret = aliasSecret();
  const { context, seeds } = await contextOrNotFound(fingerprint);
  const aliases = buildAliasEntries(seeds, secret);
  const sent = aliasValue(context, aliases);

  const started = Date.now();
  let status: 'succeeded' | 'failed' = 'succeeded';
  let errorMessage: string | null = null;
  let answer: IssueAnalysisAnswer | null = null;
  let responseText: string | null = null;
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;

  try {
    const result = await adapter.run({
      model,
      system: EXPLAIN_CAUSE_SYSTEM,
      user: buildUserMessage(sent),
      schema: EXPLAIN_CAUSE_SCHEMA,
    });
    inputTokens = result.inputTokens;
    outputTokens = result.outputTokens;
    responseText = decodeText(result.text, aliases);
    const parsed = parseAnswer(result.text);
    if (parsed) {
      answer = decodeValue(parsed, aliases);
    } else {
      status = 'failed';
      errorMessage = 'The reply was not valid JSON in the expected shape';
    }
  } catch (error: any) {
    status = 'failed';
    errorMessage = (error?.message ?? String(error)).slice(0, 2000);
    console.error(`[IssueAnalysis] ${provider}/${model} failed for ${fingerprint}:`, errorMessage);
  }
  const latencyMs = Date.now() - started;

  return withConnection(async (conn) => {
    const [inserted] = await conn.execute<ResultSetHeader>(
      `INSERT INTO issue_ai_analyses
         (task, fingerprint, input_fingerprints, client_id, website_id, provider, model, prompt_version,
          context_json, response_json, response_text, tool_calls, status, error_message,
          input_tokens, output_tokens, cost_usd, latency_ms, created_by, created_at)
       VALUES ('explain_cause', ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
      [
        fingerprint,
        context.client.clientId,
        context.client.websiteId,
        provider,
        model,
        PROMPT_VERSION,
        JSON.stringify(sent),
        answer ? JSON.stringify(answer) : null,
        responseText,
        status,
        errorMessage,
        inputTokens,
        outputTokens,
        estimateCost(model, inputTokens, outputTokens),
        latencyMs,
        userId,
      ],
    );
    return loadAnalysis(conn, inserted.insertId);
  });
}

// ── Rating ───────────────────────────────────────────────────────────────────

export async function rateIssueAnalysis(
  analysisId: number,
  body: RateIssueAnalysisRequest,
  userId: number | null,
): Promise<IssueAnalysisRecord> {
  const sets: string[] = [];
  const params: Array<string | number | null> = [];

  if (body.cause !== undefined) {
    if (body.cause !== null && !['correct', 'partial', 'wrong'].includes(body.cause)) {
      throw new IssueAnalysisError(400, 'cause must be correct, partial, wrong or null');
    }
    sets.push('rating_cause = ?');
    params.push(body.cause);
  }
  if (body.grounded !== undefined) {
    if (body.grounded !== null && typeof body.grounded !== 'boolean') throw new IssueAnalysisError(400, 'grounded must be a boolean or null');
    sets.push('rating_grounded = ?');
    params.push(body.grounded === null ? null : body.grounded ? 1 : 0);
  }
  if (body.useful !== undefined) {
    if (body.useful !== null && (!Number.isInteger(body.useful) || body.useful < 1 || body.useful > 5)) {
      throw new IssueAnalysisError(400, 'useful must be 1-5 or null');
    }
    sets.push('rating_useful = ?');
    params.push(body.useful);
  }
  if (body.notes !== undefined) {
    if (body.notes !== null && typeof body.notes !== 'string') throw new IssueAnalysisError(400, 'notes must be text or null');
    sets.push('rating_notes = ?');
    params.push(body.notes?.trim() || null);
  }
  if (sets.length === 0) throw new IssueAnalysisError(400, 'Nothing to update');

  return withConnection(async (conn) => {
    const [result] = await conn.execute<ResultSetHeader>(
      `UPDATE issue_ai_analyses SET ${sets.join(', ')}, rated_by = ?, rated_at = UTC_TIMESTAMP() WHERE analysis_id = ?`,
      [...params, userId, analysisId],
    );
    if (result.affectedRows === 0) throw new IssueAnalysisError(404, `Analysis ${analysisId} not found`);
    return loadAnalysis(conn, analysisId);
  });
}
