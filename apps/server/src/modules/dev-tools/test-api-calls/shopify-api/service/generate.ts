// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/generate.ts
//
// AI generation for a single resource. The operational system prompts,
// fallback instructions and user-prompt template are hardcoded here.

import axios from 'axios';
import env from '../../../../../config/env';
import {
  applyBrandSuffix,
  brandFromShopDomain,
  cleanBrandName,
  extractHeadings,
  extractNumericShopifyId,
  stripHtml,
} from './support';
import { getBaseUrl, getStoreById, getStoreByShop, graphqlRequest } from './core';
import * as rowStore from './resource-store';
import { selectCollectionSample, selectRowsByIds } from './resource-store';
import { getShopMeta } from './scanners';
import { fetchRowsByIds } from './scanners-full';
import { buildGenerationContext, getStorePrompt } from './prompts';
import {
  buildPageTemplateTitle,
  buildTemplateDescription,
  buildTemplateTitle,
  enforcePageTemplateTitle,
  enforceTemplateTitle,
  normaliseBrandSuffix,
  resolveDomainSuffix,
  stripBrandSuffix,
  stripDanglingTail,
  trimAtWord,
} from './template';
import type { GenerateSeoOptions, SeoRowFull, ShopifyApiResponse } from '@argos/types';
import { log } from '../../../../../utils/log';

