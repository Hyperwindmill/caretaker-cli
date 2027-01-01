// Ported from caretaker server's src/runner/openai_style.ts.
// Only the OpenAI-compatible streaming primitives — no DB, no MCP, no plugins.

import { createHash } from 'node:crypto';
import { ThinkTagSplitter } from './think_tag_splitter.js';

export type AssistantUsage = {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
  reasoning?: number;
};

export interface OpenAiFunctionTool {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export type TextContentPart = { type: 'text'; text: string };
export type ImageContentPart = { type: 'image_url'; image_url: { url: string } };
export type UserContentPart = TextContentPart | ImageContentPart;

export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | UserContentPart[] }
  | {
      role: 'assistant';
      content: string | null;
      tool_calls?: Array<{
        id: string;
        type: 'function';
        function: { name: string; arguments: string };
        /** What the provider attached to the call and wants back while the run
         *  goes on (Gemini's thought signature). Never saved, like `replay`. */
        extra_content?: unknown;
      }>;
      /** The turn as the provider sent it, for the wires that must give it back
       *  unchanged (Anthropic's signed thinking). Set only by the run that
       *  received it: never saved, so a later run replays plain text and calls. */
      replay?: unknown[];
      /** OpenRouter's reasoning blocks, given back while the run goes on so that
       *  the model continues from them. Never saved either. */
      reasoning_details?: unknown[];
    }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface ChatCompletionsRequest {
  model: string;
  messages: ChatMessage[];
  stream: true;
  stream_options: { include_usage: true };
  tools?: OpenAiFunctionTool[];
}

export function buildRequestBody(params: {
  messages: ChatMessage[];
  tools: OpenAiFunctionTool[];
  model: string;
}): ChatCompletionsRequest {
  const body: ChatCompletionsRequest = {
    model: params.model,
    messages: params.messages,
    stream: true,
    stream_options: { include_usage: true },
  };
  if (params.tools.length > 0) body.tools = params.tools;
  return body;
}

export type SseEvent =
  | { kind: 'content'; text: string }
  | { kind: 'thinking'; text: string }
  | {
      kind: 'tool_call_delta';
      index: number;
      id?: string;
      name?: string;
      argumentsDelta?: string;
      extra?: unknown;
    }
  | { kind: 'finish'; reason: string }
  | { kind: 'usage'; usage: AssistantUsage }
  | { kind: 'replay'; content: unknown[] }
  /** All the blocks so far: each event replaces the one before. */
  | { kind: 'reasoning_details'; details: unknown[] }
  | { kind: 'error'; message: string }
  | { kind: 'done' };

/** A tool's name as the native APIs accept it: letters, digits, `_` and `-`, up
 *  to 128 characters. An MCP server can have any name for its tools. */
export function apiToolName(name: string): string {
  if (/^[a-zA-Z0-9_-]{1,128}$/.test(name)) return name;
  const tag = createHash('sha256').update(name).digest('hex').slice(0, 8);
  return `${name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 119)}_${tag}`;
}

/** The tool a model called by its `apiToolName`. */
export function toolNameFrom(apiName: string, tools: OpenAiFunctionTool[]): string {
  return tools.find((t) => apiToolName(t.function.name) === apiName)?.function.name ?? apiName;
}

/** For the ids a provider gets only to recognise a conversation. A session id
 *  can name a Telegram chat, so it is not sent as it is. */
export const shortHash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 32);

