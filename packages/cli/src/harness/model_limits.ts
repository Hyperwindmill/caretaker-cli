const MODELS_DEV_URL = 'https://models.dev/api.json';
const REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24h

let registry: Map<string, CatalogProvider> = new Map();
let claudeOutput: Map<string, number> = new Map();
let reasoningOptions: Map<string, ReasoningOption[]> = new Map();
let refreshing: Promise<void> | null = null;
let triedAt = 0;
let refreshTimer: NodeJS.Timeout | null = null;

/** What can be chosen about a model's reasoning: how much (`effort`, whose
 *  values can include null), or just whether (`toggle`). */
export type ReasoningOption = { type: string; values?: unknown[] };

type ModelsDevModel = {
  id?: string;
  limit?: { context?: number; output?: number };
  reasoning_options?: ReasoningOption[];
};
type ModelsDevProvider = { id?: string; api?: string; models?: Record<string, ModelsDevModel> };
type ModelsDevApi = Record<string, ModelsDevProvider>;

/** One provider's models → context tokens, and the host its API answers at. */
export type CatalogProvider = { host: string; windows: Map<string, number> };

const hostOf = (url: unknown): string => {
  try {
    return new URL(String(url)).hostname;
  } catch {
    return '';
  }
};

export function parseWindows(api: ModelsDevApi): Map<string, CatalogProvider> {
  const out = new Map<string, CatalogProvider>();
  for (const [id, provider] of Object.entries(api ?? {})) {
    const windows = new Map<string, number>();
    for (const [model, m] of Object.entries(provider?.models ?? {})) {
      const ctx = m?.limit?.context;
      if (typeof ctx === 'number' && ctx > 0) windows.set(model, ctx);
    }
    if (windows.size > 0) out.set(id, { host: hostOf(provider.api), windows });
  }
  return out;
}

/** The most tokens each Claude model can write in one answer, as Anthropic
 *  serves it: resellers in the same file list other limits for the same id. */
export function parseClaudeOutputLimits(api: ModelsDevApi): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, m] of Object.entries(api?.anthropic?.models ?? {})) {
    if (typeof m?.limit?.output === 'number' && m.limit.output > 0) out.set(id, m.limit.output);
  }
  return out;
}

/** `<provider>/<model>` → its options, for the models that reason. */
export function parseReasoningOptions(api: ModelsDevApi): Map<string, ReasoningOption[]> {
  const out = new Map<string, ReasoningOption[]>();
  for (const [provider, p] of Object.entries(api ?? {})) {
    for (const [id, m] of Object.entries(p?.models ?? {})) {
      if (Array.isArray(m?.reasoning_options)) out.set(`${provider}/${id}`, m.reasoning_options);
    }
  }
  return out;
}

async function fetchOnce(): Promise<ModelsDevApi | null> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 10_000);
    const res = await fetch(MODELS_DEV_URL, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    return (await res.json()) as ModelsDevApi;
  } catch {
    return null;
  }
}

/** Populate the registry from models.dev. Idempotent; safe to call multiple times.
 *  On failure, the existing cache (possibly empty) is retained. */
export function refreshModelLimits(): Promise<void> {
  triedAt = Date.now();
  return (refreshing ??= refresh().finally(() => {
    refreshing = null;
  }));
}

async function refresh(): Promise<void> {
  const api = await fetchOnce();
  if (!api) return;
  const fresh = parseWindows(api);
  if (fresh.size > 0) registry = fresh;
  const output = parseClaudeOutputLimits(api);
  if (output.size > 0) claudeOutput = output;
  const reasoning = parseReasoningOptions(api);
  if (reasoning.size > 0) reasoningOptions = reasoning;
}

/** Boot-time hook: kicks off a background refresh and schedules a periodic one.
 *  Awaits nothing; the meter degrades gracefully until the first fetch lands. */
export function initModelLimits(): void {
  void refreshModelLimits();
  if (refreshTimer) return;
  refreshTimer = setInterval(() => {
    void refreshModelLimits();
  }, REFRESH_INTERVAL_MS);
  if (typeof refreshTimer.unref === 'function') refreshTimer.unref();
}

/** models.dev's window of a model: as its provider has it, named or found by the
 *  endpoint's host, else what most providers say (the smallest, when they tie). */
export async function catalogWindow(
  model: string,
  at: { provider?: string; endpoint?: string } = {},
): Promise<number | null> {
  if (registry.size === 0 && (refreshing || Date.now() - triedAt > 30_000)) await refreshModelLimits();
  const host = hostOf(at.endpoint);
  const own = at.provider
    ? registry.get(at.provider)?.windows.get(model)
    : host && [...registry.values()].find((p) => p.host === host && p.windows.has(model))?.windows.get(model);
  if (own) return own;
  const votes = new Map<number, number>();
  for (const { windows } of registry.values()) {
    const size = windows.get(model);
    if (size) votes.set(size, (votes.get(size) ?? 0) + 1);
  }
  const [best] = [...votes].sort(([a, n], [b, m]) => m - n || a - b);
  return best?.[0] ?? null;
}

export function resolveClaudeOutputLimit(model: string): number | null {
  return claudeOutput.get(model) ?? null;
}

/** A model's reasoning options: null when models.dev has none for it, undefined
 *  when models.dev itself could not be read. */
export async function modelsDevReasoning(provider: string, model: string): Promise<ReasoningOption[] | null | undefined> {
  if (reasoningOptions.size === 0 && (refreshing || Date.now() - triedAt > 30_000)) await refreshModelLimits();
  if (reasoningOptions.size === 0) return undefined;
  return reasoningOptions.get(`${provider}/${model}`) ?? null;
}

/** Test hook. */
export function __setReasoningOptionsForTesting(map: Map<string, ReasoningOption[]>): void {
  reasoningOptions = map;
}

/** Test hook: provider → model → window. Nothing is fetched afterwards. */
export function __setWindowsForTesting(api: Record<string, Record<string, number>>, hosts: Record<string, string> = {}): void {
  registry = new Map(
    Object.entries(api).map(([id, models]) => [id, { host: hosts[id] ?? '', windows: new Map(Object.entries(models)) }]),
  );
  triedAt = Date.now();
}
