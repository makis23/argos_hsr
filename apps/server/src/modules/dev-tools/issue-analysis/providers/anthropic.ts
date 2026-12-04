// apps/server/src/modules/dev-tools/issue-analysis/providers/anthropic.ts
//
// Claude through the official Anthropic SDK. Structured JSON output via output_config.format.
// Current models get adaptive thinking at effort "high"; Haiku 4.5 and older take neither.
// No server-side refusal fallback: a comparison run must be answered by the model it names.

import Anthropic from '@anthropic-ai/sdk';
import type {
  IssueAnalysisModelOption,
  IssueAnalysisProviderAdapter,
  IssueAnalysisProviderRequest,
  IssueAnalysisProviderResult,
} from '@argos/types';
import env from '../../../../config/env';

/** Models without adaptive thinking or effort. */
const LEGACY_MODEL = /^claude-(haiku-4-5|sonnet-4-5|opus-4-5|opus-4-1|opus-4-0|sonnet-4-0|3)/;

let client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set on this server');
  client ??= new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  return client;
}

async function listModels(): Promise<IssueAnalysisModelOption[]> {
  const models: IssueAnalysisModelOption[] = [];
  for await (const model of getClient().models.list()) {
    models.push({ id: model.id, label: model.display_name || model.id });
  }
  return models;
}

async function run(request: IssueAnalysisProviderRequest): Promise<IssueAnalysisProviderResult> {
  const legacy = LEGACY_MODEL.test(request.model);
  const format = { type: 'json_schema' as const, schema: request.schema };

  // Streaming, so a long adaptive-thinking turn doesn't hit an HTTP timeout.
  const message = await getClient()
    .messages.stream({
      model: request.model,
      max_tokens: 32000,
      system: request.system,
      messages: [{ role: 'user', content: request.user }],
      ...(legacy
        ? { output_config: { format } }
        : { thinking: { type: 'adaptive' as const }, output_config: { format, effort: 'high' as const } }),
    })
    .finalMessage();

  if (message.stop_reason === 'refusal') {
    const category = message.stop_details?.category ?? 'unspecified';
    throw new Error(`Claude declined the request (category: ${category})`);
  }
  if (message.stop_reason === 'max_tokens') {
    throw new Error('Claude hit max_tokens before finishing the answer');
  }

  const text = message.content
    .filter((block): block is Anthropic.TextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('');

  return {
    text,
    inputTokens: message.usage.input_tokens,
    outputTokens: message.usage.output_tokens,
  };
}

export const anthropicProvider: IssueAnalysisProviderAdapter = {
  provider: 'anthropic',
  label: 'Claude',
  configured: () => !!env.ANTHROPIC_API_KEY,
  listModels,
  run,
};
