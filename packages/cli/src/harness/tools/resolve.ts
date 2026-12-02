// Resolve the Tool[] visible to a single run, given the agent config and
// the process-wide registry. Layers on top of allowedTools:
//   - Always-on builtin: `get_agent_context`. Pure introspection (live
//     token usage / context-window %); read-only, no side effects, no
//     reason to ever hide it from the model.
//   - Plugin-gated builtins: when the agent has at least one active
//     plugin, the skill (`list_skills`/`read_skill`) and command
//     (`list_commands`/`invoke_command`) access tools are added even if
//     the user did not list them in allowedTools — they are useless
//     without an active plugin and noisy if shown without one.
//   - Memory-gated builtin: when `MemoryConfig` is present in caretaker.json,
//     `mcp__memory__memory_read` is added. Same gate as the `<memories>`
//     prelude block — the tool is the other half of that harness channel,
//     not an agent capability. It is hidden from the pickers (Tool.hidden),
//     so there is no user-chosen off state to contradict; the user-visible
//     switch is MemoryConfig itself.
//   - MCP server tools: when the agent mounts MCP servers, their tools/list
//     output is fetched via the adapter (names namespaced as
//     `mcp__<id>__<toolName>`) and kept only when allowedTools names the tool
//     or its server wildcard `mcp__<id>__*` — the same tri-state policy as
//     every other tool. Agents saved before per-tool MCP policy are read with
//     the wildcard added (normalizeMcpPolicy in loadAgents).
//
// Every other builtin — including `list_agents` and `invoke_agent` — is
// gated by the user's `allowedTools` selection. The agents UI exposes
// the same tri-state for them as for any other tool; the runtime
// honours the chosen state instead of silently re-enabling capabilities
// the user disabled.
//
// MCP tools are NOT registered into the process-wide registry: we resolve
// them per-run because the remote tool list can change between runs and we
// don't want stale entries cluttering autocomplete or test fixtures.

import type { AgentConfig } from '../../types.js';
import type { ToolRegistry } from './registry.js';
import type { Tool } from './types.js';
import { mcpToolsForServers } from '../../mcp/adapter.js';
import { loadConfig } from '../../store/json.js';
import { mcpToolAllowed } from '../../agents/mcp_policy.js';

const SKILL_TOOL_NAMES = ['list_skills', 'read_skill'] as const;
const COMMAND_TOOL_NAMES = ['list_commands', 'invoke_command'] as const;
const ALWAYS_ON_TOOL_NAMES = ['get_agent_context'] as const;
const MEMORY_TOOL_NAMES = ['mcp__memory__memory_read'] as const;

function autoInclude(tools: Tool[], registry: ToolRegistry, names: readonly string[]): void {
  const have = new Set(tools.map((t) => t.name));
  for (const name of names) {
    if (have.has(name)) continue;
    const t = registry.get(name);
    if (t) tools.push(t);
  }
}

export async function resolveAgentTools(
  agent: AgentConfig,
  registry: ToolRegistry,
  listMcp: (serverIds: string[]) => Promise<Tool[]> = mcpToolsForServers,
): Promise<Tool[]> {
  const tools = registry.filtered(agent.allowedTools);

  // Namespace wildcards: `mcp__task__*`, `mcp__email__*`, … pull in every
  // builtin carrying that prefix. The picker offers the wildcard, not the
  // individual tools, so a namespace gaining a tool needs no config change.
  for (const entry of agent.allowedTools) {
    const ns = /^(mcp__[a-z]+__)\*$/.exec(entry);
    if (!ns) continue;
    const have = new Set(tools.map((t) => t.name));
    for (const t of registry.list()) {
      if (t.name.startsWith(ns[1]) && !have.has(t.name)) {
        tools.push(t);
      }
    }
  }

  autoInclude(tools, registry, ALWAYS_ON_TOOL_NAMES);

  if ((agent.plugins ?? []).length > 0) {
    autoInclude(tools, registry, SKILL_TOOL_NAMES);
    autoInclude(tools, registry, COMMAND_TOOL_NAMES);
  }

  try {
    if ((await loadConfig()).memory) autoInclude(tools, registry, MEMORY_TOOL_NAMES);
  } catch {
    // Unreadable config → no memory tier this run; never fail tool resolution.
  }

  const mcpIds = agent.mcpServers ?? [];
  if (mcpIds.length > 0) {
    const mcp = await listMcp(mcpIds);
    tools.push(...mcp.filter((t) => mcpToolAllowed(t.name, agent.allowedTools)));
  }

  return tools;
}
