// apps/server/src/modules/dev-tools/issue-analysis/providers/deepseek.ts
//
// DeepSeek's hosted API over HTTP (it has no official Node SDK). JSON mode: the schema is
// described in the system prompt and the reply is parsed and checked by the runner.

import axios from 'axios';
import type {
  IssueAnalysisModelOption,
  IssueAnalysisProviderAdapter,
  IssueAnalysisProviderRequest,
  IssueAnalysisProviderResult,
} from '@argos/types';
import env from '../../../../config/env';

const BASE_URL = 'https://api.deepseek.com';
const TIMEOUT_MS = 10 * 60 * 1000;

function headers() {
  if (!env.DEEPSEEK_API_KEY) throw new Error('DEEPSEEK_API_KEY is not set on this server');
  return { Authorization: `Bearer ${env.DEEPSEEK_API_KEY}`, 'Content-Type': 'application/json' };
}

function describeError(error: any): Error {
  const status = error?.response?.status;
  const message = error?.response?.data?.error?.message ?? error?.message ?? String(error);
  return new Error(status ? `DeepSeek API ${status}: ${message}` : `DeepSeek: ${message}`);
}

async function listModels(): Promise<IssueAnalysisModelOption[]> {
  try {
    const { data } = await axios.get(`${BASE_URL}/models`, { headers: headers(), timeout: 30_000 });
    return (data?.data ?? []).map((m: { id: string }) => ({ id: m.id, label: m.id }));
  } catch (error) {
    throw describeError(error);
  }
}

async function run(request: IssueAnalysisProviderRequest): Promise<IssueAnalysisProviderResult> {
  let data: any;
  try {
    ({ data } = await axios.post(
      `${BASE_URL}/chat/completions`,
      {
        model: request.model,
        messages: [
          { role: 'system', content: request.system },
          { role: 'user', content: request.user },
        ],
        response_format: { type: 'json_object' },
        stream: false,
      },
      { headers: headers(), timeout: TIMEOUT_MS },
    ));
  } catch (error) {
    throw describeError(error);
  }

  const choice = data?.choices?.[0];
  if (choice?.finish_reason === 'length') throw new Error('DeepSeek hit its output limit before finishing the answer');
  if (choice?.finish_reason === 'content_filter') throw new Error('DeepSeek filtered the reply');

  return {
    text: choice?.message?.content ?? '',
    inputTokens: data?.usage?.prompt_tokens ?? null,
    outputTokens: data?.usage?.completion_tokens ?? null,
  };
}

export const deepseekProvider: IssueAnalysisProviderAdapter = {
  provider: 'deepseek',
  label: 'DeepSeek',
  configured: () => !!env.DEEPSEEK_API_KEY,
  listModels,
  run,
};
