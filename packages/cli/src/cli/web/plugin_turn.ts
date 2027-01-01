// How a chat turn gets the plugins' tools. A native agent has them in its tool
// list, by its own policy. External runners bring their own tools and
// permissions, so theirs come from the MCP bridge.

import type { ClaudeCodeRunExtras } from '../../harness/claude_code_runner.js';
import type { AcpRunExtras } from '../../harness/acp_policy.js';
import type { Tool } from '../../harness/tools/index.js';
import { pluginTools } from '../../plugins/extension_tools.js';
import type { AgentConfig, ProviderConfig } from '../../types.js';
import { getTaskBridgeUrl, pluginToolsToken } from './mcp_bridge.js';

const PLUGIN_TOOLS_SERVER = 'caretaker-plugins';

export const isExternalRunner = (type: ProviderConfig['type']): boolean => type === 'claude-code' || type === 'acp';

/** MCP servers of ours that a run adds for an external runner. */
export type ExternalServers = NonNullable<AcpRunExtras['extraMcpServers']>;

interface PluginTurnExtras {
  tools: Tool[];
  /** For an external runner. */
  servers: ExternalServers;
  /** Calls to let through without a card, as the external runners name them:
   *  the user approved these tools with the plugin. */
  approved: Set<string>;
}

export async function pluginTurnExtras(
  agent: AgentConfig,
  provider: ProviderConfig['type'],
  sessionId: string,
): Promise<PluginTurnExtras> {
  const all = await pluginTools(sessionId);
  if (!isExternalRunner(provider)) {
    return { tools: all.filter((t) => agent.allowedTools.includes(t.name)), servers: {}, approved: new Set() };
  }
  const url = getTaskBridgeUrl();
  if (all.length === 0 || !url) return { tools: [], servers: {}, approved: new Set() };
  const servers = {
    [PLUGIN_TOOLS_SERVER]: {
      type: 'http' as const,
      url,
      headers: { Authorization: `Bearer ${pluginToolsToken(PLUGIN_TOOLS_SERVER, agent.id, sessionId)}` },
    },
  };
  return {
    tools: [],
    servers,
    approved: new Set(all.map((t) => `mcp__${PLUGIN_TOOLS_SERVER}__${t.name}`)),
  };
}

/** What hands servers of ours to an external runner, whichever it is. */
export function externalExtras(servers: ExternalServers): { claudeCode?: ClaudeCodeRunExtras; acp?: AcpRunExtras } {
  const names = Object.keys(servers);
  if (names.length === 0) return {};
  return {
    claudeCode: { extraMcpServers: servers, allowedTools: names.map((name) => `mcp__${name}`) },
    acp: { extraMcpServers: servers },
  };
}
