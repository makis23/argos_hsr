// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/prompts.ts
//
// Prompt inputs shared by the generation paths.
//
// NOTE: the per-store DB prompt path (`shopify_store_prompt`,
// `getStorePrompt` / `saveStorePrompt`, the `/prompts` endpoints) is kept
// intentionally but is NOT operational — rows are empty, so `generateSEO`
// always falls through to its hardcoded fallbacks. The operational prompts
// live in generate.ts.

import { argosPool } from '../../../../../config/database';
import type { GenerateSeoOptions, ShopifyApiResponse } from '@argos/types';
import { log } from '../../../../../utils/log';

export async function getStorePrompt(
  storeId: number,
  promptType: string,
): Promise<ShopifyApiResponse> {
  try {
    const [rows]: any = await argosPool.query(
      'SELECT prompt_text FROM shopify_store_prompt WHERE store_id = ? AND prompt_type = ?',
      [storeId, promptType],
    );
    return { success: true, data: rows[0] || { prompt_text: '' } };
  } catch (error: any) {
    log.error('test-api-calls', 'Error fetching prompt:', error);
    return { success: false, error: { message: error.message } };
  }
}

export async function saveStorePrompt(
  storeId: number,
  promptType: string,
  promptText: string,
): Promise<ShopifyApiResponse> {
  try {
    // Get client_id from shopify_store first
    const [stores]: any = await argosPool.query(
      'SELECT client_id FROM shopify_store WHERE id = ?',
      [storeId],
    );
    const clientId = stores[0]?.client_id || null;

    await argosPool.query(
      `INSERT INTO shopify_store_prompt (store_id, client_id, prompt_type, prompt_text) 
         VALUES (?, ?, ?, ?) 
         ON DUPLICATE KEY UPDATE prompt_text = ?, updated_at = CURRENT_TIMESTAMP`,
      [storeId, clientId, promptType, promptText, promptText],
    );
    return { success: true };
  } catch (error: any) {
    log.error('test-api-calls', 'Error saving prompt:', error);
    return { success: false, error: { message: error.message } };
  }
}

export function buildGenerationContext(options?: GenerateSeoOptions): string {
  if (!options) return '';
  const lines: string[] = [];
  if (options.tone) lines.push(`Write in a ${options.tone} tone.`);
  // IMPORTANT: phrase audience/keywords as INSTRUCTIONS, not label:value
  // pairs. The old "Target audience: pump repair people" form caused the
  // model to stuff those exact words into every description verbatim.
  if (options.targetAudience) {
    lines.push(
      `Write for this audience: ${options.targetAudience}. Speak to the goals and benefits they care about — do NOT copy these words into the output verbatim.`,
    );
  }
  if (options.keywords && options.keywords.length > 0) {
    lines.push(
      `Weave these brand / priority terms in naturally only where they genuinely fit — never force them or list them out: ${options.keywords.join(', ')}.`,
    );
  }
  if (options.writingSample) {
    lines.push(
      `Match the voice of this writing sample (style only, not its literal content):\n"""\n${options.writingSample.slice(0, 800)}\n"""`,
    );
  }
  if (options.extraInfo) {
    lines.push(`Extra information:\n${options.extraInfo.slice(0, 800)}`);
  }

  // Rules-to-follow block — surfaces the dashboard's tooltip copy so the
  // LLM knows what problem each requested issue type represents and the
  // length / uniqueness constraints that apply. Deduped because several
  // labels resolve to the same rule text (e.g. the duplicate-metadata
  // variants). Kept in sync with the frontend `ISSUE_TOOLTIPS` map.
  if (options.issueTypes && options.issueTypes.length > 0) {
    const seen = new Set<string>();
    const ruleLines: string[] = [];
    for (const raw of options.issueTypes) {
      const key = String(raw).trim().toLowerCase();
      const rule = ISSUE_RULES[key];
      if (rule && !seen.has(rule)) {
        seen.add(rule);
        ruleLines.push(`- ${rule}`);
      }
    }
    if (ruleLines.length > 0) {
      lines.push(`Rules to follow:\n${ruleLines.join('\n')}`);
    }
  }

  if (lines.length === 0) return '';
  return `\nGeneration context:\n${lines.join('\n')}\n`;
}

/**
 * Rule-of-thumb explanations for every issue label the UI surfaces. Keyed
 * by the lowercase label so lookups are case/whitespace-tolerant. Several
 * labels intentionally map to the same text (e.g. duplicate-metadata
 * variants) — {@link buildGenerationContext} dedupes before rendering so
 * the LLM never sees the same sentence twice in one prompt.
 *
 * KEEP IN SYNC with the `ISSUE_TOOLTIPS` map on the frontend dashboard.
 */
const ISSUE_RULES: Record<string, string> = {
  'missing meta title':
    'This page has no meta title set. Search engines will use the page title instead, which is often too long or not optimised.',
  'missing meta description':
    'This page has no meta description set. Search engines will auto-generate a snippet, which may be irrelevant or cut off.',
  'missing all metadata':
    'This page has no meta title or meta description at all. It is completely invisible to search engines and will not appear in results.',
  'title too short or too long':
    'Meta titles should be between 50–60 characters. Shorter titles miss ranking opportunity. Longer titles get cut off in search results.',
  'description too short or too long':
    'Meta descriptions should be between 140–160 characters. Too short leaves value on the table. Too long gets truncated by Google.',
  'description exceeds character limit':
    'Meta descriptions should be between 140–160 characters. Too short leaves value on the table. Too long gets truncated by Google.',
  'duplicate metadata':
    'Two or more pages share the same meta title or description. This can confuse search engines and dilute your rankings.',
  'duplicate meta descriptions':
    'Two or more pages share the same meta title or description. This can confuse search engines and dilute your rankings.',
  'meta title present and optimised':
    'This page has a meta title that is unique and within the recommended length.',
  'meta description present and optimised':
    'This page has a meta description that is unique and within the recommended length.',
  'unique metadata across all sources':
    'This page has a meta title that is unique and within the recommended length.',
  'optimal title length':
    'This page has a meta title that is unique and within the recommended length.',
  'optimal description length':
    'This page has a meta description that is unique and within the recommended length.',
  'title matches product name exactly':
    'Two or more pages share the same meta title or description. This can confuse search engines and dilute your rankings.',
  'description too generic or repetitive':
    'Two or more pages share the same meta title or description. This can confuse search engines and dilute your rankings.',
  'keyword stuffing detected':
    'Two or more pages share the same meta title or description. This can confuse search engines and dilute your rankings.',
};
