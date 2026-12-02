// The tool list a picker offers: every non-hidden tool, with each builtin
// `mcp__<ns>__` namespace (task, email, …) collapsed into one `mcp__<ns>__*`
// entry, so a namespace gaining a tool needs no config change
// (resolveAgentTools expands it). Hidden tools (memory_read) are harness
// infrastructure, auto-included behind their own gate — never a picker choice.
// MCP *server* tools are not here: they are remote and listed on demand.

import type { Tool } from './types.js';

export function pickerToolNames(tools: readonly Tool[]): string[] {
  const names = tools.filter((t) => !t.hidden).map((t) => t.name);
  const namespaces = [
    ...new Set(
      names.map((n) => /^mcp__[a-z]+__/.exec(n)?.[0]).filter((p): p is string => !!p),
    ),
  ];
  return names
    .filter((n) => !namespaces.some((p) => n.startsWith(p)))
    .concat(namespaces.map((p) => `${p}*`));
}
