// Antigravity (ACP) reaches the tools of an MCP server through a tool of its
// own, `call_mcp_tool`, whose input names the server, the tool and the real
// arguments. The ACP runner unwraps it before a call is saved; sessions saved
// before that hold the wrapper as it came. Same rule here, so their calls give
// the task and canvas cards too. Pure, no React.

import type { ChatItem } from './chat_state.js';

type ToolItem = Extract<ChatItem, { kind: 'tool' }>;

/** The call as the MCP tool it stands for, or the item itself when it is any
 *  other call. The input's shape decides, never the name: the name may be
 *  `call_mcp_tool` or the call's summary. */
export function unwrappedTool(item: ToolItem): ToolItem {
  const input = typeof item.args === 'object' && item.args !== null && !Array.isArray(item.args) ? item.args : null;
  const server = (input as { ServerName?: unknown } | null)?.ServerName;
  const tool = (input as { ToolName?: unknown } | null)?.ToolName;
  if (typeof server !== 'string' || !server || typeof tool !== 'string' || !tool) return item;
  const args = (input as { Arguments?: unknown }).Arguments;
  const real = typeof args === 'object' && args !== null && !Array.isArray(args) ? args : {};
  return { ...item, name: `mcp__${server}__${tool}`, args: real };
}
