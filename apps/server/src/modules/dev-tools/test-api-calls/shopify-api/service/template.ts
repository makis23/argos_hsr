// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/template.ts
//
// Deterministic meta templates — PRODUCTS (title + description) and PAGE
// TITLES. These power the "optional AI" mode of the Generate-drafts flow:
// with AI off the template output IS the draft (no LLM call at all); with AI
// on it is passed to the LLM as the baseline to improve, and the returned
// title is re-shaped via ensureTemplateTitleShape so the "Name | Brand" /
// "Name - Domain" format survives whatever the model returns.

import { displaySiteDomain } from './support';
import type { TitleShapeOptions } from '@argos/types';

/**
 * Hard ceiling for template titles. The SEO ideal is ~60 chars, but a title
 * that only exceeds it because of the ` | Brand` suffix reads better kept
 * whole — so the brand survives up to 70 chars total and is dropped only
 * beyond that (per product direction: 60–70 keeps the brand, >70 drops it).
 */
export const TITLE_HARD_MAX = 70;

/** Escape a merchant-supplied brand for safe use inside a RegExp — brands
 *  routinely contain `.`, `+`, `&`, `(`, `)`. */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Strip a trailing brand from a title regardless of which separator the
 * writer used. An exact ` | {brand}` match is not enough: the LLM commonly
 * returns "Name — Brand" / "Name - Brand" / "Name: Brand", and treating
 * those as "no brand present" made the shaper append a SECOND copy
 * ("Name — Brand | Brand"). Returns the title unchanged when the brand
 * isn't at the end.
 */
export function stripBrandSuffix(title: string, brand: string): string {
  const t = (title ?? '').trim();
  const b = (brand ?? '').trim();
  if (!b) return t;
  // optional separator (|, -, –, —, ·, :, ~, comma) or plain whitespace
  const re = new RegExp(`\\s*(?:[|\\-–—·:~,])?\\s*${escapeRegExp(b)}\\s*$`, 'i');
  const stripped = t.replace(re, '').trim();
  // Don't strip when the brand IS the whole title (e.g. name === brand).
  return stripped.length > 0 ? stripped : t;
}

/** True when `title` already ends with the brand under any separator. */
function hasBrandSuffix(title: string, brand: string): boolean {
  const t = (title ?? '').trim();
  return Boolean((brand ?? '').trim()) && stripBrandSuffix(t, brand) !== t;
}

/**
 * A merchant-configured brand suffix (" | Poolaroo Australia") reduced to
 * just the brand ("Poolaroo Australia") so it can drive the same template
 * shape as the store-derived brand. Returns "" when nothing is configured.
 */
export function normaliseBrandSuffix(suffix?: string | null): string {
  return (suffix ?? '')
    .trim()
    .replace(/^[|\-–—·:~,]+\s*/, '')
    .trim();
}

/**
 * The suffix collection and page titles end with: the CUSTOMER-FACING domain
 * ("MyBinding.com"), which is how merchants write these titles — not the
 * store name. An explicit merchant-typed brand suffix wins; a store with no
 * custom domain (dev stores) falls back to the display brand, and "" when
 * even that is unknown.
 */
export function resolveDomainSuffix(
  brandSuffix: string | undefined | null,
  shopDomain: string | undefined | null,
  storeBrand: string,
): string {
  return (
    normaliseBrandSuffix(brandSuffix) ||
    displaySiteDomain(shopDomain, storeBrand) ||
    (storeBrand !== 'this store' ? storeBrand : '')
  );
}

/** Connector and list-opener words that read broken when a trim ends on
 *  them ("… easy returns and" → "… easy returns", "… top brands like" →
 *  "… top brands"). */
const DANGLING_WORD =
  /\s+(?:and|or|but|nor|with|for|from|of|to|in|on|at|by|the|a|an|&|\+|like|such|as|including|featuring|plus)$/i;

/**
 * Word-complete trim: never cuts a word in half. Slices at the last space
 * within the budget, then strips dangling punctuation AND trailing
 * connector words, so the result reads like a human shortened it. A single
 * unbroken token longer than `max` (no spaces to cut at) falls back to a
 * hard cut.
 */
