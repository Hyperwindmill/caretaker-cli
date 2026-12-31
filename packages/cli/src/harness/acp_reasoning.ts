// The reasoning level of an ACP session: the option of category `thought_level`.
// Its values change with the model, and the option goes away with a model that
// has none. As with the commands (acp_commands.ts), the list arrives only once a
// session is up, so the last one is kept on disk, per agent and model, and
// offered in new chats.

import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { SessionConfigOption } from '@agentclientprotocol/sdk/unstable';
import { atomicWriteFile } from '../cli/web/scheduler/telegram_window.js';
import { dataDir } from '../store/json.js';
import type { AgentConfig, ProviderConfig } from '../types.js';
import { peekAcpAgent, type AcpAgentHandle } from './acp_pool.js';
import type { ReasoningMenu } from './reasoning.js';

export interface AcpReasoning extends ReasoningMenu {
  /** The session option to set. */
  configId: string;
}

/** What a session's answer (or an update of its options) says of the levels.
 *  Every answer carries all the options: without this one there are no levels. */
export function reasoningOf(source: unknown): AcpReasoning | undefined {
  const { configOptions } = (source ?? {}) as { configOptions?: SessionConfigOption[] | null };
  const option = configOptions?.find((o) => o.category === 'thought_level');
  if (option?.type !== 'select') return undefined;
  return {
    configId: option.id,
    current: String(option.currentValue ?? ''),
    levels: option.options
      .flatMap((o) => ('options' in o ? o.options : [o]))
      .map((o) => ({ value: o.value, name: o.name, ...(o.description ? { description: o.description } : {}) })),
  };
}

const has = (handle: AcpAgentHandle, level: string | null | undefined) =>
  !!level && !!handle.reasoning?.levels.some((l) => l.value === level);

/** Put the session on the level `wanted`; '' gives back the one it had before
 *  caretaker changed it, and so does a level the model does not have. Call it
 *  after the model is set. Never fails: at worst the agent keeps its own. */
export async function applyReasoning(handle: AcpAgentHandle, wanted: string): Promise<void> {
  const level = has(handle, wanted) ? wanted : '';
  if (level === (handle.wishedLevel === undefined ? '' : handle.wishedLevel)) return;
  handle.wishedLevel = level;
  const value = level || handle.ownLevel;
  const { reasoning } = handle;
  if (!reasoning || !value || !has(handle, value) || value === reasoning.current) return;
  handle.ownLevel ??= reasoning.current;
  try {
    const res = await handle.conn.agent.request('session/set_config_option', {
      sessionId: handle.acpSessionId!,
      configId: reasoning.configId,
      value,
    });
    handle.reasoning = reasoningOf(res) ?? { ...reasoning, current: value };
  } catch (err) {
    console.warn(`[acp] the agent refused the reasoning level "${value}":`, err);
    // Not offered again until the agent says its levels anew.
    handle.reasoning = { ...reasoning, levels: reasoning.levels.filter((l) => l.value !== value) };
    handle.wishedLevel = '';
  }
}

/** The level the agent moved to by itself, away from the one it was put on. Only
 *  while it still has the latter: otherwise it changed model, and the choice
 *  stays for when it goes back. */
export function movedLevel(handle: AcpAgentHandle): string | undefined {
  const { reasoning, wishedLevel } = handle;
  if (!wishedLevel || reasoning?.current === wishedLevel) return undefined;
  if (!reasoning?.current || !has(handle, wishedLevel)) {
    handle.wishedLevel = null;
    return undefined;
  }
  return (handle.wishedLevel = reasoning.current);
}

// ─── what new chats are offered ─────────────────────────────────────────────

type Saved = { provider: string; models: Record<string, ReasoningMenu> };

const file = (agentId: string) => join(dataDir(), 'cache', 'acp-reasoning', `${encodeURIComponent(agentId)}.json`);

async function load(agentId: string, provider: string): Promise<Saved> {
  try {
    const saved = JSON.parse(await readFile(file(agentId), 'utf8')) as Saved;
    if (saved.provider === provider && saved.models) return saved;
  } catch {
    // None yet.
  }
  return { provider, models: {} };
}

// One write at a time, so that the last list received is the one that stays.
let writes: Promise<void> = Promise.resolve();

/** Stands for the agents of a provider that have not said their levels yet: what
 *  the agent's form has read. */
export const anyAgentOf = (provider: ProviderConfig): string => `provider:${provider.name}`;

/** Keep what the session says for the model the agent is set to. */
export function saveAcpReasoning(agent: Pick<AgentConfig, 'id' | 'model'>, provider: ProviderConfig, handle: AcpAgentHandle): Promise<void> {
  const { reasoning, ownLevel } = handle;
  const menu: ReasoningMenu = { levels: reasoning?.levels ?? [], current: ownLevel ?? reasoning?.current ?? '' };
  writes = writes
    .then(async () => {
      const saved = await load(agent.id, provider.name);
      if (JSON.stringify(saved.models[agent.model.trim()]) === JSON.stringify(menu)) return;
      saved.models[agent.model.trim()] = menu;
      await mkdir(dirname(file(agent.id)), { recursive: true });
      await atomicWriteFile(file(agent.id), JSON.stringify(saved));
    })
    .catch((err) => console.warn('[acp] failed to save the reasoning levels:', err));
  return writes;
}

/** The levels of the conversation's own session while it is up, else the last
 *  ones the agent sent for its model. */
export async function acpReasoning(agent: AgentConfig, provider: ProviderConfig, sessionId?: string): Promise<ReasoningMenu | null> {
  const handle = sessionId ? peekAcpAgent(`${agent.id}:${sessionId}`) : undefined;
  if (handle?.acpSessionId && (handle.wishedModel ?? '') === agent.model.trim()) {
    return handle.reasoning ? { levels: handle.reasoning.levels, current: handle.reasoning.current } : null;
  }
  for (const id of [agent.id, anyAgentOf(provider)]) {
    const menu = (await load(id, provider.name)).models[agent.model.trim()];
    if (menu) return menu;
  }
  return null;
}
