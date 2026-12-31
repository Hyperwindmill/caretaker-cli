// OpenAI Responses API (`POST /v1/responses`), also spoken by xAI and other
// servers. OpenAI's newest models take function tools only here. Used without
// server state (`store: false`): the whole conversation goes with each request.

import {
  apiToolName,
  shortHash,
  toolNameFrom,
  type AssistantUsage,
  type ChatMessage,
  type SseEvent,
  type UserContentPart,
} from './provider.js';
import { effortOf } from './api_reasoning.js';
import type { Wire, WireRequest } from './wire.js';

type Item = { type?: string; [key: string]: any };

/** Optional fields that some models refuse: a model without reasoning, or an
 *  organization not verified, answers 400 to a summary request, and only the
 *  newest models know cache breakpoints. */
type Extra = 'summary' | 'breakpoint';

/** What each `<endpoint> <model>` has refused, so that it is asked only once. */
const refused = new Map<string, Set<Extra>>();

const REFUSALS: Record<Extra, RegExp> = {
  summary: /summar|unsupported[^.]*reasoning|reasoning[^.]*not supported/i,
  breakpoint: /breakpoint/i,
};

const isOpenAiHost = (endpoint: string): boolean => {
  try {
    return /(^|\.)openai\.com$/.test(new URL(endpoint).hostname);
  } catch {
    return false;
  }
};

/** The API refuses ids over 64 characters, which other providers can make. */
const callId = (id: string): string => (id.length > 64 ? `call_${shortHash(id)}` : id);

const userContent = (content: string | UserContentPart[]): string | Item[] =>
  typeof content === 'string'
    ? content
    : content.map((part) =>
        part.type === 'text'
          ? { type: 'input_text', text: part.text }
          : { type: 'input_image', image_url: part.image_url.url, detail: 'auto' },
      );

/** Conversation → input items. System messages are left to the caller. */
export function toResponsesInput(messages: ChatMessage[]): Item[] {
  const out: Item[] = [];
  for (const m of messages) {
    if (m.role === 'user') out.push({ role: 'user', content: userContent(m.content) });
    else if (m.role === 'tool') {
      out.push({ type: 'function_call_output', call_id: callId(m.tool_call_id), output: m.content });
    } else if (m.role === 'assistant') {
      if (m.replay) out.push(...(m.replay as Item[]));
      else {
        if (m.content?.trim()) out.push({ role: 'assistant', content: m.content });
        for (const tc of m.tool_calls ?? []) {
          out.push({
            type: 'function_call',
            call_id: callId(tc.id),
            name: apiToolName(tc.function.name),
            arguments: tc.function.arguments || '{}',
          });
        }
      }
    }
  }
  return out;
}

/** OpenAI caches by itself up to the end of a message. The breakpoint adds the
 *  end of the system prompt's stable part, which later user turns read back. */
function systemItems(req: WireRequest, openAi: boolean, breakpoint: boolean): Item[] {
  const text = req.messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n');
  if (!text.trim()) return [];
  // 'developer' is OpenAI's own name for it; the others document 'system'.
  if (!openAi) return [{ role: 'system', content: text }];
  const stable = req.stableSystem && text.startsWith(req.stableSystem) ? req.stableSystem : text;
  const rest = text.slice(stable.length);
  return [
    {
      role: 'developer',
      content: [
        {
          type: 'input_text',
          text: stable,
          ...(breakpoint ? { prompt_cache_breakpoint: { mode: 'explicit' } } : {}),
        },
        ...(rest ? [{ type: 'input_text', text: rest }] : []),
      ],
    },
  ];
}

const refusalKey = (endpoint: string, model: string) => `${endpoint} ${model}`;

function requestBody(req: WireRequest, endpoint: string): Record<string, unknown> {
  const no = refused.get(refusalKey(endpoint, req.model));
  const reasoning = {
    ...(no?.has('summary') ? {} : { summary: 'auto' }),
    ...(req.reasoning ? { effort: effortOf(req.reasoning) } : {}),
  };
  return {
    model: req.model,
    stream: true,
    store: false,
    ...(Object.keys(reasoning).length > 0 ? { reasoning } : {}),
    // Sends the requests of one conversation to the server that has its cache.
    ...(req.conversationId ? { prompt_cache_key: shortHash(req.conversationId) } : {}),
    ...(req.tools.length > 0
      ? {
          tools: req.tools.map(({ function: f }) => ({
            type: 'function',
            name: apiToolName(f.name),
            description: f.description,
            parameters: { type: 'object', ...f.parameters },
            // Left out, the API may rewrite the schema to its strict form.
            strict: false,
          })),
        }
      : {}),
    input: [
      ...systemItems(req, isOpenAiHost(endpoint), !no?.has('breakpoint')),
      ...toResponsesInput(req.messages),
    ],
  };
}

/** The items of a turn as the next request gives them back. They go unchanged,
 *  unless the server kept the reasoning to itself: without its encrypted
 *  content it cannot be found again, nor can what refers to it by id. */
function replayItems(items: Item[]): Item[] {
  if (items.every((it) => it.type !== 'reasoning' || it.encrypted_content)) return items;
  return items.filter((it) => it.type !== 'reasoning').map(({ id: _id, ...it }) => it);
}

