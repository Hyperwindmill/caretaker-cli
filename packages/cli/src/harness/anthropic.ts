// Anthropic Messages API (`POST /v1/messages`), also spoken by Ollama and
// other servers. Translates the loop's chat-completions shape both ways.

import { resolveClaudeOutputLimit } from './model_limits.js';
import type { AssistantUsage, ChatMessage, SseEvent, UserContentPart } from './provider.js';
import type { Wire, WireRequest } from './wire.js';

type Block = { type: string; [key: string]: any };
type AnthropicMessage = { role: 'user' | 'assistant'; content: Block[] };

/** `max_tokens` is required. Used for a model models.dev does not know: every
 *  Claude model from 4 on accepts it. */
const DEFAULT_MAX_TOKENS = 32_000;

const CACHE = { cache_control: { type: 'ephemeral' } };

/** `<endpoint> <model>` pairs that refused adaptive thinking (Claude models
 *  before 4.6), so that only their first request is sent twice. */
const noThinking = new Set<string>();

const isAnthropicHost = (endpoint: string): boolean => {
  try {
    return /(^|\.)anthropic\.com$/.test(new URL(endpoint).hostname);
  } catch {
    return false;
  }
};

/** Ids made by other providers can hold characters this API refuses. */
const toolId = (id: string): string => id.replace(/[^a-zA-Z0-9_-]/g, '_');

/** The API refuses blank text blocks. */
const textBlocks = (text: string | null): Block[] => (text?.trim() ? [{ type: 'text', text }] : []);

function parseArgs(json: string): unknown {
  try {
    const args = json ? JSON.parse(json) : {};
    return args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  } catch {
    return {};
  }
}

function userBlocks(content: string | UserContentPart[]): Block[] {
  if (typeof content === 'string') return textBlocks(content);
  return content.flatMap((part): Block[] => {
    if (part.type === 'text') return textBlocks(part.text);
    const m = /^data:(image\/(?:png|jpeg|gif|webp));base64,(.*)$/s.exec(part.image_url.url);
    if (!m) return [{ type: 'text', text: '[image in a format this model cannot read]' }];
    return [{ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } }];
  });
}

function assistantBlocks(m: Extract<ChatMessage, { role: 'assistant' }>): Block[] {
  if (m.replay) return m.replay as Block[];
  return [
    ...textBlocks(m.content),
    ...(m.tool_calls ?? []).map((tc) => ({
      type: 'tool_use',
      id: toolId(tc.id),
      name: tc.function.name,
      input: parseArgs(tc.function.arguments),
    })),
  ];
}

/** Conversation → alternating messages, with the results of an assistant turn's
 *  tool calls all in the user message right after it, before anything else. */
export function toAnthropicMessages(messages: ChatMessage[]): AnthropicMessage[] {
  const out: AnthropicMessage[] = [];
  const push = (role: AnthropicMessage['role'], blocks: Block[]) => {
    if (blocks.length === 0) return;
    const last = out[out.length - 1];
    if (last?.role === role) last.content.push(...blocks);
    else out.push({ role, content: [...blocks] });
  };
  for (const m of messages) {
    if (m.role === 'user') push('user', userBlocks(m.content));
    else if (m.role === 'assistant') push('assistant', assistantBlocks(m));
    else if (m.role === 'tool') {
      push('user', [{ type: 'tool_result', tool_use_id: toolId(m.tool_call_id), content: m.content }]);
    }
  }
  // A task's history can start with the notes of its agent.
  if (out[0]?.role === 'assistant') {
    out.unshift({ role: 'user', content: [{ type: 'text', text: '(earlier conversation)' }] });
  }
  for (let i = 0; i < out.length; i++) {
    if (out[i].role !== 'assistant') continue;
    const calls = out[i].content.filter((b) => b.type === 'tool_use').map((b) => b.id as string);
    if (calls.length === 0) continue;
    if (!out[i + 1]) out.push({ role: 'user', content: [] });
    const next = out[i + 1];
    const results = next.content.filter((b) => b.type === 'tool_result');
    // A run killed while a tool was working left its call without a result.
    for (const id of calls) {
      if (!results.some((r) => r.tool_use_id === id)) {
        results.push({ type: 'tool_result', tool_use_id: id, content: 'Error: interrupted', is_error: true });
      }
    }
    next.content = [...results, ...next.content.filter((b) => b.type !== 'tool_result')];
  }
  return out;
}

/** Two cache marks: the stable part of the system prompt (which covers the
 *  tools, rendered before it) and the end of the conversation, that the next
 *  step of the same run reads back. */
function requestBody(req: WireRequest, thinking: boolean): Record<string, unknown> {
  const systemText = req.messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n');
  const stable = req.stableSystem && systemText.startsWith(req.stableSystem) ? req.stableSystem : systemText;
  const system: Block[] = [
    ...textBlocks(stable).map((b) => ({ ...b, ...CACHE })),
    ...textBlocks(systemText.slice(stable.length)),
  ];
  const messages = toAnthropicMessages(req.messages);
  const last = messages[messages.length - 1]?.content;
  // A copy: the block may be one the conversation keeps.
  if (last) last[last.length - 1] = { ...last[last.length - 1], ...CACHE };
  return {
    model: req.model,
    max_tokens: resolveClaudeOutputLimit(req.model) ?? DEFAULT_MAX_TOKENS,
    stream: true,
    ...(thinking ? { thinking: { type: 'adaptive', display: 'summarized' } } : {}),
    ...(system.length > 0 ? { system } : {}),
    ...(req.tools.length > 0
      ? {
          tools: req.tools.map(({ function: f }) => ({
            name: f.name,
            description: f.description,
            input_schema: { type: 'object', ...f.parameters },
          })),
        }
      : {}),
    messages,
  };
}

