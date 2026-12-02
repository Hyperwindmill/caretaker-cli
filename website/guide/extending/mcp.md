# MCP servers

caretaker is an MCP client. Configure servers in **Settings → MCP**, or get them from a [plugin](./plugins), then tick them on the agents that should use them.

- **Transports**: stdio, plus HTTP / SSE.
- **Naming**: a server's tools become `mcp__<server id>__<tool>` on the agent, next to the built-in tools, and go through the same tool picker and confirmation cards.
- **Connections** are pooled and reused across runs. Credentials are stored encrypted.

[ACP agents](../providers/acp) receive the MCP servers configured on the agent directly when their session starts.

caretaker is also an MCP *server*: `caretaker-cli mcp` exposes its task and project tools to other clients. See [Use from Claude Code](../integrations/claude-code-mcp).
