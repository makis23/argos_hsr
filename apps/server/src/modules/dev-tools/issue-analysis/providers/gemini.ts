// apps/server/src/modules/dev-tools/issue-analysis/providers/gemini.ts
//
// Gemini through the official Google GenAI SDK, with a JSON response schema.

import { GoogleGenAI } from '@google/genai';
import type {
  IssueAnalysisModelOption,
  IssueAnalysisProviderAdapter,
  IssueAnalysisProviderRequest,
  IssueAnalysisProviderResult,
} from '@argos/types';
import env from '../../../../config/env';

let client: GoogleGenAI | null = null;
function getClient(): GoogleGenAI {
  if (!env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is not set on this server');
  client ??= new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  return client;
}

/** Not text models: image, speech, live audio, transcription, video, embeddings, agents. */
const NON_TEXT = /(image|tts|live|transcribe|audio|omni|embedding|robotics|computer-use|veo|lyria)/;
/**
 * The API still lists 1.x/2.x models, but Google limits them to accounts that used them before
 * and returns 404 "no longer available to new users" otherwise.
 */
const LEGACY = /^gemini-[12]\./;

/** 'gemini-3.1-pro-preview' → [3, 1]; aliases like 'gemini-pro-latest' sort last. */
function version(id: string): number[] {
  const match = id.match(/^gemini-(\d+)(?:\.(\d+))?/);
  return match ? [Number(match[1]), Number(match[2] ?? 0)] : [-1, -1];
}

async function listModels(): Promise<IssueAnalysisModelOption[]> {
  const models: IssueAnalysisModelOption[] = [];
  const pager = await getClient().models.list();
  for await (const model of pager) {
    const id = (model.name ?? '').replace(/^models\//, '');
    if (!id.startsWith('gemini') || !model.supportedActions?.includes('generateContent')) continue;
    if (NON_TEXT.test(id) || LEGACY.test(id)) continue;
    models.push({ id, label: model.displayName || id });
  }
  // Newest first, so the default pick is the current generation.
  return models.sort((a, b) => {
    const [am, an] = version(a.id);
    const [bm, bn] = version(b.id);
    return bm! - am! || bn! - an! || a.id.localeCompare(b.id);
  });
}

async function run(request: IssueAnalysisProviderRequest): Promise<IssueAnalysisProviderResult> {
  const response = await getClient().models.generateContent({
    model: request.model,
    contents: request.user,
    config: {
      systemInstruction: request.system,
      responseMimeType: 'application/json',
      responseJsonSchema: request.schema,
    },
  });

  const blocked = response.promptFeedback?.blockReason;
  if (blocked) throw new Error(`Gemini blocked the request (${blocked})`);
  const finish = response.candidates?.[0]?.finishReason;
  if (finish === 'MAX_TOKENS') throw new Error('Gemini hit its output limit before finishing the answer');
  if (finish && finish !== 'STOP') throw new Error(`Gemini stopped early (${finish})`);

  const usage = response.usageMetadata;
  const output = (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0);
  return {
    text: response.text ?? '',
    inputTokens: usage?.promptTokenCount ?? null,
    outputTokens: usage ? output : null,
  };
}

export const geminiProvider: IssueAnalysisProviderAdapter = {
  provider: 'gemini',
  label: 'Gemini',
  configured: () => !!env.GEMINI_API_KEY,
  listModels,
  run,
};