export async function generateSEO(
  storeId: number,
  type: string,
  itemData: any,
  options?: GenerateSeoOptions,
): Promise<ShopifyApiResponse> {
  try {
    let currentSeo = { title: '', description: '' };
    if (type === 'Collection') {
      currentSeo = await getCollectionSEO(storeId, itemData.id);
    }

    const promptResult = await getStorePrompt(storeId, type);
    let systemPrompt = '';
    let userPrompt = '';

    // Build a "generation context" block from the optional user-supplied
    // tuning (tone / audience / keywords / writing sample). This mirrors the
    // Generate-drafts modal in statbid-meta-seo so every per-item call
    // carries the same global knobs.
    const contextBlock = buildGenerationContext(options);

    // Resolve the store's display brand for the fallback prompts.
    // Prefer the value the caller passed in `options.shopBrand` (bulk
    // callers populate it once at the top to avoid N lookups per run).
    // Otherwise look up the store and prefer the real Shopify storefront
    // name (`shop.name`, e.g. "MyBinding"); fall back to the myshopify
    // subdomain slug ("buybinding" → "Buybinding") only when that lookup
    // fails, since the slug otherwise leaks into generated titles.
    // Worst case the helper returns "this store" — still neutral.
    let storeBrand = options?.shopBrand;
    let shopDomain = options?.shopDomain;
    if (!storeBrand || !shopDomain) {
      try {
        const store = await getStoreById(storeId);
        if (store?.shop && store?.access_token) {
          const meta = await getShopMeta(store.shop, store.access_token);
          storeBrand = storeBrand || meta.name || brandFromShopDomain(store.shop);
          shopDomain = shopDomain || meta.domain;
        } else if (!storeBrand) {
          storeBrand = brandFromShopDomain(store?.shop);
        }
      } catch {
        storeBrand = storeBrand || 'this store';
      }
    }
    // Prefer the storefront brand over the registered legal name.
    storeBrand = cleanBrandName(storeBrand);

    // The brand the deterministic title shape is built around. A merchant
    // who configured a brand suffix (" | Poolaroo Australia") gets THAT as
    // the brand, so the enforcement below produces the wording they asked
    // for instead of the store-derived name.
    const templateBrand = normaliseBrandSuffix(options?.brandSuffix) || storeBrand;

    // Collection and page titles end with the CUSTOMER-FACING DOMAIN
    // ("| MyBinding.com" / "- MyBinding.com") - merchants suffix these with
    // the storefront domain, not the store name. An explicit merchant-typed
    // brand suffix still wins; stores with no custom domain (dev stores)
    // fall back to the brand.
    const domainSuffix = resolveDomainSuffix(options?.brandSuffix, shopDomain, storeBrand);

    // Blog articles end with the BRAND instead ("Name - MyBinding"): the
    // suffix a merchant's own article titles carry is the store name, not
    // the storefront domain. Same shape and enforcement as page titles.
    const contentSuffix = type === 'Article' ? templateBrand : domainSuffix;

    // Template-based product runs get the wider title envelope (the brand
    // suffix is allowed to take the total to 70); everything else keeps the
    // classic 50–60. Keeps the header consistent with the baseline rules
    // below instead of contradicting them.
    const productTitleRange = options?.templateBase ? '50–70' : '50–60';

    const fallbacks: Record<string, string> = {
      Product: `You are an SEO copywriter for ${templateBrand}, an online store.
      Generate:
      1) SEO Title (${productTitleRange} chars)
      2) Meta Description (140–160 chars)
      Rules:
      - Lead with what the product IS and its strongest benefit or value proposition. Avoid empty filler such as "for your needs", "explore our range", "top quality selections", "and more".
      - Reflect the actual product, vendor, and type accurately.
      - Use the brand "${templateBrand}" naturally only where it fits — write the brand name, never a legal suffix (LLC, Inc., Ltd.).
      - No quotes, no HTML.
      - Don't invent claims about stock, promotions, certifications, or partnerships not present in the product description.`,
      

      Collection: `You are an SEO copywriter for ${storeBrand}, writing the meta title and meta description for ONE collection page.
      TITLE - build it in exactly this order:
      1. Start with the collection's own name, word-for-word and in order: never reorder or reword it, never drop words from it, and never put marketing adjectives (Premium, Professional, Colorful, Durable, ...) or a manufacturer/vendor name in front of it. First decide: would the name by itself tell a shopper what is being sold? If NO (one-word or catch-all names like "Supplies", "Accessories", "Parts"), you MUST put the product category word before it, taken from what the products are: "Supplies" starts "<Category> Supplies", never bare "Supplies". The full name must still appear inside the result, and step 2's differentiator does not replace this.
      2. If the name is short, follow it with ONE concrete differentiator taken from the collection description or sample products below: the main variants, the key materials or options, a size range, the equipment it is used with, or the main subcategories. The differentiator must ADD a facet the name lacks: use case, capacity, a size range, or what it works with. Build it from NOUNS found in the data - a material, a size, a variant, a system it fits, a subcategory. Quality adjectives (Durable, Professional, Premium, Versatile, Reliable, High-Quality) are opinions, not facts - they never qualify as the differentiator. Phrase it as a complete noun phrase a shopper would say, never a clipped fragment - when the data lists a set of variants, keep the set whole if it reads naturally. Join it with " - ", ": ", " for " or " & ", whichever reads naturally. Final check: remove from your differentiator every word that repeats or paraphrases a word already in the collection name, keeping only the new facts. Shape templates - fill every placeholder from the data below: "<Name> - <Variant> & <Variant>", "<Name> for <Equipment or Use>", "<Name>: <Subcategory>, <Subcategory> & <Subcategory>", "<Name> - <Size> to <Size>". When the name is already long and specific, or the data below offers no concrete differentiator, the name alone is the whole title.
      3. Do NOT add the store name, brand or domain at the end - the suffix " | ${domainSuffix}" is appended automatically after you.
      Aim for 35-65 characters (before the suffix), but never trade wording quality for length - a complete, natural phrase that runs longer beats a clipped one that fits. Work out what the collection actually sells from its name, description AND the sample products - do not infer from the name alone. Use only facts present in the data below; never invent sizes, brands, materials or options.
      If a current meta title exists below, treat it as the house-style reference for structure and tone.
      DESCRIPTION (${(options?.valueProposition ?? '').trim() ? '140-160 chars for the collection specifics, PLUS the merchant value proposition on top - it is additive, so never drop a specific to make room for it' : '140-160 chars'}):
      - Open with exactly this lead: "Save on <what the collection sells, in plain words>${domainSuffix ? ` at ${domainSuffix}` : ''}," then continue that sentence or start a new one.
      - Fill the rest with concrete specifics from the data below, in order of value: the key materials, options or sizes; the main use case, phrased "perfect for <who or what it is for>"; and vendor names visible in the sample products, phrased "featuring top brands like <vendor>, <vendor>" - third-party manufacturers only, never the store's own brand ("${storeBrand}"); skip the brands clause when no third-party vendor is visible. Include EVERY one of these three that the data supports - omit one only when the data genuinely lacks it, never to save space. Each is its own clause: separate them with a comma or start a new sentence - never run one into the next.
      ${
              (options?.valueProposition ?? '').trim()
                ? `- Merchant value proposition: "${(options?.valueProposition ?? '').trim()}" - merchant-supplied benefits (trusted facts). Summarize or rewrite them naturally if they improve the description. Omit any that feel repetitive or awkward. Do not repeat facts already stated. Keep them separate from the brand, size and use-case lists - never inside one.`
                : `- Store-service claims ("free shipping", "everyday low prices") ONLY if the current meta description below already makes them - never introduce them yourself.`
            }
      - No filler ("explore our range", "for your needs", "top quality selections"), no HTML, no quotes.
      - Never invent facts: no sizes, brands, materials, stock, promotions or certifications that are not in the data below.`,
      

      Page: `You are an SEO copywriter for ${templateBrand}, writing the meta title and meta description for ONE store content page (a policy, help, service or info page - not a product listing).
      TITLE:
      - The title is the page's own name, word-for-word and in order - nothing more. Never reorder it, reword it, drop words from it, or add taglines, marketing phrases or adjectives around it.
      - Do NOT add the store name, brand or domain at the end - the suffix " - ${domainSuffix}" is appended automatically after you.
      DESCRIPTION (${(options?.valueProposition ?? '').trim() ? '140-160 chars for the page topics, PLUS the merchant note on top - it is additive, so never drop a topic to make room for it; the note may be a short second sentence' : '140-160 chars, ONE sentence'}):
      - Shape: open with an action verb that fits what the reader actually does on this page (Review, Find, Get answers to, Request, Use, Access, ...), follow it with "${templateBrand} <subject>" - the brand as a plain word, never a legal suffix or a domain - then the concrete topics the page covers.
      - EXCEPTION: when the page's subject IS a benefit the store offers (free shipping, a discount program, financing, a guarantee), open by stating the offer itself as a direct claim - "Get <the benefit> at ${templateBrand}", "Save on <what> with <the program>" - then its conditions, numbers and exclusions. The first few words must say what the shopper gets, not that a policy or page exists. This outranks the pick-the-verb rule: when such a page also has a request or apply action, state the offer first - the action can follow in the same sentence.
      - It must read as ONE natural sentence: join the topics to the subject with whatever connector the grammar needs ("for", "about", "including", "with", "to") - "Find <brand> manuals for <x>, <y>, and <z>", never a bare list bolted onto the subject ("Review <brand> manuals, <x>, <y>").
      - Pick the verb from what the page's own headings and calls-to-action say the reader does there. "Get answers to" fits only a page of questions and answers - never a contact, policy, resource or company page.
      - The sentence's last words must name a real thing from the page. Never end on the word "details" or "information" - "<topic> details" ends on a category, so name the topic itself instead - and never on a filler tail ("for your needs", "for a better experience").
      - Take the topics from the page content below: the specific programs, policies, options, steps, limits and fees it names. Concrete nouns, not qualities; keep adding the page's distinct topics until the sentence reaches the length target instead of stopping at two or three. When the data below is thin and runs out of topics, stop - a shorter accurate sentence beats one padded with topics the data never mentions.
      - Keep the concrete numbers the page states when they carry decision value - a threshold, cost, limit or deadline the shopper acts on: "orders over <the stated amount>", not "qualifying orders"; "<N>-day limit", not "time limits". Not every stated number earns a place: skip routine figures that make no offer and set no limit (a standard delivery time, an ordinary count). If the data states no number, write the topic without one - never estimate or borrow one.
      ${
        (options?.valueProposition ?? '').trim()
          ? `- Merchant note: "${(options?.valueProposition ?? '').trim()}" - merchant-supplied facts (trusted). Weave in the parts that fit this page naturally, or add them as a short second sentence; omit any that clash with the page's topic or just repeat it.`
          : `- Store-service claims ("free shipping", "everyday low prices") ONLY if the page content below states them - never introduce them yourself.`
      }
      - No filler ("everything you need", "for your convenience", "hassle-free"), no HTML, no quotes.
      - Never invent topics, terms or claims that are not in the data below.
      If a current meta description exists below and reads like a deliberate sentence (not a fragment of page text), treat it as the house-style reference for structure and tone.`,


      Article: `You are an SEO copywriter for ${templateBrand}, writing the meta title and meta description for ONE blog article.
      TITLE:
      - The title is the article's own name, word-for-word and in order - nothing more. Never reorder it, reword it, drop words from it, or add taglines, marketing phrases or adjectives around it.
      - Do NOT add the store name, brand or domain at the end - the suffix " - ${templateBrand}" is appended automatically after you.
      DESCRIPTION (aim for 140-160 chars, but never trade wording quality for length - a complete, natural sentence that runs long beats a clipped one that fits):
      - FIRST decide which of two kinds this article is, because it sets the opening:
        (a) It TEACHES the reader to do something - a how-to, a guide, a set of tips, a procedure. Open with an imperative verb taken from the task itself: Learn, Find out, Compare, Choose, Calculate, Prevent, Fix, and so on.
        (b) It REPORTS something - news, an announcement, a company milestone, a product review, an explainer about how a thing works. Open with the substance itself, as a plain statement of fact: who did what, what the product does, what the thing is. NEVER front a report with an imperative ("Discover how ...", "Learn about ...", "Explore ..."): those spend the opening words on a command instead of on the news, and the reader already chose to read.
      - Fill the sentence with the article's real sub-topics, taken from its outline below: the specific parts, steps, measures, settings, materials, models or options it covers. Name them as concrete nouns from the data - never a vague stand-in ("tips", "important factors", "everything you need to know").
      - Join the topics into ONE natural sentence with whatever connector the grammar needs ("including", "with", "and", "such as"), never a bare list bolted onto the opening.
      - Address the reader in second person ("your <thing>") wherever the article speaks to them. A report simply states its facts instead - do not bend it into an instruction to the reader.
      - Keep the shop out of an article that is not about it: when the subject is something else, do not name the store, its brand or its product range, and never mention shopping, prices or shipping. The brand is already in the title. When the article's subject IS the store or one specific product - an award, a milestone, its people, a product review or launch - that subject must be named plainly and carry the sentence as its subject.
      - Do not name a company, website, publication or forum that the article merely cites as a source.
      - Close a teaching article on the outcome the reader gets - "to prevent <the problem the article names>", "to keep <the thing> <the state>". Close a report on its most concrete remaining fact instead. Either way, a sentence that has landed is finished.
      - Only in a TEACHING article whose topics run short may you end instead with a brief second sentence naming the format and who it is for ("A step-by-step guide for <the reader this article addresses>."). Never use both endings in one description, and never append it to a report.
      - When the article's own name asks a question, do not answer it - say what the article settles, not the verdict, so the description gives a reason to click.
      - Take every topic from the outline and content below and stop when they run out - a shorter accurate sentence beats one padded with topics the article never covers.
      - No filler ("everything you need", "must-read", "in this article we"), no HTML, no quotes.
      - Never invent topics, steps, figures or claims that are not in the data below.
      If a current meta description exists below, treat it as the house-style reference for structure and tone.`,
              'Image alt Text': `Return strict JSON: {\"type\":\"product\",\"alt\":\"...\"}
        Rules:
        - 70–125 chars
        - Describe visual content only
        - No quotes, no \"image of\"`,
    };

    const basePrompt =
      promptResult.success && (promptResult.data as any).prompt_text
        ? (promptResult.data as any).prompt_text
        : fallbacks[type] || fallbacks['Product'];

    if (type === 'Product') {
      systemPrompt = `You write SEO titles and meta descriptions for ${templateBrand}.`;
      // Optional-AI mode: the deterministic template output is the baseline
      // the model must build on, not replace. The title shape is ALSO
      // enforced after the call (ensureTemplateTitleShape) — this block just
      // steers the model so the enforcement rarely has to intervene.
      const baselineBlock = options?.templateBase
        ? `
        Baseline (deterministic template — treat as your starting point):
        Title: ${options.templateBase.title}
        Description: ${options.templateBase.description}
        Improve on the baseline, do not replace it:
        - Title: start from the baseline title and keep the COMPLETE product name intact — never shorten, abbreviate, or drop parts of it. If there is room left, you may enrich it with accurate attributes from the product details below.
        - Title budget: up to 70 characters INCLUDING the " | ${templateBrand}" suffix — use the space, aim for 60–70, never exceed 70. The complete product name always wins over the budget: if name plus suffix would exceed 70, keep the full name and drop the suffix (as the baseline shows); if the name alone is longer than 70, the title is simply the full untruncated name.
        - Description: MUST begin with the baseline's exact opening sentence ("Save on … from ${templateBrand}."). After that sentence, write ONE concrete value-proposition sentence drawn from the product details below.
        `
        : '';
      userPrompt = `${basePrompt}
        ${contextBlock}${baselineBlock}
        Return JSON:
        {
          \"title\": \"\",
          \"description\": \"\"
        }

        Product:
        Title: ${itemData.title}
        Vendor: ${itemData.vendor}
        Type: ${itemData.product_type}
        Description: ${stripHtml(itemData.body_html).slice(0, 2000)}`;
    } else if (type === 'Collection') {
      systemPrompt =
        'You write SEO meta titles and descriptions for e-commerce collection pages, grounded strictly in the collection data provided.';

      // Ground the model in a sample of the actual member products so it
      // doesn't guess the category from the name alone — and so the title's
      // differentiator (variants / sizes / subcategories) is drawn from
      // what the collection really contains.
      //
      // Preferred source is the stored membership (one indexed read). The live
      // Shopify call remains as the fallback and is NOT going away: membership
      // is written by the detail scan, and on bulk-scanned stores that write
      // runs detached, so there is always a window where a collection has rows
      // in the catalog but none in the junction yet.
      let sampleBlock = '';
      try {
        let sample = await collectionSampleLines(storeId, itemData.id, [storeBrand, domainSuffix]);
        if (sample.length === 0) {
          const store = await getStoreById(storeId);
          if (store?.shop && store?.access_token) {
            sample = await fetchCollectionProductSample(
              store.shop,
              store.access_token,
              itemData.id,
              10,
              [storeBrand, domainSuffix],
            );
          }
        }
        if (sample.length > 0) {
          sampleBlock = `\nSample products in this collection:\n${sample
            .map((p) => `- ${p}`)
            .join('\n')}`;
        }
      } catch {
        /* non-fatal — fall back to name + description only */
      }

      userPrompt = `${basePrompt}
        ${contextBlock}
        Return JSON:
        {
          "title": "",
          "description": ""
        }

      Collection name: ${itemData.title}
      Current meta title: ${currentSeo.title || 'None'}
      Current meta description: ${currentSeo.description || 'None'}
      Collection description: ${stripHtml(itemData.body_html || '').slice(0, 3500)}${sampleBlock}`;
          } else if (type === 'Page' || type === 'Article') {
            systemPrompt =
              type === 'Article'
                ? 'You generate concise, optimized SEO for blog articles.'
                : 'You generate concise, optimized SEO for online-store content pages.';

            // Optional-AI mode for pages: the deterministic template title
            // ("Page name - Domain") is the baseline and the AI is NOT
            // invited to enrich it - the merchant house pattern is the plain
            // name, so the AI's contribution on pages is the description.
            // Only the TITLE has a template; the baseline's description is
            // whatever the page already has and is deliberately not shown.
            const pageBaselineBlock = options?.templateBase
              ? `
      Baseline title (deterministic template): ${options.templateBase.title}
      Keep the title's ${type === 'Article' ? 'article' : 'page'} name exactly as the baseline shows it - never shorten, abbreviate, extend or embellish it. The " - ${contentSuffix}" suffix is appended after you; never write it yourself.
      `
              : '';

            // Articles are 5-13k chars once stripped, so the body slice below
            // shows the intro and nothing else - the sub-topics a description
            // lists live in headings further down. The outline carries them.
            const headings = type === 'Article' ? extractHeadings(itemData.body_html || '') : [];
            const outlineBlock =
              headings.length > 0
                ? `\n      Article outline (its own section headings):\n${headings
                    .map((h) => `      - ${h}`)
                    .join('\n')}`
                : '';

            userPrompt = `${basePrompt}
      ${contextBlock}${pageBaselineBlock}
      Return JSON:
      {
        "title": "",
        "description": ""
      }

      ${type} name: ${itemData.title}
      Current meta title: ${itemData.meta_title || currentSeo.title || 'None'}
      Current meta description: ${itemData.meta_description || currentSeo.description || 'None'}${outlineBlock}
      ${type} content: ${stripHtml(itemData.body_html || '').slice(0, 3500)}`;
          } else if (type === 'Image alt Text') {
            systemPrompt = 'You generate descriptive alt text for product images.';
            userPrompt = `${basePrompt}
      ${contextBlock}
      Product: ${itemData.product_title}
      Vendor: ${itemData.vendor || ''}
      SKU: ${itemData.product_sku}`;
    }

    const openaiResponse = await axios.post(
      'https://api.openai.com/v1/chat/completions',
      {
        model: env.OPENAI_MODEL,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0.4,
      },
      {
        headers: {
          Authorization: `Bearer ${env.OPENAI_API_KEY}`,
          'Content-Type': 'application/json',
        },
      },
    );

    const content = openaiResponse.data.choices[0].message.content;
    try {
      const parsed = JSON.parse(content.match(/\{[\s\S]*\}/)[0]);
      if (type === 'Image alt Text') {
        return { success: true, data: { ai: { alt: parsed.alt } } };
      }
      // Shape + improve-don't-invent guard: the AI may enrich the product
      // name but never shorten it — a truncated name reverts to the
      // deterministic template title. The DESCRIPTION is prompt-enforced
      // only: the baseline block instructs the model it MUST open with the
      // "Save on … from …" lead, but there is deliberately NO code-side
      // check/rebuild (product decision — the lead may not fit every
      // product/store, so the model's judgment is trusted; only the length
      // clamp applies).
      //
      // A merchant-typed brandSuffix no longer bypasses this: it just
      // supplies the BRAND the same shape is built around. Routing it to
      // applyBrandSuffix(…, 60) instead clamped the model's title to
      // 60 − suffix.length — cutting the product name mid-word — while the
      // prompt had just told the model to write up to 70.
      const shapedTitle = options?.templateBase
        ? type === 'Page' || type === 'Article'
          ? enforcePageTemplateTitle(parsed.title, options.templateBase.title, contentSuffix)
          : enforceTemplateTitle(parsed.title, options.templateBase.title, templateBrand)
        : type === 'Collection'
          ? finishCollectionTitle(parsed.title, itemData.title, domainSuffix, storeBrand)
          : applyBrandSuffix(parsed.title, options?.brandSuffix, 60);
      return {
        success: true,
        data: {
          ai: {
            title: shapedTitle,
            // Length is prompt-guided for every type, never trimmed - a cut
            // mid-sentence reads worse than a few chars over budget, and
            // quality outranks the character target.
            description: (parsed.description ?? '').trim(),
          },
          current: type === 'Collection' ? currentSeo : null,
        },
      };
    } catch (e) {
      // Fallback if JSON parsing fails
      if (type === 'Image alt Text')
        return { success: true, data: { ai: { alt: content.slice(0, 125) } } };
      return {
        success: true,
        data: {
          ai: {
            // A template run keeps its shape even here — the deterministic
            // title is exactly what the enforcement above would have fallen
            // back to.
            title: options?.templateBase
              ? options.templateBase.title
              : type === 'Collection'
                ? finishCollectionTitle(itemData.title, itemData.title, domainSuffix, storeBrand)
                : applyBrandSuffix(itemData.title, options?.brandSuffix, 60),
            description: content.slice(0, 160),
          },
          current: type === 'Collection' ? currentSeo : null,
        },
      };
    }
  } catch (error: any) {
    log.error('test-api-calls', 'Error generating SEO:', error);
    return { success: false, error: { message: error.message } };
  }
}

