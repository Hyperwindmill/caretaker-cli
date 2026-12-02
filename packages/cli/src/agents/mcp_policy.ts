// Naming rules for MCP server tools in an agent's tool policy.
//
// A configured MCP server's tools are named `mcp__<serverId>__<tool>`, and
// `mcp__<serverId>__*` grants every tool the server exposes (now or later).
// Server ids are UUIDs, which is what tells a server entry apart from a
// builtin namespace such as `mcp__task__*` (lowercase letters only).
//
// The webview picker's twin is packages/webview-ui/src/tool_policy.ts (it
// matches server entries by prefix against known ids, so no regex copy).

import type { AgentConfig } from '../types.js';

const SERVER_ENTRY = /^mcp__([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})__/i;

/** Server id of an MCP server tool entry, or null for anything else. */
export function mcpServerOf(entry: string): string | null {
  return SERVER_ENTRY.exec(entry)?.[1] ?? null;
}

export function mcpWildcard(serverId: string): string {
  return `mcp__${serverId}__*`;
}

/** True when `allowedTools` grants this MCP tool by name or by its server
 *  wildcard. Prefix-based, so it does not depend on the id being a UUID. */
export function mcpToolAllowed(toolName: string, allowedTools: readonly string[]): boolean {
  return allowedTools.some(
    (e) =>
      e === toolName ||
      (e.startsWith('mcp__') && e.endsWith('__*') && toolName.startsWith(e.slice(0, -1))),
  );
}

/** True when `entry` belongs to the server `serverId` (its wildcard or one of its tools). */
export function isEntryOf(entry: string, serverId: string): boolean {
  return entry.startsWith(`mcp__${serverId}__`);
}

/**
 * Backward compatibility, applied on every read of agents.json and never
 * written by itself: before per-tool MCP policy existed, mounting a server
 * granted all its tools. A mounted server with no entry of its own in
 * `allowedTools` or `confirmTools` is therefore read as "all tools allowed",
 * which every picker then shows and the next save makes explicit. Pickers
 * never save a mounted server without an entry, so this cannot override a
 * choice the user made.
 */
export function normalizeMcpPolicy(agent: AgentConfig): AgentConfig {
  const servers = agent.mcpServers ?? [];
  if (servers.length === 0) return agent;
  // Matched by prefix, not by mcpServerOf: a mounted id that is not a UUID
  // (hand-written config, tests) must still be recognised once its wildcard
  // was added, or every read-modify-write would append it again.
  const entries = [...agent.allowedTools, ...(agent.confirmTools ?? [])];
  const missing = servers.filter((id) => !entries.some((e) => isEntryOf(e, id)));
  if (missing.length === 0) return agent;
  return { ...agent, allowedTools: [...agent.allowedTools, ...missing.map(mcpWildcard)] };
}

/** Drops the server entries whose server id fails `keep`; every other entry stays. */
export function withoutServerEntries(
  list: readonly string[],
  keep: (serverId: string) => boolean,
): string[] {
  return list.filter((entry) => {
    const id = mcpServerOf(entry);
    return id === null || keep(id);
  });
}
