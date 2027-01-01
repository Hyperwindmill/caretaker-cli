// The reasoning levels of the models reached through an HTTP API, and which one
// a request may carry. Each provider declares them in its own way; a server that
// does not is offered none. How a level is written in a request is the wire's
// business (wire.ts, anthropic.ts, responses.ts).

import type { AgentConfig, ProviderConfig } from '../types.js';
import { modelsDevReasoning } from './model_limits.js';
import type { ReasoningMenu } from './reasoning.js';
import { apiUrl, wireFor } from './wire.js';

/** Null: the model has no levels. Undefined: they could not be read. */
type Answer = ReasoningMenu | null | undefined;
export type Endpoint = Pick<ProviderConfig, 'type' | 'endpoint' | 'apiKey'>;

/** What a model that only switches its reasoning on and off is offered. */
export const ON = 'on';
export const OFF = 'off';

/** The effort that says `level` where a format has no switch of its own. */
export const effortOf = (level: string): string => (level === ON ? 'high' : level === OFF ? 'none' : level);

const menuOf = (values: string[], current = ''): ReasoningMenu | null =>
  values.length > 0 ? { levels: values.map((value) => ({ value, name: value })), current } : null;

export const isHost = (endpoint: string, host: RegExp): boolean => {
  try {
    return host.test(new URL(endpoint.trim()).hostname);
  } catch {
    return false;
  }
};

/** Null when the server does not know the address or the model. */
export async function getJson(url: string, provider: Endpoint, body?: unknown): Promise<any> {
  const res = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...wireFor(provider.type).headers(provider) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(5_000),
  });
  if (res.ok) return res.json().catch(() => null);
  await res.body?.cancel();
  if ([400, 404, 405, 501].includes(res.status)) return null;
  throw new Error(`${url} answered ${res.status}`);
}

const ANTHROPIC_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

async function anthropicLevels(provider: Endpoint, model: string): Promise<Answer> {
  const json = await getJson(apiUrl(provider.endpoint, `/models/${encodeURIComponent(model)}`), provider);
  const effort = json?.capabilities?.effort;
  if (!effort?.supported) return null;
  return menuOf(ANTHROPIC_EFFORTS.filter((level) => effort[level]?.supported));
}

const OPENROUTER_EFFORTS = ['max', 'xhigh', 'high', 'medium', 'low', 'minimal', 'none'];

async function openRouterLevels(provider: Endpoint, model: string): Promise<Answer> {
  const json = await getJson(apiUrl(provider.endpoint, '/models'), provider);
  if (!Array.isArray(json?.data)) return undefined;
  const byId = (id: string) => json.data.find((m: any) => m?.id === id);
  // `:nitro` and the like choose the server, not the model.
  const reasoning = (byId(model) ?? byId(model.replace(/:[^:/]+$/, '')))?.reasoning;
  // Null stands for all of them; left out, the model has none.
  if (reasoning?.supported_efforts === undefined) return null;
  const efforts: string[] = reasoning.supported_efforts ?? OPENROUTER_EFFORTS;
  return menuOf(
    efforts.filter((level) => level !== 'none' || !reasoning.mandatory).reverse(),
    reasoning.default_effort ?? '',
  );
}

/** Ollama says them itself since it has named levels; before, models.dev knows
 *  those of its cloud's models. Any other server has no such address. */
async function ollamaLevels(provider: Endpoint, model: string): Promise<Answer> {
  const base = provider.endpoint.trim().replace(/\/+$/, '').replace(/\/v1$/, '');
  const json = await getJson(`${base}/api/show`, provider, { model });
  if (!json?.model_info && !json?.thinking && !json?.capabilities) return null;
  if (!json.thinking) {
    if (Array.isArray(json.capabilities) && !json.capabilities.includes('thinking')) return null;
    return catalogLevels('ollama-cloud', model.replace(/[-:]cloud$/, ''));
  }
  const values: (string | boolean)[] = Array.isArray(json.thinking.values) ? json.thinking.values : [];
  const named = (v: unknown) => (v === true ? ON : v === false ? OFF : typeof v === 'string' ? v : '');
  const levels = values.filter((v): v is string => typeof v === 'string' && v !== '');
  // "On" beside named levels would be one more word for the default.
  const all = [...(values.includes(false) ? [OFF] : []), ...(levels.length > 0 ? levels : values.includes(true) ? [ON] : [])];
  return all.length > 1 ? menuOf(all, named(json.thinking.default)) : null;
}