export function trimAtWord(text: string, max: number): string {
  const t = (text ?? '').trim();
  if (t.length <= max) return t;
  // +1 so a word ending exactly AT the budget survives (its trailing space
  // lands inside the slice and becomes the cut point).
  const window = t.slice(0, max + 1);
  const space = window.lastIndexOf(' ');
  const head = space > 0 ? window.slice(0, space) : t.slice(0, max);
  return stripDanglingTail(head);
}

/**
 * Peel trailing punctuation and connector words until the ending reads
 * clean — each pass can expose the other kind ("… returns, and" → "…
 * returns"), so it loops to a fixed point. Used after a cut (trimAtWord)
 * and after a brand strip: a model that wrote "Free Shipping on All Orders
 * at MyBinding.com" leaves a dangling "at" once the brand comes off, which
 * would otherwise read "… at - MyBinding.com" when the suffix is re-applied.
 */
export function stripDanglingTail(text: string): string {
  let head = (text ?? '').trim();
  let prev = '';
  while (prev !== head) {
    prev = head;
    head = head
      .replace(/[,.;:!?\-–—|]+$/g, '')
      .replace(DANGLING_WORD, '')
      .trim();
  }
  return head;
}


/** The page shape: "Page name - yourdomain.com", suffix always kept. */
const PAGE_SHAPE: TitleShapeOptions = { separator: '-', keepSuffix: true };

/**
 * Template meta title: `{product name} | {brand}`. Kept whole up to
 * {@link TITLE_HARD_MAX} (70) chars; beyond that the ` | {brand}` part is
 * dropped. The product name itself is NEVER trimmed — when the name alone
 * exceeds the budget, the full name IS the title (the brand is the only
 * sacrifice, per product direction).
 */
export function buildTemplateTitle(
  name: string,
  brand: string,
  opts: TitleShapeOptions = {},
): string {
  const { max = TITLE_HARD_MAX, separator = '|', keepSuffix = false } = opts;
  const n = (name ?? '').trim();
  const b = (brand ?? '').trim();
  const full = b ? `${n} ${separator} ${b}` : n;
  return keepSuffix || full.length <= max ? full : n;
}

/**
 * Template meta title for a content page: `{page name} - {domain}`, the
 * merchant's house pattern. Unlike products the suffix is never dropped —
 * it is the point of the pattern — so a long page name simply produces a
 * long title.
 */
export function buildPageTemplateTitle(name: string, suffix: string): string {
  return buildTemplateTitle(name, suffix, PAGE_SHAPE);
}

/**
 * The fixed opening sentence of every template description:
 * `Save on {product name} from {brand}.` — shared by the template builder
 * and the AI-shape enforcement below so the two can't drift.
 */
export function templateDescriptionLead(name: string, brand: string): string {
  const n = (name ?? '').trim();
  const b = (brand ?? '').trim();
  return b ? `Save on ${n} from ${b}.` : `Save on ${n}.`;
}

/**
 * Template meta description:
 * `Save on {product name} from {brand}. {value proposition}`. The value
 * proposition is the merchant's per-run modal input and may be empty (the
 * sentence is simply omitted). NOT length-bounded: quality outranks the
 * character target across every type, so the merchant's own wording is
 * carried through whole rather than cut at ~160. A long value proposition
 * therefore produces a long description — that is the merchant's own text
 * and their call to shorten.
 */
export function buildTemplateDescription(
  name: string,
  brand: string,
  valueProposition?: string,
): string {
  const vp = (valueProposition ?? '').trim();
  const base = templateDescriptionLead(name, brand);
  return vp ? `${base} ${vp}` : base;
}

// NOTE: there is deliberately NO automatic value proposition. When the
// merchant leaves the Generate-drafts modal's "Value proposition" field
// empty, the description is the lead alone ("Save on X from Y.") — we do
// not synthesise one from the product body. Consequence, accepted on
// purpose: that description is ~30–50 chars, under the 140-char floor the
// scan rules classify against, so such rows stay flagged
// `description_too_short_or_long`. The modal input is the only source; a
// merchant who wants a fuller description types one there.

