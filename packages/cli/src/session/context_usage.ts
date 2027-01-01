import { contextWindow, type WindowProvider } from '../harness/context_window.js';
import type { AssistantUsage, CompactionInfo, ReportedContext } from './types.js';

export type ContextUsage = {
  lastTokens: number;
  contextWindow: number | null;
  percent: number | null;
};

type Row = { role: string; compaction?: CompactionInfo; model?: string; usage?: AssistantUsage | null; context?: ReportedContext };

/** The tokens of one request and its answer. `reasoning` is part of `output`. */
export const tokensOf = (u: AssistantUsage): number => u.input + u.output + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);

export function contextUsage(lastTokens: number, window: number | null): ContextUsage {
  return { lastTokens, contextWindow: window, percent: window ? Math.round((lastTokens / window) * 100) : null };
}

/** How full the context is after the last answer. Null when nothing says it. */
export async function computeContextUsage(
  rows: Row[],
  model: string | null,
  provider: WindowProvider | null,
): Promise<ContextUsage | null> {
  // An ACP agent's `usage` adds up every request of the turn: only what it
  // reports of its context counts.
  const acp = provider?.type === 'acp';
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!;
    if (r.compaction) return contextUsage(r.compaction.after, await contextWindow(provider, model));
    if (r.role !== 'assistant') continue;
    if (r.context) return contextUsage(r.context.used, r.context.size || null);
    if (acp || !r.usage) continue;
    const total = tokensOf(r.usage);
    if (total <= 0) continue;
    // Claude Code can be set to no model, or to an alias of one.
    const used = provider?.type === 'claude-code' ? (r.model ?? model) : model;
    return contextUsage(total, await contextWindow(provider, used));
  }
  return null;
}
