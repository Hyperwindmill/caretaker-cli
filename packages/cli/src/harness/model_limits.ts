const MODELS_DEV_URL = 'https://models.dev/api.json';
const REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24h

let registry: Map<string, number> = new Map();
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
type ModelsDevProvider = { id?: string; models?: Record<string, ModelsDevModel> };
type ModelsDevApi = Record<string, ModelsDevProvider>;

/** Flatten the models.dev API JSON into a flat `model_id → context_tokens` map. */
export function parseModelsDevApi(api: ModelsDevApi): Map<string, number> {
  const out = new Map<string, number>();
  for (const provider of Object.values(api ?? {})) {
    const models = provider?.models ?? {};
    for (const [id, m] of Object.entries(models)) {
      const ctx = m?.limit?.context;
      if (typeof ctx === 'number' && ctx > 0) out.set(id, ctx);
    }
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
  const fresh = parseModelsDevApi(api);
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

export function resolveContextWindow(model: string): number | null {
  const direct = registry.get(model);
  if (typeof direct === 'number' && direct > 0) return direct;
  const stripped = model.replace(/[-:]cloud$/, '');
  if (stripped !== model) {
    const fallback = registry.get(stripped);
    if (typeof fallback === 'number' && fallback > 0) return fallback;
  }
  return null;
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

/** Test hook — replace the in-memory registry directly. */
export function __setRegistryForTesting(map: Map<string, number>): void {
  registry = map;
}