/**
 * Generate SEO for ONE resource, field-scoped — powers the dashboard's
 * per-row and per-field "Generate" buttons. Fetches the single resource by
 * GID, runs one LLM call via {@link generateSEO}, and returns only the
 * field(s) the caller asked for (title / description / both). ~2–4s.
 */
export async function generateOne(params: {
  storeId?: number;
  shop?: string;
  resourceId: string;
  fields: 'title' | 'description' | 'both';
  tone?: string;
  brandSuffix?: string;
  keywords?: string[];
  issueTypes?: string[];
  /**
   * `false` → template-only: products (and page / article titles) return the
   * deterministic template directly, no LLM call (the dashboard's three
   * inline Generate buttons). Absent/`true` → AI on top of the template
   * base (review-drafts per-field Generate and "Regenerate with AI").
   * Collections always use the AI path — no template covers them; so does a
   * page or article run that needs a description.
   */
  useAi?: boolean;
  /** Optional value proposition for the template description. When absent
   *  the description is the "Save on … from …" lead alone — nothing is
   *  synthesised from the product body. */
  valueProposition?: string;
}): Promise<ShopifyApiResponse> {
  try {
    if (!params.resourceId) {
      return {
        success: false,
        error: { message: 'resourceId is required', status: 400 },
      };
    }

    let store: any = null;
    let storeId: number | undefined = params.storeId;
    if (params.shop) {
      store = await getStoreByShop(params.shop);
      storeId = store?.id ?? storeId;
    } else if (params.storeId) {
      store = await getStoreById(params.storeId);
    }
    if (!store || !storeId) {
      return {
        success: false,
        error: { message: 'Store not found', status: 404 },
      };
    }

    // Decide UP FRONT whether this run can be served from light columns
    // alone. Every template input is light — name, current meta, brand;
    // body_html / vendor / product_type are read only by the AI prompts. So a
    // template-only run neither needs detail nor cares whether it is stale,
    // and must not pay a Shopify fetch for fields it will never look at.
    // The type comes from the GID, so this costs no DB read. Collections have
    // no template and always take the AI path.
    const typeFromGid = rowStore.resourceTypeFromGid(params.resourceId);
    const templateOnlyRun =
      params.useAi === false &&
      typeFromGid !== null &&
      typeFromGid !== 'collection' &&
      ((typeFromGid !== 'page' && typeFromGid !== 'article') || params.fields === 'title');

    // One PK lookup instead of the whole-catalog read the blob forced.
    // "Warm" is now per row: detail is usable only when it was scanned at or
    // after Shopify's own updatedAt for that row, so a light-only or stale
    // row falls through to the live fetch exactly as a cold cache did.
    //
    // The brand lookup is independent of the row, so both run together — they
    // are two single-row reads and the link to Cloud SQL dominates each.
    let row: SeoRowFull | undefined;
    const [stored, shopMeta] = await Promise.all([
      selectRowsByIds(storeId, [params.resourceId], { withDetail: !templateOnlyRun }),
      getShopMeta(store.shop, store.access_token),
    ]);
    if (stored[0] && (templateOnlyRun || stored[0].detailFresh)) {
      row = stored[0];
      log.info('generate-one', `${templateOnlyRun ? 'light hit' : 'detail hit'} for ${params.resourceId}`);
    }
    if (!row) {
      // Row missing entirely, or (AI runs only) its detail is stale — fetch
      // just this item (cheap nodes() lookup) so the user gets their draft
      // now. A template-only run reaches here ONLY when the row is absent,
      // never merely because detail went stale.
      const rows = await fetchRowsByIds(store.shop, store.access_token, '', [params.resourceId]);
      row = rows[0];
      // PERSIST the WHOLE row, not just the detail. The fetch above returned
      // the current name / meta title / meta description / updatedAt in the
      // same payload as body_html, so storing only the detail half would
      // discard fresh data we already paid a Shopify call for and leave the
      // dashboard showing a stale meta title. Without any persistence at all,
      // every click on this resource would re-fetch from Shopify.
      if (row) {
        await rowStore
          .upsertFetchedRows(storeId, row.type, [row])
          .catch((e: any) =>
            log.warn('generate-one', 'row upsert failed (non-fatal):', e?.message ?? e),
          );
      }
      // NO store-wide warm here. The upsert above already repaired the only
      // row that was stale; rescanning the whole catalog to fix one row is
      // disproportionate, and it finishes minutes after the row is correct.
      // Bulk population happens once, off the light scan's cold-start check.
    }
    if (!row) {
      return {
        success: false,
        error: { message: 'Resource not found', status: 404 },
      };
    }

    const typeLabel =
      row.type === 'product'
        ? 'Product'
        : row.type === 'collection'
          ? 'Collection'
          : row.type === 'article'
            ? 'Article'
            : 'Page';

    const itemData = {
      id: row.id,
      title: row.name,
      body_html: row.bodyHtml ?? '',
      vendor: row.vendor ?? '',
      product_type: row.productType ?? '',
      // Pages/articles: the current meta feeds the prompt's house-style
      // reference (and is the only grounding when the page body is empty).
      meta_title: row.metaTitle ?? '',
      meta_description: row.metaDescription ?? '',
    };

    // Resolve the store's display brand from Shopify (`shop.name`, e.g.
    // "MyBinding") the same way the bulk path does. Without this the brand
    // defaulted to the myshopify subdomain slug ("buybinding" →
    // "Buybinding"), which then leaked into the generated title while the
    // description picked the real brand out of the page body.
    const shopBrand = shopMeta.name ?? brandFromShopDomain(store.shop);

    // Products always generate ON TOP of the deterministic template — the
    // AI's job is to improve the template output ("Name | Brand" / "Save on
    // … from Brand."), never to invent a fresh structure. Same contract as
    // the bulk path, so per-field Generate / Regenerate can't drift.
    // A merchant-configured brand suffix wins over the store-derived name —
    // the dashboard still sends it on every inline generate, and silently
    // ignoring it made this surface disagree with review-drafts.
    const displayBrand = normaliseBrandSuffix(params.brandSuffix) || cleanBrandName(shopBrand);
    // Pages end with the customer-facing domain instead ("Name - MyBinding.com").
    const pageSuffix = resolveDomainSuffix(
      params.brandSuffix,
      shopMeta.domain,
      cleanBrandName(shopBrand),
    );
    // No value proposition unless the caller supplied one — nothing is
    // synthesised from the product body (see the note in template.ts). The
    // dashboard's inline Generate sends none, so its descriptions are the
    // lead alone and stay under the scan rules' 140-char floor by design.
    //
    // Pages template the TITLE only — there is no page description template,
    // so the baseline carries the page's current one through untouched.
    const templateBase =
      row.type === 'product'
        ? {
            title: buildTemplateTitle(row.name, displayBrand),
            description: buildTemplateDescription(
              row.name,
              displayBrand,
              params.valueProposition,
            ),
          }
        : row.type === 'page'
          ? {
              title: buildPageTemplateTitle(row.name, pageSuffix),
              description: row.metaDescription ?? '',
            }
          : row.type === 'article'
            ? {
                // Articles take the brand, not the domain ("Name - Brand").
                title: buildPageTemplateTitle(row.name, displayBrand),
                description: row.metaDescription ?? '',
              }
            : undefined;

    const wantsTitle = params.fields === 'title' || params.fields === 'both';
    const wantsDescription = params.fields === 'description' || params.fields === 'both';

    // Template-only mode — return the deterministic template as-is, no LLM
    // call. There is no value-proposition input on this path, so the
    // description is just the "Save on … from …" lead with nothing invented
    // after it. Types with no template fall through to the AI path below.
    //
    // Pages and articles short-circuit only when the TITLE is the sole field
    // asked for: their description has no template, so a run that wants one
    // still needs the LLM (the title is shaped to the template on that path
    // too).
    const templateOnly =
      params.useAi === false &&
      ((row.type !== 'page' && row.type !== 'article') || params.fields === 'title');
    if (templateOnly && templateBase) {
      return {
        success: true,
        data: {
          resourceId: row.id,
          type: row.type,
          title: wantsTitle ? templateBase.title : null,
          description: wantsDescription ? templateBase.description : null,
          current: { title: row.metaTitle, description: row.metaDescription },
        },
      };
    }

    const gen = await generateSEO(storeId, typeLabel, itemData, {
      tone: params.tone,
      brandSuffix: params.brandSuffix,
      shopBrand,
      shopDomain: shopMeta.domain,
      keywords: params.keywords,
      issueTypes: params.issueTypes,
      valueProposition: params.valueProposition,
      templateBase,
    });
    if (!gen.success || !gen.data?.ai) {
      return {
        success: false,
        error: { message: gen.error?.message || 'Generation failed' },
      };
    }

    return {
      success: true,
      data: {
        resourceId: row.id,
        type: row.type,
        title: wantsTitle ? (gen.data.ai.title ?? '') : null,
        description: wantsDescription ? (gen.data.ai.description ?? '') : null,
        current: { title: row.metaTitle, description: row.metaDescription },
      },
    };
  } catch (error: any) {
    log.error('test-api-calls', 'Error generating single SEO:', error);
    return { success: false, error: { message: error.message } };
  }
}

