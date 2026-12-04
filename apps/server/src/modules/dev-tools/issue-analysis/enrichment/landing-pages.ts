// apps/server/src/modules/dev-tools/issue-analysis/enrichment/landing-pages.ts
//
// Compares a product's landing page with its feed price, two ways:
// - markup: the price in the page HTML (JSON-LD offers, itemprop="price", product:price:amount),
//   from a plain GET;
// - rendered: the prices visible after JavaScript runs, from headless Chrome — what shoppers and
//   Google's crawler see. Many themes draw the price with JavaScript, so markup alone can agree
//   with the feed while the visible price doesn't.
// Read-only GETs to the client's public product pages. Only URLs taken from the issue's own
// products are ever fetched (never a URL from a request), and private hosts are refused.
// If headless Chrome can't start on this server, checks fall back to markup only.

import axios from 'axios';
import type { IssueAffectedProduct, IssueLandingPageCheck, IssueLandingPageSummary } from '@argos/types';

const USER_AGENT = 'Mozilla/5.0 (compatible; ArgosIssueAnalysis/1.0; +https://argos.statbid.com)';
const FETCH_TIMEOUT_MS = 15_000;
const RENDER_TIMEOUT_MS = 45_000;
const MAX_HTML_BYTES = 5_000_000;
const CONCURRENCY = 3;
const CACHE_MS = 30 * 60 * 1000;
const MAX_LABELS = 8;

const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|\[?::1\]?$|metadata\.google\.internal)/i;

function assertPublicUrl(url: string): URL {
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(`Unsupported URL scheme ${parsed.protocol}`);
  if (PRIVATE_HOST.test(parsed.hostname)) throw new Error('Refusing to fetch a private host');
  return parsed;
}

/** "2,981.85" / "2981.85 USD" / "$2,981.85" → 2981.85 */
function amount(text: string | null | undefined): number | null {
  if (!text) return null;
  const match = String(text).replace(/,/g, '').match(/\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

function sameAmount(a: number | null, b: number | null): boolean {
  return a !== null && b !== null && Math.abs(a - b) < 0.01;
}

/** Sale price when the feed has one (and its window, if any, covers today), else the price. */
function feedPriceOf(product: IssueAffectedProduct): string | null {
  if (product.salePrice) {
    const now = Date.now();
    const start = product.salePriceStart ? Date.parse(product.salePriceStart) : NaN;
    const end = product.salePriceEnd ? Date.parse(product.salePriceEnd) : NaN;
    const active = (Number.isNaN(start) || start <= now) && (Number.isNaN(end) || end >= now);
    if (active) return product.salePrice;
  }
  return product.price;
}

// ── Markup ───────────────────────────────────────────────────────────────────

function jsonLdPrices(html: string): string[] {
  const prices: string[] = [];
  const collect = (node: any): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(collect);
    for (const key of ['price', 'lowPrice', 'highPrice']) {
      if (node[key] !== undefined && node[key] !== null && node[key] !== '') prices.push(String(node[key]));
    }
    for (const value of Object.values(node)) if (value && typeof value === 'object') collect(value);
  };
  for (const match of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      collect(JSON.parse(match[1]!.trim()));
    } catch {
      // Malformed JSON-LD is common; skip it.
    }
  }
  return prices;
}

