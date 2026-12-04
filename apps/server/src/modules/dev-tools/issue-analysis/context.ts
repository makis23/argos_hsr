// apps/server/src/modules/dev-tools/issue-analysis/context.ts
//
// Builds the context a model gets for one issue, from read-only queries: the issue and its
// measures, its observation history, other issues on the same website, Google Ads change
// history around it (filtered to what matters for the check), the Merchant Center products
// behind it with their history (BigQuery export), the Feed Data Tool pipeline into the
// website's Merchant Center accounts, and analyst-written causes of other issues from the
// same check. Also returns every client/website/account/person value in it, so it can be aliased.
//
// DATETIMEs are read as strings (DATE_FORMAT), never as JS Dates: the issue tables store UTC.

import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type {
  IssueAliasSeed,
  IssueContextBuild,
  IssueContextChange,
  IssueContextObservation,
  IssueContextPastCause,
  IssueContextRelatedIssue,
  IssueAffectedProduct,
  IssueProductsResponse,
  IssueSeverity,
} from '@argos/types';
import { argosPool } from '../../../config/database';
import { checkProfile, describeCheck } from './definitions';
import { loadFeedPipeline } from './enrichment/feed';
import { checkLandingPages, summarizeLandingPages } from './enrichment/landing-pages';
import { exampleProducts, isMissingTable, loadProducts, summarizeProducts } from './enrichment/products';

/** Days before first_seen that change history and related issues are read from. */
const WINDOW_DAYS_BEFORE = 14;
const MAX_OBSERVATIONS = 60;
const MAX_RELATED = 50;
const MAX_CHANGES = 150;
const MAX_PAST_CAUSES = 20;
const MAX_FIELD_CHARS = 600;
/** Example products whose landing page is fetched and rendered for the context. */
const MAX_LANDING_CHECKS = 6;

function isPriceIssue(product: IssueAffectedProduct): boolean {
  return product.issues.some((i) => product.disapprovedCodes.includes(i.code) && /price/i.test(`${i.code} ${i.attributeName ?? ''}`));
}

const UTC = `'%Y-%m-%dT%H:%i:%sZ'`;
const SEVERITY_RANK: Record<IssueSeverity, number> = { critical: 0, high: 1, medium: 2, low: 3 };

export class IssueNotFoundError extends Error {}

function clip(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value);
  return text.length > MAX_FIELD_CHARS ? `${text.slice(0, MAX_FIELD_CHARS)}… (truncated)` : text;
}

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function isoDate(iso: string): string {
  return iso.slice(0, 10);
}

