// How a chat turn gets tools of caretaker's own that are bound to one
// conversation: the canvases, the wake-ups, the terminals. The agent's policy decides (Off,
// Allow, Ask), whatever runs it: a native agent has them in its tool list, an
// external runner through the MCP bridge. There the question is asked here,
// when the call arrives, because not every external agent asks for permission.

import { randomUUID } from 'node:crypto';
import { CANVAS_PREFIX, canvasTools } from '../../canvas/tools.js';
import type { ConfirmDecision, ConfirmGateState, Tool } from '../../harness/index.js';
import { TERMINAL_PREFIX, terminalTools } from '../../terminal/tools.js';
import type { AgentConfig, ProviderConfig } from '../../types.js';
import { getTaskBridgeUrl, sessionToolsToken } from './mcp_bridge.js';
import { isExternalRunner, type ExternalServers } from './plugin_turn.js';
import { WAKE_PREFIX, wakeTools } from './wakes.js';
import { WORKTREE_PREFIX, worktreeTools } from './chat_worktree.js';

/** A group of tools with one entry in the pickers, `<prefix>*`. */
export interface OwnTools {
  prefix: string;
  /** As external runners name the group. */
  server: string;
  tools: Tool[];
}

export const canvasGroup = (sessionId: string): OwnTools => ({ prefix: CANVAS_PREFIX, server: 'caretaker-canvas', tools: canvasTools(sessionId) });
export const wakeGroup = (sessionId: string, agentId: string): OwnTools => ({ prefix: WAKE_PREFIX, server: 'caretaker-wake', tools: wakeTools(sessionId, agentId) });
export const terminalGroup = (sessionId: string): OwnTools => ({ prefix: TERMINAL_PREFIX, server: 'caretaker-terminal', tools: terminalTools(sessionId) });
/** Native agents only: an external one is bound to the directory it was opened in. */
export const worktreeGroup = (...args: Parameters<typeof worktreeTools>): OwnTools => ({ prefix: WORKTREE_PREFIX, server: 'caretaker-worktree', tools: worktreeTools(...args) });

const listed = (name: string, prefix: string, list: readonly string[] = []): boolean => list.includes(name) || list.includes(`${prefix}*`);

export interface OwnToolsTurn {
  /** For a native agent. */
  tools: Tool[];
  /** For an external one. */
  servers: ExternalServers;
  /** Calls to let through without a card, as the external runners name them:
   *  caretaker applies its own policy when they arrive. */
  approved: string[];
}

export function ownToolsTurn(
  { prefix, server, tools: all }: OwnTools,
  agent: AgentConfig,
  provider: ProviderConfig['type'],
  sessionId: string,
  gate: ConfirmGateState,
  askConfirm: (id: string, name: string, args: unknown) => Promise<ConfirmDecision>,
): OwnToolsTurn {
  const tools = all.filter((t) => listed(t.name, prefix, agent.allowedTools));
  if (!isExternalRunner(provider)) return { tools, servers: {}, approved: [] };
  const url = getTaskBridgeUrl();
  if (tools.length === 0 || !url) return { tools: [], servers: {}, approved: [] };
  const guarded = tools.map((tool): Tool =>
    listed(tool.name, prefix, agent.confirmTools)
      ? {
          ...tool,
          execute: async (args, ctx) => {
            if (gate.needsAsk(tool.name)) {
              const decision = await askConfirm(randomUUID(), tool.name, args);
              gate.remember(tool.name, decision);
              if (decision === 'reject') return { content: 'Error: rejected by user' };
            }
            return tool.execute(args, ctx);
          },
        }
      : tool,
  );
  return {
    tools: [],
    servers: {
      [server]: {
        type: 'http',
        url,
        headers: { Authorization: `Bearer ${sessionToolsToken(server, agent.id, sessionId, guarded)}` },
      },
    },
    approved: tools.map((t) => `mcp__${server}__${t.name.slice(prefix.length)}`),
  };
}