/**
 * Deterministically re-shape an AI-generated title to the template format.
 * Guarantees the `... | {brand}` suffix whenever the total fits
 * {@link TITLE_HARD_MAX} (70), and applies the SAME over-budget trade-off as
 * buildTemplateTitle (drop the brand, keep the name, word-complete trim) —
 * so template-only and AI-on-template runs can't drift on shape. Skipped
 * when the merchant typed an explicit brand suffix (applyBrandSuffix owns
 * that path).
 */
export function ensureTemplateTitleShape(
  aiTitle: string,
  brand: string,
  opts: TitleShapeOptions = {},
): string {
  const { max = TITLE_HARD_MAX, separator = '|', keepSuffix = false } = opts;
  const t = (aiTitle ?? '').trim();
  const b = (brand ?? '').trim();
  // The name part is never trimmed on any branch below — only the brand
  // suffix is sacrificed when the budget is exceeded.
  if (!b) return t;
  // Any separator counts as "brand already present" — otherwise a title the
  // model ended with "— Brand" would get " | Brand" appended on top.
  if (hasBrandSuffix(t, b)) {
    const stripped = stripBrandSuffix(t, b);
    const namePart = stripDanglingTail(stripped) || stripped;
    const canonical = `${namePart} ${separator} ${b}`;
    if (keepSuffix || canonical.length <= max) return canonical;
    // Over budget with the brand attached — drop it, keep the name whole.
    return namePart;
  }
  const appended = `${t} ${separator} ${b}`;
  return keepSuffix || appended.length <= max ? appended : t;
}

/** The title minus a trailing brand, under any separator. */
function titleNamePart(title: string, brand: string): string {
  return stripBrandSuffix((title ?? '').trim(), brand);
}

/**
 * Full title enforcement for AI-on-template runs: shape the AI title via
 * {@link ensureTemplateTitleShape}, then apply three improve-don't-invent
 * guards — the template title wins whenever the AI:
 *
 *   1. SHORTENED the name (its name part is shorter than the template's,
 *      e.g. "PUR3317 Pellet Adhesive" for a 65-char product name),
 *   2. BALLOONED past the budget with enrichment (shaped result over `max`
 *      while the template itself fits). Only inherently-long product names
 *      — where the template is already over `max`, since names are never
 *      trimmed — are allowed to exceed the cap, or
 *   3. WOVE THE BRAND INTO THE NAME ("FAQ - MyBinding.com: Your Questions
 *      Answered"). A brand that isn't at the end survives the strip, so
 *      appending the suffix would print it twice.
 */
export function enforceTemplateTitle(
  aiTitle: string,
  templateTitle: string,
  brand: string,
  opts: TitleShapeOptions = {},
): string {
  const { max = TITLE_HARD_MAX } = opts;
  const shaped = ensureTemplateTitleShape(aiTitle, brand, opts);
  const shapedName = titleNamePart(shaped, brand);
  const templateName = titleNamePart(templateTitle, brand);
  const b = (brand ?? '').trim().toLowerCase();
  if (shapedName.length < templateName.length) return templateTitle;
  if (shaped.length > max && templateTitle.length <= max) return templateTitle;
  if (b && shapedName.toLowerCase().includes(b) && !templateName.toLowerCase().includes(b)) {
    return templateTitle;
  }
  return shaped;
}

/**
 * {@link enforceTemplateTitle} for content pages — same guards, the page
 * shape (`{name} - {domain}`). The AI may enrich the page name but never
 * shorten it, and the domain suffix always survives: enrichment that pushes
 * the total past {@link TITLE_HARD_MAX} loses to the plain template instead
 * of costing the suffix.
 */
export function enforcePageTemplateTitle(
  aiTitle: string,
  templateTitle: string,
  suffix: string,
): string {
  return enforceTemplateTitle(aiTitle, templateTitle, suffix, PAGE_SHAPE);
}
