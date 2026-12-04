// apps/server/src/modules/dev-tools/issue-analysis/providers/index.ts
//
// The model providers the Issue Analysis tool can call, and the prices used to estimate cost.

import type { IssueAnalysisModelPrice, IssueAnalysisProvider, IssueAnalysisProviderAdapter } from '@argos/types';
import { anthropicProvider } from './anthropic';
import { geminiProvider } from './gemini';
import { deepseekProvider } from './deepseek';

export const PROVIDERS: IssueAnalysisProviderAdapter[] = [anthropicProvider, geminiProvider, deepseekProvider];

export function getProvider(provider: IssueAnalysisProvider): IssueAnalysisProviderAdapter | undefined {
  return PROVIDERS.find((p) => p.provider === provider);
}

/**
 * List prices, USD per million tokens (standard tier, no caching). Models not listed get no
 * cost estimate (tokens are still stored). Update when prices change.
 * Claude: first-party API prices. Gemini: paid tier from ai.google.dev/gemini-api/docs/pricing.
 */
const PRICES: Record<string, IssueAnalysisModelPrice> = {
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-opus-5': { input: 5, output: 25 },
  'claude-opus-4-8': { input: 5, output: 25 },
  'claude-sonnet-5': { input: 2, output: 10 },
  'claude-sonnet-4-6': { input: 3, output: 15 },
  'claude-haiku-4-5': { input: 1, output: 5 },
  'gemini-3.1-pro-preview': { input: 2, output: 12, longContext: { above: 200_000, input: 4, output: 18 } },
};

export function estimateCost(model: string, inputTokens: number | null, outputTokens: number | null): number | null {
  const price = PRICES[model];
  if (!price || inputTokens === null || outputTokens === null) return null;
  const rate = price.longContext && inputTokens > price.longContext.above ? price.longContext : price;
  return (inputTokens * rate.input + outputTokens * rate.output) / 1_000_000;
}