function metaPrices(html: string): string[] {
  const prices: string[] = [];
  for (const match of html.matchAll(/<meta[^>]+>/gi)) {
    const tag = match[0];
    if (!/(itemprop=["']price["']|property=["'](?:product|og):price:amount["'])/i.test(tag)) continue;
    const content = tag.match(/content=["']([^"']+)["']/i)?.[1];
    if (content) prices.push(content);
  }
  return prices;
}

async function fetchMarkup(url: string): Promise<{ status: number; prices: string[] }> {
  const response = await axios.get(url, {
    timeout: FETCH_TIMEOUT_MS,
    maxContentLength: MAX_HTML_BYTES,
    maxRedirects: 5,
    responseType: 'text',
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
    validateStatus: () => true,
    // A redirect must not lead to a private host either.
    beforeRedirect: (options: Record<string, any>) => {
      if (PRIVATE_HOST.test(String(options.hostname ?? ''))) throw new Error('Refusing to follow a redirect to a private host');
    },
  });
  const html = typeof response.data === 'string' ? response.data : '';
  return { status: response.status, prices: [...new Set([...jsonLdPrices(html), ...metaPrices(html)])] };
}

// ── Rendered ─────────────────────────────────────────────────────────────────

let browserPromise: Promise<any> | null = null;
let renderingUnavailable: string | null = null;

async function getBrowser(): Promise<any | null> {
  if (renderingUnavailable) return null;
  browserPromise ??= (async () => {
    const puppeteer = (await import('puppeteer')).default;
    return puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  })();
  try {
    return await browserPromise;
  } catch (error: any) {
    renderingUnavailable = `Headless Chrome could not start on this server (${error?.message ?? error}); checks use page markup only.`;
    browserPromise = null;
    console.error('[IssueAnalysis]', renderingUnavailable);
    return null;
  }
}

async function render(url: string): Promise<{ prices: string[]; labels: string[] } | null> {
  const browser = await getBrowser();
  if (!browser) return null;
  const page = await browser.newPage();
  try {
    await page.setUserAgent(USER_AGENT);
    await page.setRequestInterception(true);
    page.on('request', (request: any) => {
      const type = request.resourceType();
      if (type === 'image' || type === 'media' || type === 'font') request.abort().catch(() => undefined);
      else request.continue().catch(() => undefined);
    });
    await page.goto(url, { waitUntil: 'networkidle2', timeout: RENDER_TIMEOUT_MS });
    // Runs in the page, so it can only use browser globals (typed loosely: the server has no DOM lib).
    return await page.evaluate((maxLabels: number) => {
      const doc = (globalThis as any).document;
      const money = /\$\s?\d[\d,]*(?:\.\d{2})?/g;
      const labels: string[] = [];
      const fromElements: string[] = [];
      for (const el of Array.from(doc.querySelectorAll('[class*="price" i], [id*="price" i], [itemprop="price"]')) as any[]) {
        const text = String(el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ');
        if (!text || text.length > 80 || !/\d/.test(text)) continue;
        const found = text.match(money);
        if (!found) continue;
        fromElements.push(...found);
        if (labels.length < maxLabels && !labels.includes(text)) labels.push(text);
      }
      const body = String(doc.body?.innerText ?? '');
      const counts: Record<string, number> = {};
      for (const m of body.match(money) ?? []) counts[m] = (counts[m] ?? 0) + 1;
      const fromText = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([m]) => m);
      const prices = Array.from(new Set([...fromElements, ...fromText])).slice(0, 12);
      return { prices, labels };
    }, MAX_LABELS);
  } finally {
    await page.close().catch(() => undefined);
  }
}

// ── Checks ───────────────────────────────────────────────────────────────────

const cache = new Map<string, { at: number; value: IssueLandingPageCheck }>();

export async function checkLandingPage(product: IssueAffectedProduct): Promise<IssueLandingPageCheck> {
  const url = product.link ?? '';
  const hit = cache.get(`${product.productId}|${url}`);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  const feedPrice = feedPriceOf(product);
  const check: IssueLandingPageCheck = {
    productId: product.productId,
    offerId: product.offerId,
    url,
    checkedAt: new Date().toISOString(),
    feedPrice,
    httpStatus: null,
    markupPrices: [],
    renderedPrices: null,
    renderedPriceLabels: [],
    markupMatchesFeed: null,
    renderedShowsFeedPrice: null,
    error: null,
  };

  try {
    if (!url) throw new Error('The product has no landing page link');
    assertPublicUrl(url);
    const markup = await fetchMarkup(url);
    check.httpStatus = markup.status;
    check.markupPrices = markup.prices;
    if (markup.status >= 400) throw new Error(`The page returned HTTP ${markup.status}`);

    const feed = amount(feedPrice);
    if (markup.prices.length) check.markupMatchesFeed = markup.prices.some((p) => sameAmount(amount(p), feed));

    try {
      const rendered = await render(url);
      if (rendered) {
        check.renderedPrices = rendered.prices;
        check.renderedPriceLabels = rendered.labels;
        check.renderedShowsFeedPrice = rendered.prices.length ? rendered.prices.some((p) => sameAmount(amount(p), feed)) : null;
      }
    } catch (error: any) {
      check.error = `Rendering failed: ${error?.message ?? error}`;
    }
  } catch (error: any) {
    check.error = error?.message ?? String(error);
  }

  cache.set(`${product.productId}|${url}`, { at: Date.now(), value: check });
  return check;
}

export async function checkLandingPages(products: IssueAffectedProduct[]): Promise<IssueLandingPageCheck[]> {
  const results: IssueLandingPageCheck[] = new Array(products.length);
  let next = 0;
  const worker = async () => {
    while (next < products.length) {
      const index = next++;
      results[index] = await checkLandingPage(products[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, products.length) }, worker));
  return results;
}

export function summarizeLandingPages(checks: IssueLandingPageCheck[]): IssueLandingPageSummary {
  return {
    checked: checks.length,
    markupMatchesFeed: checks.filter((c) => c.markupMatchesFeed === true).length,
    renderedShowsFeedPrice: checks.filter((c) => c.renderedShowsFeedPrice === true).length,
    renderedDiffers: checks.filter((c) => c.renderedShowsFeedPrice === false).length,
    failed: checks.filter((c) => c.error && c.renderedPrices === null && c.markupPrices.length === 0).length,
    renderingUnavailable,
  };
}
