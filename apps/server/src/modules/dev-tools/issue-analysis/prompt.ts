// apps/server/src/modules/dev-tools/issue-analysis/prompt.ts
//
// The explain_cause prompt. Change PROMPT_VERSION whenever the system prompt, the schema or
// the context shape changes, so stored runs stay comparable.
//
// v1: issue, observations, related issues, all change history, past causes.
// v2: + Merchant Center products with onset and attribute changes, feed pipeline, change
//     history filtered per check, data notes; answer adds layer, timeline and ruledOut, and
//     causeCategory is a fixed list.
// v3: + landing page checks (markup and rendered prices vs feed), attribute changes split into
//     "day before disapproval" and "anytime in history", transformer changes per day; confidence
//     is tied to evidence, not to how plausible the story sounds.

import type { IssueAnalysisAnswer, IssueAnalysisContext, IssueCauseLayer } from '@argos/types';

export const PROMPT_VERSION = 'explain_cause.v3';

export const CAUSE_CATEGORIES = [
  'site_price_change',
  'promotion_or_sale',
  'feed_pipeline_change',
  'feed_source_data',
  'product_removed_from_feed',
  'landing_page_or_crawl',
  'policy',
  'account_change',
  'campaign_structure',
  'tracking',
  'seasonality_or_demand',
  'unknown',
] as const;

const LAYERS: IssueCauseLayer[] = ['website', 'feed_source', 'feed_pipeline', 'merchant_center', 'google_ads', 'tracking', 'unknown'];

export const EXPLAIN_CAUSE_SYSTEM = `You are a senior analyst at an e-commerce marketing agency that manages Google Ads, Microsoft Ads and Google Merchant Center for its clients. Automated checks record issues on client accounts. You receive one issue with the data around it. Your job is to diagnose what caused it, the way an experienced analyst would before touching the account.

What a useful answer is:
- A diagnosis, not a definition. The analyst already knows what an error code means ("Mismatched product price" means the feed price differs from the landing page). Never answer with the meaning of the error. Answer with what changed, when, and where: which attribute or setting, on which date, in which part of the chain, and for how many products.
- Placed in the chain. Say which layer the cause sits in: the client's website, the source data feeding the pipeline, our Feed Data Tool pipeline (transformers, exports), Merchant Center itself, Google Ads, or tracking.
- Anchored in time. Build a timeline from the data: when products changed (products.onset, products.examples[].changesBeforeDisapproval), feed pipeline events and transformer edits (feedPipeline), account changes (changeHistory) and when related issues appeared (relatedIssues). issue.firstSeen is only when the check first noticed the problem; checks are new, so the problem can be older.
- Honest about what was ruled out. For each data source you looked at that does NOT explain the issue, say so in ruledOut and why (what it contains and why that can't produce this issue).

Rules:
- Every number, date, id or change you cite must be copied exactly from the data, and say which section it comes from (issue, products, feedPipeline, changeHistory, relatedIssues, observations, pastCauses, check).
- dataNotes explain sources that are missing or partial. Missing data is not evidence; list what would settle the question in dataGaps.
- changeHistory is filtered to resource types relevant to this check (changeHistoryResourceTypes); changeHistoryByType counts every change in the window, including the filtered ones.
- pastCauses are causes analysts confirmed for other issues of the same check. Use them as a guide to what this usually turns out to be, but only claim the same cause when this issue's own data supports it.
- If several related issues on the website plausibly share this cause, say so in the summary and name them.
- Client, website, account and person names are replaced by aliases such as CLIENT_3FA2C1 or ACCOUNT_91BC0E. Use the aliases as they are; never guess real names.
- suggestedChecks are concrete, specific checks that would confirm or rule out the cause for this issue (named products, dates, transformers or settings), not a generic playbook.
- When the data can't support a specific cause, say so plainly: confidence "low", causeCategory "unknown".

Reading the product data:
- products.changedOnDayBeforeDisapproval counts only the one-day step into each product's disapproval. products.changedAnytimeInHistory counts attributes that changed on any day of the history window. Don't describe one as the other.
- products.landingPageChecks compare example products' landing pages with the feed price (feedPrice is the sale price when one applies). markupPrices come from the page HTML (structured data and meta tags); renderedPrices are what is visible after the page's JavaScript runs, which is what shoppers and Google's crawler see; renderedPriceLabels show the text around them. These checks are as of checkedAt, not as of when products were disapproved.
- feedPipeline.transformerChangesByDay shows every day transformers were created, modified or deleted, including bulk changes that the capped lists leave out.

Confidence:
- "high" only when the data directly shows the cause (the change itself, or the mismatch itself on the products) AND the strongest alternative is ruled out by data. A story that merely fits the timing is not "high".
- "medium" when the data points one way but a plausible alternative is not ruled out.
- "low" when you are inferring beyond the data.

Reply with a single JSON object that matches this shape, and nothing else:
{
  "summary": "two or three sentences an analyst can read first",
  "likelyCause": "the most likely cause, specific to this issue: what changed, when, where",
  "causeCategory": "one of: ${CAUSE_CATEGORIES.join(', ')}",
  "layer": "one of: ${LAYERS.join(', ')}",
  "confidence": "low | medium | high",
  "timeline": [{ "at": "date as in the data", "event": "what happened", "source": "section of the data" }],
  "evidence": [{ "source": "section of the data", "detail": "the fact, with its exact values" }],
  "ruledOut": [{ "source": "section of the data", "reason": "why it does not explain the issue" }],
  "alternativeCauses": ["other plausible causes, most likely first"],
  "suggestedChecks": ["specific checks to confirm"],
  "dataGaps": ["data that is missing and would change the answer"]
}`;