/** 'YYYY-MM-DD HH:MM:SS' (UTC) for comparing against DATETIME columns. */
function sqlUtc(date: Date): string {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

function parseJson(value: unknown): unknown {
  if (typeof value !== 'string') return value ?? null;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/** Google Ads customer ids appear both as 1234567890 and 123-456-7890. */
function accountVariants(id: string): string[] {
  const digits = id.replace(/\D/g, '');
  const variants = new Set<string>([id]);
  if (digits.length === 10) variants.add(`${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`);
  if (digits.length > 0) variants.add(digits);
  return [...variants];
}

async function loadIssueRow(conn: PoolConnection, fingerprint: string): Promise<RowDataPacket> {
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT i.fingerprint, i.client_id, i.website_id, i.check_key, i.status, i.severity, i.prev_severity,
            i.title, i.rationale, i.entity_type, i.entity_id, i.payload,
            DATE_FORMAT(i.first_seen, ${UTC}) AS first_seen,
            DATE_FORMAT(i.last_seen, ${UTC}) AS last_seen,
            DATE_FORMAT(i.closed_at, ${UTC}) AS closed_at,
            i.occurrence_count, i.reopen_count,
            c.name AS client_name, w.name AS website_name, w.domain,
            r.account_ref
       FROM issues i
       LEFT JOIN clients c ON c.record_id = i.client_id
       LEFT JOIN websites w ON w.id = i.website_id
       LEFT JOIN issue_observations o ON o.observation_id = i.latest_observation_id
       LEFT JOIN issue_check_runs r ON r.run_id = o.run_id
      WHERE i.fingerprint = ?`,
    [fingerprint],
  );
  const row = rows[0];
  if (!row) throw new IssueNotFoundError(`Issue ${fingerprint} not found`);
  return row;
}

async function loadObservations(conn: PoolConnection, fingerprint: string): Promise<IssueContextObservation[]> {
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT severity, measures, DATE_FORMAT(observed_at, ${UTC}) AS observed_at
       FROM issue_observations
      WHERE fingerprint = ?
      ORDER BY observed_at DESC
      LIMIT ${MAX_OBSERVATIONS}`,
    [fingerprint],
  );
  return rows.reverse().map((r) => ({
    observedAt: r.observed_at,
    severity: r.severity,
    measures: (parseJson(r.measures) as Record<string, number> | null) ?? {},
  }));
}

async function loadRelated(
  conn: PoolConnection,
  issue: RowDataPacket,
  windowFrom: string,
): Promise<IssueContextRelatedIssue[]> {
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT fingerprint, check_key, status, severity, title, entity_type, entity_id,
            DATE_FORMAT(first_seen, ${UTC}) AS first_seen,
            DATE_FORMAT(last_seen, ${UTC}) AS last_seen
       FROM issues
      WHERE client_id = ? AND website_id <=> ? AND fingerprint <> ?
        AND (status IN ('open', 'stale') OR closed_at >= ?)
      ORDER BY first_seen DESC
      LIMIT ${MAX_RELATED}`,
    [issue.client_id, issue.website_id, issue.fingerprint, windowFrom],
  );
  return rows
    .map((r) => ({
      fingerprint: r.fingerprint,
      checkKey: r.check_key,
      status: r.status,
      severity: r.severity,
      title: r.title,
      entityType: r.entity_type,
      entityId: r.entity_id,
      firstSeen: r.first_seen,
      lastSeen: r.last_seen,
    }))
    .sort((a, b) => SEVERITY_RANK[a.severity as IssueSeverity] - SEVERITY_RANK[b.severity as IssueSeverity]);
}

async function loadChanges(
  conn: PoolConnection,
  websiteId: number | null,
  from: string,
  to: string,
  resourceTypes: string[] | null,
): Promise<{ changes: IssueContextChange[]; total: number; byType: Array<{ resourceType: string; changes: number }> }> {
  if (websiteId === null) return { changes: [], total: 0, byType: [] };
  const [typeRows] = await conn.execute<RowDataPacket[]>(
    `SELECT COALESCE(resource_type, 'UNKNOWN') AS resource_type, COUNT(*) AS n FROM google_ads_change_history
      WHERE website_id = ? AND change_date_time BETWEEN ? AND ?
      GROUP BY resource_type ORDER BY n DESC`,
    [websiteId, from, to],
  );
  const byTypeAll = typeRows.map((r) => ({ resourceType: String(r.resource_type), changes: Number(r.n) }));
  // An empty list means no Google Ads change is relevant to this check (only the counts are kept).
  if (resourceTypes && resourceTypes.length === 0) {
    return { changes: [], byType: byTypeAll, total: byTypeAll.reduce((sum, t) => sum + t.changes, 0) };
  }
  const typeFilter = resourceTypes ? 'AND resource_type IN (?)' : '';
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT CAST(change_date_time AS CHAR) AS changed_at, account_id, resource_type, operation_type,
            campaign_name, changed_fields, change_description, old_value, new_value, user_email
       FROM google_ads_change_history
      WHERE website_id = ? AND change_date_time BETWEEN ? AND ? ${typeFilter}
      ORDER BY change_date_time DESC
      LIMIT ${MAX_CHANGES}`,
    resourceTypes ? [websiteId, from, to, resourceTypes] : [websiteId, from, to],
  );
  const byType = byTypeAll;
  return {
    byType,
    total: byType.reduce((sum, t) => sum + t.changes, 0),
    changes: rows.map((r) => ({
      changedAt: r.changed_at,
      accountId: r.account_id ?? null,
      resourceType: r.resource_type ?? null,
      operationType: r.operation_type ?? null,
      campaignName: clip(r.campaign_name),
      changedFields: clip(r.changed_fields),
      description: clip(r.change_description),
      oldValue: clip(r.old_value),
      newValue: clip(r.new_value),
      userEmail: r.user_email ?? null,
    })),
  };
}