/** Parse a single SSE line from an OpenAI-compatible chat completions stream. */
export function parseSseChunk(rawLine: string): SseEvent[] {
  const line = rawLine.trimEnd();
  if (!line) return [];
  if (!line.startsWith('data:')) return [];
  const payload = line.slice(5).trim();
  if (payload === '[DONE]') return [{ kind: 'done' }];
  if (!payload) return [];

  let obj: any;
  try {
    obj = JSON.parse(payload);
  } catch {
    return [];
  }

  // OpenRouter reports a failure after the first token this way, with status 200.
  if (obj?.error) {
    const { error } = obj;
    const message = typeof error === 'string' ? error : error.message;
    return [{ kind: 'error', message: message || 'the stream reported an error' }];
  }

  const events: SseEvent[] = [];

  if (obj && typeof obj === 'object' && obj.usage && typeof obj.usage === 'object') {
    const u = obj.usage;
    const cacheRead =
      typeof u.cache_read_input_tokens === 'number'
        ? u.cache_read_input_tokens
        : typeof u.prompt_tokens_details?.cached_tokens === 'number'
          ? u.prompt_tokens_details.cached_tokens
          : undefined;
    const cacheWrite =
      typeof u.cache_creation_input_tokens === 'number'
        ? u.cache_creation_input_tokens
        : typeof u.prompt_tokens_details?.cache_write_tokens === 'number'
          ? u.prompt_tokens_details.cache_write_tokens
          : undefined;
    const reasoning =
      typeof u.completion_tokens_details?.reasoning_tokens === 'number'
        ? u.completion_tokens_details.reasoning_tokens
        : undefined;
    const promptTokens = typeof u.prompt_tokens === 'number' ? u.prompt_tokens : 0;
    const completion = typeof u.completion_tokens === 'number' ? u.completion_tokens : 0;
    const input = Math.max(0, promptTokens - (cacheRead ?? 0) - (cacheWrite ?? 0));
    const usage: AssistantUsage = { input, output: completion };
    if (cacheRead !== undefined) usage.cacheRead = cacheRead;
    if (cacheWrite !== undefined) usage.cacheWrite = cacheWrite;
    if (reasoning !== undefined) usage.reasoning = reasoning;
    events.push({ kind: 'usage', usage });
  }

  const choice = obj?.choices?.[0];
  if (!choice) return events;

  const delta = choice.delta ?? {};

  if (typeof delta.content === 'string' && delta.content.length > 0) {
    events.push({ kind: 'content', text: delta.content });
  }
  if (typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0) {
    events.push({ kind: 'thinking', text: delta.reasoning_content });
  } else if (typeof delta.reasoning === 'string' && delta.reasoning.length > 0) {
    events.push({ kind: 'thinking', text: delta.reasoning });
  }
  if (Array.isArray(delta.reasoning_details) && delta.reasoning_details.length > 0) {
    events.push({ kind: 'reasoning_details', details: delta.reasoning_details });
  }
  if (Array.isArray(delta.tool_calls)) {
    for (const tc of delta.tool_calls) {
      events.push({
        kind: 'tool_call_delta',
        index: typeof tc.index === 'number' ? tc.index : 0,
        id: typeof tc.id === 'string' ? tc.id : undefined,
        name: typeof tc?.function?.name === 'string' ? tc.function.name : undefined,
        argumentsDelta:
          typeof tc?.function?.arguments === 'string' ? tc.function.arguments : undefined,
        ...(tc.extra_content ? { extra: tc.extra_content } : {}),
      });
    }
  }
  if (typeof choice.finish_reason === 'string') {
    events.push({ kind: 'finish', reason: choice.finish_reason });
  }
  return events;
}

const isWholeJson = (text: string): boolean => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};

/** Adds the pieces of a chunk to the reasoning blocks: a text arrives in many
 *  pieces, its signature with or after the last. The order must not change. */
function addReasoning(blocks: any[], pieces: any[]): void {
  for (const piece of pieces) {
    const last = blocks[blocks.length - 1];
    const key = piece?.type === 'reasoning.text' ? 'text' : piece?.type === 'reasoning.summary' ? 'summary' : null;
    const continues = key && last?.type === piece.type && last.index === piece.index;
    // Without an index, a signature is what ends a block.
    if (!continues || (piece.index === undefined && last.signature && piece[key])) {
      blocks.push({ ...piece });
      continue;
    }
    for (const [field, value] of Object.entries(piece)) {
      if (field === key) last[key] = (last[key] ?? '') + (value ?? '');
      else if (value !== null && value !== undefined) last[field] = value;
    }
  }
}

/** `parseSseChunk` for one whole response. Gemini gives parallel calls the same
 *  index, or none: a named call that is not the one at its index is another. */
export function chatCompletionsParser(): (line: string) => SseEvent[] {
  type Call = { slot: number; id?: string; args: string };
  const current = new Map<number, Call>();
  let slots = 0;
  const reasoning: unknown[] = [];
  return (line) =>
    parseSseChunk(line).map((evt) => {
      if (evt.kind === 'reasoning_details') {
        addReasoning(reasoning, evt.details);
        return { ...evt, details: reasoning };
      }
      if (evt.kind !== 'tool_call_delta') return evt;
      let call = current.get(evt.index);
      const another =
        call && evt.name && (evt.id && call.id ? evt.id !== call.id : !evt.id && !call.id && isWholeJson(call.args));
      if (!call || another) {
        call = { slot: slots++, args: '' };
        current.set(evt.index, call);
      }
      call.id ??= evt.id || undefined;
      call.args += evt.argumentsDelta ?? '';
      return { ...evt, index: call.slot };
    });
}

export async function readStream(
  response: Response,
  onEvent: (e: SseEvent) => void,
  parse: (line: string) => SseEvent[] = parseSseChunk,
  /** Off for the formats that have thinking of their own: there the tag is text. */
  thinkTags = true,
): Promise<void> {
  if (!response.body) return;
  const reader = response.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  // Intercept `content` events to split inline `<think>...</think>` tags into thinking events.
  const splitter = new ThinkTagSplitter();
  const dispatch = (evt: SseEvent) => {
    if (evt.kind === 'content' && thinkTags) {
      for (const s of splitter.push(evt.text)) onEvent(s);
    } else {
      onEvent(evt);
    }
  };
  let streamErrored = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        for (const evt of parse(line)) dispatch(evt);
      }
    }
    if (buf.length > 0) {
      for (const evt of parse(buf)) dispatch(evt);
    }
  } catch (err) {
    streamErrored = true;
    throw err;
  } finally {
    if (!streamErrored) {
      for (const s of splitter.flush()) onEvent(s);
    }
    // Nobody reads the rest: without this the server would go on writing it.
    if (streamErrored) void reader.cancel().catch(() => {});
    try {
      reader.releaseLock();
    } catch {
      /* already released */
    }
  }
}