/** The events of one response. The complete turn comes out at the end as a
 *  `replay` event: the API wants its thinking blocks back, signatures included,
 *  while the run goes on. */
function parser(): (line: string) => SseEvent[] {
  const blocks = new Map<number, Block>();
  const inputs = new Map<number, string>();
  const usage: Record<string, number> = {};

  const readUsage = (u: any) => {
    for (const [key, n] of Object.entries(u ?? {})) if (typeof n === 'number') usage[key] = n;
  };

  return (line) => {
    if (!line.startsWith('data:')) return [];
    let e: any;
    try {
      e = JSON.parse(line.slice(5));
    } catch {
      return [];
    }
    switch (e?.type) {
      case 'message_start':
        readUsage(e.message?.usage);
        return [];
      case 'content_block_start': {
        const block: Block = { ...e.content_block };
        blocks.set(e.index, block);
        if (block.type === 'tool_use') {
          return [{ kind: 'tool_call_delta', index: e.index, id: block.id, name: block.name }];
        }
        if (block.type === 'text' && block.text) return [{ kind: 'content', text: block.text }];
        if (block.type === 'thinking' && block.thinking) return [{ kind: 'thinking', text: block.thinking }];
        return [];
      }
      case 'content_block_delta': {
        const block = blocks.get(e.index);
        const d = e.delta;
        if (!block || !d) return [];
        if (d.type === 'text_delta' && d.text) {
          block.text = (block.text ?? '') + d.text;
          return [{ kind: 'content', text: d.text }];
        }
        if (d.type === 'thinking_delta' && d.thinking) {
          block.thinking = (block.thinking ?? '') + d.thinking;
          return [{ kind: 'thinking', text: d.thinking }];
        }
        if (d.type === 'signature_delta') block.signature = (block.signature ?? '') + d.signature;
        if (d.type === 'input_json_delta' && d.partial_json) {
          inputs.set(e.index, (inputs.get(e.index) ?? '') + d.partial_json);
          return [{ kind: 'tool_call_delta', index: e.index, argumentsDelta: d.partial_json }];
        }
        return [];
      }
      case 'content_block_stop': {
        const block = blocks.get(e.index);
        if (block?.type !== 'tool_use') return [];
        const json = inputs.get(e.index);
        if (json !== undefined) {
          block.input = parseArgs(json);
          return [];
        }
        // Some servers give the whole input with the start of the block.
        block.input ??= {};
        return [{ kind: 'tool_call_delta', index: e.index, argumentsDelta: JSON.stringify(block.input) }];
      }
      case 'message_delta':
        readUsage(e.usage);
        if (e.delta?.stop_reason === 'refusal') {
          const why = e.delta.stop_details?.explanation;
          return [{ kind: 'error', message: `the model declined to answer${why ? `: ${why}` : ''}` }];
        }
        return e.delta?.stop_reason ? [{ kind: 'finish', reason: e.delta.stop_reason }] : [];
      case 'message_stop': {
        const total: AssistantUsage = { input: usage.input_tokens ?? 0, output: usage.output_tokens ?? 0 };
        if (usage.cache_read_input_tokens) total.cacheRead = usage.cache_read_input_tokens;
        if (usage.cache_creation_input_tokens) total.cacheWrite = usage.cache_creation_input_tokens;
        const content = [...blocks.entries()]
          .sort(([a], [b]) => a - b)
          .map(([, b]) => (b.type === 'tool_use' ? { ...b, id: toolId(b.id), input: b.input ?? {} } : b))
          .filter((b) => b.type !== 'text' || b.text?.trim());
        return [{ kind: 'usage', usage: total }, { kind: 'replay', content }, { kind: 'done' }];
      }
      case 'error':
        return [{ kind: 'error', message: e.error?.message ?? 'the stream reported an error' }];
      default:
        return [];
    }
  };
}

export const anthropicWire: Wire = {
  path: '/messages',
  modelsPath: '/models?limit=1000',
  headers: ({ endpoint, apiKey }) => ({
    'anthropic-version': '2023-06-01',
    ...(apiKey ? { 'x-api-key': apiKey } : {}),
    // Ollama Cloud and others that speak this format take the key only here.
    ...(apiKey && !isAnthropicHost(endpoint) ? { Authorization: `Bearer ${apiKey}` } : {}),
  }),
  body: (req, { endpoint }) => requestBody(req, !noThinking.has(`${endpoint} ${req.model}`)),
  retryBody: (status, error, req, { endpoint }) => {
    const key = `${endpoint} ${req.model}`;
    // A complaint about a thinking block's signature is another matter.
    if (status !== 400 || !/thinking/i.test(error) || /signature/i.test(error) || noThinking.has(key)) return null;
    noThinking.add(key);
    return requestBody(req, false);
  },
  parser,
  plainBody: ({ model, messages }) => ({ model, max_tokens: 4096, messages: toAnthropicMessages(messages) }),
  plainText: (json) =>
    (Array.isArray(json?.content) ? (json.content as Block[]) : [])
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join(''),
};