async function loadPastCauses(
  conn: PoolConnection,
  checkKey: string,
  fingerprint: string,
): Promise<{ causes: IssueContextPastCause[]; seeds: IssueAliasSeed[] }> {
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT i.check_key, i.title, i.rationale, i.client_id, i.website_id,
            c.name AS client_name, w.name AS website_name, w.domain,
            ic.cause_category, ic.cause_text
       FROM issue_causes ic
       JOIN issues i ON i.fingerprint = ic.fingerprint
       LEFT JOIN clients c ON c.record_id = i.client_id
       LEFT JOIN websites w ON w.id = i.website_id
      WHERE i.check_key = ? AND ic.fingerprint <> ?
      ORDER BY ic.updated_at DESC
      LIMIT ${MAX_PAST_CAUSES}`,
    [checkKey, fingerprint],
  );
  const seeds: IssueAliasSeed[] = [];
  for (const r of rows) {
    if (r.client_name) seeds.push({ kind: 'client', key: String(r.client_id), values: [r.client_name] });
    if (r.website_name) seeds.push({ kind: 'website', key: String(r.website_id), values: [r.website_name] });
    if (r.domain) seeds.push({ kind: 'domain', key: String(r.website_id), values: [r.domain] });
  }
  return {
    seeds,
    causes: rows.map((r) => ({
      checkKey: r.check_key,
      title: r.title,
      rationale: r.rationale,
      causeCategory: r.cause_category ?? null,
      causeText: r.cause_text,
    })),
  };
}

/** Every advertising and Merchant Center account id this website is known by. */
async function loadAccountIds(conn: PoolConnection, websiteId: number | null): Promise<string[]> {
  if (websiteId === null) return [];
  const [ads] = await conn.execute<RowDataPacket[]>(
    `SELECT CAST(CAST(id AS UNSIGNED) AS CHAR) AS account_id FROM google_accounts WHERE site_id = ? AND id IS NOT NULL`,
    [websiteId],
  );
  return [...ads.map((r) => String(r.account_id)), ...(await loadMerchantIds(conn, websiteId))];
}

async function loadMerchantIds(conn: PoolConnection, websiteId: number | null): Promise<string[]> {
  if (websiteId === null) return [];
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT DISTINCT merchant_id FROM gmc_accounts WHERE site_id = ? AND merchant_id IS NOT NULL`,
    [websiteId],
  );
  return rows.map((r) => String(r.merchant_id)).filter((id) => /^\d+$/.test(id));
}

