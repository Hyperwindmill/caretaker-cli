// The HTTP formats the native loop can speak. The loop, the tools and the
// session store know one shape only, the OpenAI chat-completions one
// (`ChatMessage`, `SseEvent`); a wire translates it to and from a provider's
// API. Adding a format means adding a wire here, nothing else changes.

import type { ProviderConfig } from '../types.js';
import { anthropicWire } from './anthropic.js';
import { effortOf } from './api_reasoning.js';
import { responsesWire } from './responses.js';
import {
  buildRequestBody,
  chatCompletionsParser,
  shortHash,
  type ChatMessage,
  type OpenAiFunctionTool,
  type SseEvent,
} from './provider.js';

export interface WireRequest {
  model: string;
  messages: ChatMessage[];
  tools: OpenAiFunctionTool[];
  /** The leading part of the system prompt that does not change from one user
   *  turn to the next, for the formats that mark what to cache. */
  stableSystem?: string;
  /** The same for every request of a conversation, for the formats that use it
   *  to find the cache again. */
  conversationId?: string;
  /** The reasoning level, one of the model's own (api_reasoning.ts). */
  reasoning?: string;
}

type Endpoint = Pick<ProviderConfig, 'endpoint' | 'apiKey'>;

export interface Wire {
  /** Path of the generation call, after `/v1`. */
  path: string;
  /** Path of the model list, after `/v1`. */
  modelsPath: string;
  headers(provider: Endpoint): Record<string, string>;
  /** Body of a streamed request. */
  body(req: WireRequest, provider: Endpoint): unknown;
  /** The body to send again after a refusal the format knows how to get around,
   *  or null. Asked after each refusal, so it must end up answering null. */
  retryBody?(status: number, error: string, req: WireRequest, provider: Endpoint): unknown;
  /** A parser for one response: it is called with each line of the stream. */
  parser(req: Pick<WireRequest, 'tools'>): (line: string) => SseEvent[];
  /** Whether models can write their thinking in the text, as `<think>` tags. */
  thinkTags: boolean;
  /** A short request without streaming nor tools. */
  plainBody(req: { model: string; messages: ChatMessage[] }): unknown;
  /** The text of its answer. */
  plainText(json: any): string | undefined;
}

const isOpenRouter = (endpoint: string) => /^https?:\/\/openrouter\.ai(:\d+)?(\/|$)/i.test(endpoint.trim());

function effortFields({ reasoning }: WireRequest, endpoint: string): Record<string, unknown> {
  if (!reasoning) return {};
  const effort = effortOf(reasoning);
  return isOpenRouter(endpoint) ? { reasoning: { effort } } : { reasoning_effort: effort };
}

/** OpenRouter's own fields: caching has to be asked for with Claude models (the
 *  others do it by themselves), and the id keeps a conversation on the server
 *  that has its cache. */
function openRouterFields(req: WireRequest, endpoint: string): Record<string, unknown> {
  if (!isOpenRouter(endpoint)) return {};
  return {
    ...(req.conversationId ? { session_id: shortHash(req.conversationId) } : {}),
    ...(/^~?anthropic\//.test(req.model) ? { cache_control: { type: 'ephemeral' } } : {}),
  };
}

const openAiWire: Wire = {
  path: '/chat/completions',
  modelsPath: '/models',
  headers: ({ apiKey }): Record<string, string> => (apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
  body: (req, { endpoint }) => ({
    ...buildRequestBody(req),
    ...effortFields(req, endpoint),
    ...openRouterFields(req, endpoint),
  }),
  parser: () => chatCompletionsParser(),
  thinkTags: true,
  plainBody: ({ model, messages }) => ({ model, stream: false, messages }),
  plainText: (json) => json?.choices?.[0]?.message?.content,
};

export function wireFor(type: ProviderConfig['type']): Wire {
  if (type === 'anthropic') return anthropicWire;
  return type === 'openai-responses' ? responsesWire : openAiWire;
}

/** `endpoint` is a base URL, with or without its final `/v1`. Google's
 *  (`…/v1beta/openai`) has its version inside. */
export function apiUrl(endpoint: string, path: string): string {
  const base = endpoint.trim().replace(/\/+$/, '').replace(/\/v1$/, '');
  return /\/v\d+\w*\/openai$/.test(base) ? `${base}${path}` : `${base}/v1${path}`;
}