function parser({ tools }: Pick<WireRequest, 'tools'>): (line: string) => SseEvent[] {
  const items = new Map<number, Item>();
  /** Calls whose arguments have been given out already. */
  const withArgs = new Set<number>();
  let wroteText = false;
  let wroteThinking = false;

  const usageOf = (u: any): SseEvent[] => {
    if (!u) return [];
    const cacheRead = u.input_tokens_details?.cached_tokens ?? 0;
    const cacheWrite = u.input_tokens_details?.cache_write_tokens ?? 0;
    const usage: AssistantUsage = {
      input: Math.max(0, (u.input_tokens ?? 0) - cacheRead - cacheWrite),
      output: u.output_tokens ?? 0,
    };
    if (cacheRead) usage.cacheRead = cacheRead;
    if (cacheWrite) usage.cacheWrite = cacheWrite;
    const reasoning = u.output_tokens_details?.reasoning_tokens;
    if (reasoning) usage.reasoning = reasoning;
    return [{ kind: 'usage', usage }];
  };

  return (line) => {
    if (!line.startsWith('data:')) return [];
    let e: any;
    try {
      e = JSON.parse(line.slice(5));
    } catch {
      return [];
    }
    const index: number = e?.output_index ?? 0;
    switch (e?.type) {
      case 'response.output_item.added':
        if (e.item?.type === 'function_call') {
          return [{ kind: 'tool_call_delta', index, id: e.item.call_id, name: toolNameFrom(e.item.name, tools) }];
        }
        // A remark before the work and the answer are two messages.
        if (e.item?.type === 'message' && wroteText) return [{ kind: 'content', text: '\n\n' }];
        if (e.item?.type === 'reasoning' && wroteThinking) return [{ kind: 'thinking', text: '\n\n' }];
        return [];
      case 'response.output_text.delta':
      case 'response.refusal.delta':
        if (!e.delta) return [];
        wroteText = true;
        return [{ kind: 'content', text: e.delta }];
      case 'response.reasoning_summary_part.added':
        return e.summary_index > 0 ? [{ kind: 'thinking', text: '\n\n' }] : [];
      case 'response.reasoning_summary_text.delta':
      case 'response.reasoning_text.delta':
        if (!e.delta) return [];
        wroteThinking = true;
        return [{ kind: 'thinking', text: e.delta }];
      case 'response.function_call_arguments.delta':
        if (!e.delta) return [];
        withArgs.add(index);
        return [{ kind: 'tool_call_delta', index, argumentsDelta: e.delta }];
      case 'response.output_item.done': {
        const item: Item = e.item ?? {};
        items.set(index, item);
        if (item.type !== 'function_call') return [];
        // xAI gives a call whole, with no deltas.
        const argumentsDelta = withArgs.has(index) ? undefined : item.arguments;
        const name = toolNameFrom(item.name, tools);
        return [{ kind: 'tool_call_delta', index, id: item.call_id, name, argumentsDelta }];
      }
      case 'response.completed': {
        const content = [...items.entries()].sort(([a], [b]) => a - b).map(([, it]) => it);
        return [
          ...usageOf(e.response?.usage),
          ...(content.length > 0 ? [{ kind: 'replay' as const, content: replayItems(content) }] : []),
          { kind: 'done' },
        ];
      }
      case 'response.incomplete': {
        const reason = e.response?.incomplete_details?.reason ?? 'incomplete';
        if (reason === 'content_filter') {
          return [{ kind: 'error', message: 'the answer was stopped by the content filter' }];
        }
        return [...usageOf(e.response?.usage), { kind: 'finish', reason }, { kind: 'done' }];
      }
      case 'response.failed':
        return [{ kind: 'error', message: e.response?.error?.message ?? 'the response failed' }];
      case 'error':
        return [{ kind: 'error', message: e.message ?? e.error?.message ?? 'the stream reported an error' }];
      default:
        return [];
    }
  };
}

export const responsesWire: Wire = {
  path: '/responses',
  modelsPath: '/models',
  headers: ({ apiKey }): Record<string, string> => (apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
  body: (req, { endpoint }) => requestBody(req, endpoint),
  retryBody: (status, error, req, { endpoint }) => {
    if (status !== 400) return null;
    const key = refusalKey(endpoint, req.model);
    const no = refused.get(key) ?? new Set<Extra>();
    const found = (Object.keys(REFUSALS) as Extra[]).filter((x) => !no.has(x) && REFUSALS[x].test(error));
    if (found.length === 0) return null;
    refused.set(key, new Set([...no, ...found]));
    return requestBody(req, endpoint);
  },
  parser,
  thinkTags: false,
  plainBody: ({ model, messages }) => ({ model, store: false, input: toResponsesInput(messages) }),
  plainText: (json) =>
    (Array.isArray(json?.output) ? (json.output as Item[]) : [])
      .filter((it) => it.type === 'message')
      .flatMap((it) => (it.content ?? []) as Item[])
      .filter((c) => c.type === 'output_text')
      .map((c) => c.text)
      .join(''),
};