async function loadPeople(conn: PoolConnection, emails: string[]): Promise<IssueAliasSeed[]> {
  const unique = [...new Set(emails.map((e) => e.toLowerCase()))];
  if (unique.length === 0) return [];
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT LOWER(email) AS email, name FROM user WHERE LOWER(email) IN (?)`,
    [unique],
  );
  const names = new Map(rows.map((r) => [String(r.email), r.name ? String(r.name) : null]));
  return unique.map((email) => {
    const name = names.get(email);
    return { kind: 'person', key: email, values: name ? [email, name] : [email] };
  });
}

/** Offer ids an issue names in its payload (empty product grouping itemId, feed quality offerId). */
function listedOfferIds(payload: any): string[] {
  const ids = new Set<string>();
  for (const s of Array.isArray(payload?.samples) ? payload.samples : []) {
    if (s?.itemId) ids.add(String(s.itemId));
    if (s?.offerId) ids.add(String(s.offerId));
  }
  for (const s of Array.isArray(payload?.itemIds) ? payload.itemIds : []) if (s?.itemId) ids.add(String(s.itemId));
  return [...ids];
}

/**
 * The Merchant Center products behind an issue, per its check profile. Returns a note instead
 * when there is nothing to load or the BigQuery export can't be read.
 */
async function resolveProducts(
  row: RowDataPacket,
  merchantIds: string[],
): Promise<{ products: IssueProductsResponse | null; note: string | null }> {
  const mode = checkProfile(row.check_key).products;
  if (!mode) return { products: null, note: null };

  const payload = parseJson(row.payload);
  const offerIds = mode === 'listed' ? listedOfferIds(payload) : null;
  if (offerIds && offerIds.length === 0) return { products: null, note: 'The issue payload names no products.' };

  // A merchant-account issue names its account; otherwise try each account of the website.
  const own = [row.entity_type === 'merchant_account' ? row.entity_id : null, row.account_ref]
    .filter((id): id is string => typeof id === 'string' && /^\d+$/.test(id));
  const candidates = [...new Set(mode === 'disapproved' && own.length ? own : [...own, ...merchantIds])];
  if (candidates.length === 0) return { products: null, note: 'No Merchant Center account is linked to this website.' };

  const missing: string[] = [];
  for (const merchantId of candidates) {
    try {
      const products = await loadProducts(merchantId, offerIds);
      if (mode === 'listed' && products.products.length === 0 && candidates.length > 1) continue;
      const note = mode === 'listed' && offerIds && products.products.length < offerIds.length
        ? `${offerIds.length - products.products.length} of the ${offerIds.length} products named in the payload are not in the Merchant Center export for ${merchantId} (${products.snapshotDate}); they may have left the feed.`
        : null;
      return { products, note };
    } catch (error) {
      if (isMissingTable(error)) {
        missing.push(merchantId);
        continue;
      }
      const message = (error as Error)?.message ?? String(error);
      console.error(`[IssueAnalysis] BigQuery products for ${merchantId} failed:`, message);
      return { products: null, note: `Merchant Center product data could not be loaded: ${message}` };
    }
  }
  return {
    products: null,
    note: missing.length
      ? `No BigQuery product export for Merchant Center ${missing.join(', ')}.`
      : 'None of the products named in the issue were found in the Merchant Center export.',
  };
}

/** For the Affected products modal. */
export async function loadIssueProducts(
  fingerprint: string,
): Promise<{ products: IssueProductsResponse | null; note: string | null }> {
  const conn = await argosPool.getConnection();
  try {
    const row = await loadIssueRow(conn, fingerprint);
    return await resolveProducts(row, await loadMerchantIds(conn, row.website_id));
  } finally {
    conn.release();
  }
}

export async function buildIssueContext(fingerprint: string): Promise<IssueContextBuild> {
  const conn = await argosPool.getConnection();
  try {
    const row = await loadIssueRow(conn, fingerprint);
    const profile = checkProfile(row.check_key);
    const dataNotes: string[] = [];

    const [measureRows] = await conn.execute<RowDataPacket[]>(
      `SELECT measure_key, CAST(measure_value AS CHAR) AS v, CAST(prev_measure_value AS CHAR) AS p
         FROM issue_measures WHERE fingerprint = ? ORDER BY measure_key`,
      [fingerprint],
    );

    const merchantIds = await loadMerchantIds(conn, row.website_id);
    const resolved = await resolveProducts(row, merchantIds);
    if (resolved.note) dataNotes.push(resolved.note);
    const products = resolved.products ? summarizeProducts(resolved.products) : null;
    if (resolved.products && products) {
      // Price-related examples first: that's where the landing page is the deciding evidence.
      const examples = exampleProducts(resolved.products, products)
        .sort((a, b) => Number(isPriceIssue(b)) - Number(isPriceIssue(a)))
        .slice(0, MAX_LANDING_CHECKS);
      products.landingPageChecks = await checkLandingPages(examples);
      products.landingPageSummary = summarizeLandingPages(products.landingPageChecks);
      if (products.landingPageSummary.renderingUnavailable) dataNotes.push(products.landingPageSummary.renderingUnavailable);
    }

    // The window starts two weeks before the issue was found, or a week before the first product
    // disapproval in the snapshots, whichever is earlier: the check is younger than the problem.
    const firstSeen = new Date(row.first_seen);
    let windowStart = new Date(firstSeen.getTime() - WINDOW_DAYS_BEFORE * 86_400_000);
    const earliestOnset = products?.onset[0]?.date;
    if (earliestOnset) {
      const onsetStart = new Date(new Date(`${earliestOnset}T00:00:00Z`).getTime() - 7 * 86_400_000);
      if (onsetStart < windowStart) windowStart = onsetStart;
    }
    const windowEnd = new Date(row.closed_at ?? row.last_seen);
    const from = sqlUtc(windowStart);
    const to = sqlUtc(windowEnd);

    const observations = await loadObservations(conn, fingerprint);
    const relatedIssues = await loadRelated(conn, row, from);
    const { changes, total, byType } = await loadChanges(conn, row.website_id, from, to, profile.changeResourceTypes);
    const feedMerchants = [...new Set([...(products ? [products.merchantId] : []), ...merchantIds])];
    const feedPipeline = await loadFeedPipeline(conn, feedMerchants, from, to);
    if (!feedPipeline && feedMerchants.length) {
      dataNotes.push(
        "No Feed Data Tool export pushes to this website's Merchant Center accounts, so feed pipeline activity is not available (the feed may be managed elsewhere).",
      );
    }
    const past = await loadPastCauses(conn, row.check_key, fingerprint);

    const accountIds = new Set<string>(await loadAccountIds(conn, row.website_id));
    if (row.account_ref) accountIds.add(String(row.account_ref));
    for (const change of changes) if (change.accountId) accountIds.add(change.accountId);
    if (products) accountIds.add(products.merchantId);
    for (const e of feedPipeline?.exports ?? []) accountIds.add(e.merchantId);
    const people = await loadPeople(conn, changes.map((c) => c.userEmail).filter((e): e is string => !!e));

    const seeds: IssueAliasSeed[] = [...past.seeds, ...people];
    if (row.client_name) seeds.push({ kind: 'client', key: String(row.client_id), values: [row.client_name] });
    if (row.website_name) seeds.push({ kind: 'website', key: String(row.website_id), values: [row.website_name] });
    if (row.domain) seeds.push({ kind: 'domain', key: String(row.website_id), values: [row.domain] });
    for (const id of accountIds) seeds.push({ kind: 'account', key: id.replace(/\D/g, '') || id, values: accountVariants(id) });

    return {
      seeds,
      context: {
        issue: {
          fingerprint: row.fingerprint,
          checkKey: row.check_key,
          status: row.status,
          severity: row.severity,
          prevSeverity: row.prev_severity ?? null,
          title: row.title,
          rationale: row.rationale,
          entityType: row.entity_type,
          entityId: row.entity_id ?? null,
          firstSeen: row.first_seen,
          lastSeen: row.last_seen,
          closedAt: row.closed_at ?? null,
          occurrenceCount: Number(row.occurrence_count),
          reopenCount: Number(row.reopen_count),
          payload: parseJson(row.payload),
          measures: measureRows.map((m) => ({ key: m.measure_key, value: Number(m.v), prev: toNumber(m.p) })),
        },
        client: {
          clientId: Number(row.client_id),
          clientName: row.client_name ?? null,
          websiteId: row.website_id ?? null,
          websiteName: row.website_name ?? null,
          domain: row.domain ?? null,
        },
        check: describeCheck(row.check_key),
        observations,
        relatedIssues,
        changeHistory: changes,
        changeHistoryTotal: total,
        changeHistoryResourceTypes: profile.changeResourceTypes,
        changeHistoryByType: byType,
        products,
        feedPipeline,
        dataNotes,
        pastCauses: past.causes,
        window: { from: isoDate(windowStart.toISOString()), to: isoDate(windowEnd.toISOString()) },
      },
    };
  } finally {
    conn.release();
  }
}