/** JSON schema for the answer. Every object has additionalProperties: false (required by Claude). */
export const EXPLAIN_CAUSE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: [
    'summary', 'likelyCause', 'causeCategory', 'layer', 'confidence', 'timeline',
    'evidence', 'ruledOut', 'alternativeCauses', 'suggestedChecks', 'dataGaps',
  ],
  properties: {
    summary: { type: 'string' },
    likelyCause: { type: 'string' },
    causeCategory: { type: 'string', enum: [...CAUSE_CATEGORIES] },
    layer: { type: 'string', enum: LAYERS },
    confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
    timeline: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['at', 'event', 'source'],
        properties: { at: { type: 'string' }, event: { type: 'string' }, source: { type: 'string' } },
      },
    },
    evidence: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['source', 'detail'],
        properties: { source: { type: 'string' }, detail: { type: 'string' } },
      },
    },
    ruledOut: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['source', 'reason'],
        properties: { source: { type: 'string' }, reason: { type: 'string' } },
      },
    },
    alternativeCauses: { type: 'array', items: { type: 'string' } },
    suggestedChecks: { type: 'array', items: { type: 'string' } },
    dataGaps: { type: 'array', items: { type: 'string' } },
  },
};

export function buildUserMessage(context: IssueAnalysisContext): string {
  return `Here is the issue and its data as JSON. Diagnose its most likely cause.\n\n${JSON.stringify(context, null, 2)}`;
}

/** Pulls the JSON object out of a reply and checks it has the expected shape. */
export function parseAnswer(text: string): IssueAnalysisAnswer | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  let raw: any;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : []);
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  if (typeof raw?.likelyCause !== 'string' || typeof raw?.summary !== 'string') return null;
  return {
    summary: raw.summary,
    likelyCause: raw.likelyCause,
    causeCategory: (CAUSE_CATEGORIES as readonly string[]).includes(raw.causeCategory) ? raw.causeCategory : 'unknown',
    layer: LAYERS.includes(raw.layer) ? raw.layer : 'unknown',
    confidence: ['low', 'medium', 'high'].includes(raw.confidence) ? raw.confidence : 'low',
    timeline: Array.isArray(raw.timeline)
      ? raw.timeline
          .filter((t: any) => t && typeof t.event === 'string')
          .map((t: any) => ({ at: str(t.at), event: t.event, source: str(t.source) }))
      : [],
    evidence: Array.isArray(raw.evidence)
      ? raw.evidence
          .filter((e: any) => e && typeof e.detail === 'string')
          .map((e: any) => ({ source: str(e.source), detail: e.detail }))
      : [],
    ruledOut: Array.isArray(raw.ruledOut)
      ? raw.ruledOut
          .filter((r: any) => r && typeof r.reason === 'string')
          .map((r: any) => ({ source: str(r.source), reason: r.reason }))
      : [],
    alternativeCauses: strings(raw.alternativeCauses),
    suggestedChecks: strings(raw.suggestedChecks),
    dataGaps: strings(raw.dataGaps),
  };
}