/**
 * Deterministic tail for collection titles: strip any store/brand/domain
 * ending the model added despite instructions, word-trim the name part, and
 * append the " | Domain" suffix — so the merchant-visible pattern is
 * guaranteed regardless of what the model returns. No total-length clamp:
 * the full collection name plus the domain suffix always survives (the
 * merchant's own titles run past 70 chars for exactly this reason).
 */
function finishCollectionTitle(
  aiTitle: string,
  collectionName: string,
  suffix: string,
  brand: string,
): string {
  const name = (collectionName ?? '').trim();
  let base = (aiTitle ?? '').trim() || name;
  if (suffix) base = stripBrandSuffix(base, suffix);
  if (brand) base = stripBrandSuffix(base, brand);
  // A stripped brand can leave a dangling connector ("… supplies at").
  base = stripDanglingTail(base) || base;
  // 90 is a runaway guard, not a target - quality beats length (product
  // decision), so a complete phrase is never clipped to hit a budget.
  base = trimAtWord(base, 90) || name;
  return suffix ? `${base} | ${suffix}` : base;
}

export async function getCollectionSEO(
  storeId: number,
  collectionId: number | string,
): Promise<{ title: string; description: string }> {
  try {
    const store = await getStoreById(storeId);
    if (!store) return { title: '', description: '' };
    const baseUrl = getBaseUrl(store.shop);

    // Callers pass either a numeric REST id (dev-tools tab) or a GID
    // (generateOne's cache rows) — the REST metafields URL needs numeric.
    const response = await axios.get(
      `${baseUrl}/collections/${extractNumericShopifyId(String(collectionId))}/metafields.json?namespace=global`,
      {
        headers: { 'X-Shopify-Access-Token': store.access_token },
      },
    );

    const metafields = response.data.metafields || [];
    const title = metafields.find((m: any) => m.key === 'title_tag')?.value || '';
    const description = metafields.find((m: any) => m.key === 'description_tag')?.value || '';

    return { title, description };
  } catch (error) {
    log.error('test-api-calls', 'Error fetching collection SEO:', error);
    return { title: '', description: '' };
  }
}

