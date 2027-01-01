// How many tokens a model can be sent. The same model has other limits at another
// provider, so the server that runs it is asked first; models.dev comes after it,
// for that provider first.

import type { ProviderConfig } from '../types.js';
import { getJson, isHost, type Endpoint } from './api_reasoning.js';
import { catalogWindow } from './model_limits.js';
import { apiUrl } from './wire.js';

const positive = (n: unknown): number | null => (typeof n === 'number' && n > 0 ? n : null);

/** What was found, and for how long it holds when that is not the usual time. */
type Found = { size: number | null; ms?: number };

const KEEP_MS = 10 * 60_000;
/** Ollama can load a model again with another size. */
const LOADED_MS = 60_000;
const RETRY_MS = 30_000;

/** What a server says of its models: OpenRouter and others, Groq, vLLM. */
async function listedWindow(provider: Endpoint, model: string): Promise<number | null> {
  const json = await getJson(apiUrl(provider.endpoint, '/models'), provider);
  const all: any[] = Array.isArray(json?.data) ? json.data : [];
  // OpenRouter's `:nitro` and the like choose the server, not the model.
  const found = all.find((m) => m?.id === model) ?? all.find((m) => m?.id === model.replace(/:[^:/]+$/, ''));
  const sizes = [found?.context_length, found?.top_provider?.context_length, found?.context_window, found?.max_model_len];
  const known = sizes.flatMap((n) => positive(n) ?? []);
  return known.length > 0 ? Math.min(...known) : null;
}

/** Null when the server is not Ollama. A local one gives a model the room it was
 *  loaded with, often much less than the model's own. */
async function ollamaWindow(provider: Endpoint, model: string): Promise<Found | null> {
  const base = provider.endpoint.trim().replace(/\/+$/, '').replace(/\/v1$/, '');
  const show = await getJson(`${base}/api/show`, provider, { model });
  if (!show?.model_info) return null;
  const own = positive(Object.entries(show.model_info).find(([key]) => key.endsWith('.context_length'))?.[1]);
  if (/[-:]cloud$/.test(model) || isHost(provider.endpoint, /(^|\.)ollama\.com$/)) return { size: own };

  const ps = await getJson(`${base}/api/ps`, provider).catch(() => null);
  const names = [model, `${model}:latest`];
  const loaded = (Array.isArray(ps?.models) ? ps.models : []).find((m: any) => names.includes(m?.model) || names.includes(m?.name));
  const given = positive(loaded?.context_length);
  if (given) return { size: given, ms: LOADED_MS };
  const set = positive(Number(/^\s*num_ctx\s+(\d+)/m.exec(String(show.parameters ?? ''))?.[1]));
  // Its real size is known once it is loaded, which the next message does.
  return { size: set ?? own, ms: 2_000 };
}

async function read(provider: Endpoint, model: string): Promise<Found> {
  const { endpoint, type } = provider;
  if (type === 'claude-code') {
    return { size: /\[1m\]$/.test(model) ? 1_000_000 : await catalogWindow(model, { provider: 'anthropic' }) };
  }
  if (isHost(endpoint, /(^|\.)anthropic\.com$/)) {
    const json = await getJson(apiUrl(endpoint, `/models/${encodeURIComponent(model)}`), provider).catch(() => null);
    return { size: positive(json?.max_input_tokens) ?? (await catalogWindow(model, { provider: 'anthropic' })) };
  }
  if (isHost(endpoint, /(^|\.)openai\.com$/)) return { size: await catalogWindow(model, { provider: 'openai' }) };
  if (isHost(endpoint, /(^|\.)(grok\.com|x\.ai)$/)) return { size: await catalogWindow(model, { provider: 'xai' }) };
  if (isHost(endpoint, /^generativelanguage\.googleapis\.com$/)) {
    return { size: await catalogWindow(model.replace(/^models\//, ''), { provider: 'google' }) };
  }
  const openRouter = isHost(endpoint, /^openrouter\.ai$/);
  // Whatever a server answers, or does not, models.dev is still there.
  const ollama = openRouter ? null : await ollamaWindow(provider, model).catch(() => null);
  if (ollama?.size) return ollama;
  const listed = ollama ? null : await listedWindow(provider, model).catch(() => null);
  if (listed) return { size: listed };
  const bare = model.replace(/[-:]cloud$/, '');
  const size = await catalogWindow(bare, ollama || bare !== model ? { provider: 'ollama-cloud' } : { endpoint });
  return { size };
}

const cache = new Map<string, { size: Promise<number | null>; until: number }>();

/** Null when nobody says it. Never throws. */
export async function contextWindow(provider: Endpoint | null | undefined, model: string | null | undefined): Promise<number | null> {
  const name = model?.trim();
  if (!provider || !name || provider.type === 'acp') return null;
  if (provider.type !== 'claude-code' && !provider.endpoint.trim()) return null;
  const key = `${provider.type ?? ''} ${provider.endpoint} ${name}`;
  let entry = cache.get(key);
  if (!entry || entry.until < Date.now()) {
    const found = read(provider, name).catch((): Found => ({ size: null }));
    const fresh = { size: found.then((f) => f.size), until: Infinity };
    void found.then((f) => {
      fresh.until = Date.now() + (f.ms ?? (f.size === null ? RETRY_MS : KEEP_MS));
    });
    cache.set(key, (entry = fresh));
  }
  return entry.size;
}

export type WindowProvider = Pick<ProviderConfig, 'type' | 'endpoint' | 'apiKey'>;

export function __resetContextWindows(): void {
  cache.clear();
}
