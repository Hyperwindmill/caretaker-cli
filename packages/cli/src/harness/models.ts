// Ported from caretaker server's src/api/models.ts (fetchOpenAiStyleModels).
// Queries /v1/models on a provider with an HTTP endpoint; returns the list of
// ids or a structured error. 5s timeout.

import type { ProviderConfig } from '../types.js';
import { apiUrl, wireFor } from './wire.js';

export type ModelsResult = { ok: true; ids: string[] } | { ok: false; error: string };

export async function fetchProviderModels(
  provider: Pick<ProviderConfig, 'type' | 'endpoint' | 'apiKey'>,
  signal?: AbortSignal,
): Promise<ModelsResult> {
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