/**
 * Fetch a small sample of a collection's member products so the LLM can
 * tell what the collection actually sells instead of guessing from its
 * name. Fixes the "Chemical & Corrosives" → assumed-not-pumps misread.
 * Non-fatal: returns [] on any error. `collectionRef` may be a GID or a
 * bare numeric id (coerced to a Collection GID).
 *
 * `excludeVendors`: vendor names to drop from the sample lines (matched
 * loosely - case, punctuation and a domain TLD are ignored, so
 * "MyBinding.com" excludes vendor "MyBinding"). Used to keep the store's
 * own house brand out of the prompt, where it otherwise surfaces as a
 * "top brands like ..." vendor in generated descriptions.
 */
/** House-brand matcher shared by both sample sources — case, punctuation and a
 *  domain TLD are ignored, so "MyBinding.com" excludes vendor "MyBinding". */
function brandKey(value: string): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/^www\./, '')
    .split('.')[0]!
    .replace(/[^a-z0-9]/g, '');
}

/** Format one member into the prompt line both sources emit:
 *  `Title (productType, vendor)`, with the store's own brand dropped. */
function sampleLine(
  item: { name: string; productType: string; vendor: string },
  excluded: Set<string>,
): string {
  if (!item.name) return '';
  const vendor = item.vendor && !excluded.has(brandKey(item.vendor)) ? item.vendor : '';
  const extra = [item.productType, vendor].filter(Boolean).join(', ');
  return extra ? `${item.name} (${extra})` : item.name;
}

