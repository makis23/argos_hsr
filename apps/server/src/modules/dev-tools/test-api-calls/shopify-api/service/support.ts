// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/support.ts
//
// Cross-cutting primitives with no Shopify/DB dependencies: a bounded
// worker pool, the OpenAI + Shopify Admin retry wrappers, and the small
// string/brand helpers shared by the generation and publish paths.

import type { AxiosResponse } from 'axios';
import type { SeoResourceType } from '@argos/types';
import { log } from '../../../../../utils/log';
// ---------------------------------------------------------------------------
// Concurrency limiter — bounded worker pool. Used by bulkGenerateDrafts (LLM
// fanout) and publishActivityLogEntryStreaming (Shopify mutation fanout). Tiny
// inline replacement for `p-limit` so we don't add a runtime dep.
//
// Usage:
//   const limit = createLimit(8);
//   await Promise.all(items.map(item => limit(() => doWork(item))));
// ---------------------------------------------------------------------------
export function createLimit(concurrency: number) {
  let active = 0;
  const queue: Array<() => void> = [];
  const next = () => {
    if (active >= concurrency) return;
    const run = queue.shift();
    if (!run) return;
    active++;
    run();
  };
  return function limit<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      queue.push(() => {
        fn()
          .then(resolve, reject)
          .finally(() => {
            active--;
            next();
          });
      });
      next();
    });
  };
}

