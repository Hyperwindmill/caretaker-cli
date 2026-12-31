// Ported from caretaker server's src/api/models.ts (fetchOpenAiStyleModels).
// Queries /v1/models on a provider with an HTTP endpoint; returns the list of
// ids or a structured error. 5s timeout. An ACP agent is started and asked.

import type { ProviderConfig } from '../types.js';
import { listAcpModels } from './acp_runner.js';
import { apiUrl, wireFor } from './wire.js';

export type ModelsResult =
  | {
      ok: true;
      ids: string[];
      /** ACP only: names by id, and the name of the one the agent uses on its own. */
      names?: Record<string, string>;
      current?: string;
    }
  | { ok: false; error: string };

/** The first start of an npx agent downloads it. */
const ACP_TIMEOUT_MS = 90_000;

export async function fetchProviderModels(
  provider: Pick<ProviderConfig, 'type' | 'endpoint' | 'apiKey'> & Partial<ProviderConfig>,
  signal?: AbortSignal,
): Promise<ModelsResult> {
  if (provider.type === 'acp') {
    const timeout = AbortSignal.timeout(ACP_TIMEOUT_MS);
    return listAcpModels({ name: 'acp', ...provider }, signal ? AbortSignal.any([signal, timeout]) : timeout);
  }
  const wire = wireFor(provider.type);
  const url = apiUrl(provider.endpoint, wire.modelsPath);
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 5_000);
  if (signal) signal.addEventListener('abort', () => ac.abort(), { once: true });

  try {
    const res = await fetch(url, { headers: wire.headers(provider), signal: ac.signal });
    if (!res.ok) {
      const text = (await res.text().catch(() => '')).slice(0, 512);
      return { ok: false, error: `Provider returned ${res.status}: ${text}` };
    }
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().includes('json')) {
      const text = (await res.text().catch(() => '')).slice(0, 200);
      return {
        ok: false,
        error: `Provider at ${url} did not return JSON (content-type: ${contentType || 'unknown'}). First bytes: ${text.replace(/\s+/g, ' ')}`,
      };
    }
    const payload = (await res.json()) as { data?: Array<{ id: string }> };
    const ids = (payload.data ?? [])
      // Google lists `models/gemini-…`.
      .map((m) => m.id?.replace(/^models\//, ''))
      .filter(Boolean);
    return { ok: true, ids };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Failed to fetch models: ${message}` };
  } finally {
    clearTimeout(timer);
  }
}

export const fetchOpenAiStyleModels = (
  endpoint: string,
  apiKey: string | null,
  signal?: AbortSignal,
): Promise<ModelsResult> => fetchProviderModels({ endpoint, apiKey: apiKey ?? undefined }, signal);