/**
 * Member sample from the stored collection→product membership. Returns [] when
 * the junction has no rows for this collection yet, which is the caller's
 * signal to fall back to the live Shopify query.
 */
export async function collectionSampleLines(
  storeId: number,
  collectionGid: string,
  excludeVendors: string[] = [],
  limit = 10,
): Promise<string[]> {
  try {
    const members = await selectCollectionSample(storeId, collectionGid, limit);
    if (members.length === 0) return [];
    const excluded = new Set(excludeVendors.map(brandKey).filter(Boolean));
    return members.map((m) => sampleLine(m, excluded)).filter(Boolean);
  } catch (e: any) {
    log.warn('generate', 'stored collection sample failed (non-fatal):', e?.message ?? e);
    return [];
  }
}

export async function fetchCollectionProductSample(
  storeUrl: string,
  accessToken: string,
  collectionRef: string | number,
  limit = 5,
  excludeVendors: string[] = [],
): Promise<string[]> {
  const ref = String(collectionRef);
  const gid = ref.startsWith('gid://') ? ref : `gid://shopify/Collection/${ref}`;
  const excluded = new Set(excludeVendors.map(brandKey).filter(Boolean));
  const query = `
      query CollectionProductSample($id: ID!, $n: Int!) {
        collection(id: $id) {
          products(first: $n) {
            edges { node { title productType vendor } }
          }
        }
      }
    `;
  try {
    const data = await graphqlRequest(storeUrl, accessToken, query, {
      id: gid,
      n: limit,
    });
    const edges = data?.collection?.products?.edges ?? [];
    return edges
      .map((e: any) =>
        sampleLine(
          {
            name: e?.node?.title ?? '',
            productType: e?.node?.productType ?? '',
            vendor: e?.node?.vendor ?? '',
          },
          excluded,
        ),
      )
      .filter(Boolean);
  } catch (error) {
    log.warn('test-api-calls', 'fetchCollectionProductSample failed (non-fatal):', error);
    return [];
  }
}