// ---------------------------------------------------------------------------
// OpenAI retry wrapper — exponential backoff with jitter, capped at 5 attempts.
// Mirrors OpenAI's recommended client behaviour:
//   • Respect Retry-After header on 429 / 503 if present
//   • Otherwise back off 1s → 2s → 4s → 8s → 16s + 0-1s jitter
//   • Don't retry non-rate-limit, non-transient errors
//   • Failed requests still count against the per-minute budget, so the cap
//     at 5 attempts is load-bearing.
// Sources: platform.openai.com/docs/guides/rate-limits and the cookbook
// example "How to handle rate limits".
// ---------------------------------------------------------------------------
export async function withOpenAiRetry<T>(fn: () => Promise<T>, label = 'openai'): Promise<T> {
  const MAX_ATTEMPTS = 5;
  let lastErr: any;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      return await fn();
    } catch (e: any) {
      lastErr = e;
      const status: number | undefined = e?.status ?? e?.response?.status;
      const retryable = status === 429 || status === 500 || status === 502 || status === 503;
      if (!retryable || attempt === MAX_ATTEMPTS - 1) throw e;
      const retryAfterRaw =
        e?.response?.headers?.['retry-after'] ?? e?.response?.headers?.get?.('retry-after');
      const retryAfterSec = Number(retryAfterRaw);
      const delayMs =
        Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? retryAfterSec * 1000
          : Math.min(16_000, 1_000 * 2 ** attempt) + Math.floor(Math.random() * 1_000);
      log.warn('test-api-calls', `[${label}] retryable error (status=${status}), attempt ${attempt + 1}/${MAX_ATTEMPTS} — backing off ${delayMs}ms`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

// ---------------------------------------------------------------------------
// Shopify Admin GraphQL retry wrapper. Shopify returns 200 OK with an error
// code of THROTTLED when the per-store leaky bucket is empty (see
// shopify.dev/docs/api/usage/rate-limits). Our existing graphqlRequest already
// rethrows GraphQL errors as JavaScript errors, so we match on the message
// substring. Recommended backoff per docs is 1 second; we add jitter.
// ---------------------------------------------------------------------------
export async function withShopifyRetry<T>(fn: () => Promise<T>, label = 'shopify'): Promise<T> {
  const MAX_ATTEMPTS = 4;
  let lastErr: any;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      return await fn();
    } catch (e: any) {
      lastErr = e;
      const msg = String(e?.message || '');
      const status: number | undefined = e?.status ?? e?.response?.status;
      const throttled = /THROTTLED|throttled/.test(msg) || status === 429;
      const transient = status === 502 || status === 503 || status === 504;
      if (!(throttled || transient) || attempt === MAX_ATTEMPTS - 1) throw e;
      // Shopify docs recommend 1s on THROTTLED; double on each retry, +jitter.
      const delayMs = 1_000 * 2 ** attempt + Math.floor(Math.random() * 500);
      log.warn('test-api-calls', `[${label}] retryable error (throttled=${throttled}, status=${status}), attempt ${attempt + 1}/${MAX_ATTEMPTS} — backing off ${delayMs}ms`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

export function stripHtml(html: string): string {
  return (
    html
      // Drop <style>/<script> CONTENTS, not just their tags — merchant page
      // bodies embed whole stylesheets, and without this the first 2000
      // prompt chars were pure CSS while the actual page text never reached
      // the model.
      ?.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || ''
  );
}

/**
 * A document's own H1–H4 text in order — the outline a meta description's
 * topic list is actually drawn from. Blog articles run 5–13k chars once
 * stripped, so the prompt's body slice only ever shows the intro while the
 * sub-topics sit in headings throughout the piece. A heading repeated under
 * every section (boilerplate callouts) collapses to one entry.
 */
export function extractHeadings(html: string, max = 25): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const re = /<h([1-4])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html ?? '')) !== null && out.length < max) {
    const text = stripHtml(match[2] ?? '').slice(0, 120);
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

export function clamp(text: string, max: number): string {
  if (!text) return '';
  const t = text.trim();
  if (t.length <= max) return t;
  let cut = t.slice(0, max);
  const space = cut.lastIndexOf(' ');
  if (space > max * 0.6) cut = cut.slice(0, space);
  return cut.replace(/[,\.;:!\?]+$/g, '').trim();
}

/**
 * Append the merchant's brand suffix to a generated TITLE within the length
 * budget. Deterministic (the LLM can't be trusted to reproduce an exact
 * string AND respect the char limit): the base title is clamped to
 * `max - suffix.length` and the suffix concatenated, guaranteeing the exact
 * suffix and a valid total length. Idempotent and safe when no suffix is set.
 *
 * Merchants type just the brand — the " | " separator is OUR job. A legacy
 * "| Brand" value still works: any leading separator is stripped first
 * (same set as normaliseBrandSuffix in template.ts).
 */
export function applyBrandSuffix(title: string, suffix?: string, max = 60): string {
  const base = (title ?? '').trim();
  const brand = (suffix ?? '')
    .trim()
    .replace(/^[|\-–—·:~,]+\s*/, '')
    .trim();
  if (!brand) return clamp(base, max);
  const sfx = ` | ${brand}`;
  if (base.endsWith(sfx)) return clamp(base, max); // already applied
  const budget = max - sfx.length;
  if (budget <= 0) return clamp(brand, max); // suffix alone fills the budget
  return `${clamp(base, budget)}${sfx}`;
}

export function getNextUrl(response: AxiosResponse): string | null {
  const linkHeader: string | undefined = response.headers['link'] || response.headers.link;
  if (linkHeader) {
    const links: string[] = linkHeader.split(',');
    const nextLink: string | undefined = links.find((link: string) => link.includes('rel="next"'));
    if (nextLink) {
      const match: RegExpMatchArray | null = nextLink.match(/<([^>]+)>/);
      if (match && match[1]) return match[1];
    }
  }
  return null;
}

// -------------------------------------------------------------------------
// Generation context — renders the tone / audience / keywords / writing
// sample block that gets spliced into every prompt when supplied.
// -------------------------------------------------------------------------
// Derive a display brand from a Shopify domain. `buybinding.myshopify.com`
// → `Buybinding`, `pool-rest.myshopify.com` → `Pool Rest`, etc. Used by
// the fallback prompts in generateSEO so the LLM has *some* store cue
// to anchor its copy on without us hardcoding a single brand
// ("Poolaroo", historically). Merchants who want a properly-cased brand
// name should save a custom row via /api/dev-tools/shopify/prompts —
// that override completely replaces the fallback string.
export function brandFromShopDomain(shop?: string | null): string {
  if (!shop) return 'this store';
  const sub = String(shop)
    .replace(/\.myshopify\.com$/i, '')
    .trim();
  if (!sub) return 'this store';
  return sub
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

/**
 * The customer-facing domain as merchants write it in meta titles
 * ("MyBinding.com"), derived from the shop's primary-domain URL. Casing
 * comes from the brand when it matches the host ("MyBinding.com" /
 * "Poolaroo" + poolaroo.com -> "Poolaroo.com"); otherwise the bare host is
 * returned as-is. Empty string when the store has no customer-facing
 * domain (myshopify.com primary = dev/unconfigured store) so callers can
 * fall back to the display brand.
 */
export function displaySiteDomain(domainUrl?: string | null, brand?: string | null): string {
  const raw = (domainUrl ?? '').trim();
  if (!raw) return '';
  const host = (raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[/?#]/)[0] ?? '')
    .trim()
    .replace(/^www\./i, '');
  if (!host || !host.includes('.') || /\.myshopify\.com$/i.test(host)) return '';
  const compactBrand = (brand ?? '').replace(/\s+/g, '');
  if (compactBrand) {
    if (compactBrand.toLowerCase() === host.toLowerCase()) return compactBrand;
    const [sld, ...rest] = host.split('.');
    if (sld && compactBrand.toLowerCase() === sld.toLowerCase()) {
      return `${compactBrand}.${rest.join('.')}`;
    }
  }
  return host;
}

/**
 * Strip legal-entity suffixes from a brand so the model writes the
 * storefront brand ("PumpStop") rather than the registered legal name
 * ("PumpStop LLC") merchants often set as their Shopify `shop.name`.
 * Tester feedback: the legal name leaking into meta copy reads poorly.
 */
export function cleanBrandName(brand?: string | null): string {
  const b = (brand ?? '').trim();
  if (!b) return 'this store';
  const cleaned = b
    // trailing legal suffix, optionally comma-separated: "Acme, LLC" / "Acme Inc."
    .replace(
      /[,\s]+(?:llc|l\.l\.c\.?|inc\.?|incorporated|ltd\.?|limited|co\.?|corp\.?|corporation|gmbh|pty\.?\s*ltd\.?|plc)\.?\s*$/i,
      '',
    )
    .trim();
  return cleaned || b;
}

/** GID like `gid://shopify/Product/123` → `123`. Leaves numerics alone. */
export function extractNumericShopifyId(idOrGid: string): number {
  const m = String(idOrGid).match(/(\d+)(?!.*\d)/);
  return m && m[1] ? parseInt(m[1], 10) : Number(idOrGid);
}

export function formatPageTypesLabel(allowed: Set<SeoResourceType>): string {
  const parts: string[] = [];
  if (allowed.has('product')) parts.push('Products');
  if (allowed.has('collection')) parts.push('Collections');
  if (allowed.has('page')) parts.push('Pages');
  if (allowed.has('article')) parts.push('Articles');
  return parts.join(', ') || 'All';
}
