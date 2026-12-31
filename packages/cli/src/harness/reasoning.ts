// How much a model reasons before it answers. One notion for every provider: ''
// is "automatic" (nothing is sent, the model does as it does on its own), any
// other value is one of the provider's own, named as the provider names it. The
// list depends on the model in use; where nobody declares one there is nothing
// to choose.

import type { AgentConfig, ProviderConfig } from '../types.js';
import { acpReasoning } from './acp_reasoning.js';

export interface ReasoningMenu {
  levels: { value: string; name: string; description?: string }[];
  /** The one in use, when it is known. */
  current: string;
}

/** The levels to offer for a conversation of `agent`, or for a new one without
 *  `sessionId`. Null when they are not known. */
export async function reasoningMenu(agent: AgentConfig, provider: ProviderConfig, sessionId?: string): Promise<ReasoningMenu | null> {
  return provider.type === 'acp' ? acpReasoning(agent, provider, sessionId) : null;
}

const listeners = new Set<(agentId: string) => void>();

/** Called with the agent's id when its levels, the one in use or the one chosen
 *  in one of its conversations may have changed. */
export function onReasoningChange(listener: (agentId: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function reasoningChanged(agentId: string): void {
  for (const listener of listeners) listener(agentId);
}