async function catalogLevels(provider: string, model: string): Promise<Answer> {
  // The levels of this one say how many agents work, not how much they reason.
  if (/multi-agent/.test(model)) return null;
  const options = await modelsDevReasoning(provider, model);
  if (!options) return options;
  const efforts = (options.find((o) => o.type === 'effort')?.values ?? []).filter((v): v is string => typeof v === 'string');
  // Only of Ollama is it known how to switch it off.
  const toggle = provider === 'ollama-cloud' && options.some((o) => o.type === 'toggle');
  if (toggle) return menuOf([OFF, ...(efforts.length > 0 ? efforts : [ON])]);
  return menuOf(efforts);
}

async function read(provider: Endpoint, model: string): Promise<Answer> {
  const { endpoint, type } = provider;
  if (type === 'anthropic') {
    const menu = await anthropicLevels(provider, model);
    if (menu || isHost(endpoint, /(^|\.)anthropic\.com$/)) return menu;
  }
  if (isHost(endpoint, /(^|\.)openai\.com$/)) return catalogLevels('openai', model);
  if (isHost(endpoint, /(^|\.)(grok\.com|x\.ai)$/)) return catalogLevels('xai', model);
  if (isHost(endpoint, /^generativelanguage\.googleapis\.com$/)) return catalogLevels('google', model.replace(/^models\//, ''));
  if (isHost(endpoint, /^openrouter\.ai$/)) return openRouterLevels(provider, model);
  return ollamaLevels(provider, model);
}

const keyOf = (provider: Endpoint, model: string) => `${provider.type ?? ''} ${provider.endpoint} ${model}`;

const cache = new Map<string, { answer: Promise<Answer>; until: number }>();
const READ_AGAIN_MS = 10 * 60_000;
const RETRY_MS = 30_000;

/** The levels each model has refused when asked, whatever its list says. */
const refused = new Map<string, Set<string>>();

export async function apiReasoning(agent: Pick<AgentConfig, 'model'>, provider: Endpoint): Promise<Answer> {
  const model = agent.model.trim();
  if (!model || !provider.endpoint.trim()) return null;
  const key = keyOf(provider, model);
  let entry = cache.get(key);
  if (!entry || entry.until < Date.now()) {
    const fresh = { answer: read(provider, model).catch(() => undefined), until: Date.now() + READ_AGAIN_MS };
    void fresh.answer.then((answer) => {
      if (answer === undefined) fresh.until = Date.now() + RETRY_MS;
    });
    cache.set(key, (entry = fresh));
  }
  const menu = await entry.answer;
  const no = refused.get(key);
  return menu && no ? { ...menu, levels: menu.levels.filter((l) => !no.has(l.value)) } : menu;
}

/** How long a message waits for a list not read yet. */
const WAIT_MS = 3_000;

/** The level to send, '' for none: one the model is known not to have stays
 *  home, one that cannot be checked is tried. */
export async function usableLevel(agent: Pick<AgentConfig, 'model'>, provider: Endpoint, wanted = ''): Promise<string> {
  if (!wanted || refused.get(keyOf(provider, agent.model.trim()))?.has(wanted)) return '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), WAIT_MS);
  });
  const menu = await Promise.race([apiReasoning(agent, provider), late]);
  clearTimeout(timer);
  return menu === undefined || menu?.levels.some((l) => l.value === wanted) ? wanted : '';
}

/** Whether an answer of the API is about the level that was sent; if so, it is
 *  not sent again to that model. */
export function refusesLevel(status: number, error: string, provider: Endpoint, model: string, level: string): boolean {
  if (status !== 400 && status !== 422) return false;
  if (!/effort|output_config|thinking.?level/i.test(error) && !((level === ON || level === OFF) && /think/i.test(error))) return false;
  const key = keyOf(provider, model.trim());
  refused.set(key, (refused.get(key) ?? new Set()).add(level));
  return true;
}

export function __resetApiReasoning(): void {
  cache.clear();
  refused.clear();
}
